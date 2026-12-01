//! Docker Engine connection and container bookkeeping.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;

use anyhow::{Context, Result};
use bollard::Docker;
use bollard::models::{NetworkCreateRequest, NetworkInspect};
use bollard::query_parameters::{ListContainersOptionsBuilder, RemoveContainerOptionsBuilder};
use uuid::Uuid;

pub const RUN_ID_LABEL: &str = "dev.tinfirm.run-id";
pub const RUNNER_HOST_LABEL: &str = "dev.tinfirm.runner-host";
pub const CONTAINER_PREFIX: &str = "tinfirm-run-";

/// Connects to the local Docker Engine: `DOCKER_HOST`, then the usual socket locations
/// (Docker Desktop, Colima, OrbStack, Rancher Desktop).
pub fn connect() -> Result<Docker> {
    if let Ok(host) = std::env::var("DOCKER_HOST")
        && !host.is_empty()
    {
        return Docker::connect_with_defaults()
            .with_context(|| format!("cannot connect to DOCKER_HOST={host}"));
    }
    let home = dirs::home_dir().unwrap_or_default();
    let candidates: Vec<PathBuf> = vec![
        PathBuf::from("/var/run/docker.sock"),
        home.join(".docker/run/docker.sock"),
        home.join(".colima/default/docker.sock"),
        home.join(".orbstack/run/docker.sock"),
        home.join(".rd/docker.sock"),
    ];
    for socket in candidates {
        if socket.exists() {
            return Docker::connect_with_socket(
                &socket.to_string_lossy(),
                120,
                bollard::API_DEFAULT_VERSION,
            )
            .with_context(|| format!("cannot connect to {}", socket.display()));
        }
    }
    Docker::connect_with_local_defaults().context("cannot find a Docker socket; is Docker running?")
}

/// The name of the internal network that sandboxes get with the egress proxy, the default
/// (ADR-0044, ADR-0119).
pub const EGRESS_NETWORK: &str = "tinfirm-sandbox-egress";

/// The interface of the internal network's bridge on this machine, which `run` names when it
/// creates the network ([`BRIDGE_NAME_OPTION`]): a host firewall matches what comes from the
/// sandboxes by it (`iifname`), as the Ansible role's does (ADR-0119). Without the option
/// Docker names it `br-` and the first 12 digits of the network's id, which no firewall written
/// ahead can name.
pub const SANDBOX_BRIDGE: &str = "tinfirm-sbx0";

/// Docker's option that names a bridge network's interface on this machine.
pub const BRIDGE_NAME_OPTION: &str = "com.docker.network.bridge.name";

/// Docker's option that stops containers on one bridge from talking to each other: without it
/// concurrent sandboxes could reach each other's services directly, past the egress proxy.
const NO_ICC: (&str, &str) = ("com.docker.network.bridge.enable_icc", "false");

/// The interface of a bridge network on this machine: what its [`BRIDGE_NAME_OPTION`] says
/// (Docker's default `bridge` is `docker0`), else `br-` and the first 12 digits of its id, as
/// Docker names it. `None` for a network of another driver, or one without an id.
pub fn bridge_interface(network: &NetworkInspect) -> Option<String> {
    if network
        .driver
        .as_deref()
        .is_some_and(|driver| driver != "bridge")
    {
        return None;
    }
    if let Some(name) = network
        .options
        .as_ref()
        .and_then(|options| options.get(BRIDGE_NAME_OPTION))
        .filter(|name| !name.is_empty())
    {
        return Some(name.clone());
    }
    let id = network.id.as_deref()?;
    Some(format!("br-{}", id.get(..12).unwrap_or(id)))
}

/// The warning for an internal network whose bridge is not [`SANDBOX_BRIDGE`]: a firewall
/// written for that name, as the Ansible role's, does not see its sandboxes. `None` when it
/// is.
pub fn unnamed_bridge_warning(name: &str, network: &NetworkInspect) -> Option<String> {
    let interface = bridge_interface(network)?;
    (interface != SANDBOX_BRIDGE).then(|| {
        format!(
            "the sandboxes' Docker network `{name}` has the bridge {interface}, not {SANDBOX_BRIDGE}: a host firewall written for {SANDBOX_BRIDGE} (the Ansible role's) does not see what the sandboxes send to this machine. Drain `run`, remove the network (`docker network rm {name}`), and start `run` again: it creates the network with {BRIDGE_NAME_OPTION}={SANDBOX_BRIDGE}"
        )
    })
}

/// Makes sure that the Docker network `name` exists and is internal (no route out of it),
/// creating it when it does not exist (with no traffic between its containers, and the bridge
/// [`SANDBOX_BRIDGE`]). Refuses a network that is not internal, or that lets containers talk to
/// each other: a sandbox on it could bypass the egress proxy. Returns the network, whose bridge
/// a network made before ADR-0119 has under another name ([`unnamed_bridge_warning`]).
pub async fn ensure_internal_network(docker: &Docker, name: &str) -> Result<NetworkInspect> {
    let existing = match docker.inspect_network(name, None).await {
        Ok(network) => Some(network),
        Err(bollard::errors::Error::DockerResponseServerError {
            status_code: 404, ..
        }) => None,
        Err(e) => {
            return Err(e).with_context(|| format!("cannot inspect the Docker network `{name}`"));
        }
    };
    let network = match existing {
        Some(network) => network,
        None => {
            let request = NetworkCreateRequest {
                name: name.to_string(),
                driver: Some("bridge".into()),
                internal: Some(true),
                options: Some(HashMap::from([
                    (NO_ICC.0.to_string(), NO_ICC.1.to_string()),
                    (BRIDGE_NAME_OPTION.to_string(), SANDBOX_BRIDGE.to_string()),
                ])),
                labels: Some(HashMap::from([(
                    "dev.tinfirm.purpose".to_string(),
                    "sandbox-egress".to_string(),
                )])),
                ..Default::default()
            };
            match docker.create_network(request).await {
                Ok(_) => {}
                // Another `run` or a restart got there first.
                Err(bollard::errors::Error::DockerResponseServerError {
                    status_code: 409, ..
                }) => {}
                Err(e) => {
                    return Err(e)
                        .with_context(|| format!("cannot create the Docker network `{name}`"));
                }
            }
            docker
                .inspect_network(name, None)
                .await
                .with_context(|| format!("cannot inspect the Docker network `{name}`"))?
        }
    };
    if let Some(why) = refused_internal_network(name, &network) {
        anyhow::bail!("{why}");
    }
    Ok(network)
}

/// The Docker network `name`, or `None` when it does not exist.
pub async fn inspect_network(docker: &Docker, name: &str) -> Result<Option<NetworkInspect>> {
    match docker.inspect_network(name, None).await {
        Ok(network) => Ok(Some(network)),
        Err(bollard::errors::Error::DockerResponseServerError {
            status_code: 404, ..
        }) => Ok(None),
        Err(e) => Err(e).with_context(|| format!("cannot inspect the Docker network `{name}`")),
    }
}

/// Why the existing Docker network `name` cannot carry the egress proxy's sandboxes, as
/// [`ensure_internal_network`] refuses it, or `None`.
pub fn refused_internal_network(name: &str, network: &NetworkInspect) -> Option<String> {
    // The option that keeps containers apart is the bridge driver's own: another driver
    // ignores it, and its containers may reach each other.
    if network.driver.as_deref() != Some("bridge") {
        return Some(format!(
            "the Docker network `{name}` does not use the bridge driver (it uses {}): whether its containers are kept apart cannot be checked. Remove it (`docker network rm {name}`) so that `run` creates an internal bridge network, or name one",
            network.driver.as_deref().unwrap_or("none named")
        ));
    }
    if network.internal != Some(true) {
        return Some(format!(
            "the Docker network `{name}` is not internal: a sandbox on it could reach the network without the egress proxy. Remove it (`docker network rm {name}`) so that `run` creates an internal one, or name an internal network"
        ));
    }
    let icc_off = network
        .options
        .as_ref()
        .and_then(|options| options.get(NO_ICC.0))
        .is_some_and(|value| value == NO_ICC.1);
    (!icc_off).then(|| {
        format!(
            "the Docker network `{name}` lets containers talk to each other: concurrent sandboxes could reach each other without the egress proxy. Remove it (`docker network rm {name}`) so that `run` creates one with `{}={}`, or create your own with that option",
            NO_ICC.0, NO_ICC.1
        )
    })
}

pub fn container_name(run_id: Uuid) -> String {
    format!("{CONTAINER_PREFIX}{run_id}")
}

/// Containers of this runner host: name → run id.
pub async fn list_run_containers(
    docker: &Docker,
    runner_host: &str,
) -> Result<HashMap<String, Option<Uuid>>> {
    let mut filters = HashMap::new();
    filters.insert(
        "label".to_string(),
        vec![format!("{RUNNER_HOST_LABEL}={runner_host}")],
    );
    let options = ListContainersOptionsBuilder::default()
        .all(true)
        .filters(&filters)
        .build();
    let containers = docker
        .list_containers(Some(options))
        .await
        .context("cannot list containers")?;
    let mut out = HashMap::new();
    for c in containers {
        let name = c
            .names
            .as_ref()
            .and_then(|n| n.first())
            .map(|n| n.trim_start_matches('/').to_string())
            .or(c.id.clone())
            .unwrap_or_default();
        let run_id = c
            .labels
            .as_ref()
            .and_then(|l| l.get(RUN_ID_LABEL))
            .and_then(|id| Uuid::parse_str(id).ok());
        out.insert(name, run_id);
    }
    Ok(out)
}

pub async fn remove_container(docker: &Docker, name: &str) -> Result<()> {
    match docker
        .remove_container(
            name,
            Some(
                RemoveContainerOptionsBuilder::default()
                    .force(true)
                    .v(true)
                    .build(),
            ),
        )
        .await
    {
        Ok(()) => Ok(()),
        Err(bollard::errors::Error::DockerResponseServerError {
            status_code: 404, ..
        }) => Ok(()),
        Err(e) => Err(e).with_context(|| format!("cannot remove container {name}")),
    }
}

/// Removes this host's containers that belong to no live run (docs/archive/v1/CONVENTIONS.md §15.3 cleanup).
pub async fn cleanup_orphans(
    docker: &Docker,
    runner_host: &str,
    live: &HashSet<Uuid>,
) -> Result<usize> {
    let mut removed = 0;
    for (name, run_id) in list_run_containers(docker, runner_host).await? {
        if run_id.is_some_and(|id| live.contains(&id)) {
            continue;
        }
        tracing::info!(container = %name, "removing orphan run container");
        remove_container(docker, &name).await?;
        removed += 1;
    }
    Ok(removed)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn network(value: serde_json::Value) -> NetworkInspect {
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn the_bridge_interface_is_the_option_or_docker_s_own_name() {
        let named = network(serde_json::json!({
            "Id": "0123456789abcdef0123", "Driver": "bridge", "Internal": true,
            "Options": {"com.docker.network.bridge.name": "tinfirm-sbx0",
                        "com.docker.network.bridge.enable_icc": "false"}
        }));
        assert_eq!(bridge_interface(&named).as_deref(), Some("tinfirm-sbx0"));
        assert_eq!(unnamed_bridge_warning("n", &named), None);
        assert_eq!(refused_internal_network("n", &named), None);
        let older = network(serde_json::json!({
            "Id": "0123456789abcdef0123", "Driver": "bridge", "Internal": true,
            "Options": {"com.docker.network.bridge.enable_icc": "false"}
        }));
        assert_eq!(bridge_interface(&older).as_deref(), Some("br-0123456789ab"));
        let warning = unnamed_bridge_warning(EGRESS_NETWORK, &older).unwrap();
        assert!(
            warning.contains("br-0123456789ab")
                && warning.contains("docker network rm tinfirm-sandbox-egress"),
            "{warning}"
        );
        let default = network(serde_json::json!({
            "Id": "ffff", "Driver": "bridge",
            "Options": {"com.docker.network.bridge.name": "docker0"}
        }));
        assert_eq!(bridge_interface(&default).as_deref(), Some("docker0"));
        assert!(
            refused_internal_network("bridge", &default)
                .unwrap()
                .contains("not internal")
        );
        let icc = network(serde_json::json!({"Id": "ffff", "Driver": "bridge", "Internal": true}));
        assert!(
            refused_internal_network("x", &icc)
                .unwrap()
                .contains("talk to each other")
        );
        let macvlan = network(serde_json::json!({"Id": "ffff", "Driver": "macvlan"}));
        assert_eq!(bridge_interface(&macvlan), None);
        // Internal, with the bridge driver's option, but of another driver: refused.
        let other = network(serde_json::json!({
            "Id": "ffff", "Driver": "macvlan", "Internal": true,
            "Options": {"com.docker.network.bridge.enable_icc": "false"}
        }));
        assert!(
            refused_internal_network("x", &other)
                .unwrap()
                .contains("does not use the bridge driver (it uses macvlan)")
        );
        let unnamed = network(serde_json::json!({"Id": "ffff", "Internal": true}));
        assert!(
            refused_internal_network("x", &unnamed)
                .unwrap()
                .contains("none named")
        );
    }
}
