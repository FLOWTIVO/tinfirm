//! `tinfirm-egress check`: asks a gateway's `/healthz`, so that a scratch image's
//! `HEALTHCHECK` or a Kubernetes exec probe needs no curl. Plain HTTP/1.1, no TLS.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::time::Duration;

use http_body_util::Empty;
use hyper::body::Bytes;
use hyper::{Request, StatusCode, Uri, header};
use hyper_util::rt::TokioIo;
use tokio::net::TcpStream;

/// How long `check` waits for the whole exchange.
pub const CHECK_TIMEOUT: Duration = Duration::from_secs(3);

/// The health URL of a gateway that listens on `listen`: its own address, or loopback when it
/// listens on every address.
pub fn health_url(listen: SocketAddr) -> String {
    let ip = match listen.ip() {
        IpAddr::V4(ip) if ip.is_unspecified() => IpAddr::V4(Ipv4Addr::LOCALHOST),
        IpAddr::V6(ip) if ip.is_unspecified() => IpAddr::V6(Ipv6Addr::LOCALHOST),
        ip => ip,
    };
    format!("http://{}/healthz", SocketAddr::new(ip, listen.port()))
}

/// Asks `url` with `GET` and succeeds when it answers `200` within `timeout`. The error says
/// what went wrong.
pub async fn check(url: &str, timeout: Duration) -> Result<(), String> {
    match tokio::time::timeout(timeout, ask(url)).await {
        Ok(result) => result,
        Err(_) => Err(format!(
            "{url} did not answer within {} s",
            timeout.as_secs_f32()
        )),
    }
}

async fn ask(url: &str) -> Result<(), String> {
    let uri: Uri = url
        .parse()
        .map_err(|e| format!("`{url}` is not a URL ({e})"))?;
    if uri.scheme_str() != Some("http") {
        return Err(format!("`{url}` is not an http:// URL"));
    }
    let authority = uri
        .authority()
        .ok_or_else(|| format!("`{url}` has no host"))?;
    let host = authority
        .host()
        .trim_start_matches('[')
        .trim_end_matches(']');
    let port = authority.port_u16().unwrap_or(80);
    let stream = TcpStream::connect((host, port))
        .await
        .map_err(|e| format!("cannot connect to {authority} ({e})"))?;
    let (mut sender, connection) = hyper::client::conn::http1::handshake(TokioIo::new(stream))
        .await
        .map_err(|e| format!("{authority}: {e}"))?;
    tokio::spawn(connection);
    let path = uri.path_and_query().map_or("/", |p| p.as_str());
    let request = Request::get(path)
        .header(header::HOST, authority.as_str())
        .body(Empty::<Bytes>::new())
        .map_err(|e| e.to_string())?;
    let response = sender
        .send_request(request)
        .await
        .map_err(|e| format!("{url}: {e}"))?;
    match response.status() {
        StatusCode::OK => Ok(()),
        status => Err(format!("{url} answered {status}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_health_url_follows_the_listen_address() {
        assert_eq!(
            health_url("0.0.0.0:3128".parse().unwrap()),
            "http://127.0.0.1:3128/healthz"
        );
        assert_eq!(
            health_url("[::]:8080".parse().unwrap()),
            "http://[::1]:8080/healthz"
        );
        assert_eq!(
            health_url("10.0.0.5:3128".parse().unwrap()),
            "http://10.0.0.5:3128/healthz"
        );
    }

    #[tokio::test]
    async fn a_url_that_is_not_plain_http_fails() {
        for url in ["https://127.0.0.1:3128/healthz", "not a url", "/healthz"] {
            assert!(check(url, CHECK_TIMEOUT).await.is_err(), "{url}");
        }
    }
}
