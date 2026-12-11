//! A SOCKS5 client (RFC 1928), for a VPN client in userspace mode: NetBird's netstack mode and
//! Tailscale's `--tun=userspace-networking` reach the VPN only through a SOCKS5 proxy of their
//! own, as no interface of the network namespace does. No authentication: the proxy listens
//! on the gateway's loopback, which only the gateway's own containers share.
//!
//! The gateway asks for a checked IP address (address types 1 and 4) or, for a name that did
//! not resolve here and that a name or suffix entry allows, for the name (address type 3),
//! which the VPN client resolves itself.

use std::fmt;
use std::net::{IpAddr, SocketAddr};

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

/// Where the upstream SOCKS5 proxy listens: `HOST:PORT`, IPv6 in brackets.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Upstream {
    host: String,
    port: u16,
}

impl Upstream {
    /// Parses `HOST:PORT` (`127.0.0.1:1080`, `[::1]:1055`, `tailscale:1055`).
    pub fn parse(text: &str) -> Result<Upstream, String> {
        let text = text.trim();
        let (host, port) = text
            .rsplit_once(':')
            .ok_or_else(|| format!("`{text}` is not HOST:PORT"))?;
        let port = match port.parse::<u16>() {
            Ok(port) if port != 0 => port,
            _ => return Err(format!("`{port}` is not a port (1 to 65535)")),
        };
        let host = match host.strip_prefix('[') {
            Some(inner) => inner
                .strip_suffix(']')
                .filter(|inner| inner.parse::<std::net::Ipv6Addr>().is_ok())
                .ok_or_else(|| format!("`{host}` is not an IPv6 address in brackets"))?,
            None if host.contains(':') => {
                return Err(format!("`{text}`: an IPv6 address is written in brackets"));
            }
            None => host,
        };
        if host.is_empty() || host.contains(['/', '@', ' ']) {
            return Err(format!("`{text}` is not HOST:PORT"));
        }
        Ok(Upstream {
            host: host.to_string(),
            port,
        })
    }
}

impl fmt::Display for Upstream {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.host.contains(':') {
            write!(f, "[{}]:{}", self.host, self.port)
        } else {
            write!(f, "{}:{}", self.host, self.port)
        }
    }
}

/// What the gateway asks the proxy to connect to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Destination<'a> {
    Address(SocketAddr),
    Name(&'a str, u16),
}

/// Why the proxy did not connect.
#[derive(Debug)]
pub(crate) enum Error {
    /// The proxy cannot be reached.
    Unreachable(std::io::Error),
    /// The proxy broke the exchange, or speaks something else.
    Protocol(String),
    /// The proxy answered with a failure (RFC 1928, 6).
    Reply(u8),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::Unreachable(e) => write!(f, "the SOCKS5 proxy cannot be reached ({e})"),
            Error::Protocol(why) => write!(f, "the SOCKS5 proxy: {why}"),
            Error::Reply(code) => {
                let what = match code {
                    1 => "general failure",
                    2 => "not allowed by its rules",
                    3 => "network unreachable",
                    4 => "host unreachable",
                    5 => "connection refused",
                    6 => "TTL expired",
                    7 => "command not supported",
                    8 => "address type not supported",
                    _ => "unknown failure",
                };
                write!(f, "the SOCKS5 proxy answered: {what}")
            }
        }
    }
}

/// Opens a connection to `destination` through the proxy at `upstream`. The caller bounds the
/// time it takes.
pub(crate) async fn connect(
    upstream: &Upstream,
    destination: Destination<'_>,
) -> Result<TcpStream, Error> {
    let mut stream = TcpStream::connect((upstream.host.as_str(), upstream.port))
        .await
        .map_err(Error::Unreachable)?;
    let _ = stream.set_nodelay(true);
    let io = |e: std::io::Error| Error::Protocol(e.to_string());
    // The greeting: version 5, one method, "no authentication".
    stream.write_all(&[5, 1, 0]).await.map_err(io)?;
    let mut choice = [0u8; 2];
    stream.read_exact(&mut choice).await.map_err(io)?;
    match choice {
        [5, 0] => {}
        [5, 0xff] => return Err(Error::Protocol("it wants authentication".into())),
        _ => return Err(Error::Protocol("it does not speak SOCKS5".into())),
    }
    stream.write_all(&request(destination)?).await.map_err(io)?;
    let mut head = [0u8; 4];
    stream.read_exact(&mut head).await.map_err(io)?;
    if head[0] != 5 {
        return Err(Error::Protocol("it does not speak SOCKS5".into()));
    }
    if head[1] != 0 {
        return Err(Error::Reply(head[1]));
    }
    // The address the proxy bound, which the gateway does not use, and its port.
    let skip = match head[3] {
        1 => 4,
        4 => 16,
        3 => {
            let mut len = [0u8; 1];
            stream.read_exact(&mut len).await.map_err(io)?;
            usize::from(len[0])
        }
        other => return Err(Error::Protocol(format!("an unknown address type {other}"))),
    };
    let mut bound = vec![0u8; skip + 2];
    stream.read_exact(&mut bound).await.map_err(io)?;
    Ok(stream)
}

/// The CONNECT request for `destination`.
fn request(destination: Destination<'_>) -> Result<Vec<u8>, Error> {
    let mut out = vec![5, 1, 0];
    let port = match destination {
        Destination::Address(address) => {
            match address.ip().to_canonical() {
                IpAddr::V4(v4) => {
                    out.push(1);
                    out.extend_from_slice(&v4.octets());
                }
                IpAddr::V6(v6) => {
                    out.push(4);
                    out.extend_from_slice(&v6.octets());
                }
            }
            address.port()
        }
        Destination::Name(name, port) => {
            let len = u8::try_from(name.len())
                .map_err(|_| Error::Protocol("a name longer than 255 bytes".into()))?;
            out.push(3);
            out.push(len);
            out.extend_from_slice(name.as_bytes());
            port
        }
    };
    out.extend_from_slice(&port.to_be_bytes());
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upstreams_parse() {
        for (text, printed) in [
            ("127.0.0.1:1080", "127.0.0.1:1080"),
            ("[::1]:1055", "[::1]:1055"),
            ("tailscale:1055", "tailscale:1055"),
        ] {
            assert_eq!(Upstream::parse(text).unwrap().to_string(), printed);
        }
        for bad in [
            "127.0.0.1",
            "127.0.0.1:0",
            ":1080",
            "::1:1080",
            "[::1:1080",
            "[x]:1",
            "socks5://h:1",
        ] {
            assert!(Upstream::parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn requests_carry_an_address_or_a_name() {
        assert_eq!(
            request(Destination::Address("10.1.2.3:443".parse().unwrap())).unwrap(),
            vec![5, 1, 0, 1, 10, 1, 2, 3, 1, 187]
        );
        let v6 = request(Destination::Address("[fd00::1]:8443".parse().unwrap())).unwrap();
        assert_eq!(&v6[..4], &[5, 1, 0, 4]);
        assert_eq!(
            &v6[4..20],
            &"fd00::1".parse::<std::net::Ipv6Addr>().unwrap().octets()
        );
        assert_eq!(&v6[20..], &[0x20, 0xfb]);
        assert_eq!(
            request(Destination::Name("crm.ts.net", 443)).unwrap(),
            [&[5, 1, 0, 3, 10][..], b"crm.ts.net", &[1, 187]].concat()
        );
        assert!(request(Destination::Name(&"a".repeat(256), 443)).is_err());
    }
}
