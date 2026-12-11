//! The binary itself: its command line, `serve` and `check` as a container runs them.

use std::net::SocketAddr;
use std::process::Stdio;
use std::time::Duration;

use tinfirm_egress::{Config, Entry, Guard, health, serve};
use tokio::net::TcpListener;
use tokio::process::Command;

const BIN: &str = env!("CARGO_BIN_EXE_tinfirm-egress");

/// The binary, with none of the gateway's variables of the environment the tests run in.
fn command() -> Command {
    let mut command = Command::new(BIN);
    for (key, _) in std::env::vars() {
        if key.starts_with("TINFIRM_EGRESS_") {
            command.env_remove(key);
        }
    }
    command.stdin(Stdio::null()).kill_on_drop(true);
    command
}

/// A port of 127.0.0.3 that nothing listens on now.
async fn free_address() -> SocketAddr {
    TcpListener::bind("127.0.0.3:0")
        .await
        .unwrap()
        .local_addr()
        .unwrap()
}

#[tokio::test]
async fn help_lists_every_option_and_its_variable() {
    let output = command().args(["serve", "--help"]).output().await.unwrap();
    assert!(output.status.success());
    let help = String::from_utf8(output.stdout).unwrap();
    for word in [
        "--listen",
        "TINFIRM_EGRESS_LISTEN",
        "--allow",
        "TINFIRM_EGRESS_ALLOW",
        "--deny",
        "TINFIRM_EGRESS_DENY",
        "--upstream-socks5",
        "TINFIRM_EGRESS_UPSTREAM_SOCKS5",
        "--connect-timeout",
        "TINFIRM_EGRESS_CONNECT_TIMEOUT",
        "--idle-timeout",
        "TINFIRM_EGRESS_IDLE_TIMEOUT",
        "--max-connections",
        "TINFIRM_EGRESS_MAX_CONNECTIONS",
        "--log-format",
        "TINFIRM_EGRESS_LOG_FORMAT",
    ] {
        assert!(help.contains(word), "{word} is not in the help:\n{help}");
    }
}

#[tokio::test]
async fn a_bad_entry_stops_the_start_and_is_named() {
    let output = command()
        .args([
            "serve",
            "--listen",
            "127.0.0.3:0",
            "--allow",
            "10.0.0.0/8,crm.corp.example:0",
        ])
        .output()
        .await
        .unwrap();
    assert_eq!(output.status.code(), Some(1));
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(stderr.contains("`crm.corp.example:0`"), "{stderr}");
    // No entry at all, from the environment either.
    let output = command()
        .args(["--listen", "127.0.0.3:0"])
        .env("TINFIRM_EGRESS_ALLOW", "")
        .output()
        .await
        .unwrap();
    assert_eq!(output.status.code(), Some(1));
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(stderr.contains("needs at least one entry"), "{stderr}");
}

#[tokio::test]
async fn serve_from_the_environment_answers_check() {
    let listen = free_address().await;
    let mut gateway = command()
        .env("TINFIRM_EGRESS_LISTEN", listen.to_string())
        .env("TINFIRM_EGRESS_ALLOW", "10.0.0.0/8, *.corp.example:443")
        .env("TINFIRM_EGRESS_DENY", "10.96.0.0/12")
        .env("TINFIRM_EGRESS_LOG_FORMAT", "text")
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let url = health::health_url(listen);
    let mut up = false;
    for _ in 0..100 {
        if health::check(&url, Duration::from_secs(1)).await.is_ok() {
            up = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(up, "the gateway did not answer /healthz");
    // `check` with the same environment as `serve`, as a container's HEALTHCHECK runs it.
    let status = command()
        .arg("check")
        .env("TINFIRM_EGRESS_LISTEN", listen.to_string())
        .env("TINFIRM_EGRESS_ALLOW", "10.0.0.0/8, *.corp.example:443")
        .status()
        .await
        .unwrap();
    assert!(status.success());
    gateway.start_kill().unwrap();
    let output = gateway.wait_with_output().await.unwrap();
    let log = String::from_utf8_lossy(&output.stderr);
    assert!(log.contains("tinfirm-egress listening"), "{log}");
    assert!(log.contains("*.corp.example:443"), "{log}");
}

#[tokio::test]
async fn check_exits_0_on_200_and_1_otherwise() {
    let listener = TcpListener::bind("127.0.0.2:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let mut config = Config::new(vec![Entry::parse("10.0.0.0/8").unwrap()]);
    config.guard = Guard::permitting_loopback_for_tests();
    tokio::spawn(serve(listener, config, std::future::pending()));
    let status = command()
        .args(["check", "--url", &format!("http://{addr}/healthz")])
        .status()
        .await
        .unwrap();
    assert_eq!(status.code(), Some(0));
    let closed = free_address().await;
    let output = command()
        .args(["check", "--url", &format!("http://{closed}/healthz")])
        .output()
        .await
        .unwrap();
    assert_eq!(output.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&output.stderr).contains("tinfirm-egress check:"));
    // Another path of the gateway answers 400.
    let status = command()
        .args(["check", "--url", &format!("http://{addr}/other")])
        .status()
        .await
        .unwrap();
    assert_eq!(status.code(), Some(1));
}
