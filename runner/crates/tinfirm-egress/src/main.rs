//! `tinfirm-egress`: the egress gateway of a network of MCP servers. See the crate's README.

use std::net::SocketAddr;
use std::process::ExitCode;
use std::time::Duration;

use anyhow::{Context, Result};
use clap::{Args, Parser, Subcommand, ValueEnum};
use tinfirm_egress::{Cidr, Config, DEFAULT_LISTEN, Entry, Guard, Upstream, health};

#[derive(Parser, Debug)]
#[command(name = "tinfirm-egress", version)]
#[command(
    about = "The HTTP proxy that the Tinfirm server reaches a network of MCP servers through, beside a VPN client"
)]
#[command(args_conflicts_with_subcommands = true)]
struct Cli {
    #[command(subcommand)]
    command: Option<Command>,
    /// Without a subcommand, the gateway serves with these options.
    #[command(flatten)]
    serve: ServeArgs,
}

#[derive(Subcommand, Debug)]
enum Command {
    /// Run the proxy (the default when no subcommand is given).
    Serve(ServeArgs),
    /// Ask a running gateway's /healthz: exit 0 when it answers 200, 1 otherwise.
    Check(CheckArgs),
}

#[derive(Args, Debug)]
struct ServeArgs {
    /// The address and port to listen on. Only the Tinfirm server may reach it: the proxy has
    /// no authentication.
    #[arg(long, env = "TINFIRM_EGRESS_LISTEN", default_value = DEFAULT_LISTEN, value_name = "ADDRESS:PORT")]
    listen: SocketAddr,
    /// What the network holds: a range or an address (10.20.0.0/16, fd7a:115c:a1e0::/48), a
    /// name (crm.corp.example) or a suffix (*.corp.example), each with an optional :PORT
    /// ([fd00::/8]:443 for IPv6). Repeat it, or separate entries with commas. At least one.
    #[arg(
        long,
        env = "TINFIRM_EGRESS_ALLOW",
        value_name = "ENTRY",
        value_delimiter = ','
    )]
    allow: Vec<String>,
    /// Ranges refused whatever --allow says: the cluster's pod and service ranges, the server's
    /// own network. Repeat it, or separate ranges with commas.
    #[arg(
        long,
        env = "TINFIRM_EGRESS_DENY",
        value_name = "CIDR",
        value_delimiter = ','
    )]
    deny: Vec<String>,
    /// A SOCKS5 proxy (no authentication) to open every connection through: the VPN client's,
    /// in userspace mode (NetBird's netstack mode: 127.0.0.1:1080; Tailscale's
    /// --socks5-server).
    #[arg(long, env = "TINFIRM_EGRESS_UPSTREAM_SOCKS5", value_name = "HOST:PORT")]
    upstream_socks5: Option<String>,
    /// Seconds to resolve a name, and to open a connection to one address.
    #[arg(long, env = "TINFIRM_EGRESS_CONNECT_TIMEOUT", value_name = "SECONDS", default_value_t = 10,
          value_parser = clap::value_parser!(u64).range(1..=3600))]
    connect_timeout: u64,
    /// Seconds a tunnel or a forwarded exchange may pass no bytes, in either direction, before
    /// it is closed.
    #[arg(long, env = "TINFIRM_EGRESS_IDLE_TIMEOUT", value_name = "SECONDS", default_value_t = 300,
          value_parser = clap::value_parser!(u64).range(1..=86400))]
    idle_timeout: u64,
    /// Client connections served at a time, tunnels included. Further clients wait in the
    /// listen queue until one ends.
    #[arg(long, env = "TINFIRM_EGRESS_MAX_CONNECTIONS", value_name = "N", default_value_t = 256,
          value_parser = clap::value_parser!(u32).range(1..=65536))]
    max_connections: u32,
    /// The log's format, on stderr. RUST_LOG filters it (default: info).
    #[arg(long, env = "TINFIRM_EGRESS_LOG_FORMAT", value_enum, default_value_t = LogFormat::Json)]
    log_format: LogFormat,
}

#[derive(Args, Debug)]
struct CheckArgs {
    /// The health URL to ask. By default, /healthz of the gateway that --listen
    /// (TINFIRM_EGRESS_LISTEN) describes, on loopback when it listens on every address.
    #[arg(long, env = "TINFIRM_EGRESS_CHECK_URL", value_name = "URL")]
    url: Option<String>,
    /// The gateway's listen address, for the default URL.
    #[arg(long, env = "TINFIRM_EGRESS_LISTEN", default_value = DEFAULT_LISTEN, value_name = "ADDRESS:PORT")]
    listen: SocketAddr,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, ValueEnum)]
enum LogFormat {
    Json,
    Text,
}

fn main() -> ExitCode {
    let cli = Cli::parse();
    let runtime = match tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime,
        Err(e) => {
            eprintln!("tinfirm-egress: cannot start the async runtime: {e}");
            return ExitCode::FAILURE;
        }
    };
    match cli.command {
        Some(Command::Check(args)) => {
            let url = args.url.unwrap_or_else(|| health::health_url(args.listen));
            match runtime.block_on(health::check(&url, health::CHECK_TIMEOUT)) {
                Ok(()) => ExitCode::SUCCESS,
                Err(why) => {
                    eprintln!("tinfirm-egress check: {why}");
                    ExitCode::FAILURE
                }
            }
        }
        Some(Command::Serve(args)) => serve(&runtime, args),
        None => serve(&runtime, cli.serve),
    }
}

fn serve(runtime: &tokio::runtime::Runtime, args: ServeArgs) -> ExitCode {
    init_logging(args.log_format);
    let result = config(&args).and_then(|config| {
        runtime.block_on(async {
            let listener = tokio::net::TcpListener::bind(args.listen)
                .await
                .with_context(|| format!("cannot listen on {}", args.listen))?;
            tinfirm_egress::serve(listener, config, shutdown_signal()).await
        })
    });
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            tracing::error!(error = %format!("{e:#}"), "tinfirm-egress cannot serve");
            eprintln!("tinfirm-egress: {e:#}");
            ExitCode::FAILURE
        }
    }
}

/// The gateway's settings from the command line and the environment.
fn config(args: &ServeArgs) -> Result<Config> {
    let entries = |list: &[String]| -> Vec<String> {
        list.iter()
            .map(|entry| entry.trim().to_string())
            .filter(|entry| !entry.is_empty())
            .collect()
    };
    let allow = entries(&args.allow)
        .iter()
        .map(|entry| {
            Entry::parse(entry)
                .map_err(|why| anyhow::anyhow!("--allow (TINFIRM_EGRESS_ALLOW): `{entry}`: {why}"))
        })
        .collect::<Result<Vec<_>>>()?;
    anyhow::ensure!(
        !allow.is_empty(),
        "--allow (TINFIRM_EGRESS_ALLOW) needs at least one entry: a range, a name or `*.` and a name, each with an optional :PORT"
    );
    let deny = entries(&args.deny)
        .iter()
        .map(|range| {
            Cidr::parse(range)
                .map_err(|why| anyhow::anyhow!("--deny (TINFIRM_EGRESS_DENY): `{range}`: {why}"))
        })
        .collect::<Result<Vec<_>>>()?;
    let upstream_socks5 = match args.upstream_socks5.as_deref().map(str::trim) {
        None | Some("") => None,
        Some(upstream) => Some(Upstream::parse(upstream).map_err(|why| {
            anyhow::anyhow!("--upstream-socks5 (TINFIRM_EGRESS_UPSTREAM_SOCKS5): {why}")
        })?),
    };
    Ok(Config {
        allow,
        deny,
        upstream_socks5,
        connect_timeout: Duration::from_secs(args.connect_timeout),
        idle_timeout: Duration::from_secs(args.idle_timeout),
        max_connections: usize::try_from(args.max_connections)?,
        guard: Guard::strict(),
    })
}

fn init_logging(format: LogFormat) {
    let filter = tracing_subscriber::EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info"));
    let builder = tracing_subscriber::fmt()
        .with_env_filter(filter)
        .with_writer(std::io::stderr)
        .log_internal_errors(false);
    let _ = match format {
        LogFormat::Json => builder.json().with_current_span(false).try_init(),
        LogFormat::Text => builder.try_init(),
    };
}

/// Completes on SIGTERM (a container's stop) or SIGINT.
async fn shutdown_signal() {
    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut signal) => {
                signal.recv().await;
            }
            Err(e) => {
                tracing::warn!(error = %e, "cannot wait for SIGTERM");
                std::future::pending::<()>().await;
            }
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! {
        _ = tokio::signal::ctrl_c() => {}
        () = terminate => {}
    }
    tracing::info!("stopping");
}

#[cfg(test)]
mod tests {
    use super::*;
    use clap::CommandFactory;

    fn parse(args: &[&str]) -> Result<Cli, clap::Error> {
        Cli::try_parse_from(std::iter::once("tinfirm-egress").chain(args.iter().copied()))
    }

    fn serve_args(cli: Cli) -> ServeArgs {
        match cli.command {
            Some(Command::Serve(args)) => args,
            None => cli.serve,
            Some(other) => panic!("not serve: {other:?}"),
        }
    }

    #[test]
    fn the_command_line_is_well_formed() {
        Cli::command().debug_assert();
    }

    #[test]
    fn serve_is_the_default_and_takes_lists_both_ways() {
        for args in [
            &[
                "--allow",
                "10.20.0.0/16:443,*.corp.example",
                "--allow",
                "crm.other.example",
            ][..],
            &[
                "serve",
                "--allow",
                "10.20.0.0/16:443, *.corp.example",
                "--allow=crm.other.example",
            ],
        ] {
            let args = serve_args(parse(args).unwrap());
            let config = config(&args).unwrap();
            let entries: Vec<String> = config.allow.iter().map(ToString::to_string).collect();
            assert_eq!(
                entries,
                ["10.20.0.0/16:443", "*.corp.example", "crm.other.example"]
            );
            assert_eq!(args.listen, "0.0.0.0:3128".parse().unwrap());
            assert_eq!(config.connect_timeout, Duration::from_secs(10));
            assert_eq!(config.idle_timeout, Duration::from_secs(300));
            assert_eq!(config.max_connections, 256);
            assert_eq!(config.guard, Guard::strict());
            assert_eq!(args.log_format, LogFormat::Json);
            assert!(config.upstream_socks5.is_none() && config.deny.is_empty());
        }
    }

    #[test]
    fn every_option_is_read() {
        let args = serve_args(
            parse(&[
                "serve",
                "--listen",
                "127.0.0.1:8080",
                "--allow",
                "[fd00::/8]:443",
                "--deny",
                "10.96.0.0/12,10.244.0.0/16",
                "--upstream-socks5",
                "127.0.0.1:1080",
                "--connect-timeout",
                "3",
                "--idle-timeout",
                "60",
                "--max-connections",
                "8",
                "--log-format",
                "text",
            ])
            .unwrap(),
        );
        let config = config(&args).unwrap();
        assert_eq!(args.listen, "127.0.0.1:8080".parse().unwrap());
        assert_eq!(config.deny.len(), 2);
        assert_eq!(
            config.upstream_socks5.unwrap().to_string(),
            "127.0.0.1:1080"
        );
        assert_eq!(config.connect_timeout, Duration::from_secs(3));
        assert_eq!(config.idle_timeout, Duration::from_secs(60));
        assert_eq!(config.max_connections, 8);
        assert_eq!(args.log_format, LogFormat::Text);
        for bad in [
            &["--allow", "10.0.0.0/8", "--connect-timeout", "0"][..],
            &["--allow", "10.0.0.0/8", "--max-connections", "0"],
            &["--allow", "10.0.0.0/8", "--log-format", "xml"],
            &["--allow", "10.0.0.0/8", "--listen", "localhost:3128"],
            &["--allow", "10.0.0.0/8", "check"],
        ] {
            assert!(parse(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn a_bad_entry_stops_the_start_and_is_named() {
        for (args, says) in [
            (
                &["--allow", "10.0.0.0/8,crm.corp.example:0"][..],
                "`crm.corp.example:0`",
            ),
            (&["--allow", "*"], "`*`"),
            (
                &["--allow", "10.0.0.0/8", "--deny", "10.96.0.1/12"],
                "--deny",
            ),
            (
                &["--allow", "10.0.0.0/8", "--upstream-socks5", "localhost"],
                "--upstream-socks5",
            ),
            (&[], "needs at least one entry"),
            (&["--allow", " , "], "needs at least one entry"),
        ] {
            let err = config(&serve_args(parse(args).unwrap()))
                .unwrap_err()
                .to_string();
            assert!(err.contains(says), "{args:?}: {err}");
        }
    }

    #[test]
    fn check_takes_a_url_or_derives_it() {
        let Some(Command::Check(args)) = parse(&["check"]).unwrap().command else {
            panic!("not check");
        };
        assert_eq!(args.url, None);
        assert_eq!(
            health::health_url(args.listen),
            "http://127.0.0.1:3128/healthz"
        );
        let Some(Command::Check(args)) = parse(&["check", "--url", "http://127.0.0.1:9/healthz"])
            .unwrap()
            .command
        else {
            panic!("not check");
        };
        assert_eq!(args.url.as_deref(), Some("http://127.0.0.1:9/healthz"));
    }
}
