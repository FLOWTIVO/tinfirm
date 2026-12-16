//! The proxy's HTTP: `CONNECT`, plain `http://` requests in absolute form, and `/healthz`.
//!
//! Every answer the gateway makes itself carries the header `Tinfirm-Egress` with the short
//! reason of its text (`ok` for `/healthz`), except the `200` of a `CONNECT` it carries out.
//! A forwarded answer loses any `Tinfirm-Egress` header its server sent, so a client can tell
//! the gateway's `403` from the destination's own: the header only ever comes from the gateway.
//!
//! Nothing is decrypted or inspected: a tunnel is bytes. No request header and no body is
//! logged; each decision is logged once, with the client, the destination, the outcome and
//! its reason.

use std::net::SocketAddr;
use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::task::{Context, Poll};
use std::time::Duration;

use http_body_util::combinators::UnsyncBoxBody;
use http_body_util::{BodyExt, Empty, Full};
use hyper::body::{Bytes, Incoming};
use hyper::header::{self, HeaderMap, HeaderName, HeaderValue};
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::TokioIo;
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::net::TcpStream;
use tokio::sync::{OwnedSemaphorePermit, oneshot, watch};
use tokio::time::Instant;

use crate::decide::{Refusal, Route, Rules, Target, system_lookup};
use crate::socks5::{self, Destination, Upstream};

/// The header of the gateway's own answers.
pub const TINFIRM_EGRESS: HeaderName = HeaderName::from_static("tinfirm-egress");

/// The most addresses of one destination the gateway tries to connect to, in the resolver's
/// order. Each attempt may take the connect timeout, so a DNS answer with many addresses that
/// do not answer cannot hold a connection slot for long. Every address is still checked.
pub(crate) const MAX_CONNECT_ATTEMPTS: usize = 4;

/// The addresses tried for a route: the first [`MAX_CONNECT_ATTEMPTS`], in order.
fn attempted(addresses: Vec<SocketAddr>) -> impl Iterator<Item = SocketAddr> {
    addresses.into_iter().take(MAX_CONNECT_ATTEMPTS)
}

type BoxError = Box<dyn std::error::Error + Send + Sync>;
pub(crate) type ProxyBody = UnsyncBoxBody<Bytes, BoxError>;

/// What every connection of a gateway shares.
pub(crate) struct State {
    pub rules: Rules,
    pub upstream: Option<Upstream>,
    pub connect_timeout: Duration,
    pub idle_timeout: Duration,
}

/// Ends when the gateway stops (its sender is dropped).
pub(crate) async fn stopped(mut stop: watch::Receiver<()>) {
    while stop.changed().await.is_ok() {}
}

/// Serves one request of a client's connection. `slot` is the connection's place among
/// `--max-connections`: a tunnel keeps it until the tunnel ends.
pub(crate) async fn handle(
    state: Arc<State>,
    slot: Arc<OwnedSemaphorePermit>,
    client: SocketAddr,
    stop: watch::Receiver<()>,
    req: Request<Incoming>,
) -> Response<ProxyBody> {
    if req.method() == Method::CONNECT {
        return connect(state, slot, client, stop, req).await;
    }
    if req.uri().scheme().is_some() {
        return forward(state, client, stop, req).await;
    }
    if req.uri().path() == "/healthz" && req.uri().query().is_none() {
        if matches!(*req.method(), Method::GET | Method::HEAD) {
            tracing::debug!(%client, "health check");
            return answer(StatusCode::OK, "ok", "ok\n".into());
        }
        let mut response = answer(
            StatusCode::METHOD_NOT_ALLOWED,
            "method not allowed",
            "tinfirm-egress: /healthz takes GET or HEAD\n".into(),
        );
        response
            .headers_mut()
            .insert(header::ALLOW, HeaderValue::from_static("GET, HEAD"));
        return response;
    }
    answer(
        StatusCode::BAD_REQUEST,
        "not a proxy request",
        "tinfirm-egress: this is a proxy: send CONNECT host:port, or a request with an http:// URL\n"
            .into(),
    )
}

/// `CONNECT host:port`: decides, connects, answers `200 Connection established` and copies
/// bytes both ways until either side closes or nothing passes for the idle timeout.
async fn connect(
    state: Arc<State>,
    slot: Arc<OwnedSemaphorePermit>,
    client: SocketAddr,
    stop: watch::Receiver<()>,
    req: Request<Incoming>,
) -> Response<ProxyBody> {
    let Some(authority) = req.uri().authority().cloned() else {
        return bad_request("CONNECT needs host:port");
    };
    let Some(port) = authority.port_u16() else {
        return bad_request("CONNECT needs host:port");
    };
    if authority.as_str().contains('@') {
        return bad_request("a destination with a user name");
    }
    let opened = match target_and_open(&state, authority.host(), port).await {
        Ok(opened) => opened,
        Err(refusal) => {
            log_refusal(client, "CONNECT", authority.as_str(), &refusal);
            return refused(&refusal);
        }
    };
    log_allowed(client, "CONNECT", &opened);
    let idle = state.idle_timeout;
    tokio::spawn(async move {
        let _slot = slot;
        let upgraded = match hyper::upgrade::on(req).await {
            Ok(upgraded) => upgraded,
            Err(e) => {
                tracing::debug!(error = %e, "the tunnel was not upgraded");
                return;
            }
        };
        let mut client_side = TokioIo::new(upgraded);
        let activity = Activity::new();
        let mut upstream = Tracked::new(opened.stream, activity.clone());
        tokio::select! {
            result = tokio::io::copy_bidirectional(&mut client_side, &mut upstream) => match result {
                Ok((sent, received)) => tracing::debug!(destination = %opened.destination, sent, received, "tunnel closed"),
                Err(e) => tracing::debug!(destination = %opened.destination, error = %e, "tunnel ended with an error"),
            },
            () = activity.idle(idle) => {
                tracing::info!(destination = %opened.destination, idle_seconds = idle.as_secs(), "tunnel closed: idle");
            }
            () = stopped(stop) => {}
        }
    });
    let mut response = Response::new(empty());
    response
        .extensions_mut()
        .insert(hyper::ext::ReasonPhrase::from_static(
            b"Connection established",
        ));
    response
}

/// A plain `http://` request in absolute form: decides, connects to the checked address and
/// sends the request in origin form, with the target's `Host` and without hop-by-hop headers.
async fn forward(
    state: Arc<State>,
    client: SocketAddr,
    stop: watch::Receiver<()>,
    req: Request<Incoming>,
) -> Response<ProxyBody> {
    let uri = req.uri().clone();
    match uri.scheme_str() {
        Some("http") => {}
        Some("https") => {
            return answer(
                StatusCode::BAD_REQUEST,
                "https in absolute form",
                "tinfirm-egress: an https:// URL in absolute form: send CONNECT host:443 for https\n"
                    .into(),
            );
        }
        _ => return bad_request("not a proxy request"),
    }
    let Some(authority) = uri.authority() else {
        return bad_request("no host");
    };
    if authority.as_str().contains('@') {
        return bad_request("a destination with a user name");
    }
    let method = req.method().clone();
    let opened =
        match target_and_open(&state, authority.host(), authority.port_u16().unwrap_or(80)).await {
            Ok(opened) => opened,
            Err(refusal) => {
                log_refusal(client, method.as_str(), authority.as_str(), &refusal);
                return refused(&refusal);
            }
        };
    log_allowed(client, method.as_str(), &opened);
    let (mut parts, body) = req.into_parts();
    parts.uri = match uri
        .path_and_query()
        .map_or("/", hyper::http::uri::PathAndQuery::as_str)
        .parse()
    {
        Ok(origin_form) => origin_form,
        Err(_) => return bad_request("bad path"),
    };
    strip_hop_by_hop(&mut parts.headers);
    // The destination that was checked is the one the URL names, not the one a client's
    // `Host` header claims: another virtual host of the same server is not reachable.
    match HeaderValue::from_str(authority.as_str()) {
        Ok(host) => parts.headers.insert(header::HOST, host),
        Err(_) => return bad_request("no host"),
    };
    let destination = opened.destination.clone();
    // The decision was logged; a forwarded exchange that fails after it is logged too.
    let failed = |status: StatusCode, reason: String| {
        tracing::info!(
            %client,
            method = method.as_str(),
            destination = %destination,
            status = status.as_u16(),
            reason = %reason,
            "forwarded request failed"
        );
        let body = format!("tinfirm-egress: {destination}: {reason}\n");
        answer(status, &reason, body)
    };
    let activity = Activity::new();
    let io = TokioIo::new(Tracked::new(opened.stream, activity.clone()));
    let (mut sender, connection) = match hyper::client::conn::http1::handshake(io).await {
        Ok(pair) => pair,
        Err(e) => {
            return failed(
                StatusCode::BAD_GATEWAY,
                format!("the connection failed ({e})"),
            );
        }
    };
    let idle = state.idle_timeout;
    // Until the answer's head, the request waits for it below; then the connection lives while
    // bytes pass, and ends after the idle timeout. A request given up ends it at once.
    let (head_tx, head_rx) = oneshot::channel::<()>();
    let watch = activity.clone();
    tokio::spawn(async move {
        let idle_after_head = async {
            if head_rx.await.is_ok() {
                watch.idle(idle).await;
            }
        };
        tokio::select! {
            result = connection => {
                if let Err(e) = result {
                    tracing::debug!(error = %e, "a forwarded connection ended with an error");
                }
            }
            () = idle_after_head => {}
            () = stopped(stop) => {}
        }
    });
    let answered = tokio::select! {
        answered = sender.send_request(Request::from_parts(parts, body)) => answered,
        () = activity.idle(idle) => {
            return failed(StatusCode::GATEWAY_TIMEOUT, "no answer within the idle timeout".into());
        }
    };
    match answered {
        Ok(response) => {
            let _ = head_tx.send(());
            let (mut parts, body) = response.into_parts();
            strip_hop_by_hop(&mut parts.headers);
            parts.headers.remove(TINFIRM_EGRESS);
            Response::from_parts(
                parts,
                body.map_err(|e| Box::new(e) as BoxError).boxed_unsync(),
            )
        }
        Err(e) => failed(StatusCode::BAD_GATEWAY, format!("the answer failed ({e})")),
    }
}

/// A connection the gateway opened for an allowed destination.
pub(crate) struct Opened {
    pub stream: TcpStream,
    /// `host:port`, as the client asked.
    pub destination: String,
    /// What the connection went to: an address, or the name the SOCKS5 proxy resolved.
    pub address: String,
    /// `direct` or `socks5`.
    pub via: &'static str,
}

async fn target_and_open(state: &State, host: &str, port: u16) -> Result<Opened, Refusal> {
    let target = Target::parse(host, port)?;
    open(state, &target).await
}

/// Decides for `target` and opens the connection: directly, or through the SOCKS5 proxy.
pub(crate) async fn open(state: &State, target: &Target) -> Result<Opened, Refusal> {
    let timeout = state.connect_timeout;
    let route = state
        .rules
        .decide(target, state.upstream.is_some(), |name, port| {
            system_lookup(name, port, timeout)
        })
        .await?;
    let failed = |status: StatusCode, reason: String| Refusal::new(status, reason).at(target);
    let timed_out = || failed(StatusCode::GATEWAY_TIMEOUT, "connection timed out".into());
    let opened = |stream: TcpStream, address: String, via| Opened {
        stream,
        destination: target.label(),
        address,
        via,
    };
    match (route, &state.upstream) {
        (Route::Addresses(addresses), None) => {
            let mut last = None;
            for address in attempted(addresses) {
                match tokio::time::timeout(timeout, TcpStream::connect(address)).await {
                    Ok(Ok(stream)) => {
                        let _ = stream.set_nodelay(true);
                        return Ok(opened(stream, address.to_string(), "direct"));
                    }
                    Ok(Err(e)) if e.kind() == std::io::ErrorKind::ConnectionRefused => {
                        last = Some(failed(StatusCode::BAD_GATEWAY, "connection refused".into()));
                    }
                    Ok(Err(e)) => {
                        last = Some(failed(
                            StatusCode::BAD_GATEWAY,
                            format!("cannot connect ({e})"),
                        ));
                    }
                    Err(_) => last = Some(timed_out()),
                }
            }
            Err(last.unwrap_or_else(|| failed(StatusCode::BAD_GATEWAY, "no address".into())))
        }
        (Route::Addresses(addresses), Some(upstream)) => {
            let mut last = None;
            for address in attempted(addresses) {
                let through = socks5::connect(upstream, Destination::Address(address));
                match tokio::time::timeout(timeout, through).await {
                    Ok(Ok(stream)) => return Ok(opened(stream, address.to_string(), "socks5")),
                    Ok(Err(e)) => last = Some(failed(StatusCode::BAD_GATEWAY, e.to_string())),
                    Err(_) => last = Some(timed_out()),
                }
            }
            Err(last.unwrap_or_else(|| failed(StatusCode::BAD_GATEWAY, "no address".into())))
        }
        (Route::Name(name, port), Some(upstream)) => {
            let through = socks5::connect(upstream, Destination::Name(&name, port));
            match tokio::time::timeout(timeout, through).await {
                Ok(Ok(stream)) => Ok(opened(stream, name, "socks5")),
                Ok(Err(e)) => Err(failed(StatusCode::BAD_GATEWAY, e.to_string())),
                Err(_) => Err(timed_out()),
            }
        }
        (Route::Name(..), None) => {
            Err(failed(StatusCode::BAD_GATEWAY, "cannot be resolved".into()))
        }
    }
}

fn log_allowed(client: SocketAddr, method: &str, opened: &Opened) {
    tracing::info!(
        %client,
        method,
        destination = %opened.destination,
        outcome = "allowed",
        via = opened.via,
        address = %opened.address,
        "egress decision"
    );
}

fn log_refusal(client: SocketAddr, method: &str, destination: &str, refusal: &Refusal) {
    tracing::info!(
        %client,
        method,
        destination = refusal.destination.as_deref().unwrap_or(destination),
        outcome = refusal.outcome(),
        status = refusal.status.as_u16(),
        reason = %refusal.reason,
        "egress decision"
    );
}

fn empty() -> ProxyBody {
    Empty::<Bytes>::new()
        .map_err(|never| match never {})
        .boxed_unsync()
}

/// An answer of the gateway's own: a text, and the `Tinfirm-Egress` header with `reason`.
fn answer(status: StatusCode, reason: &str, text: String) -> Response<ProxyBody> {
    let mut response = Response::new(
        Full::new(Bytes::from(text))
            .map_err(|never| match never {})
            .boxed_unsync(),
    );
    *response.status_mut() = status;
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/plain; charset=utf-8"),
    );
    headers.insert(TINFIRM_EGRESS, header_value(reason));
    response
}

fn refused(refusal: &Refusal) -> Response<ProxyBody> {
    answer(refusal.status, &refusal.reason, refusal.body())
}

fn bad_request(reason: &str) -> Response<ProxyBody> {
    answer(
        StatusCode::BAD_REQUEST,
        reason,
        format!("tinfirm-egress: {reason}\n"),
    )
}

/// `reason` as a header value: visible ASCII and spaces, anything else as `?`.
fn header_value(reason: &str) -> HeaderValue {
    let visible: String = reason
        .chars()
        .map(|c| {
            if c.is_ascii_graphic() || c == ' ' {
                c
            } else {
                '?'
            }
        })
        .collect();
    HeaderValue::from_str(visible.trim()).unwrap_or_else(|_| HeaderValue::from_static("refused"))
}

/// Removes the headers that belong to one connection, not to the message: `Connection` and
/// the headers it names, `Keep-Alive`, `Proxy-Connection`, `Proxy-Authorization`,
/// `Proxy-Authenticate`, `TE`, `Trailer`, `Transfer-Encoding` (hyper frames the message again)
/// and `Upgrade`.
pub(crate) fn strip_hop_by_hop(headers: &mut HeaderMap) {
    let named: Vec<HeaderName> = headers
        .get_all(header::CONNECTION)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(','))
        .filter_map(|name| HeaderName::from_bytes(name.trim().as_bytes()).ok())
        .collect();
    for name in named {
        headers.remove(name);
    }
    for name in [
        header::CONNECTION,
        header::PROXY_AUTHENTICATE,
        header::PROXY_AUTHORIZATION,
        header::TE,
        header::TRAILER,
        header::TRANSFER_ENCODING,
        header::UPGRADE,
        HeaderName::from_static("keep-alive"),
        HeaderName::from_static("proxy-connection"),
    ] {
        headers.remove(name);
    }
}

/// When bytes last passed through a connection, for the idle timeout.
#[derive(Clone)]
struct Activity {
    start: Instant,
    /// Milliseconds from `start` to the last bytes.
    last: Arc<AtomicU64>,
}

impl Activity {
    fn new() -> Activity {
        Activity {
            start: Instant::now(),
            last: Arc::new(AtomicU64::new(0)),
        }
    }

    fn touch(&self) {
        let elapsed = u64::try_from(self.start.elapsed().as_millis()).unwrap_or(u64::MAX);
        self.last.store(elapsed, Ordering::Relaxed);
    }

    /// Ends once no bytes have passed for `timeout`.
    async fn idle(&self, timeout: Duration) {
        loop {
            let last = Duration::from_millis(self.last.load(Ordering::Relaxed));
            let deadline = self.start + last + timeout;
            if Instant::now() >= deadline {
                return;
            }
            tokio::time::sleep_until(deadline).await;
        }
    }
}

/// A stream that records its traffic in an [`Activity`]: a read that returns bytes, a write
/// that takes some.
struct Tracked<S> {
    inner: S,
    activity: Activity,
}

impl<S> Tracked<S> {
    fn new(inner: S, activity: Activity) -> Tracked<S> {
        Tracked { inner, activity }
    }
}

impl<S: AsyncRead + Unpin> AsyncRead for Tracked<S> {
    fn poll_read(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        let this = self.get_mut();
        let before = buf.filled().len();
        let poll = Pin::new(&mut this.inner).poll_read(cx, buf);
        if buf.filled().len() > before {
            this.activity.touch();
        }
        poll
    }
}

impl<S: AsyncWrite + Unpin> AsyncWrite for Tracked<S> {
    fn poll_write(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        let this = self.get_mut();
        let poll = Pin::new(&mut this.inner).poll_write(cx, buf);
        if matches!(poll, Poll::Ready(Ok(n)) if n > 0) {
            this.activity.touch();
        }
        poll
    }

    fn poll_write_vectored(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        bufs: &[std::io::IoSlice<'_>],
    ) -> Poll<std::io::Result<usize>> {
        let this = self.get_mut();
        let poll = Pin::new(&mut this.inner).poll_write_vectored(cx, bufs);
        if matches!(poll, Poll::Ready(Ok(n)) if n > 0) {
            this.activity.touch();
        }
        poll
    }

    fn is_write_vectored(&self) -> bool {
        self.inner.is_write_vectored()
    }

    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.get_mut().inner).poll_flush(cx)
    }

    fn poll_shutdown(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.get_mut().inner).poll_shutdown(cx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_first_addresses_of_a_destination_are_tried_in_order() {
        let addresses: Vec<SocketAddr> = (1..=6)
            .map(|n| SocketAddr::from(([10, 0, 0, n], 443)))
            .collect();
        let tried: Vec<SocketAddr> = attempted(addresses.clone()).collect();
        assert_eq!(tried, addresses[..MAX_CONNECT_ATTEMPTS]);
        let two = addresses[..2].to_vec();
        assert_eq!(attempted(two.clone()).collect::<Vec<_>>(), two);
    }

    #[test]
    fn hop_by_hop_headers_and_the_ones_connection_names_are_removed() {
        let mut headers = HeaderMap::new();
        for (name, value) in [
            ("connection", "keep-alive, x-secret-hop"),
            ("x-secret-hop", "1"),
            ("keep-alive", "timeout=5"),
            ("proxy-connection", "keep-alive"),
            ("proxy-authorization", "Basic eDp5"),
            ("proxy-authenticate", "Basic"),
            ("te", "trailers"),
            ("trailer", "x-t"),
            ("transfer-encoding", "chunked"),
            ("upgrade", "websocket"),
            ("accept", "application/json"),
            ("authorization", "Bearer end-to-end"),
        ] {
            headers.append(name, HeaderValue::from_static(value));
        }
        strip_hop_by_hop(&mut headers);
        let mut left: Vec<&str> = headers.keys().map(HeaderName::as_str).collect();
        left.sort_unstable();
        assert_eq!(left, vec!["accept", "authorization"]);
    }

    #[test]
    fn a_reason_becomes_a_valid_header_value() {
        assert_eq!(header_value("no entry allows it"), "no entry allows it");
        assert_eq!(header_value("bad\r\nInjected: 1"), "bad??Injected: 1");
        assert_eq!(header_value("café"), "caf?");
        assert_eq!(header_value(""), "");
    }

    #[tokio::test]
    async fn idle_ends_only_after_a_quiet_timeout() {
        let activity = Activity::new();
        let quiet = Duration::from_millis(300);
        let waiting = activity.clone();
        let idle = tokio::spawn(async move { waiting.idle(quiet).await });
        tokio::time::sleep(Duration::from_millis(200)).await;
        activity.touch();
        let touched = Instant::now();
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert!(!idle.is_finished(), "ended 200 ms after the last bytes");
        tokio::time::timeout(Duration::from_secs(5), idle)
            .await
            .expect("still waiting long after the last bytes")
            .unwrap();
        assert!(touched.elapsed() >= quiet, "ended before the quiet time");
    }
}
