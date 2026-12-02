//! The probes of what a sandbox reaches and writes (ADR-0119), in real Docker containers with
//! the fake agent's base image (Debian, with bash and getent, as the runner images), which the
//! harness pulls when it is missing.
//!
//! Skipped (with a message) when Docker is not reachable or `TINFIRM_SKIP_DOCKER_TESTS=1`.

use std::collections::HashMap;

use bollard::Docker;
use bollard::models::NetworkCreateRequest;
use futures::StreamExt;
use tinfirm_runner_host::paths::Paths;
use tinfirm_runner_host::sandbox_probe::{
    self, Finding, Level, NetworkSetup, WriteTargets, Written,
};
use tinfirm_runner_host::{docker, images};
use uuid::Uuid;

/// The image of the probes: the fake agent's base (tests/fake-agent/Dockerfile), Debian with
/// sh, bash, timeout and getent, as the runner images.
const PROBE_IMAGE: &str = "node:24.19.0-trixie-slim";

/// Docker with the probe's image, or `None` when Docker tests are skipped.
async fn docker_ready() -> Option<Docker> {
    if std::env::var("TINFIRM_SKIP_DOCKER_TESTS").is_ok_and(|v| v == "1") {
        eprintln!("skipped: TINFIRM_SKIP_DOCKER_TESTS=1");
        return None;
    }
    let docker = docker::connect().ok()?;
    if let Err(e) = docker.ping().await {
        eprintln!("skipped: Docker is not reachable ({e})");
        return None;
    }
    if images::inspect(&docker, PROBE_IMAGE)
        .await
        .ok()
        .flatten()
        .is_none()
    {
        let options = bollard::query_parameters::CreateImageOptionsBuilder::default()
            .from_image(PROBE_IMAGE)
            .build();
        let mut pull = docker.create_image(Some(options), None, None);
        while let Some(step) = pull.next().await {
            if let Err(e) = step {
                eprintln!("skipped: cannot pull {PROBE_IMAGE} ({e})");
                return None;
            }
        }
    }
    Some(docker)
}

/// Whether Docker maps the containers' users to others of this machine (rootless Docker,
/// `userns-remap`), where uid 1000 in a container is not uid 1000 here.
async fn remapped(docker: &Docker) -> bool {
    let info = docker.info().await.unwrap();
    info.security_options
        .unwrap_or_default()
        .iter()
        .any(|option| option.contains("rootless") || option.contains("userns"))
}

#[tokio::test]
async fn the_sandbox_s_user_writes_a_workspace_and_a_login_only_as_uid_1000() {
    let Some(docker) = docker_ready().await else {
        return;
    };
    let tmp = tempfile::tempdir().unwrap();
    let paths = Paths::new(tmp.path().join("config"), tmp.path().join("data"));
    let targets = WriteTargets {
        workspace: true,
        login: true,
    };
    let report = sandbox_probe::probe_writes(&docker, PROBE_IMAGE, None, &paths, targets)
        .await
        .unwrap();
    // Nothing of the probe stays.
    let left = std::fs::read_dir(paths.data_dir.join("probes"))
        .unwrap()
        .count();
    assert_eq!(left, 0);
    let uid = sandbox_probe::effective_uid().unwrap();
    if remapped(&docker).await {
        eprintln!("Docker remaps users here: the outcome is not checked against the uid");
        return;
    }
    // Docker without user namespaces: uid 1000 in the sandbox is uid 1000 here.
    let expected = if uid == 1000 {
        Written::Yes
    } else {
        Written::No
    };
    assert_eq!(report.workspace, Some(expected), "{report:?}");
    assert_eq!(report.login_dir, Some(expected), "{report:?}");
    assert_eq!(report.login_file, Some(expected), "{report:?}");
    let refusal = report.refusal(Some(uid));
    assert_eq!(refusal.is_some(), uid != 1000, "{refusal:?}");
    if let Some(refusal) = refusal {
        assert!(
            refusal.contains("--sandbox-bridge") && refusal.contains(&format!("uid {uid}")),
            "{refusal}"
        );
    }
    // With the bridge and no login, nothing is a mount: nothing to probe.
    assert!(!WriteTargets::of(true, false).any());
}

/// An internal network of the test's own, as `run` would refuse none (no traffic between its
/// containers), without the bridge's fixed name, which another network may hold on this
/// machine.
async fn internal_network(docker: &Docker) -> String {
    let name = format!("tinfirm-probe-test-{}", Uuid::new_v4());
    docker
        .create_network(NetworkCreateRequest {
            name: name.clone(),
            driver: Some("bridge".into()),
            internal: Some(true),
            options: Some(HashMap::from([(
                "com.docker.network.bridge.enable_icc".to_string(),
                "false".to_string(),
            )])),
            ..Default::default()
        })
        .await
        .unwrap();
    name
}

fn lines(findings: &[Finding], what: &str) -> Vec<(Level, String)> {
    findings
        .iter()
        .filter(|f| f.what == what)
        .map(|f| (f.level, f.detail.clone()))
        .collect()
}

#[tokio::test]
async fn the_network_probe_finds_a_service_of_this_machine_on_the_gateway() {
    let Some(docker) = docker_ready().await else {
        return;
    };
    let network = internal_network(&docker).await;
    // A service of this machine on every address, as SSH listens.
    let service = std::net::TcpListener::bind("0.0.0.0:0").unwrap();
    let port = service.local_addr().unwrap().port();
    let setup = NetworkSetup {
        proxy: true,
        network: Some(network.clone()),
        ..NetworkSetup::default()
    };
    let findings = sandbox_probe::check_network(&docker, Some(PROBE_IMAGE), &setup).await;
    // The same with this process as `run`: the service is the runner host's own then.
    let own = sandbox_probe::check_network(
        &docker,
        Some(PROBE_IMAGE),
        &NetworkSetup {
            run_pid: Some(std::process::id()),
            ..setup.clone()
        },
    )
    .await;
    let _ = docker.remove_network(&network).await;
    drop(service);
    let mine = format!("port {port} (every address)");
    assert!(
        lines(&findings, "sandbox network")
            .iter()
            .any(|(level, _)| *level == Level::Ok),
        "{findings:#?}"
    );
    // The network is internal but its bridge has Docker's own name.
    let bridge = lines(&findings, "sandbox bridge");
    assert!(
        bridge[0].0 == Level::Warn && bridge[0].1.contains("not tinfirm-sbx0"),
        "{findings:#?}"
    );
    // No metadata service, no direct egress and no external name from an internal network.
    for what in ["metadata service", "direct egress", "sandbox DNS"] {
        assert_eq!(
            lines(&findings, what).first().map(|(level, _)| *level),
            Some(Level::Ok),
            "{what}: {findings:#?}"
        );
    }
    // The service is reached on the gateway, and it is no one's but this test's.
    assert!(
        lines(&findings, "services on this machine")
            .iter()
            .any(|(level, detail)| *level == Level::Fail && detail.contains(&mine)),
        "{findings:#?}"
    );
    assert!(
        !lines(&own, "services on this machine")
            .iter()
            .any(|(level, detail)| *level == Level::Fail && detail.contains(&mine)),
        "{own:#?}"
    );
    assert!(
        lines(&own, "services on this machine")
            .iter()
            .any(|(level, detail)| *level == Level::Info && detail.contains(&mine)),
        "{own:#?}"
    );
}

#[tokio::test]
async fn an_open_network_is_warned_and_a_missing_internal_network_is_left_to_run() {
    let Some(docker) = docker_ready().await else {
        return;
    };
    let missing = NetworkSetup {
        proxy: true,
        network: Some(format!("tinfirm-probe-test-{}", Uuid::new_v4())),
        ..NetworkSetup::default()
    };
    let findings = sandbox_probe::check_network(&docker, Some(PROBE_IMAGE), &missing).await;
    assert!(
        lines(&findings, "sandbox bridge")
            .iter()
            .any(|(level, detail)| *level == Level::Info && detail.contains("does not exist yet")),
        "{findings:#?}"
    );
    assert!(lines(&findings, "metadata service").is_empty());
    for refused in ["none", "host"] {
        let findings = sandbox_probe::check_network(
            &docker,
            Some(PROBE_IMAGE),
            &NetworkSetup {
                proxy: true,
                network: Some(refused.to_string()),
                ..NetworkSetup::default()
            },
        )
        .await;
        assert_eq!(findings[0].level, Level::Fail, "{findings:#?}");
        assert!(
            findings[0].detail.contains("--open-network"),
            "{findings:#?}"
        );
    }
    // Docker's default bridge: an open network, warned, and still probed for the metadata.
    let open = sandbox_probe::check_network(
        &docker,
        Some(PROBE_IMAGE),
        &NetworkSetup {
            proxy: false,
            ..NetworkSetup::default()
        },
    )
    .await;
    assert!(
        lines(&open, "sandbox network")
            .iter()
            .any(|(level, detail)| *level == Level::Warn && detail.contains("open network")),
        "{open:#?}"
    );
    assert_eq!(lines(&open, "metadata service").len(), 1, "{open:#?}");
}

#[tokio::test]
async fn run_creates_the_internal_network_with_the_fixed_bridge_name() {
    let Some(docker) = docker_ready().await else {
        return;
    };
    // The name is this machine's alone: leave a machine where a network holds it.
    let networks = docker
        .list_networks(None::<bollard::query_parameters::ListNetworksOptions>)
        .await
        .unwrap();
    if networks.iter().any(|n| {
        n.options
            .as_ref()
            .and_then(|o| o.get(docker::BRIDGE_NAME_OPTION))
            .map(String::as_str)
            == Some(docker::SANDBOX_BRIDGE)
    }) {
        eprintln!(
            "skipped: a network of this machine has the bridge {} already",
            docker::SANDBOX_BRIDGE
        );
        return;
    }
    let name = format!("tinfirm-probe-test-{}", Uuid::new_v4());
    let created = docker::ensure_internal_network(&docker, &name).await;
    let again = docker::ensure_internal_network(&docker, &name).await;
    let _ = docker.remove_network(&name).await;
    let created = created.unwrap();
    assert_eq!(
        docker::bridge_interface(&created).as_deref(),
        Some(docker::SANDBOX_BRIDGE)
    );
    assert_eq!(docker::unnamed_bridge_warning(&name, &created), None);
    assert!(again.is_ok(), "{again:?}");
}
