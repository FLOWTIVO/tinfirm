//! The gateway end to end, in this process: a client speaks HTTP to it, and stub servers on
//! loopback stand for the network's MCP servers and for a VPN client's SOCKS5 proxy.
//!
//! The gateway runs with the tests' guard, which lets it reach loopback, where the stubs
//! listen. It listens on 127.0.0.2 and the stubs on 127.0.0.1, so that its own listen address,
//! which it never connects to, is not theirs (loopback aliases are Linux's).

use std::net::SocketAddr;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tinfirm_egress::{Config, Entry, Guard, Upstream, health, serve};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;
use tokio::task::JoinHandle;

/// A gateway serving in this process; dropping it stops it.
struct Gateway {
    addr: SocketAddr,
    _stop: oneshot::Sender<()>,
    task: JoinHandle<anyhow::Result<()>>,
}

async fn start(config: Config) -> Gateway {
    let listener = TcpListener::bind("127.0.0.2:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let (stop, stopped) = oneshot::channel::<()>();
    let task = tokio::spawn(serve(listener, config, async {
        let _ = stopped.await;
    }));
    Gateway {
        addr,
        _stop: stop,
        task,
    }
}

/// The settings of a test: these entries, the tests' guard, short timeouts.
fn config(allow: &[String]) -> Config {
    let mut config = Config::new(allow.iter().map(|e| Entry::parse(e).unwrap()).collect());
    config.guard = Guard::permitting_loopback_for_tests();
    config.connect_timeout = Duration::from_secs(2);
    config.idle_timeout = Duration::from_secs(20);
    config
}

/// Echoes what it reads; counts the connections it accepted.
async fn echo_server() -> (SocketAddr, Arc<AtomicUsize>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let accepted = Arc::new(AtomicUsize::new(0));
    let count = accepted.clone();
    tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            count.fetch_add(1, Ordering::SeqCst);
            tokio::spawn(echo(stream));
        }
    });
    (addr, accepted)
}

async fn echo(mut stream: TcpStream) {
    let mut buf = [0u8; 4096];
    while let Ok(n) = stream.read(&mut buf).await {
        if n == 0 || stream.write_all(&buf[..n]).await.is_err() {
            break;
        }
    }
}

/// An HTTP server that records each request (head and body) and answers `response`.
async fn http_stub(response: &'static str) -> (SocketAddr, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let seen = Arc::new(Mutex::new(Vec::new()));
    let record = seen.clone();
    tokio::spawn(async move {
        while let Ok((mut stream, _)) = listener.accept().await {
            let record = record.clone();
            tokio::spawn(async move {
                let (head, body) = read_message(&mut stream).await;
                record.lock().unwrap().push(format!("{head}{body}"));
                let _ = stream.write_all(response.as_bytes()).await;
                let _ = stream.shutdown().await;
            });
        }
    });
    (addr, seen)
}

/// Reads a message's head and its body of `Content-Length` bytes, or of chunks.
async fn read_message(stream: &mut TcpStream) -> (String, String) {
    let head = read_head(stream).await;
    let body = if let Some(length) = header(&head, "content-length") {
        let mut body = vec![0u8; length.parse().unwrap()];
        stream.read_exact(&mut body).await.unwrap();
        String::from_utf8(body).unwrap()
    } else if header(&head, "transfer-encoding").is_some_and(|t| t.contains("chunked")) {
        let mut raw = Vec::new();
        let mut byte = [0u8; 1];
        while !raw.ends_with(b"0\r\n\r\n") {
            stream.read_exact(&mut byte).await.unwrap();
            raw.push(byte[0]);
        }
        String::from_utf8(raw).unwrap()
    } else {
        String::new()
    };
    (head, body)
}

/// Reads a head: everything up to and including the blank line.
async fn read_head(stream: &mut TcpStream) -> String {
    let mut head = Vec::new();
    let mut byte = [0u8; 1];
    while !head.ends_with(b"\r\n\r\n") {
        stream.read_exact(&mut byte).await.unwrap();
        head.push(byte[0]);
    }
    String::from_utf8(head).unwrap()
}

/// The value of a header in a head, by its name in lowercase.
fn header(head: &str, name: &str) -> Option<String> {
    head.lines().find_map(|line| {
        let (key, value) = line.split_once(':')?;
        key.trim()
            .eq_ignore_ascii_case(name)
            .then(|| value.trim().to_string())
    })
}

/// Sends `request` to the gateway and reads the answer's head and body.
async fn ask(gateway: &Gateway, request: &str) -> (String, String) {
    let mut stream = TcpStream::connect(gateway.addr).await.unwrap();
    stream.write_all(request.as_bytes()).await.unwrap();
    read_message(&mut stream).await
}

/// Sends `CONNECT authority` and reads the answer's head, leaving the stream for the tunnel.
async fn connect(gateway: &Gateway, authority: &str) -> (TcpStream, String) {
    let mut stream = TcpStream::connect(gateway.addr).await.unwrap();
    stream
        .write_all(format!("CONNECT {authority} HTTP/1.1\r\nHost: {authority}\r\n\r\n").as_bytes())
        .await
        .unwrap();
    let head = read_head(&mut stream).await;
    (stream, head)
}

#[tokio::test]
async fn a_connect_to_an_allowed_destination_tunnels_bytes() {
    let (echo, accepted) = echo_server().await;
    let gateway = start(config(&[format!("127.0.0.1:{}", echo.port())])).await;
    let (mut stream, head) = connect(&gateway, &echo.to_string()).await;
    assert!(
        head.starts_with("HTTP/1.1 200 Connection established\r\n"),
        "{head}"
    );
    assert_eq!(header(&head, "tinfirm-egress"), None, "{head}");
    assert_eq!(header(&head, "content-length"), None, "{head}");
    for message in [
        &b"hello through the gateway"[..],
        &[0u8, 255, 13, 10, 0][..],
    ] {
        stream.write_all(message).await.unwrap();
        let mut back = vec![0u8; message.len()];
        stream.read_exact(&mut back).await.unwrap();
        assert_eq!(back, message);
    }
    assert_eq!(accepted.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn a_refused_connect_gets_403_with_the_header_and_reaches_nothing() {
    let (echo, accepted) = echo_server().await;
    let gateway = start(config(&[
        "10.0.0.0/8:443".into(),
        "*.corp.example:443".into(),
    ]))
    .await;
    for (authority, reason) in [
        (echo.to_string(), "no entry allows it".to_string()),
        ("10.1.2.3:0".into(), "port 0 is never allowed".into()),
        ("10.1.2.3:80".into(), "no entry allows it".into()),
        ("crm.corp.example:80".into(), "no entry allows it".into()),
        ("evil.example:22".into(), "no entry allows it".into()),
    ] {
        let mut stream = TcpStream::connect(gateway.addr).await.unwrap();
        stream
            .write_all(
                format!("CONNECT {authority} HTTP/1.1\r\nHost: {authority}\r\n\r\n").as_bytes(),
            )
            .await
            .unwrap();
        let (head, body) = read_message(&mut stream).await;
        assert!(head.starts_with("HTTP/1.1 403 "), "{authority}: {head}");
        assert_eq!(
            header(&head, "tinfirm-egress").as_deref(),
            Some(reason.as_str()),
            "{head}"
        );
        assert_eq!(
            body,
            format!("tinfirm-egress: {authority} is not allowed on this network ({reason})\n")
        );
    }
    assert_eq!(accepted.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn the_guard_refuses_what_a_range_holds() {
    let (echo, accepted) = echo_server().await;
    // The strict guard: loopback is refused, though a range holds it.
    let mut strict = config(&["127.0.0.0/8".into(), "0.0.0.0/0".into()]);
    strict.guard = Guard::strict();
    let gateway = start(strict).await;
    let (_stream, head) = connect(&gateway, &echo.to_string()).await;
    assert!(head.starts_with("HTTP/1.1 403 "), "{head}");
    assert_eq!(
        header(&head, "tinfirm-egress").as_deref(),
        Some("127.0.0.1 is a loopback address")
    );
    for (authority, says) in [
        ("169.254.169.254:80", "is a link-local address"),
        ("168.63.129.16:80", "is a cloud host endpoint"),
        ("[::ffff:127.0.0.1]:80", "is a loopback address"),
        ("[64:ff9b::a9fe:a9fe]:80", "is a link-local address"),
    ] {
        let (_stream, head) = connect(&gateway, authority).await;
        assert!(head.starts_with("HTTP/1.1 403 "), "{authority}: {head}");
        let reason = header(&head, "tinfirm-egress").unwrap();
        assert!(reason.contains(says), "{authority}: {reason}");
    }
    // The tests' guard, with --deny and the gateway's own listen address.
    let mut denied = config(&["127.0.0.0/8".into()]);
    denied.deny = vec![tinfirm_egress::Cidr::parse("127.0.0.1/32").unwrap()];
    let gateway = start(denied).await;
    let (_stream, head) = connect(&gateway, &echo.to_string()).await;
    assert_eq!(
        header(&head, "tinfirm-egress").as_deref(),
        Some("127.0.0.1 is an address of --deny")
    );
    let (_stream, head) = connect(&gateway, &gateway.addr.to_string()).await;
    assert_eq!(
        header(&head, "tinfirm-egress").as_deref(),
        Some("127.0.0.2 is the gateway's own address")
    );
    assert_eq!(accepted.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn a_plain_http_request_is_forwarded_in_origin_form_without_hop_by_hop_headers() {
    let (upstream, seen) = http_stub(
        "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nTinfirm-Egress: spoofed by the server\r\nX-Up: 1\r\ntinfirm-egress: and again\r\nKeep-Alive: timeout=5\r\nConnection: close, X-Up-Hop\r\nX-Up-Hop: 1\r\n\r\nok",
    )
    .await;
    let gateway = start(config(&[format!("127.0.0.1:{}", upstream.port())])).await;
    let (head, body) = ask(
        &gateway,
        &format!(
            "POST http://{upstream}/mcp?session=1 HTTP/1.1\r\n\
             Host: attacker.example\r\n\
             Proxy-Authorization: Basic eDp5\r\n\
             Proxy-Connection: keep-alive\r\n\
             Connection: X-Hop\r\n\
             X-Hop: 1\r\n\
             Keep-Alive: timeout=5\r\n\
             TE: trailers\r\n\
             Authorization: Bearer end-to-end\r\n\
             Content-Type: application/json\r\n\
             Content-Length: 12\r\n\r\n\
             {{\"id\":\"one\"}}"
        ),
    )
    .await;
    assert!(head.starts_with("HTTP/1.1 200 OK\r\n"), "{head}");
    assert_eq!(body, "ok");
    assert_eq!(header(&head, "x-up").as_deref(), Some("1"));
    // The server's own Tinfirm-Egress header never reaches the client: only the gateway's does.
    assert_eq!(header(&head, "tinfirm-egress"), None, "{head}");
    assert_eq!(header(&head, "x-up-hop"), None, "{head}");
    assert_eq!(header(&head, "keep-alive"), None, "{head}");
    let request = seen.lock().unwrap().join("\n");
    let lower = request.to_ascii_lowercase();
    assert!(
        request.starts_with("POST /mcp?session=1 HTTP/1.1\r\n"),
        "{request}"
    );
    assert_eq!(
        header(&request, "host"),
        Some(upstream.to_string()),
        "{request}"
    );
    assert_eq!(
        header(&request, "authorization").as_deref(),
        Some("Bearer end-to-end")
    );
    assert!(request.ends_with("{\"id\":\"one\"}"), "{request}");
    for gone in ["proxy-", "x-hop", "keep-alive", "te:", "attacker.example"] {
        assert!(!lower.contains(gone), "{gone}: {request}");
    }
}

#[tokio::test]
async fn a_chunked_body_and_a_chunked_answer_pass_through() {
    let (upstream, seen) = http_stub(
        "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n3\r\nabc\r\n0\r\n\r\n",
    )
    .await;
    let gateway = start(config(&[format!("127.0.0.1:{}", upstream.port())])).await;
    let (head, body) = ask(
        &gateway,
        &format!(
            "POST http://{upstream}/ HTTP/1.1\r\nHost: {upstream}\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n0\r\n\r\n"
        ),
    )
    .await;
    assert!(head.starts_with("HTTP/1.1 200 OK\r\n"), "{head}");
    assert!(body.contains("abc"), "{body}");
    let request = seen.lock().unwrap().join("\n");
    assert!(request.contains("hello"), "{request}");
}

#[tokio::test]
async fn plain_requests_the_gateway_refuses_carry_the_header() {
    let (upstream, seen) = http_stub("HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n").await;
    let gateway = start(config(&[format!("127.0.0.1:{}", upstream.port())])).await;
    for (request, status, reason) in [
        (
            "GET http://10.9.9.9/ HTTP/1.1\r\nHost: 10.9.9.9\r\n\r\n".to_string(),
            "403",
            "no entry allows it",
        ),
        (
            format!("GET https://{upstream}/ HTTP/1.1\r\nHost: {upstream}\r\n\r\n"),
            "400",
            "https in absolute form",
        ),
        (
            format!("GET http://user@{upstream}/ HTTP/1.1\r\nHost: {upstream}\r\n\r\n"),
            "400",
            "a destination with a user name",
        ),
        (
            "GET /mcp HTTP/1.1\r\nHost: crm.corp.example\r\n\r\n".to_string(),
            "400",
            "not a proxy request",
        ),
        (
            "CONNECT crm.corp.example HTTP/1.1\r\nHost: crm.corp.example\r\n\r\n".to_string(),
            "400",
            "CONNECT needs host:port",
        ),
        (
            "POST /healthz HTTP/1.1\r\nHost: x\r\nContent-Length: 0\r\n\r\n".to_string(),
            "405",
            "method not allowed",
        ),
    ] {
        let (head, body) = ask(&gateway, &request).await;
        assert!(
            head.starts_with(&format!("HTTP/1.1 {status} ")),
            "{request}: {head}"
        );
        assert_eq!(
            header(&head, "tinfirm-egress").as_deref(),
            Some(reason),
            "{head}"
        );
        assert!(body.starts_with("tinfirm-egress: "), "{body}");
    }
    assert!(seen.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_destination_that_refuses_is_a_bad_gateway() {
    // A port that nothing listens on: bind one, and close it.
    let closed = TcpListener::bind("127.0.0.1:0")
        .await
        .unwrap()
        .local_addr()
        .unwrap();
    let gateway = start(config(&["127.0.0.1".into(), "nothing.invalid".into()])).await;
    let (head, body) = ask(
        &gateway,
        &format!("CONNECT {closed} HTTP/1.1\r\nHost: {closed}\r\n\r\n"),
    )
    .await;
    assert!(head.starts_with("HTTP/1.1 502 "), "{head}");
    assert_eq!(
        header(&head, "tinfirm-egress").as_deref(),
        Some("connection refused")
    );
    assert_eq!(
        body,
        format!("tinfirm-egress: {closed}: connection refused\n")
    );
    // A name that does not resolve.
    let (head, _) = ask(
        &gateway,
        "CONNECT nothing.invalid:443 HTTP/1.1\r\nHost: nothing.invalid:443\r\n\r\n",
    )
    .await;
    assert!(head.starts_with("HTTP/1.1 502 "), "{head}");
    assert_eq!(
        header(&head, "tinfirm-egress").as_deref(),
        Some("cannot be resolved")
    );
}

#[tokio::test]
async fn healthz_answers_ok() {
    let gateway = start(config(&["10.0.0.0/8".into()])).await;
    let (head, body) = ask(&gateway, "GET /healthz HTTP/1.1\r\nHost: x\r\n\r\n").await;
    assert!(head.starts_with("HTTP/1.1 200 OK\r\n"), "{head}");
    assert_eq!(header(&head, "tinfirm-egress").as_deref(), Some("ok"));
    assert_eq!(
        header(&head, "content-type").as_deref(),
        Some("text/plain; charset=utf-8")
    );
    assert_eq!(body, "ok\n");
}

#[tokio::test]
async fn the_check_subcommand_asks_healthz() {
    let gateway = start(config(&["10.0.0.0/8".into()])).await;
    let url = format!("http://{}/healthz", gateway.addr);
    health::check(&url, Duration::from_secs(3)).await.unwrap();
    // The URL that `check` derives from a specific listen address is the same.
    assert_eq!(health::health_url(gateway.addr), url);
    // Another answer than 200 fails.
    let (other, _) =
        http_stub("HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\n\r\n").await;
    let err = health::check(&format!("http://{other}/healthz"), Duration::from_secs(3))
        .await
        .unwrap_err();
    assert!(err.contains("503"), "{err}");
    // A stopped gateway fails.
    let Gateway {
        addr,
        _stop: stop,
        task,
    } = gateway;
    drop(stop);
    task.await.unwrap().unwrap();
    let err = health::check(&format!("http://{addr}/healthz"), Duration::from_secs(3))
        .await
        .unwrap_err();
    assert!(err.contains("cannot connect"), "{err}");
}

#[tokio::test]
async fn a_quiet_tunnel_is_closed_after_the_idle_timeout() {
    let (echo, _) = echo_server().await;
    let mut settings = config(&[format!("127.0.0.1:{}", echo.port())]);
    settings.idle_timeout = Duration::from_secs(1);
    let gateway = start(settings).await;
    let (mut stream, head) = connect(&gateway, &echo.to_string()).await;
    assert!(head.starts_with("HTTP/1.1 200 "), "{head}");
    // Bytes keep it open past the timeout...
    for _ in 0..3 {
        tokio::time::sleep(Duration::from_millis(500)).await;
        stream.write_all(b"ping").await.unwrap();
        let mut back = [0u8; 4];
        stream.read_exact(&mut back).await.unwrap();
    }
    // ...and silence closes it.
    let started = tokio::time::Instant::now();
    let mut buf = [0u8; 1];
    let read = tokio::time::timeout(Duration::from_secs(5), stream.read(&mut buf))
        .await
        .expect("the quiet tunnel stays open");
    assert!(matches!(read, Ok(0) | Err(_)), "{read:?}");
    assert!(
        started.elapsed() >= Duration::from_millis(900),
        "{:?}",
        started.elapsed()
    );
}

#[tokio::test]
async fn further_clients_wait_for_a_free_connection_slot() {
    let (echo, _) = echo_server().await;
    let mut settings = config(&[format!("127.0.0.1:{}", echo.port())]);
    settings.max_connections = 1;
    let gateway = start(settings).await;
    let (first, head) = connect(&gateway, &echo.to_string()).await;
    assert!(head.starts_with("HTTP/1.1 200 "), "{head}");
    // The second client is queued, unanswered, while the tunnel holds the only slot.
    let mut second = TcpStream::connect(gateway.addr).await.unwrap();
    second
        .write_all(b"GET /healthz HTTP/1.1\r\nHost: x\r\n\r\n")
        .await
        .unwrap();
    let mut buf = [0u8; 1];
    assert!(
        tokio::time::timeout(Duration::from_millis(500), second.read(&mut buf))
            .await
            .is_err(),
        "answered while every slot was in use"
    );
    // The tunnel ends, and the second client is served.
    drop(first);
    let head = tokio::time::timeout(Duration::from_secs(5), read_head(&mut second))
        .await
        .expect("still waiting after the tunnel ended");
    assert!(head.starts_with("HTTP/1.1 200 "), "{head}");
}

// ----- an upstream SOCKS5 proxy ------------------------------------------------------------

/// A SOCKS5 proxy that records each CONNECT request and then echoes, as if the destination
/// did. A request for port 444 gets "connection refused"; one for port 445 no answer at all.
struct SocksStub {
    addr: SocketAddr,
    requests: Arc<Mutex<Vec<Vec<u8>>>>,
    accepted: Arc<AtomicUsize>,
}

async fn socks_stub() -> SocksStub {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let requests = Arc::new(Mutex::new(Vec::new()));
    let accepted = Arc::new(AtomicUsize::new(0));
    let (record, count) = (requests.clone(), accepted.clone());
    tokio::spawn(async move {
        while let Ok((mut stream, _)) = listener.accept().await {
            count.fetch_add(1, Ordering::SeqCst);
            let record = record.clone();
            tokio::spawn(async move {
                let mut greeting = [0u8; 3];
                stream.read_exact(&mut greeting).await.unwrap();
                assert_eq!(greeting, [5, 1, 0], "the greeting offers no authentication");
                stream.write_all(&[5, 0]).await.unwrap();
                let mut request = vec![0u8; 4];
                stream.read_exact(&mut request).await.unwrap();
                let length = match request[3] {
                    1 => 4,
                    4 => 16,
                    3 => {
                        let mut len = [0u8; 1];
                        stream.read_exact(&mut len).await.unwrap();
                        request.push(len[0]);
                        usize::from(len[0])
                    }
                    other => panic!("address type {other}"),
                };
                let mut rest = vec![0u8; length + 2];
                stream.read_exact(&mut rest).await.unwrap();
                request.extend_from_slice(&rest);
                let port = u16::from_be_bytes([rest[length], rest[length + 1]]);
                record.lock().unwrap().push(request);
                match port {
                    444 => {
                        let _ = stream.write_all(&[5, 5, 0, 1, 0, 0, 0, 0, 0, 0]).await;
                    }
                    445 => tokio::time::sleep(Duration::from_secs(30)).await,
                    _ => {
                        stream
                            .write_all(&[5, 0, 0, 1, 0, 0, 0, 0, 0, 0])
                            .await
                            .unwrap();
                        echo(stream).await;
                    }
                }
            });
        }
    });
    SocksStub {
        addr,
        requests,
        accepted,
    }
}

fn through(stub: &SocksStub, allow: &[&str]) -> Config {
    let mut settings = config(&allow.iter().map(|e| e.to_string()).collect::<Vec<_>>());
    settings.upstream_socks5 = Some(Upstream::parse(&stub.addr.to_string()).unwrap());
    settings.connect_timeout = Duration::from_secs(1);
    settings
}

#[tokio::test]
async fn through_socks5_a_name_that_resolves_goes_as_its_checked_address() {
    let stub = socks_stub().await;
    // localhost resolves here, to loopback, which a range holds.
    let gateway = start(through(&stub, &["localhost:443", "127.0.0.0/8", "::1"])).await;
    let (mut stream, head) = connect(&gateway, "localhost:443").await;
    assert!(head.starts_with("HTTP/1.1 200 "), "{head}");
    stream.write_all(b"via socks").await.unwrap();
    let mut back = [0u8; 9];
    stream.read_exact(&mut back).await.unwrap();
    assert_eq!(&back, b"via socks");
    let requests = stub.requests.lock().unwrap().clone();
    assert_eq!(requests.len(), 1);
    let request = &requests[0];
    let expected_v4 = [5, 1, 0, 1, 127, 0, 0, 1, 1, 187].to_vec();
    let mut expected_v6 = vec![5, 1, 0, 4];
    expected_v6.extend_from_slice(&std::net::Ipv6Addr::LOCALHOST.octets());
    expected_v6.extend_from_slice(&[1, 187]);
    assert!(
        *request == expected_v4 || *request == expected_v6,
        "an address request for loopback:443: {request:?}"
    );
}

#[tokio::test]
async fn through_socks5_a_name_that_does_not_resolve_goes_as_the_name() {
    let stub = socks_stub().await;
    let gateway = start(through(&stub, &["*.tinfirm-test.invalid:443"])).await;
    let (mut stream, head) = connect(&gateway, "MCP.tinfirm-test.invalid.:443").await;
    assert!(head.starts_with("HTTP/1.1 200 "), "{head}");
    stream.write_all(b"x").await.unwrap();
    let mut back = [0u8; 1];
    stream.read_exact(&mut back).await.unwrap();
    let name = b"mcp.tinfirm-test.invalid";
    let mut expected = vec![5, 1, 0, 3, u8::try_from(name.len()).unwrap()];
    expected.extend_from_slice(name);
    expected.extend_from_slice(&[1, 187]);
    assert_eq!(*stub.requests.lock().unwrap(), vec![expected]);
}

#[tokio::test]
async fn through_socks5_a_refused_destination_never_reaches_the_proxy() {
    let stub = socks_stub().await;
    let gateway = start(through(
        &stub,
        &["*.tinfirm-test.invalid:443", "10.0.0.0/8:443"],
    ))
    .await;
    for authority in [
        "10.1.2.3:80",
        "192.168.1.1:443",
        "evil.example:443",
        "mcp.tinfirm-test.invalid:80",
        // Only a range could allow it, and it cannot be resolved to be checked.
        "crm.other.invalid:443",
        "127.0.0.1:443",
    ] {
        let (_stream, head) = connect(&gateway, authority).await;
        assert!(
            head.starts_with("HTTP/1.1 403 ") || head.starts_with("HTTP/1.1 502 "),
            "{authority}: {head}"
        );
        assert!(header(&head, "tinfirm-egress").is_some(), "{head}");
    }
    assert_eq!(stub.accepted.load(Ordering::SeqCst), 0);
    assert!(stub.requests.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_socks5_failure_is_a_bad_gateway_and_its_silence_a_timeout() {
    let stub = socks_stub().await;
    let gateway = start(through(&stub, &["*.tinfirm-test.invalid"])).await;
    let (_stream, head) = connect(&gateway, "mcp.tinfirm-test.invalid:444").await;
    assert!(head.starts_with("HTTP/1.1 502 "), "{head}");
    assert_eq!(
        header(&head, "tinfirm-egress").as_deref(),
        Some("the SOCKS5 proxy answered: connection refused")
    );
    let (_stream, head) = connect(&gateway, "mcp.tinfirm-test.invalid:445").await;
    assert!(head.starts_with("HTTP/1.1 504 "), "{head}");
    assert_eq!(
        header(&head, "tinfirm-egress").as_deref(),
        Some("connection timed out")
    );
}
