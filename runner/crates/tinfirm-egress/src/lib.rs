//! `tinfirm-egress`, the egress gateway of a network of MCP servers.
//!
//! The Tinfirm server reaches a company's MCP servers over HTTP(S). An operator declares
//! networks (an OpenVPN, a NetBird, a Tailscale network), and an admin chooses per MCP server
//! whether the server reaches it directly or through one of them. A network is a gateway: a
//! container (or pod) that runs the VPN client and, in the same network namespace, this
//! proxy. The server's HTTP client reaches the network through it as an HTTP proxy:
//! `CONNECT` for https, absolute-form requests for http.
//!
//! The server does not resolve the names of such MCP servers (a VPN's names often resolve only
//! inside the VPN), so the gateway is where the destination is checked. It connects only to
//! what the network's `--allow` entries name (the module `decide`, over the entries of
//! `entry`), never to what its guard refuses (the module `guard`): loopback, link-local and
//! the cloud metadata services, the cluster's ranges given in `--deny`, its own addresses. It
//! cannot be used to reach the cluster, the cloud's metadata, itself or the internet. With a
//! VPN client in userspace mode, it opens its connections through that client's SOCKS5 proxy
//! (the module `socks5`). The module `proxy` serves the HTTP.
//!
//! The proxy is unauthenticated: only the Tinfirm server must reach its port (a
//! NetworkPolicy, a Compose network). The crate's README describes the trust model, every
//! option and the examples of running it beside a VPN client.
//!
//! The library is the whole gateway, so that tests run it in-process ([`serve`] with a
//! [`Config`]); `main.rs` reads the command line into a [`Config`].

mod decide;
mod entry;
mod guard;
pub mod health;
mod proxy;
mod socks5;

use std::convert::Infallible;
use std::future::Future;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use hyper_util::rt::{TokioIo, TokioTimer};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{OwnedSemaphorePermit, Semaphore, watch};

pub use entry::{Cidr, Entry, Pattern};
pub use guard::Guard;
pub use proxy::TINFIRM_EGRESS;
pub use socks5::Upstream;

/// The default listen address: every address, port 3128.
pub const DEFAULT_LISTEN: &str = "0.0.0.0:3128";
/// The default time to open a connection (and to resolve a name).
pub const DEFAULT_CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// The default time a tunnel or a forwarded exchange may pass no bytes before it is closed.
pub const DEFAULT_IDLE_TIMEOUT: Duration = Duration::from_secs(300);
/// The default number of client connections served at a time.
pub const DEFAULT_MAX_CONNECTIONS: usize = 256;
/// How long a client may take to send a request's head, and may keep an idle connection
/// open between requests.
const HEADER_READ_TIMEOUT: Duration = Duration::from_secs(30);

/// A gateway's settings.
#[derive(Debug, Clone)]
pub struct Config {
    /// `--allow`: what the network holds. At least one entry.
    pub allow: Vec<Entry>,
    /// `--deny`: ranges that are refused whatever `allow` says (the cluster's pod and service
    /// ranges, the server's own network).
    pub deny: Vec<Cidr>,
    /// `--upstream-socks5`: the SOCKS5 proxy of a VPN client in userspace mode, which every
    /// connection goes through.
    pub upstream_socks5: Option<Upstream>,
    /// `--connect-timeout`: to resolve a name, and to open a connection to one address.
    pub connect_timeout: Duration,
    /// `--idle-timeout`: a tunnel or a forwarded exchange that passes no bytes for this long
    /// is closed.
    pub idle_timeout: Duration,
    /// `--max-connections`: client connections served at a time, a tunnel included. Further
    /// clients wait in the listen queue until one ends.
    pub max_connections: usize,
    /// The guard: strict, unless a test relaxes it ([`Guard::permitting_loopback_for_tests`]).
    pub guard: Guard,
}

impl Config {
    /// The settings with these entries and every default: no `--deny`, no upstream, the
    /// strict guard.
    pub fn new(allow: Vec<Entry>) -> Config {
        Config {
            allow,
            deny: Vec::new(),
            upstream_socks5: None,
            connect_timeout: DEFAULT_CONNECT_TIMEOUT,
            idle_timeout: DEFAULT_IDLE_TIMEOUT,
            max_connections: DEFAULT_MAX_CONNECTIONS,
            guard: Guard::strict(),
        }
    }
}

/// Serves the gateway on `listener` until `shutdown` completes; then it stops accepting and
/// ends the open connections and tunnels. The listener's address, when it is a specific one,
/// is never a destination.
pub async fn serve<F>(listener: TcpListener, config: Config, shutdown: F) -> anyhow::Result<()>
where
    F: Future<Output = ()>,
{
    anyhow::ensure!(
        !config.allow.is_empty(),
        "--allow needs at least one entry: a gateway that allows nothing has no use"
    );
    anyhow::ensure!(
        config.max_connections > 0,
        "--max-connections must be at least 1"
    );
    let local = listener.local_addr()?;
    let listen = (!local.ip().is_unspecified()).then_some(local.ip());
    let rules = decide::Rules::new(
        config.allow.clone(),
        config.deny.clone(),
        config.guard.clone(),
        listen,
    );
    let list = |items: Vec<String>| items.join(",");
    tracing::info!(
        listen = %local,
        allow = %list(config.allow.iter().map(ToString::to_string).collect()),
        deny = %list(config.deny.iter().map(ToString::to_string).collect()),
        upstream_socks5 = %config.upstream_socks5.as_ref().map_or_else(|| "none".to_string(), ToString::to_string),
        connect_timeout_seconds = config.connect_timeout.as_secs(),
        idle_timeout_seconds = config.idle_timeout.as_secs(),
        max_connections = config.max_connections,
        "tinfirm-egress listening"
    );
    if config.guard.permits_local() {
        tracing::warn!(
            "the guard permits loopback and this machine's addresses: a test's guard, never a gateway's"
        );
    }
    match rules.own_addresses_unknown() {
        (false, false) => {}
        (v4, v6) => tracing::warn!(
            ipv4 = v4,
            ipv6 = v6,
            "this network namespace binds addresses that are not its own (ip_nonlocal_bind): the gateway cannot tell its own addresses of that family, and refuses only its listen address and --deny there"
        ),
    }
    let state = Arc::new(proxy::State {
        rules,
        upstream: config.upstream_socks5.clone(),
        connect_timeout: config.connect_timeout,
        idle_timeout: config.idle_timeout,
    });
    let (stop_tx, stop_rx) = watch::channel(());
    let slots = Arc::new(Semaphore::new(config.max_connections));
    tokio::pin!(shutdown);
    loop {
        let slot = match slots.clone().try_acquire_owned() {
            Ok(slot) => slot,
            Err(_) => {
                tracing::warn!(
                    max_connections = config.max_connections,
                    "every connection slot is in use: new clients wait until one ends"
                );
                tokio::select! {
                    () = &mut shutdown => break,
                    slot = slots.clone().acquire_owned() => slot?,
                }
            }
        };
        let (stream, client) = tokio::select! {
            () = &mut shutdown => break,
            accepted = listener.accept() => match accepted {
                Ok(accepted) => accepted,
                Err(e) => {
                    tracing::warn!(error = %e, "accept failed");
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    continue;
                }
            },
        };
        tokio::spawn(connection(
            state.clone(),
            slot,
            stream,
            client,
            stop_rx.clone(),
        ));
    }
    drop(stop_tx);
    tracing::info!("tinfirm-egress stopped");
    Ok(())
}

/// Serves one client connection: its requests, and the tunnel of a `CONNECT`, which keeps the
/// connection's slot.
async fn connection(
    state: Arc<proxy::State>,
    slot: OwnedSemaphorePermit,
    stream: TcpStream,
    client: SocketAddr,
    stop: watch::Receiver<()>,
) {
    let _ = stream.set_nodelay(true);
    let slot = Arc::new(slot);
    let service_stop = stop.clone();
    let service = hyper::service::service_fn(move |req| {
        let (state, slot, stop) = (state.clone(), slot.clone(), service_stop.clone());
        async move { Ok::<_, Infallible>(proxy::handle(state, slot, client, stop, req).await) }
    });
    let mut builder = hyper::server::conn::http1::Builder::new();
    builder
        .timer(TokioTimer::new())
        .header_read_timeout(HEADER_READ_TIMEOUT);
    let served = builder
        .serve_connection(TokioIo::new(stream), service)
        .with_upgrades();
    tokio::select! {
        result = served => {
            if let Err(e) = result {
                tracing::debug!(%client, error = %e, "a client connection ended with an error");
            }
        }
        () = proxy::stopped(stop) => {}
    }
}
