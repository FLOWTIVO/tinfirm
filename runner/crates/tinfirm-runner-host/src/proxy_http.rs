//! What the runner host's HTTP proxies for a sandbox do alike ([`crate::model_proxy`],
//! [`crate::egress_proxy`], [`crate::git_proxy`]): they serve a listener's connections, answer
//! a request themselves, and connect to a destination whose addresses they check first.

use std::convert::Infallible;
use std::future::Future;
use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;

use http_body_util::{BodyExt, Full};
use hyper::body::{Bytes, Incoming};
use hyper::header::{self, HeaderValue};
use hyper::{Request, Response, StatusCode};
use hyper_util::rt::{TokioIo, TokioTimer};
use tokio::net::TcpStream;
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;

use crate::front::conn::Acceptor;
use crate::front::head::ProxyBody;

const HEADER_READ_TIMEOUT: Duration = Duration::from_secs(30);
const RESOLVE_TIMEOUT: Duration = Duration::from_secs(10);
/// For the TCP connection to a destination, and again for the TLS handshake on it.
pub(crate) const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);

/// What the listeners of the proxies differ in.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Listener {
    /// The proxy's name in the log.
    pub name: &'static str,
    /// Open connections at once; more wait until one closes.
    pub connections: usize,
    /// Whether an answer may turn its connection into a tunnel (`CONNECT`).
    pub tunnels: bool,
}

/// Serves HTTP/1.1 on the connections of `acceptor` until `shutdown`, each request answered by
/// `handle`.
pub(crate) async fn serve<H, F>(
    mut acceptor: Acceptor,
    shutdown: CancellationToken,
    listener: Listener,
    handle: H,
) where
    H: Fn(Request<Incoming>) -> F + Clone + Send + 'static,
    F: Future<Output = Response<ProxyBody>> + Send + 'static,
{
    let Listener {
        name,
        connections,
        tunnels,
    } = listener;
    let limit = Arc::new(Semaphore::new(connections));
    loop {
        let permit = tokio::select! {
            _ = shutdown.cancelled() => break,
            permit = limit.clone().acquire_owned() => match permit {
                Ok(permit) => permit,
                Err(_) => break,
            },
        };
        let stream = tokio::select! {
            _ = shutdown.cancelled() => break,
            accepted = acceptor.accept() => match accepted {
                None => break,
                Some(Ok(stream)) => stream,
                Some(Err(e)) => {
                    tracing::warn!(error = %e, "{name}: accept failed");
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    continue;
                }
            },
        };
        let handle = handle.clone();
        let shutdown = shutdown.clone();
        tokio::spawn(async move {
            let _permit = permit;
            let service = hyper::service::service_fn(move |req| {
                let answer = handle(req);
                async move { Ok::<_, Infallible>(answer.await) }
            });
            let mut builder = hyper::server::conn::http1::Builder::new();
            builder
                .timer(TokioTimer::new())
                .header_read_timeout(HEADER_READ_TIMEOUT);
            let connection = builder.serve_connection(TokioIo::new(stream), service);
            let served = async {
                if tunnels {
                    connection.with_upgrades().await
                } else {
                    connection.await
                }
            };
            tokio::select! {
                result = served => {
                    if let Err(e) = result {
                        tracing::debug!(error = %e, "{name}: connection ended with an error");
                    }
                }
                _ = shutdown.cancelled() => {}
            }
        });
    }
}

/// An answer that a proxy gives itself.
pub(crate) fn answer(
    status: StatusCode,
    content_type: &'static str,
    body: impl Into<Bytes>,
) -> Response<ProxyBody> {
    let body = Full::new(body.into())
        .map_err(|never| match never {})
        .boxed_unsync();
    let mut response = Response::new(body);
    *response.status_mut() = status;
    response
        .headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type));
    response
}

/// [`answer`] in plain text.
pub(crate) fn text_answer(status: StatusCode, message: impl Into<String>) -> Response<ProxyBody> {
    answer(status, "text/plain; charset=utf-8", message.into())
}

/// Whether an `E` is `error` or one of its causes: a limit that a request's body hit while it
/// was sent comes back as the cause of the failed request.
pub(crate) fn caused_by<E: std::error::Error + 'static>(
    error: &(dyn std::error::Error + 'static),
) -> bool {
    std::iter::successors(Some(error), |e| e.source()).any(|e| e.is::<E>())
}

/// Why there is no connection to a destination.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum NotConnected {
    /// Its name has no address: what went wrong.
    Unresolved(String),
    /// No allowed address answered; the last one's error.
    Unreachable(String),
    /// Every address it has is refused; why the last one is.
    Refused(&'static str),
}

/// Connects to `ip`, or else to the first address of `host` that `refusal` lets through and
/// that answers. Each address is checked right before the connection to it, on the address
/// that is then connected to: what a name resolves to is not asked for twice.
pub(crate) async fn connect_vetted(
    host: &str,
    ip: Option<IpAddr>,
    port: u16,
    refusal: impl Fn(SocketAddr) -> Option<&'static str>,
) -> Result<TcpStream, NotConnected> {
    let addrs: Vec<SocketAddr> = match ip {
        Some(ip) => vec![SocketAddr::new(ip, port)],
        None => {
            let lookup = tokio::net::lookup_host((host, port));
            match tokio::time::timeout(RESOLVE_TIMEOUT, lookup).await {
                Ok(Ok(addrs)) => addrs.collect(),
                Ok(Err(e)) => {
                    return Err(NotConnected::Unresolved(format!(
                        "cannot resolve {host}: {e}"
                    )));
                }
                Err(_) => {
                    return Err(NotConnected::Unresolved(format!(
                        "resolving {host} timed out"
                    )));
                }
            }
        }
    };
    let mut refused = None;
    let mut last_error = None;
    for addr in addrs {
        if let Some(why) = refusal(addr) {
            refused = Some(why);
            continue;
        }
        match tokio::time::timeout(CONNECT_TIMEOUT, TcpStream::connect(addr)).await {
            Ok(Ok(stream)) => {
                let _ = stream.set_nodelay(true);
                return Ok(stream);
            }
            Ok(Err(e)) => last_error = Some(e.to_string()),
            Err(_) => last_error = Some("timed out".to_string()),
        }
    }
    Err(match (last_error, refused) {
        (Some(error), _) => NotConnected::Unreachable(error),
        (None, Some(why)) => NotConnected::Refused(why),
        (None, None) => NotConnected::Unresolved(format!("{host} has no address")),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Debug, thiserror::Error)]
    #[error("the body is too large")]
    struct TooLarge;

    #[derive(Debug, thiserror::Error)]
    #[error("the request failed")]
    struct Failed(#[source] TooLarge);

    #[test]
    fn a_cause_is_found_at_any_depth() {
        assert!(caused_by::<TooLarge>(&TooLarge));
        assert!(caused_by::<TooLarge>(&Failed(TooLarge)));
        assert!(caused_by::<Failed>(&Failed(TooLarge)));
        assert!(!caused_by::<std::io::Error>(&Failed(TooLarge)));
    }

    #[tokio::test]
    async fn a_refused_address_is_not_connected_to() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let connect = |refuse: bool| {
            connect_vetted("fake.test", Some(addr.ip()), addr.port(), move |asked| {
                assert_eq!(asked, addr);
                refuse.then_some("loopback")
            })
        };
        assert_eq!(
            connect(true).await.unwrap_err(),
            NotConnected::Refused("loopback")
        );
        assert_eq!(connect(false).await.unwrap().peer_addr().unwrap(), addr);
        // The one that was let through is the first that the listener sees.
        assert_eq!(listener.accept().await.unwrap().1.ip(), addr.ip());
        let none = tokio::time::timeout(Duration::from_millis(50), listener.accept()).await;
        assert!(none.is_err(), "the refused address was connected to");
        drop(listener);
        assert!(matches!(
            connect(false).await.unwrap_err(),
            NotConnected::Unreachable(_)
        ));
    }
}
