//! `tinfirm-runner-host`: the Tinfirm runner host CLI (docs/archive/v1/CONVENTIONS.md §15.2).

use std::io::{BufRead, IsTerminal, Write};
use std::path::PathBuf;
use std::process::ExitCode;

use anyhow::{Context, Result, bail};
use chrono::Utc;
use clap::{Args, Parser, Subcommand, ValueEnum};
use tinfirm_protocol::{CredentialKind, MAX_CAPACITY, MAX_HOST_CAPACITY, Runtime, Secret};
use tinfirm_runner_host::bridge::BridgeOptions;
use tinfirm_runner_host::config::{self, HostConfig};
use tinfirm_runner_host::credentials::{
    self, Credential, CredentialStore, DEFAULT_API_KEY_POOL, DEFAULT_CLAUDE_POOL,
    DEFAULT_CODEX_POOL,
};
use tinfirm_runner_host::egress_proxy::EgressSettings;
use tinfirm_runner_host::host::{self, Host, HostOptions, Shared};
use tinfirm_runner_host::isolation::{self, Sandboxes};
use tinfirm_runner_host::maintenance::{self, DeleteReason, MirrorReport, Policy};
use tinfirm_runner_host::mirror::Mirrors;
use tinfirm_runner_host::model_proxy::ModelProxySettings;
use tinfirm_runner_host::paths::Paths;
use tinfirm_runner_host::sandbox::{self, Executor, SandboxSettings};
use tinfirm_runner_host::util::format_bytes;
use tinfirm_runner_host::{connection, docker, git, images, secure_fs};
use tokio_util::sync::CancellationToken;

#[derive(Parser)]
#[command(
    name = "tinfirm-runner-host",
    version = tinfirm_runner_host::version::display(),
    about = "Tinfirm runner host: runs Tinfirm agents in local Docker sandboxes"
)]
struct Cli {
    /// Config directory (default: $XDG_CONFIG_HOME/tinfirm-runner or ~/.config/tinfirm-runner).
    #[arg(long, global = true, env = "TINFIRM_RUNNER_CONFIG_DIR")]
    config_dir: Option<PathBuf>,
    /// Data directory (default: $XDG_DATA_HOME/tinfirm-runner or ~/.local/share/tinfirm-runner).
    #[arg(long, global = true, env = "TINFIRM_RUNNER_DATA_DIR")]
    data_dir: Option<PathBuf>,
    /// Log filter (tracing EnvFilter syntax).
    #[arg(
        long,
        global = true,
        env = "TINFIRM_RUNNER_LOG",
        default_value = "info"
    )]
    log: String,
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Store the server URL and the runner host token shown at registration.
    Login {
        #[arg(long)]
        server: String,
        /// The `tfr_…` token. Better omitted: it is then read from the terminal without echo,
        /// or from stdin (`… login --server URL < token-file`). On the command line it shows in
        /// the process list and the shell's history.
        #[arg(long)]
        token: Option<String>,
    },
    /// Manage the model credentials of this host.
    #[command(subcommand)]
    Credential(CredentialCommand),
    /// Build the runner images locally.
    #[command(subcommand)]
    Images(ImagesCommand),
    /// Check this host's setup as `run` would start it, with the same options and environment:
    /// its directories, the reader's and the front's confinement, git, the credentials and the
    /// server connection; Docker, its images, the sandboxes' network (a probe of what a sandbox
    /// reaches) and what the sandbox's user writes with the Docker executor, and the VM driver
    /// (its configuration, a `verify` of the template and its room) with `--executor vm`,
    /// which needs no Docker.
    Doctor {
        /// The ceiling `run` starts with: with --executor vm, the driver must have room for it,
        /// as at `run`'s start.
        #[arg(long, default_value_t = 2, value_parser = clap::value_parser!(u32).range(1..=i64::from(MAX_HOST_CAPACITY)))]
        max_concurrent_runs: u32,
        #[command(flatten)]
        login: LoginArgs,
        #[command(flatten)]
        sandbox: SandboxArgs,
        // Boxed: the variant would be far larger than the enum's others.
        #[command(flatten)]
        vm: Box<VmArgs>,
    },
    /// Inspect and prune the host's repository mirrors.
    #[command(subcommand)]
    Mirrors(MirrorsCommand),
    /// Connect to the server and run agents. SIGTERM or Ctrl-C cancels the active runs;
    /// SIGHUP (or `drain`) lets them finish, then exits with status 0.
    Run {
        /// The most runs at once on this host: a ceiling, 1 to 16 with Docker, up to 1000 with
        /// `--executor vm` (each run a VM of its own, so the provider's quota bounds it). Members
        /// can lower it in Tinfirm, never raise it.
        #[arg(long, default_value_t = 2, value_parser = clap::value_parser!(u32).range(1..=i64::from(MAX_HOST_CAPACITY)))]
        max_concurrent_runs: u32,
        /// The runner protocol version to speak with the server: 2 (the generic request
        /// frame, server-executed tools, /output) or 1 (for a server from before
        /// protocol v2). Default: `protocolVersion` of config.json, or 2.
        #[arg(long, env = "TINFIRM_RUNNER_PROTOCOL_VERSION", value_parser = clap::value_parser!(u32).range(1..=2))]
        protocol_version: Option<u32>,
        #[command(flatten)]
        login: LoginArgs,
        /// Do not rebuild the runner images when they were built from other Dockerfiles or
        /// build arguments than this binary's (for hosts whose images are built otherwise).
        #[arg(
            long,
            env = "TINFIRM_RUNNER_NO_IMAGE_REBUILD",
            value_parser = clap::builder::BoolishValueParser::new()
        )]
        no_image_rebuild: bool,
        /// The largest file an agent's upload may have (`save_artifact`, a file of /output), in
        /// bytes: a larger one is refused on its size before it is read. Default: 26214400
        /// (25 MiB), the server's default TINFIRM_ATTACHMENT_MAX_FILE_SIZE; set it to the
        /// server's value when the server's differs. At most 104857600 (100 MiB).
        #[arg(
            long,
            env = "TINFIRM_RUNNER_UPLOAD_MAX_BYTES",
            value_name = "BYTES",
            default_value_t = tinfirm_runner_host::attachments::DEFAULT_UPLOAD_MAX_BYTES,
            value_parser = clap::value_parser!(u64).range(1..=tinfirm_runner_host::mcp::MAX_UPLOAD_BYTES)
        )]
        upload_max_bytes: u64,
        /// Which client pushes a run's work: `git` (the default), `git push` with the run's git
        /// token in its environment; or `host`, the runner host's own receive-pack client, which
        /// has the objects packed by a process without the token (a reader, with
        /// --sandbox-bridge or --executor vm) and sends them itself, so that the token is in no
        /// process that reads a sandbox's objects. `host` has been checked against a git server
        /// run for the test and, for a new branch, GitHub, and not yet against GitLab, Gitea or
        /// Azure DevOps: turn it on only to test it.
        #[arg(
            long,
            env = "TINFIRM_RUNNER_PUSH_CLIENT",
            value_enum,
            default_value_t = PushClientChoice::Git
        )]
        push_client: PushClientChoice,
        #[command(flatten)]
        sandbox: SandboxArgs,
        // Boxed: the variant would be far larger than the enum's others.
        #[command(flatten)]
        vm: Box<VmArgs>,
    },
    /// Ask the `run` of this config directory to drain: take no new runs, let the active
    /// ones finish, then exit. Waits until it has exited.
    Drain {
        /// Return right after asking; do not wait for `run` to exit.
        #[arg(long)]
        no_wait: bool,
    },
    /// The TLS identities of sandbox nodes (ADR-0112): the certificate and key this host
    /// presents to a node agent, and the pins that each side names. The files are those of
    /// `tinfirm-node-agent identity` and `fingerprint`: either binary reads the other's.
    #[command(subcommand)]
    Node(NodeCommand),
    /// The sandbox's side of the sandbox bridge (ADR-0095). `run --sandbox-bridge` starts it in
    /// each sandbox, with its settings in the TINFIRM_BRIDGE_* variables; it is not run by hand.
    #[command(hide = true)]
    Bridge,
    /// A VM driver of this binary (ADR-0096): `run --executor vm --vm-driver digitalocean`
    /// starts it and speaks the driver protocol on its stdin and stdout; it is not run by hand.
    #[command(hide = true)]
    VmDriver {
        #[command(subcommand)]
        driver: VmDriverCommand,
    },
    /// In a run's pod of the `pod` driver (ADR-0115 decision 2): runs the run's VM with
    /// Firecracker as the pod's unprivileged user, and relays the pod's bridge port to it. The
    /// pod's specification starts it, `vm-pod ready` as its readiness probe and `vm-pod
    /// tap-setup` as its init container; it is not run by hand.
    #[command(hide = true)]
    VmPod {
        #[command(subcommand)]
        step: Option<VmPodStep>,
    },
    /// In a sandbox VM (ADR-0096): reads the VM's user data and runs the run's container with
    /// the sandbox bridge. The VM's image starts it at boot; it is not run by hand.
    #[command(hide = true)]
    VmBoot {
        /// Where the user data is: the metadata service's URL (http://), a user-data disk
        /// (`disk:/dev/vdb`), a file, or `auto`: the source that the kernel command line names
        /// (`tinfirm.user-data=`, a sandbox node's VM) or else DigitalOcean's metadata service.
        #[arg(long, default_value = tinfirm_runner_host::vm_boot::AUTO)]
        user_data: String,
        /// The bridge binary to mount into the container (default: this one).
        #[arg(long)]
        bridge: Option<PathBuf>,
    },
    /// The front process of a sandbox (ADR-0112, path C): confined, it parses what the sandbox
    /// sends in `run`'s place. `run` starts one per sandbox with --sandbox-bridge or --executor
    /// vm, and its probe at its start; `doctor` starts its probe. It is not run by hand.
    #[command(hide = true)]
    Front {
        /// Confine as a front does, try what a front must be refused, and answer on stdout.
        #[arg(long, allow_hyphen_values = true)]
        probe: Option<String>,
        /// Serve also where this front cannot confine itself: `run` says so where it took
        /// unconfined fronts at its start (--allow-unconfined-reader).
        #[arg(long)]
        allow_unconfined: bool,
    },
    /// The reader of what a sandbox sends back (ADR-0112, open question 1): `run` starts one
    /// for each archive and git bundle of a run, with no credential, confined to that run's
    /// directories, and reads its answer on stdout; it is not run by hand.
    #[command(hide = true)]
    Reader {
        /// The job, as JSON.
        #[arg(allow_hyphen_values = true)]
        job: String,
    },
}

#[derive(Subcommand)]
enum VmDriverCommand {
    /// DigitalOcean: a Droplet per run, from a private snapshot, in a VPC of the sandboxes'
    /// own, behind a Cloud Firewall on the tag `tinfirm-sandbox`.
    Digitalocean {
        /// The driver's configuration: its API token's file and its templates (runner/README.md).
        #[arg(
            long,
            env = "TINFIRM_DO_CONFIG",
            default_value = "/etc/tinfirm/digitalocean.json"
        )]
        config: PathBuf,
    },
    /// Sandbox nodes (ADR-0112): relays to the node agent of each node, over TLS with a pinned
    /// certificate or over a local socket.
    Node {
        /// The driver's configuration: its nodes and their templates (runner/README.md).
        #[arg(
            long,
            env = "TINFIRM_NODE_DRIVER_CONFIG",
            default_value = tinfirm_runner_host::node::DEFAULT_CONFIG
        )]
        config: PathBuf,
    },
    /// A pod per run in a Kubernetes cluster (ADR-0115 decision 2), in a namespace of the runs'
    /// own, with Firecracker in each pod as an unprivileged user; from the Helm chart's runner
    /// pod, with its ServiceAccount's token.
    Pod {
        /// The driver's configuration: the runs' namespace, the run pod's image, sizes, tap,
        /// devices and workers (ee/runner/tinfirm-runner-host/src/kubernetes/config.rs).
        #[arg(
            long,
            env = tinfirm_runner_host::kubernetes::CONFIG_ENV,
            default_value = tinfirm_runner_host::kubernetes::DEFAULT_CONFIG
        )]
        config: PathBuf,
        /// The directory of the API server's credential: `token`, the runner pod's
        /// ServiceAccount token, which is read for each request, and `ca.crt`, the cluster's CA.
        #[arg(
            long,
            env = "TINFIRM_KUBERNETES_API_DIR",
            default_value = tinfirm_runner_host::kubernetes::DEFAULT_API_DIR
        )]
        kubernetes_api: PathBuf,
    },
}

/// The steps of a run's pod after `vm-pod` (crate::kubernetes::spec::vm_pod); without one,
/// `vm-pod` runs the VM.
#[derive(Subcommand)]
enum VmPodStep {
    /// The readiness probe: succeeds once the guest's bridge has accepted.
    Ready,
    /// The init container of the variant without Multus: makes the VM's tap.
    TapSetup,
}

/// The server and the host's token from the environment, in place of `login`'s config.json:
/// `run` connects with them, and `doctor` checks them, so that both read the same settings.
#[derive(Args)]
struct LoginArgs {
    /// The server's URL, with --token-file, in place of `login`'s config.json: for a host
    /// whose settings come from its environment, such as the Helm chart's runner pod
    /// (ADR-0101). https only, as `login` takes it.
    #[arg(
        long,
        env = "TINFIRM_RUNNER_SERVER",
        value_name = "URL",
        requires = "token_file"
    )]
    server: Option<String>,
    /// The file that holds the host's token (`tfr_…`), with --server: a mounted secret. It is
    /// read once, at the start, and the token is in no setting of the process.
    #[arg(
        long,
        env = "TINFIRM_RUNNER_TOKEN_FILE",
        value_name = "FILE",
        requires = "server"
    )]
    token_file: Option<PathBuf>,
}

impl LoginArgs {
    /// The host's configuration: from `--server` and `--token-file` when both are given
    /// ([`HostConfig::from_token_file`]), else `login`'s config.json.
    fn config(&self, paths: &Paths) -> Result<HostConfig> {
        match (&self.server, &self.token_file) {
            (Some(server), Some(token_file)) => HostConfig::from_token_file(server, token_file),
            _ => HostConfig::load(paths),
        }
    }
}

/// How `run` creates the sandboxes (docs/archive/v1/CONVENTIONS.md §15.3, ADR-0025).
#[derive(Args)]
struct SandboxArgs {
    /// Docker runtime of the sandbox containers, for example `kata` (Kata Containers: every
    /// sandbox is a microVM). Docker must have it registered. Default: Docker's default
    /// runtime (runc).
    #[arg(long, env = "TINFIRM_RUNNER_SANDBOX_RUNTIME", value_name = "NAME")]
    sandbox_runtime: Option<String>,
    /// Give the agent its own Docker daemon in the sandbox (Testcontainers, docker compose,
    /// image builds). The container then has every capability and no seccomp or AppArmor
    /// profile, so this needs a `kata…` --sandbox-runtime: under runc that is root on this
    /// machine.
    #[arg(
        long,
        env = "TINFIRM_RUNNER_SANDBOX_DOCKER",
        value_parser = clap::builder::BoolishValueParser::new()
    )]
    sandbox_docker: bool,
    /// Extra environment of every sandbox, such as TINFIRM_SANDBOX_* mirror settings or
    /// HTTPS_PROXY; repeatable. NEVER credentials: the agent can read the values, they show
    /// in `docker inspect`, and they are not redacted. The environment variable takes one
    /// KEY=VALUE per line.
    // Parsed in `run`, not by clap: clap's error repeats a refused value, and a value refused
    // for looking like a credential must not end up in a terminal or a journal.
    #[arg(
        long = "sandbox-env",
        env = "TINFIRM_RUNNER_SANDBOX_ENV",
        value_name = "KEY=VALUE",
        value_delimiter = '\n'
    )]
    sandbox_env: Vec<String>,
    /// Deprecated, no effect: the sandboxes reach the network only through the egress proxy of
    /// this host by default (ADR-0044, ADR-0119), and --open-network turns it off. Still
    /// accepted, with a line in the log, so that service files that set it keep working; set to
    /// 0 or false, it turns the proxy off as --open-network does, with a warning.
    // `Option`: an operator who sets it to 0 to turn the proxy off gets an open network, warned.
    #[arg(
        long,
        env = "TINFIRM_RUNNER_EGRESS_PROXY",
        value_name = "BOOL",
        num_args = 0..=1,
        require_equals = true,
        default_missing_value = "true",
        value_parser = clap::builder::BoolishValueParser::new()
    )]
    egress_proxy: Option<bool>,
    /// Give the sandboxes of the Docker executor an open network: no egress proxy, Docker's
    /// default bridge (or TINFIRM_RUNNER_SANDBOX_NETWORK), and a direct route to any host, this
    /// machine's services and the cloud's metadata service among them (ADR-0119, threat model
    /// R24). For Docker Desktop and engines in a VM, where the proxy cannot work, and for
    /// sandboxes that must use a proxy of your own. Without it, the sandboxes reach only the
    /// agent's model, the package mirrors of --sandbox-env and the --egress-allow hosts.
    #[arg(
        long,
        env = "TINFIRM_RUNNER_OPEN_NETWORK",
        value_parser = clap::builder::BoolishValueParser::new()
    )]
    open_network: bool,
    /// A host that sandboxes may connect to, in addition: HOST[:PORT] (443 unless given;
    /// `:*` is every port), `*.example.com` for its subdomains, or an IP address; repeatable.
    /// The environment variable takes one entry per line. Not with --open-network.
    #[arg(
        long = "egress-allow",
        env = "TINFIRM_RUNNER_EGRESS_ALLOW",
        value_name = "HOST[:PORT]",
        value_delimiter = '\n'
    )]
    egress_allow: Vec<String>,
    /// Let the egress proxy admit any host on any port whose addresses are public: for hosts
    /// whose agents need the open internet, short of --open-network. Loopback, link-local, the
    /// cloud's metadata services and private addresses (RFC 1918, 100.64.0.0/10, fc00::/7)
    /// stay refused for such a destination, --egress-allow-private or not, and the sandboxes
    /// still reach nothing but through the proxy. Not with --open-network.
    #[arg(
        long,
        env = "TINFIRM_RUNNER_EGRESS_ALLOW_PUBLIC",
        value_parser = clap::builder::BoolishValueParser::new()
    )]
    egress_allow_public: bool,
    /// Let the model gateway that the model proxy reaches, and the --egress-allow hosts
    /// (registries), have private addresses (RFC 1918, 100.64.0.0/10, fc00::/7), for hosts
    /// inside your network. Loopback and link-local addresses (cloud metadata) stay refused (a
    /// gateway on this machine: --model-proxy-local-gateway).
    #[arg(
        long,
        env = "TINFIRM_RUNNER_EGRESS_ALLOW_PRIVATE",
        value_parser = clap::builder::BoolishValueParser::new()
    )]
    egress_allow_private: bool,
    /// Deprecated, no effect: the model proxy is always on, and nothing turns it off. A run whose
    /// model access has a base URL (an anthropic or openai gateway, such as LiteLLM) reaches it
    /// through a listener of this host, which adds the key; the sandbox gets that listener and a
    /// dummy key. Still accepted, with a line in the log, so that service files that set it keep
    /// working; it goes in a later release.
    // `Option`: an operator who sets it to 0 to turn the proxy off is told too.
    #[arg(
        long,
        env = "TINFIRM_RUNNER_MODEL_PROXY",
        value_name = "BOOL",
        num_args = 0..=1,
        require_equals = true,
        default_missing_value = "true",
        value_parser = clap::builder::BoolishValueParser::new()
    )]
    model_proxy: Option<bool>,
    /// The one model gateway on this machine, such as the bundled LiteLLM: its https origin
    /// (https://HOST[:PORT], no path). A run whose gateway has exactly this origin may reach it
    /// on loopback and this machine's own addresses, which the model proxy refuses for every other
    /// gateway; the listener's own address and cloud metadata stay refused.
    // Checked in `run`, not by clap: its error would repeat a value that may hold a password.
    #[arg(
        long,
        env = "TINFIRM_RUNNER_MODEL_PROXY_LOCAL_GATEWAY",
        value_name = "ORIGIN"
    )]
    model_proxy_local_gateway: Option<String>,
    /// Run the agent over the sandbox bridge (ADR-0095): the container runs this binary,
    /// mounted read-only, as `bridge`, which connects back to this host over pinned TLS and
    /// starts the adapter. The run's credentials then reach the adapter over the bridge, not
    /// through the container's settings (`docker inspect`). Needs a static Linux build of the
    /// runner host for the sandboxes' architecture (the release binaries are), or
    /// TINFIRM_RUNNER_BRIDGE_BINARY naming one.
    #[arg(
        long,
        env = "TINFIRM_RUNNER_SANDBOX_BRIDGE",
        value_parser = clap::builder::BoolishValueParser::new()
    )]
    sandbox_bridge: bool,
    /// With --sandbox-bridge, the ports from which each sandbox's bridge listener takes one,
    /// as FROM-TO (both included), on the sandbox network's gateway: what a host firewall
    /// between the sandboxes and this host must admit. Without it the system picks each port
    /// from its range for local ports (net.ipv4.ip_local_port_range). A range with no free
    /// port fails the run that needs one.
    #[arg(
        long,
        env = "TINFIRM_RUNNER_SANDBOX_BRIDGE_PORTS",
        value_name = "FROM-TO",
        value_parser = tinfirm_runner_host::bridge::parse_port_range
    )]
    sandbox_bridge_ports: Option<(u16, u16)>,
    /// Run sandboxes over the bridge although this system cannot confine the reader of what
    /// they send back or the front process of each sandbox (Landlock 2 and seccomp: Linux 5.19
    /// or later). Without it, a host with --sandbox-bridge or --executor vm refuses to start on
    /// such a system. With it, the reader and the fronts still run as processes of their own
    /// without a token, but a flaw in the reader's reading of a sandbox's archive or git bundle,
    /// or in a front's parsing of its sandbox's bridge or of the HTTP to its proxies, reaches
    /// every file of this host's user, the host's token and stored credentials among them, and
    /// can end `run` with a signal.
    #[arg(
        long,
        env = "TINFIRM_RUNNER_ALLOW_UNCONFINED_READER",
        value_parser = clap::builder::BoolishValueParser::new()
    )]
    allow_unconfined_reader: bool,
}

/// `run --push-client`.
#[derive(Clone, Copy, PartialEq, Eq, ValueEnum)]
enum PushClientChoice {
    /// `git push`, with the run's git token in its environment.
    Git,
    /// The runner host's own receive-pack client: the token stays in `run`, and a process
    /// without it packs the objects. Not yet checked against GitLab, Gitea or Azure DevOps.
    Host,
}

impl From<PushClientChoice> for tinfirm_runner_host::git_push::PushClient {
    fn from(choice: PushClientChoice) -> Self {
        match choice {
            PushClientChoice::Git => tinfirm_runner_host::git_push::PushClient::Git,
            PushClientChoice::Host => tinfirm_runner_host::git_push::PushClient::Host,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, ValueEnum)]
enum ExecutorChoice {
    /// Containers of this machine's Docker.
    Docker,
    /// A fresh VM per run, created and deleted through --vm-driver (ADR-0096).
    Vm,
}

#[derive(Clone, Copy, PartialEq, Eq, ValueEnum)]
enum ImageVersionChoice {
    /// The run goes on, and the host warns once for each build it sees.
    Warn,
    /// The VM is deleted, and its run fails.
    Refuse,
}

/// `--isolation-level`: the levels an operator may state (ADR-0113); `container` is what a
/// host of a driver of the operator's own reports without a statement, and the Docker
/// executor's, which the host derives itself.
#[derive(Clone, Copy, PartialEq, Eq, ValueEnum)]
enum StatedLevel {
    /// The VMs run on other machines than this host, which hold no credential.
    Machine,
    /// Each VM's VMM runs in a jail of its own on this machine.
    VmJail,
}

/// `--isolation-hardened`.
#[derive(Clone, Copy, PartialEq, Eq, ValueEnum)]
enum HardenedChoice {
    Yes,
    No,
    /// No machine of yours runs the VMs.
    None,
}

impl StatedLevel {
    fn level(self) -> tinfirm_protocol::IsolationTier {
        match self {
            StatedLevel::Machine => tinfirm_protocol::IsolationTier::Machine,
            StatedLevel::VmJail => tinfirm_protocol::IsolationTier::VmJail,
        }
    }
}

impl HardenedChoice {
    fn hardened(self) -> tinfirm_protocol::Hardened {
        match self {
            HardenedChoice::Yes => tinfirm_protocol::Hardened::Yes,
            HardenedChoice::No => tinfirm_protocol::Hardened::No,
            HardenedChoice::None => tinfirm_protocol::Hardened::None,
        }
    }
}

/// The operator's statement of the level, from `level` and `hardened` (`no` by default).
fn stated_isolation(
    level: Option<StatedLevel>,
    hardened: Option<HardenedChoice>,
) -> Option<isolation::Stated> {
    level.map(|level| isolation::Stated {
        level: level.level(),
        hardened: hardened.unwrap_or(HardenedChoice::No).hardened(),
    })
}

/// Where `run` creates the sandboxes: Docker on this machine, or a VM per run (ADR-0096).
#[derive(Args)]
struct VmArgs {
    /// Where the sandboxes run: `docker`, containers of this machine's Docker, or `vm`, a
    /// fresh VM per run from --vm-template, created and deleted through --vm-driver and
    /// never reused. With `vm` this host needs no Docker, every agent runs over the sandbox
    /// bridge, which this host dials, and the egress proxy is always on.
    #[arg(
        long,
        env = "TINFIRM_RUNNER_EXECUTOR",
        value_enum,
        default_value_t = ExecutorChoice::Docker
    )]
    executor: ExecutorChoice,
    /// The VM driver (--executor vm): `digitalocean`, `node` or `pod`, this binary's own
    /// drivers, or the command line of another (split at white space). It holds the provider's
    /// credential; this host holds none. DigitalOcean's driver and `pod` (a pod per run in the
    /// Kubernetes cluster this host runs in, ADR-0115) are part of elastic runners (Pro and
    /// Enterprise): the server refuses a host with one unless its licence holds them. The `node`
    /// driver (sandbox nodes, ADR-0112) and your own driver need no licence.
    #[arg(long, env = "TINFIRM_RUNNER_VM_DRIVER", value_name = "COMMAND")]
    vm_driver: Option<String>,
    /// The driver's template that every VM is created from (--executor vm): image, size,
    /// network and firewall, as the driver's configuration names them.
    #[arg(long, env = "TINFIRM_RUNNER_VM_TEMPLATE", value_name = "NAME")]
    vm_template: Option<String>,
    /// The port where the sandbox's bridge listens in the VM, which the template's firewall
    /// opens to this host alone.
    #[arg(long, env = "TINFIRM_RUNNER_VM_PORT", default_value_t = tinfirm_runner_host::vm::DEFAULT_PORT)]
    vm_port: u16,
    /// How long a VM may take from its creation to its bridge's first connection, in seconds.
    #[arg(
        long,
        env = "TINFIRM_RUNNER_VM_START_TIMEOUT",
        value_name = "SECONDS",
        default_value_t = 900,
        value_parser = clap::value_parser!(u64).range(30..=3600)
    )]
    vm_start_timeout: u64,
    /// Something more that a VM must not reach, tried from inside before each agent starts,
    /// besides the internet and the metadata services' credentials: `tcp:HOST:PORT`,
    /// `dns:NAME` or `http://HOST[:PORT]/PATH` (a database, another network of yours);
    /// repeatable. The environment variable takes one per line.
    #[arg(
        long = "vm-probe",
        env = "TINFIRM_RUNNER_VM_PROBE",
        value_name = "CHECK",
        value_delimiter = '\n'
    )]
    vm_probe: Vec<String>,
    /// What to do with a VM whose image another build of the runner host made, so whose
    /// runner images are not those this host would build (ADR-0101): `warn` (once for each
    /// build), or `refuse` (the VM is deleted, and its run fails). Rebuild the VM image with
    /// this host's binary after every upgrade.
    #[arg(
        long,
        env = "TINFIRM_RUNNER_VM_IMAGE_VERSION",
        value_enum,
        default_value_t = ImageVersionChoice::Warn
    )]
    vm_image_version: ImageVersionChoice,
    /// The level of isolation this host reports with a VM driver of your own, which it cannot
    /// see itself (ADR-0113): `machine` when the VMs run on other machines than this host,
    /// which hold no credential; `vm-jail` when each VM's VMM runs in a jail of its own on this
    /// machine. Without it such a host reports `container`, and the server places its runs as
    /// on a container host. Refused with the Docker executor, `--vm-driver digitalocean` and
    /// `--vm-driver node`, whose level this host derives itself, and `--vm-driver pod`, whose
    /// configuration states it.
    #[arg(
        long,
        env = "TINFIRM_RUNNER_ISOLATION_LEVEL",
        value_enum,
        value_name = "LEVEL"
    )]
    isolation_level: Option<StatedLevel>,
    /// Whether the machines that run those VMs are hardened beyond the jail (ADR-0113): `yes`,
    /// `no`, or `none` when no machine of yours runs them. Only with --isolation-level
    /// [default: no].
    #[arg(
        long,
        env = "TINFIRM_RUNNER_ISOLATION_HARDENED",
        value_enum,
        requires = "isolation_level"
    )]
    isolation_hardened: Option<HardenedChoice>,
    /// The most ready VMs that Tinfirm may ask this host to keep (--executor vm, ADR-0098):
    /// each is created, booted and probed before a run comes, which then starts in seconds,
    /// and each costs while it waits. Tinfirm's admins set how many, never more than this.
    /// They count against --max-concurrent-runs. 0, the default, turns them off: every run
    /// starts cold. Ready VMs are part of elastic runners (Pro and Enterprise): above 0, the
    /// server refuses this host unless its licence holds them.
    #[arg(
        long,
        env = "TINFIRM_RUNNER_POOL_MAX_READY",
        default_value_t = 0,
        value_parser = clap::value_parser!(u32).range(0..=1000)
    )]
    pool_max_ready: u32,
    /// The runtime whose runner image the ready VMs start: a run of another runtime starts
    /// cold. `any`: every run starts from the multi-runtime image (`images build --runtime
    /// multi`, ADR-0101), so the ready VMs serve every runtime.
    #[arg(
        long,
        env = "TINFIRM_RUNNER_POOL_RUNTIME",
        value_enum,
        default_value_t = PoolRuntime::Claude
    )]
    pool_runtime: PoolRuntime,
    /// One more ready VM per this many busy ones, on top of Tinfirm's count; 0 is off.
    #[arg(
        long,
        env = "TINFIRM_RUNNER_POOL_HEADROOM",
        value_name = "BUSY",
        default_value_t = 0
    )]
    pool_headroom: u32,
    /// A ready VM older than this is replaced by a new one, in minutes.
    #[arg(
        long,
        env = "TINFIRM_RUNNER_POOL_MAX_AGE",
        value_name = "MINUTES",
        default_value_t = 360,
        value_parser = clap::value_parser!(u64).range(10..=10080)
    )]
    pool_max_age: u64,
    /// Ready VMs above Tinfirm's count for this long are deleted, in minutes: the end of a
    /// schedule's window scales the pool down by itself.
    #[arg(
        long,
        env = "TINFIRM_RUNNER_POOL_COOL_DOWN",
        value_name = "MINUTES",
        default_value_t = 10,
        value_parser = clap::value_parser!(u64).range(0..=1440)
    )]
    pool_cool_down: u64,
    /// How early a scheduled window of ready VMs may start filling, in minutes: the host's
    /// measured cold start, at most this.
    #[arg(
        long,
        env = "TINFIRM_RUNNER_POOL_LEAD_TIME_MAX",
        value_name = "MINUTES",
        default_value_t = 30,
        value_parser = clap::value_parser!(u64).range(0..=240)
    )]
    pool_lead_time_max: u64,
}

/// `--pool-runtime`.
#[derive(Clone, Copy, PartialEq, Eq, ValueEnum)]
enum PoolRuntime {
    Claude,
    Codex,
    Pi,
    Opencode,
    Any,
}

impl PoolRuntime {
    /// The runtime of the pool's image; `None` for `any`, the multi-runtime image.
    fn runtime(self) -> Option<Runtime> {
        match self {
            PoolRuntime::Claude => Some(Runtime::ClaudeCode),
            PoolRuntime::Codex => Some(Runtime::Codex),
            PoolRuntime::Pi => Some(Runtime::Pi),
            PoolRuntime::Opencode => Some(Runtime::Opencode),
            PoolRuntime::Any => None,
        }
    }
}

impl VmArgs {
    /// The VM executor's options and its ready VMs', with `--executor vm`.
    fn options(
        &self,
    ) -> Result<
        Option<(
            tinfirm_runner_host::vm::VmOptions,
            tinfirm_runner_host::ready_vms::ReadyVmOptions,
        )>,
    > {
        use tinfirm_runner_host::vm::{DriverCommand, VmOptions, parse_probe};
        if self.executor == ExecutorChoice::Docker {
            if self.vm_driver.is_some() || self.vm_template.is_some() {
                tracing::warn!(
                    "--vm-driver and --vm-template have no effect without --executor vm"
                );
            }
            if self.pool_runtime == PoolRuntime::Any {
                // A Docker host starts each run's own image; only a pool needs them all in one.
                tracing::warn!("--pool-runtime any has no effect without --executor vm");
            }
            return Ok(None);
        }
        let driver = self.vm_driver.as_deref().context(
            "--executor vm needs --vm-driver (`digitalocean`, or the command of a driver)",
        )?;
        let template = self
            .vm_template
            .clone()
            .filter(|t| !t.trim().is_empty())
            .context("--executor vm needs --vm-template, the driver's template of the VMs")?;
        if self.vm_port == 0 {
            bail!("--vm-port must not be 0");
        }
        let mut options = VmOptions::new(DriverCommand::parse(driver)?, template);
        options.port = self.vm_port;
        options.start_timeout = std::time::Duration::from_secs(self.vm_start_timeout);
        options.image_version = match self.vm_image_version {
            ImageVersionChoice::Warn => tinfirm_runner_host::vm::ImageVersion::Warn,
            ImageVersionChoice::Refuse => tinfirm_runner_host::vm::ImageVersion::Refuse,
        };
        for check in self.vm_probe.iter().filter(|c| !c.trim().is_empty()) {
            options
                .probe
                .push(parse_probe(check).map_err(|e| anyhow::anyhow!("--vm-probe: {e}"))?);
        }
        // A run pod must not reach the cluster's API server, which this pod reaches.
        if matches!(
            options.driver.builtin,
            Some(tinfirm_runner_host::vm::Builtin::Pod { .. })
        ) {
            options
                .probe
                .extend(tinfirm_runner_host::kubernetes::probe());
        }
        let pool = tinfirm_runner_host::ready_vms::ReadyVmOptions {
            max_ready: self.pool_max_ready,
            headroom: self.pool_headroom,
            max_age: std::time::Duration::from_secs(self.pool_max_age * 60),
            cool_down: std::time::Duration::from_secs(self.pool_cool_down * 60),
            runtime: self.pool_runtime.runtime().unwrap_or(Runtime::ClaudeCode),
            multi_runtime: self.pool_runtime.runtime().is_none(),
            lead_time_max: std::time::Duration::from_secs(self.pool_lead_time_max * 60),
        };
        Ok(Some((options, pool)))
    }
}

/// Parses `KEY=VALUE` entries with `parse`, skipping blank ones (such as the line after the
/// last newline of `TINFIRM_RUNNER_SANDBOX_ENV`). Errors name the option, never the value.
fn parse_entries(
    option: &str,
    entries: &[String],
    parse: fn(&str) -> std::result::Result<(String, String), String>,
) -> Result<Vec<(String, String)>> {
    entries
        .iter()
        .filter(|entry| !entry.trim().is_empty())
        .map(|entry| parse(entry).map_err(|e| anyhow::anyhow!("{option}: {e}")))
        .collect()
}

#[derive(Subcommand)]
enum CredentialCommand {
    /// Add a credential.
    #[command(subcommand)]
    Add(AddCredential),
    /// List credentials (metadata only).
    List,
    /// Remove a credential.
    Remove { label: String },
}

#[derive(Args)]
struct LabelArgs {
    #[arg(long)]
    label: String,
}

#[derive(Subcommand)]
enum AddCredential {
    /// A Claude Pro/Max login: runs Claude Code's own sign-in (`claude auth login`) into a
    /// directory of this host, which each run mounts into its sandbox; the host holds no token.
    Claude {
        #[command(flatten)]
        label: LabelArgs,
        /// The most runs at once with this login, 1 to 16: a ceiling. Members can lower it
        /// in Tinfirm, never raise it. The runs share the one login; Claude Code renews it
        /// in place and every run reads the renewed file.
        #[arg(long, default_value_t = DEFAULT_CLAUDE_POOL)]
        pool: u32,
    },
    /// A ChatGPT Plus/Pro login for Codex (`codex login` into a dedicated CODEX_HOME).
    Codex {
        #[command(flatten)]
        label: LabelArgs,
        /// Use the device-code flow (for machines without a browser).
        #[arg(long)]
        device_auth: bool,
        /// The most runs at once with this login, 1 to 16: a ceiling. Members can lower it
        /// in Tinfirm, never raise it. The runs share the one login; Codex renews it in
        /// place and re-reads the file before each renewal, so one renewal serves them all.
        #[arg(long, default_value_t = DEFAULT_CODEX_POOL)]
        pool: u32,
    },
    /// An Anthropic API key (Claude Code, pi, OpenCode).
    AnthropicApiKey {
        #[command(flatten)]
        label: LabelArgs,
        /// The most runs at once with this key, 1 to 16 (a ceiling).
        #[arg(long, default_value_t = DEFAULT_API_KEY_POOL)]
        pool: u32,
    },
    /// An OpenAI API key (Codex, pi, OpenCode).
    OpenaiApiKey {
        #[command(flatten)]
        label: LabelArgs,
        /// The most runs at once with this key, 1 to 16 (a ceiling).
        #[arg(long, default_value_t = DEFAULT_API_KEY_POOL)]
        pool: u32,
    },
}

#[derive(Subcommand)]
enum NodeCommand {
    /// Write a new key (PKCS #8 DER, mode 0600) and its self-signed certificate (DER), and print
    /// the certificate's SHA-256: the pin that the node agent's `clientSha256` names. Neither
    /// file may exist.
    Identity {
        /// The certificate file to write.
        #[arg(long)]
        cert: PathBuf,
        /// The key file to write.
        #[arg(long)]
        key: PathBuf,
    },
    /// Print the SHA-256 of a certificate (DER): its pin, as `nodeSha256` and `clientSha256`
    /// name it.
    Fingerprint {
        /// The certificate file.
        #[arg(long)]
        cert: PathBuf,
    },
}

#[derive(Subcommand)]
enum MirrorsCommand {
    /// List the mirrors: key, size, last use, last gc and repository.
    List,
    /// Delete idle mirrors and collect garbage in the others, like `run` does every 6 hours.
    /// Refused while `run` is active.
    Prune {
        /// Delete mirrors not used for more than N days (default:
        /// TINFIRM_RUNNER_MIRROR_MAX_IDLE_DAYS, or 30).
        #[arg(long, value_name = "N")]
        older_than_days: Option<u32>,
        /// Only show what would be deleted and collected.
        #[arg(long)]
        dry_run: bool,
    },
}

#[derive(Subcommand)]
enum ImagesCommand {
    /// Build tinfirm-runner-base:local and the runtime images from the embedded Dockerfiles.
    /// `--runtime all` builds each runtime's image; `multi` the image with every runtime, for
    /// a pool of ready VMs that serves them all (`run --pool-runtime any`, ADR-0101). The build
    /// arguments and images are recorded (images.json): `run` rebuilds these images with them
    /// when a new binary brings other Dockerfiles.
    Build {
        #[arg(long, value_enum, default_value_t = RuntimeChoice::All)]
        runtime: RuntimeChoice,
        #[arg(long)]
        no_cache: bool,
        /// Set a build argument of the images, such as APT_MIRROR, DOCKER_APT_URL,
        /// NPM_REGISTRY, PIP_INDEX_URL, MAVEN_REPOSITORY_URL or GRADLE_DOWNLOAD_URL for a host
        /// without internet access (runner/README.md); repeatable. Never a credential: the
        /// values stay in the image's history.
        #[arg(long = "build-arg", value_name = "KEY=VALUE")]
        build_args: Vec<String>,
    },
}

#[derive(Clone, Copy, ValueEnum)]
enum RuntimeChoice {
    Claude,
    Codex,
    Pi,
    Opencode,
    All,
    Multi,
}

fn main() -> ExitCode {
    let cli = Cli::parse();
    // The reader confines itself before anything else happens in it: no logging, no runtime.
    if let Command::Reader { job } = &cli.command {
        return tinfirm_runner_host::reader::child_main(job);
    }
    // So does a front.
    if let Command::Front {
        probe,
        allow_unconfined,
    } = &cli.command
    {
        return tinfirm_runner_host::front::child_main(probe.as_deref(), *allow_unconfined);
    }
    // A run pod's program writes its own lines, and its readiness probe runs every second.
    if let Command::VmPod { step } = &cli.command {
        use tinfirm_runner_host::kubernetes::vm_pod;
        return match step {
            None => in_runtime(async { Ok(vm_pod::run().await) }),
            Some(VmPodStep::Ready) => exit_code(vm_pod::ready()),
            Some(VmPodStep::TapSetup) => exit_code(vm_pod::tap_setup()),
        };
    }
    init_tracing(&cli.log);
    if matches!(cli.command, Command::Bridge) {
        return bridge();
    }
    if let Command::VmDriver { driver } = &cli.command {
        return match driver {
            VmDriverCommand::Digitalocean { config } => {
                let config = config.clone();
                in_runtime(async move {
                    tinfirm_runner_host::digitalocean::run(&config).await?;
                    Ok(0)
                })
            }
            VmDriverCommand::Node { config } => {
                let config = config.clone();
                in_runtime(async move {
                    tinfirm_runner_host::node::run(&config).await?;
                    Ok(0)
                })
            }
            VmDriverCommand::Pod {
                config,
                kubernetes_api,
            } => {
                let (config, api) = (config.clone(), kubernetes_api.clone());
                in_runtime(async move {
                    tinfirm_runner_host::kubernetes::pod_driver::run(&config, &api).await?;
                    Ok(0)
                })
            }
        };
    }
    if let Command::VmBoot { user_data, bridge } = &cli.command {
        let (source, bridge) = (user_data.clone(), bridge.clone());
        return in_runtime(async move { tinfirm_runner_host::vm_boot::run(&source, bridge).await });
    }
    let runtime = match tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    {
        Ok(rt) => rt,
        Err(e) => {
            eprintln!("error: cannot start the async runtime: {e}");
            return ExitCode::FAILURE;
        }
    };
    match runtime.block_on(dispatch(cli)) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("error: {e:#}");
            // 1, but after a rejected token and after another process took the host: each
            // has a status of its own, after which the systemd unit does not start `run` again.
            if let Some(advice) = tinfirm_runner_host::exit::advice(&e) {
                eprintln!("{advice}");
            }
            ExitCode::from(tinfirm_runner_host::exit::status(&e))
        }
    }
}

/// A program's exit code as the process's: 1 for one outside 0 to 255.
fn exit_code(code: i32) -> ExitCode {
    ExitCode::from(u8::try_from(code).unwrap_or(1))
}

/// Runs `task` to its end on a runtime of its own; its exit code, or 1 with its error.
fn in_runtime(task: impl std::future::Future<Output = Result<i32>>) -> ExitCode {
    let runtime = match tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    {
        Ok(rt) => rt,
        Err(e) => {
            eprintln!("error: cannot start the async runtime: {e}");
            return ExitCode::FAILURE;
        }
    };
    match runtime.block_on(task) {
        Ok(code) => ExitCode::from(u8::try_from(code).unwrap_or(1)),
        Err(e) => {
            eprintln!("error: {e:#}");
            ExitCode::FAILURE
        }
    }
}

/// `bridge`, in the sandbox: connects to the runner host, starts the adapter when the host
/// says so, and exits with the adapter's code (or one of the bridge's own).
fn bridge() -> ExitCode {
    let code = match tinfirm_bridge::sandbox::Config::from_env() {
        Ok(mut config) => match tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
        {
            Ok(runtime) => {
                // In a VM, what the host checks the VM's image by (ADR-0101).
                config.build = tinfirm_runner_host::images::build_id().to_string();
                runtime.block_on(tinfirm_bridge::sandbox::run(config))
            }
            Err(e) => {
                eprintln!("tinfirm-bridge: cannot start the async runtime: {e}");
                tinfirm_bridge::sandbox::EXIT_FAILED
            }
        },
        Err(e) => {
            eprintln!("tinfirm-bridge: {e:#}");
            tinfirm_bridge::sandbox::EXIT_FAILED
        }
    };
    ExitCode::from(u8::try_from(code).unwrap_or(1))
}

fn init_tracing(filter: &str) {
    let filter = tracing_subscriber::EnvFilter::try_new(filter)
        .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info"));
    // A log line that cannot be written is lost, nothing more. With internal errors on, the
    // subscriber reports the failed write with `eprintln!`, which panics when stderr is gone too
    // (a closed terminal: EIO), and so did the task that logged: a SIGHUP that drained half.
    let _ = tracing_subscriber::fmt()
        .json()
        .with_env_filter(filter)
        .with_writer(std::io::stderr)
        .with_current_span(false)
        .log_internal_errors(false)
        .try_init();
}

fn paths(cli: &Cli) -> Result<Paths> {
    let defaults = Paths::from_env()?;
    Ok(Paths::new(
        cli.config_dir.clone().unwrap_or(defaults.config_dir),
        cli.data_dir.clone().unwrap_or(defaults.data_dir),
    ))
}

async fn dispatch(cli: Cli) -> Result<()> {
    let paths = paths(&cli)?;
    match cli.command {
        Command::Login { server, token } => login(&paths, &server, token),
        Command::Credential(CredentialCommand::Add(add)) => add_credential(&paths, add).await,
        Command::Credential(CredentialCommand::List) => list_credentials(&paths),
        Command::Credential(CredentialCommand::Remove { label }) => {
            if CredentialStore::new(&paths).remove(&label)? {
                println!(
                    "Removed credential `{label}`. A running `run` refuses it at once; drain or restart `run` so the server sees the change."
                );
                Ok(())
            } else {
                bail!("no credential `{label}`")
            }
        }
        Command::Images(ImagesCommand::Build {
            runtime,
            no_cache,
            build_args,
        }) => build_images(&paths, runtime, no_cache, &build_args).await,
        Command::Doctor {
            max_concurrent_runs,
            login,
            sandbox,
            vm,
        } => doctor(&paths, max_concurrent_runs, &login, &sandbox, &vm).await,
        Command::Mirrors(MirrorsCommand::List) => list_mirrors(&paths),
        Command::Mirrors(MirrorsCommand::Prune {
            older_than_days,
            dry_run,
        }) => prune_mirrors(&paths, older_than_days, dry_run).await,
        Command::Run {
            max_concurrent_runs,
            protocol_version,
            login,
            no_image_rebuild,
            upload_max_bytes,
            push_client,
            sandbox,
            vm,
        } => {
            run(
                &paths,
                max_concurrent_runs,
                protocol_version,
                login,
                no_image_rebuild,
                upload_max_bytes,
                push_client.into(),
                sandbox,
                *vm,
            )
            .await
        }
        Command::Drain { no_wait } => drain(&paths, no_wait).await,
        Command::Node(NodeCommand::Identity { cert, key }) => {
            println!(
                "{}",
                tinfirm_runner_host::node::write_identity(&cert, &key)?
            );
            Ok(())
        }
        Command::Node(NodeCommand::Fingerprint { cert }) => {
            println!("{}", tinfirm_runner_host::node::fingerprint(&cert)?);
            Ok(())
        }
        Command::Bridge => bail!("`bridge` runs in a sandbox, started by `run --sandbox-bridge`"),
        Command::VmDriver { .. }
        | Command::VmPod { .. }
        | Command::VmBoot { .. }
        | Command::Reader { .. }
        | Command::Front { .. } => {
            unreachable!("handled before the dispatch")
        }
    }
}

/// Reads a secret without echo, or one line from stdin when it is not a terminal.
fn read_secret(prompt: &str) -> Result<String> {
    let value = if std::io::stdin().is_terminal() {
        rpassword::prompt_password(prompt).context("cannot read from the terminal")?
    } else {
        let mut line = String::new();
        std::io::stdin().lock().read_line(&mut line)?;
        line
    };
    // Tokens and keys never contain whitespace, but a token copied from a wrapped terminal
    // line can: drop it rather than store a token that the model provider rejects.
    let value: String = value.chars().filter(|c| !c.is_whitespace()).collect();
    if value.is_empty() {
        bail!("nothing entered");
    }
    Ok(value)
}

/// What `login --token` prints (I8 of the security review of 2026-10-27).
const TOKEN_ON_COMMAND_LINE: &str = "warning: a token on the command line shows in the process list and the shell's history; omit --token and enter it at the prompt, or pipe it on stdin";

fn login(paths: &Paths, server: &str, token: Option<String>) -> Result<()> {
    let server = config::validate_server_url(server)?;
    let token = match token {
        Some(t) => {
            eprintln!("{TOKEN_ON_COMMAND_LINE}");
            t.trim().to_string()
        }
        None => read_secret("Runner host token (tfr_…): ")?,
    };
    if !config::token_looks_valid(&token) {
        eprintln!("warning: the token does not look like `tfr_` + 43 base64url characters");
    }
    secure_fs::ensure_private_dir(&paths.config_dir)?;
    HostConfig::new(server.clone(), Secret::new(token)).save(paths)?;
    println!(
        "Saved the server URL ({server}) and the host token to {}.",
        paths.config_file().display()
    );
    // The host cannot tell a company host from a personal one: the steps every host takes,
    // and the credential only where it applies.
    println!("{LOGIN_NEXT_STEPS}");
    Ok(())
}

/// What `login` prints last (O-2 of the rc.3 test report).
const LOGIN_NEXT_STEPS: &str = "Next: `images build`, `doctor` and `run`. On a personal host, first `credential add claude|codex|anthropic-api-key|openai-api-key …`; a company host needs none: Tinfirm gives its runs their model.";

fn check_pool(pool: u32) -> Result<u32> {
    if pool == 0 || pool > MAX_CAPACITY {
        bail!("--pool must be between 1 and {MAX_CAPACITY}");
    }
    Ok(pool)
}

fn save_secret_credential(
    paths: &Paths,
    label: &str,
    kind: CredentialKind,
    pool: u32,
    secret: String,
) -> Result<()> {
    credentials::validate_label(label)?;
    let problems = credentials::check_secret_format(kind, &secret);
    if !problems.is_empty() {
        eprintln!("warning: the value {}", problems.join(", "));
    }
    CredentialStore::new(paths).save(&Credential {
        label: label.to_string(),
        kind,
        pool_size: check_pool(pool)?,
        created_at: Utc::now(),
        secret: Some(Secret::new(secret)),
    })?;
    println!(
        "Stored credential `{label}` ({kind}, pool {pool}) in {}.",
        paths.credential_file(label).display()
    );
    println!(
        "If `run` is running, drain or restart it (`tinfirm-runner-host drain`), so the server sees the credential."
    );
    Ok(())
}

async fn add_credential(paths: &Paths, add: AddCredential) -> Result<()> {
    match add {
        AddCredential::Claude { label, pool } => add_claude(paths, &label.label, pool).await,
        AddCredential::AnthropicApiKey { label, pool } => {
            let key = read_secret("Anthropic API key (input hidden): ")?;
            save_secret_credential(
                paths,
                &label.label,
                CredentialKind::AnthropicApiKey,
                pool,
                key,
            )
        }
        AddCredential::OpenaiApiKey { label, pool } => {
            let key = read_secret("OpenAI API key (input hidden): ")?;
            save_secret_credential(paths, &label.label, CredentialKind::OpenaiApiKey, pool, key)
        }
        AddCredential::Codex {
            label,
            device_auth,
            pool,
        } => add_codex(paths, &label.label, device_auth, pool).await,
    }
}

/// `credential add claude`: Claude Code's own sign-in into the login's `CLAUDE_CONFIG_DIR`
/// (ADR-0085), with the `claude` CLI of this machine when there is one, else with the one in
/// the runner image. The login is Claude Code's `.credentials.json` in that directory: the
/// host checks that it is there and private, reads nothing from it, and mounts it into the
/// sandbox of each run that pays with this credential.
async fn add_claude(paths: &Paths, label: &str, pool: u32) -> Result<()> {
    credentials::validate_label(label)?;
    if !(1..=MAX_CAPACITY).contains(&pool) {
        bail!("--pool must be between 1 and {MAX_CAPACITY}");
    }
    let store = CredentialStore::new(paths);
    let login = store.claude_login(label);
    secure_fs::ensure_private_dir(&paths.data_dir)?;
    secure_fs::ensure_private_dir(&paths.claude_logins_dir())?;
    secure_fs::ensure_private_dir(&login)?;
    println!("Claude (Pro/Max) login for credential `{label}`");
    println!("CLAUDE_CONFIG_DIR for this credential: {}", login.display());
    println!("(This is a dedicated directory; your own ~/.claude is not touched.)");
    println!();
    let credentials_file = store.claude_credentials_file(label);
    if credentials_file.exists() {
        println!("A login is there already. Signing in again replaces it.");
    }
    if let Some(claude) = which("claude") {
        println!("Running `claude auth login` with CLAUDE_CONFIG_DIR set to that directory…");
        println!("Sign in with the Claude account this host should use. Without a browser on");
        println!("this machine, open the printed URL elsewhere and paste the code it shows.");
        println!();
        let status = tokio::process::Command::new(claude)
            .args(["auth", "login"])
            .env("CLAUDE_CONFIG_DIR", &login)
            .status()
            .await
            .context("cannot run `claude auth login`")?;
        if !status.success() {
            bail!("`claude auth login` failed ({status})");
        }
    } else if let Some(docker) = which("docker") {
        println!("The `claude` CLI is not on this machine's PATH: running Claude Code's sign-in");
        println!(
            "from the runner image {} instead (build it first",
            images::CLAUDE_IMAGE
        );
        println!("with `images build` if it is missing).");
        println!("Sign in with the Claude account this host should use: open the printed URL");
        println!("in a browser elsewhere and paste the code it shows.");
        println!();
        let status = tokio::process::Command::new(docker)
            .args(["run", "--rm", "-it"])
            .args(["-e", "CLAUDE_CONFIG_DIR=/login"])
            .arg("-v")
            .arg(format!("{}:/login", login.display()))
            .arg(images::CLAUDE_IMAGE)
            .args(["claude", "auth", "login"])
            .status()
            .await
            .context("cannot run `docker run`")?;
        if !status.success() {
            bail!("`claude auth login` in the runner image failed ({status})");
        }
    } else {
        println!("Neither the `claude` CLI nor `docker` is on this machine's PATH. Either:");
        println!("  a) install Claude Code (https://code.claude.com/docs/en/setup) and run this");
        println!("     command again, or");
        println!("  b) on a machine with Claude Code, run:");
        println!("       export CLAUDE_CONFIG_DIR=$(mktemp -d) && claude auth login");
        println!(
            "     then copy $CLAUDE_CONFIG_DIR/.credentials.json to {}",
            credentials_file.display()
        );
        println!("     and `chmod 600` it, and run this command again to register the login.");
        println!();
    }
    let mut problems = credentials::check_claude_login(&login);
    if problems.is_empty() && std::fs::metadata(&credentials_file).is_ok_and(|meta| meta.len() == 0)
    {
        problems.push(format!(
            "{} is empty; sign in again",
            credentials_file.display()
        ));
    }
    if !problems.is_empty() {
        bail!(
            "the Claude login is not usable, so the credential was not added: {}",
            problems.join("; ")
        );
    }
    // Whether the login is in force is Claude Code's to say: `auth status` exits 0 when it is
    // signed in. The host reads no byte of the credentials file itself.
    let status = if let Some(claude) = which("claude") {
        Some(
            tokio::process::Command::new(claude)
                .args(["auth", "status"])
                .env("CLAUDE_CONFIG_DIR", &login)
                .stdout(std::process::Stdio::null())
                .status()
                .await
                .context("cannot run `claude auth status`")?,
        )
    } else if let Some(docker) = which("docker") {
        Some(
            tokio::process::Command::new(docker)
                .args(["run", "--rm"])
                .args(["-e", "CLAUDE_CONFIG_DIR=/login"])
                .arg("-v")
                .arg(format!("{}:/login", login.display()))
                .arg(images::CLAUDE_IMAGE)
                .args(["claude", "auth", "status"])
                .stdout(std::process::Stdio::null())
                .status()
                .await
                .context("cannot run `docker run`")?,
        )
    } else {
        None
    };
    match status {
        Some(status) if !status.success() => bail!(
            "Claude Code is not signed in with the login in {} (`claude auth status` {status}); the credential was not added",
            login.display()
        ),
        Some(_) => println!("Claude Code confirms the login (`claude auth status`)."),
        None => println!(
            "Registered without asking Claude Code (`claude auth status` needs the CLI or Docker)."
        ),
    }
    store.save(&Credential {
        label: label.to_string(),
        kind: CredentialKind::ClaudeLogin,
        pool_size: pool,
        created_at: Utc::now(),
        secret: None,
    })?;
    println!(
        "Stored credential `{label}` (CLAUDE_LOGIN, pool {pool}). The login stays in {},",
        credentials_file.display()
    );
    println!("where Claude Code renews it; the host reads nothing from it.");
    println!(
        "If `run` is running, drain or restart it (`tinfirm-runner-host drain`), so the server sees the credential."
    );
    Ok(())
}

async fn add_codex(paths: &Paths, label: &str, device_auth: bool, pool: u32) -> Result<()> {
    credentials::validate_label(label)?;
    if !(1..=MAX_CAPACITY).contains(&pool) {
        bail!("--pool must be between 1 and {MAX_CAPACITY}");
    }
    let store = CredentialStore::new(paths);
    let codex_home = store.codex_home(label);
    secure_fs::ensure_private_dir(&paths.data_dir)?;
    secure_fs::ensure_private_dir(&paths.codex_homes_dir())?;
    secure_fs::ensure_private_dir(&codex_home)?;
    // Keep the login in auth.json (not the OS keychain), so the sandbox can use it.
    let config_toml = codex_home.join("config.toml");
    if !config_toml.exists() {
        secure_fs::write_private_file(&config_toml, b"cli_auth_credentials_store = \"file\"\n")?;
    }
    println!("Codex (ChatGPT Plus/Pro) login for credential `{label}`");
    println!("CODEX_HOME for this credential: {}", codex_home.display());
    println!("(This is a dedicated directory; your own ~/.codex is not touched.)");
    println!();
    let codex = which("codex");
    match codex {
        Some(codex) => {
            println!("Running `codex login` with CODEX_HOME set to that directory…");
            let mut cmd = tokio::process::Command::new(codex);
            cmd.arg("login")
                .arg("-c")
                .arg("cli_auth_credentials_store=\"file\"")
                .env("CODEX_HOME", &codex_home);
            if device_auth {
                cmd.arg("--device-auth");
            }
            let status = cmd.status().await.context("cannot run `codex login`")?;
            if !status.success() {
                bail!("`codex login` failed ({status})");
            }
        }
        None => {
            println!("The `codex` CLI is not installed on this host. Either:");
            println!(
                "  a) install it (`npm install -g @openai/codex`) and run this command again, or"
            );
            println!("  b) on a machine with the Codex CLI, run:");
            println!(
                "       export CODEX_HOME=$(mktemp -d) && codex login -c 'cli_auth_credentials_store=\"file\"'"
            );
            println!(
                "     then copy $CODEX_HOME/auth.json to {}/auth.json",
                codex_home.display()
            );
            println!("     and `chmod 600` it. Use that login only on this host afterwards:");
            println!("     ChatGPT refresh tokens are single-use, so two copies break each other.");
            println!();
            println!("Then run this command again to register the credential.");
        }
    }
    let auth = codex_home.join("auth.json");
    match std::fs::symlink_metadata(&auth) {
        Err(_) => bail!(
            "{} does not exist yet; the credential was not added",
            auth.display()
        ),
        // A sandbox of an earlier login may have left a link there: its mode is not changed.
        Ok(meta) if !meta.is_file() => bail!(
            "{} is not a regular file (a link?); remove it and add the credential again",
            auth.display()
        ),
        Ok(_) => {}
    }
    std::fs::set_permissions(&auth, std::os::unix::fs::PermissionsExt::from_mode(0o600))?;
    let problems = credentials::check_codex_home(&codex_home);
    if !problems.is_empty() {
        bail!("the Codex login is not usable: {}", problems.join("; "));
    }
    store.save(&Credential {
        label: label.to_string(),
        kind: CredentialKind::CodexChatgptAuth,
        pool_size: pool,
        created_at: Utc::now(),
        secret: None,
    })?;
    println!(
        "Stored credential `{label}` (CODEX_CHATGPT_AUTH, pool {pool}). The runs of the pool share this one login; keep no copy of it elsewhere."
    );
    println!(
        "If `run` is running, drain or restart it (`tinfirm-runner-host drain`), so the server sees the credential."
    );
    Ok(())
}

fn which(program: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path)
        .map(|dir| dir.join(program))
        .find(|candidate| candidate.is_file())
}

fn list_credentials(paths: &Paths) -> Result<()> {
    let list = CredentialStore::new(paths).list()?;
    if list.is_empty() {
        println!(
            "No credentials. Add one with `credential add claude|codex|anthropic-api-key|openai-api-key`."
        );
        return Ok(());
    }
    println!(
        "{:<24} {:<20} {:<24} {:<5} CREATED",
        "LABEL", "KIND", "RUNTIMES", "POOL"
    );
    for c in list {
        let runtimes: Vec<&str> = c.kind.runtimes().iter().map(|r| r.as_str()).collect();
        println!(
            "{:<24} {:<20} {:<24} {:<5} {}",
            c.label,
            c.kind.as_str(),
            runtimes.join(","),
            c.pool_ceiling(),
            c.created_at.format("%Y-%m-%d %H:%M UTC")
        );
    }
    Ok(())
}

async fn build_images(
    paths: &Paths,
    choice: RuntimeChoice,
    no_cache: bool,
    build_args: &[String],
) -> Result<()> {
    // Before Docker: a typo in a build argument needs no Docker to be found.
    let build_args = parse_entries("--build-arg", build_args, images::parse_build_arg)?;
    images::check_build_args(&build_args)?;
    let docker = docker::connect()?;
    docker.ping().await.context("Docker is not reachable")?;
    let defs: Vec<images::ImageDef> = match choice {
        RuntimeChoice::Claude => vec![images::CLAUDE],
        RuntimeChoice::Codex => vec![images::CODEX],
        RuntimeChoice::Pi => vec![images::PI],
        RuntimeChoice::Opencode => vec![images::OPENCODE],
        RuntimeChoice::All => images::RUNTIME_IMAGES.to_vec(),
        RuntimeChoice::Multi => vec![images::MULTI],
    };
    // Recorded before the build: a build that fails is retried by `run` with these.
    secure_fs::ensure_private_dir(&paths.config_dir)?;
    let images_file = paths.images_file();
    let mut settings = images::ImageSettings::load(&images_file).unwrap_or_else(|e| {
        eprintln!("warning: {e:#}; it is written anew");
        images::ImageSettings::default()
    });
    settings.record(&defs, &build_args);
    settings.save(&images_file)?;
    println!(
        "Recorded in {}: `run` rebuilds the images of {} with {} when a new binary brings other Dockerfiles.",
        images_file.display(),
        settings
            .runtimes
            .iter()
            .map(|r| r.as_str())
            .chain(settings.multi.then_some("the multi-runtime image"))
            .collect::<Vec<_>>()
            .join(", "),
        if settings.build_args.is_empty() {
            "no build arguments".to_string()
        } else {
            format!(
                "the build arguments {}",
                settings
                    .build_args
                    .keys()
                    .cloned()
                    .collect::<Vec<_>>()
                    .join(", ")
            )
        }
    );
    for def in defs
        .iter()
        .filter(|d| d.multi || d.runtime == Some(Runtime::ClaudeCode))
    {
        println!(
            "Note: {} contains Claude Code. It is built on this machine and must never be pushed to a registry.",
            def.tag
        );
    }
    let mut stdout = std::io::stdout();
    images::build_all(&docker, &defs, no_cache, &build_args, |text| {
        let _ = stdout.write_all(text.as_bytes());
        let _ = stdout.flush();
    })
    .await?;
    for def in std::iter::once(&images::BASE).chain(defs.iter()) {
        let status = images::inspect(&docker, def.tag).await?;
        match status {
            Some(s) => println!(
                "built {} ({}){}",
                def.tag,
                &s.id.trim_start_matches("sha256:")[..12.min(s.id.len())],
                s.version.map(|v| format!(" — {v}")).unwrap_or_default()
            ),
            None => bail!("{} is missing after the build", def.tag),
        }
    }
    Ok(())
}

struct Checks {
    failed: usize,
}

impl Checks {
    fn ok(&mut self, what: &str, detail: impl AsRef<str>) {
        println!("[ ok ] {what}: {}", detail.as_ref());
    }
    fn info(&mut self, what: &str, detail: impl AsRef<str>) {
        println!("[info] {what}: {}", detail.as_ref());
    }
    fn warn(&mut self, what: &str, detail: impl AsRef<str>) {
        println!("[warn] {what}: {}", detail.as_ref());
    }
    fn fail(&mut self, what: &str, detail: impl AsRef<str>) {
        self.failed += 1;
        println!("[FAIL] {what}: {}", detail.as_ref());
    }
}

async fn doctor(
    paths: &Paths,
    max_concurrent_runs: u32,
    login: &LoginArgs,
    sandbox_args: &SandboxArgs,
    vm_args: &VmArgs,
) -> Result<()> {
    let mut checks = Checks { failed: 0 };
    let vm_host = vm_args.executor == ExecutorChoice::Vm;
    let bridged = vm_host || sandbox_args.sandbox_bridge;
    // The ceiling, as `run` refuses it for this executor.
    match check_ceiling(max_concurrent_runs, vm_host) {
        Ok(()) => checks.ok(
            "max concurrent runs",
            format!("{max_concurrent_runs} (the ceiling `run` would start with)"),
        ),
        Err(e) => checks.fail("max concurrent runs", format!("{e:#}")),
    }
    // Directories.
    for (what, dir) in [
        ("config dir", &paths.config_dir),
        ("data dir", &paths.data_dir),
    ] {
        match secure_fs::mode_of(dir) {
            Some(0o700) => checks.ok(what, dir.display().to_string()),
            Some(mode) => checks.warn(
                what,
                format!("{} has mode {mode:o}; expected 700", dir.display()),
            ),
            None => checks.warn(what, format!("{} does not exist yet", dir.display())),
        }
    }
    // The mirrors hold full copies of the task repositories: private to this user.
    let mirrors = paths.mirrors_dir();
    match secure_fs::mode_of(&mirrors) {
        Some(0o700) if mirrors.is_dir() => checks.ok("mirrors dir", mirrors.display().to_string()),
        Some(mode) => checks.warn(
            "mirrors dir",
            format!(
                "{} has mode {mode:o} (or is not a directory); expected a 700 directory, because the mirrors hold the task repositories",
                mirrors.display()
            ),
        ),
        None => checks.ok(
            "mirrors dir",
            format!("{} is created by the first run", mirrors.display()),
        ),
    }
    match Mirrors::new(&mirrors).list() {
        Ok(list) => checks.info(
            "mirrors",
            format!(
                "{} ({} in total; `mirrors list` shows them)",
                list.len(),
                format_bytes(list.iter().map(|m| m.size_bytes).sum())
            ),
        ),
        Err(e) => checks.warn("mirrors", format!("{e:#}")),
    }
    // The runs that the next start of `run` takes back (ADR-0101), and those of them whose work
    // is on this host and waits for the server before it is pushed (ADR-0116, decision 10).
    match tinfirm_runner_host::takeback::Records::new(paths).census() {
        (0, _) => checks.ok("runs to take back", "none"),
        (runs, 0) => checks.info(
            "runs to take back",
            format!("{runs}; `run` takes them back when it starts"),
        ),
        (runs, waiting) => checks.warn(
            "runs to take back",
            format!(
                "{runs}; {waiting} of them hold work that waits on this host for the server: `run` pushes it once the server has answered its hello"
            ),
        ),
    }
    // The reader of the sandboxes' input, and this host's memory (ADR-0112, open question 1);
    // then the front of each sandbox (path C, part 2), as `run` checks both at its start.
    doctor_reader(
        &mut checks,
        paths,
        bridged,
        sandbox_args.allow_unconfined_reader,
    )
    .await;
    doctor_front(
        &mut checks,
        paths,
        bridged,
        sandbox_args.allow_unconfined_reader,
    )
    .await;
    // git.
    match git::git_version().await {
        Some(v) => checks.ok("git", v),
        None => checks.fail(
            "git",
            "not found on PATH (the host clones and pushes with git)",
        ),
    }
    // With `--vm-driver node`, the hardening of its nodes, as the driver's `verify` said it.
    let mut hardening = None;
    if vm_host {
        // A VM per run: the driver in Docker's place, and no Docker at all on this host.
        hardening = doctor_vm(&mut checks, paths, max_concurrent_runs, vm_args).await;
        checks.info(
            "docker",
            "not used: --executor vm creates a VM per run, and its images are the VM image's",
        );
    } else if let Some(docker) = doctor_docker(&mut checks, paths).await {
        doctor_sandboxes(&mut checks, paths, sandbox_args, docker).await;
    }
    // The level of isolation that `run` reports with these settings (ADR-0113): after the VM
    // driver's check, whose `verify` says whether the nodes are hardened.
    doctor_isolation(&mut checks, sandbox_args, vm_args, hardening.as_ref());
    doctor_credentials(&mut checks, paths, login).await;
    if checks.failed > 0 {
        bail!("{} check(s) failed", checks.failed);
    }
    println!("All checks passed.");
    Ok(())
}

/// With `--executor vm`: what `run --executor vm` checks at its start. The driver's options;
/// with `--vm-driver node`, its configuration and client keys, with `--vm-driver pod` its
/// configuration; then the driver's `hello` and a `verify` of the template, with room for
/// `max_concurrent_runs` VMs, this host's own counted as at `run`'s start
/// ([`tinfirm_runner_host::vm::Vms::check`]). With `--vm-driver node`, the hardening of its
/// nodes too, each line that does not hold named; that hardening is returned for the
/// isolation's check. `None` where the driver was not asked.
async fn doctor_vm(
    checks: &mut Checks,
    paths: &Paths,
    max_concurrent_runs: u32,
    vm_args: &VmArgs,
) -> Option<tinfirm_runner_host::vm::Hardening> {
    let options = match vm_args.options() {
        Ok(Some((options, _))) => options,
        Ok(None) => return None,
        Err(e) => {
            checks.fail("vm driver", format!("{e:#}"));
            return None;
        }
    };
    let nodes = matches!(
        options.driver.builtin,
        Some(tinfirm_runner_host::vm::Builtin::Node { .. })
    );
    if let Some(tinfirm_runner_host::vm::Builtin::Pod { config }) = &options.driver.builtin {
        match tinfirm_runner_host::kubernetes::config::PodConfig::load(config) {
            Ok(loaded) => checks.ok(
                "pod driver configuration",
                format!(
                    "{}: the runs' namespace {}, template(s) {}, tap {}",
                    config.display(),
                    loaded.namespace,
                    loaded
                        .templates
                        .keys()
                        .map(String::as_str)
                        .collect::<Vec<_>>()
                        .join(", "),
                    match loaded.tap.mode {
                        tinfirm_runner_host::kubernetes::config::TapMode::Multus => "multus",
                        tinfirm_runner_host::kubernetes::config::TapMode::Init => "init",
                    }
                ),
            ),
            Err(e) => {
                checks.fail("pod driver configuration", format!("{e:#}"));
                return None;
            }
        }
    }
    if let Some(tinfirm_runner_host::vm::Builtin::Node { config }) = &options.driver.builtin {
        match tinfirm_runner_host::node::NodeConfig::load(config) {
            Ok(loaded) => checks.ok(
                "node driver configuration",
                format!(
                    "{}: {} node(s) ({}); every client key is this user's alone",
                    config.display(),
                    loaded.nodes.len(),
                    loaded
                        .nodes
                        .iter()
                        .map(|node| node.name.as_str())
                        .collect::<Vec<_>>()
                        .join(", ")
                ),
            ),
            Err(e) => {
                checks.fail("node driver configuration", format!("{e:#}"));
                return None;
            }
        }
    }
    let template = options.template.clone();
    let vms = tinfirm_runner_host::vm::Vms::new(options);
    let (_, state) = tinfirm_runner_host::config::HostStateFile::load(paths);
    let own = state.runner_host_id.map(|id| id.to_string());
    match vms.check(max_concurrent_runs, own.as_deref()).await {
        Ok((hello, verified, held)) => {
            let room = match verified.max_vms {
                Some(room) => format!(
                    "room for {room} more VM(s) and {held} of this host's own, for --max-concurrent-runs {max_concurrent_runs}"
                ),
                None => "the driver names no limit".to_string(),
            };
            let checked = if verified.checked.is_empty() {
                String::new()
            } else {
                format!("; checked: {}", verified.checked.join("; "))
            };
            checks.ok(
                "vm driver",
                format!(
                    "`{}` {}; the template `{template}` keeps the contract of a sandbox VM; {room}{checked}",
                    hello.driver,
                    hello.version.as_deref().unwrap_or("(no version)"),
                ),
            );
        }
        Err(e) => checks.fail("vm driver", format!("{e:#}")),
    }
    let hardening = vms.hardening();
    if nodes {
        // A lower mark stops nothing (ADR-0113, decision 5): information, not a failure.
        checks.info("node hardening", describe_hardening(&hardening, &template));
    }
    Some(hardening)
}

/// The node driver's hardening for `template`, in a sentence: `yes`, or `no` with each line
/// that does not hold, as the driver named it (`node <name>: <line>: <what it found>`).
fn describe_hardening(hardening: &tinfirm_runner_host::vm::Hardening, template: &str) -> String {
    match hardening.hardened {
        tinfirm_runner_host::vm::Mark::Yes => format!(
            "yes: every node that offers the template `{template}` reports each line of the hardening as holding"
        ),
        tinfirm_runner_host::vm::Mark::No if hardening.not_hardened.is_empty() => "no".to_string(),
        tinfirm_runner_host::vm::Mark::No => {
            format!("no: {}", hardening.not_hardened.join("; "))
        }
    }
}

/// With the Docker executor: Docker, its runtimes and the runner images.
/// Docker, its runtimes and the runner images; the connection to Docker, when it answered.
async fn doctor_docker(checks: &mut Checks, paths: &Paths) -> Option<bollard::Docker> {
    // Docker and images.
    let docker = match docker::connect() {
        Ok(d) => match d.version().await {
            Ok(v) => {
                checks.ok(
                    "docker",
                    format!(
                        "Engine {} ({}/{})",
                        v.version.unwrap_or_default(),
                        v.os.unwrap_or_default(),
                        v.arch.unwrap_or_default()
                    ),
                );
                Some(d)
            }
            Err(e) => {
                checks.fail("docker", format!("not reachable: {e}"));
                None
            }
        },
        Err(e) => {
            checks.fail("docker", format!("{e:#}"));
            None
        }
    };
    if let Some(d) = &docker {
        // For `run --sandbox-runtime` (a Kata runtime shows here once it is registered).
        match d.info().await {
            Ok(info) => {
                let mut names: Vec<String> = info
                    .runtimes
                    .map(|r| r.into_keys().collect())
                    .unwrap_or_default();
                names.sort_unstable();
                checks.info(
                    "docker runtimes",
                    format!(
                        "{} (default {})",
                        names.join(", "),
                        info.default_runtime.as_deref().unwrap_or("runc")
                    ),
                );
            }
            Err(e) => checks.warn("docker runtimes", format!("cannot read them: {e}")),
        }
    }
    let overrides = images::overrides_from_env();
    let image_settings = match images::ImageSettings::load(&paths.images_file()) {
        Ok(settings) => {
            checks.info(
                "image build arguments",
                // Names only: a value may hold a token (a mirror URL's query), and doctor's
                // output gets shared; the values stay in images.json.
                if settings.build_args.is_empty() {
                    "none recorded (`images build` records its own)".to_string()
                } else {
                    format!(
                        "{} (values in {})",
                        settings
                            .build_args
                            .keys()
                            .cloned()
                            .collect::<Vec<_>>()
                            .join(", "),
                        paths.images_file().display()
                    )
                },
            );
            settings
        }
        Err(e) => {
            checks.warn("image build arguments", format!("{e:#}"));
            images::ImageSettings::default()
        }
    };
    if let Some(d) = &docker {
        // What `run` would rebuild when it starts (ADR-0062).
        let (args, _) = image_settings.args();
        let all: Vec<images::ImageDef> = images::RUNTIME_IMAGES
            .into_iter()
            .chain(std::iter::once(images::MULTI))
            .collect();
        let stale = match images::present_specs(d, &images::BASE, &all).await {
            Ok(present) => {
                images::plan_refresh(&images::BASE, &all, &args, &image_settings, &present).runtimes
            }
            Err(_) => Vec::new(),
        };
        for runtime in Runtime::ALL {
            let image = overrides
                .get(&runtime)
                .cloned()
                .unwrap_or_else(|| images::default_image(runtime).to_string());
            let staleness = stale
                .iter()
                .find(|(def, _)| def.runtime == Some(runtime) && !overrides.contains_key(&runtime))
                .map(|(_, staleness)| *staleness);
            match images::inspect(d, &image).await {
                Ok(Some(s)) => {
                    let version = s.version.unwrap_or_else(|| "no version label".into());
                    match staleness {
                        Some(_) => checks.warn(
                            &format!("image {runtime}"),
                            format!(
                                "{image} — {version}; built from other Dockerfiles or build arguments than this binary's: `run` rebuilds it when it starts (or run `images build`)"
                            ),
                        ),
                        None => checks.ok(&format!("image {runtime}"), format!("{image} — {version}")),
                    }
                }
                Ok(None) if staleness.is_some() => checks.warn(
                    &format!("image {runtime}"),
                    format!(
                        "{image} is missing: `run` builds it when it starts (or run `images build`)"
                    ),
                ),
                Ok(None) => checks.warn(
                    &format!("image {runtime}"),
                    format!("{image} is missing; run `images build`"),
                ),
                Err(e) => checks.fail(&format!("image {runtime}"), format!("{e:#}")),
            }
        }
        // The multi-runtime image (ADR-0101), only where it is built or recorded.
        let multi =
            images::multi_override_from_env().unwrap_or_else(|| images::MULTI_IMAGE.to_string());
        let staleness = stale
            .iter()
            .find(|(def, _)| def.multi)
            .map(|(_, staleness)| *staleness);
        match images::inspect(d, &multi).await {
            Ok(Some(s)) => {
                let version = s.version.unwrap_or_else(|| "no version label".into());
                match staleness {
                    Some(_) => checks.warn(
                        "image MULTI",
                        format!(
                            "{multi} — {version}; built from other Dockerfiles or build arguments than this binary's: `run` rebuilds it when it starts (or run `images build --runtime multi`)"
                        ),
                    ),
                    None => checks.ok("image MULTI", format!("{multi} — {version}")),
                }
            }
            Ok(None) if staleness.is_some() => checks.warn(
                "image MULTI",
                format!("{multi} is missing: `run` builds it when it starts"),
            ),
            Ok(None) => {}
            Err(e) => checks.fail("image MULTI", format!("{e:#}")),
        }
    }
    docker
}

/// The sandboxes as `run` would place them with the Docker executor (ADR-0119): the egress
/// proxy or an open network, the network's bridge, what a probe on it reaches (the cloud's
/// metadata services, the internet, this machine's services), and what the sandbox's user
/// (uid 1000) writes of what this host mounts: a run's workspace without the sandbox bridge, a
/// Claude or Codex login with it too.
async fn doctor_sandboxes(
    checks: &mut Checks,
    paths: &Paths,
    sandbox_args: &SandboxArgs,
    docker: bollard::Docker,
) {
    use tinfirm_runner_host::sandbox_probe::{self, Level, WriteTargets, Written};
    let network = match tinfirm_runner_host::egress_proxy::choose_network(
        sandbox_args.open_network,
        sandbox_args.egress_proxy,
        false,
    ) {
        Ok(network) => network,
        Err(e) => {
            checks.fail("sandbox network", format!("{e:#}"));
            return;
        }
    };
    for note in &network.notes {
        checks.info("sandbox network", note);
    }
    for warning in &network.warnings {
        checks.warn("sandbox network", warning);
    }
    // The allowlist's options, as `run` refuses them.
    let sandbox_env = parse_entries(
        "--sandbox-env",
        &sandbox_args.sandbox_env,
        sandbox::parse_env_entry,
    )
    .unwrap_or_default();
    if let Err(e) = EgressSettings::from_options(
        network.proxy,
        &sandbox_args.egress_allow,
        sandbox_args.egress_allow_private && network.proxy,
        sandbox_args.egress_allow_public,
        &sandbox_env,
    ) {
        checks.fail("egress allowlist", format!("{e:#}"));
    }
    let image = sandbox_probe::probe_image(&docker).await;
    let setup = sandbox_probe::NetworkSetup {
        proxy: network.proxy,
        network: std::env::var("TINFIRM_RUNNER_SANDBOX_NETWORK")
            .ok()
            .filter(|name| !name.trim().is_empty()),
        runtime: sandbox_args.sandbox_runtime.clone(),
        bridge_ports: sandbox_args
            .sandbox_bridge_ports
            .filter(|_| sandbox_args.sandbox_bridge),
        // While `run` runs, its own listeners are on the gateway.
        run_pid: match run_lock(paths, false) {
            Ok(None) => read_pid(&paths.run_lock_file()),
            _ => None,
        },
    };
    for finding in sandbox_probe::check_network(&docker, image.as_deref(), &setup).await {
        match finding.level {
            Level::Ok => checks.ok(finding.what, finding.detail),
            Level::Info => checks.info(finding.what, finding.detail),
            Level::Warn => checks.warn(finding.what, finding.detail),
            Level::Fail => checks.fail(finding.what, finding.detail),
        }
    }
    // What the sandbox's user writes, as `run` probes it at its start.
    let uid = sandbox_probe::effective_uid().map_or_else(
        || "this host's user".to_string(),
        |uid| format!("uid {uid}"),
    );
    let targets = WriteTargets::of(
        sandbox_args.sandbox_bridge,
        sandbox_probe::holds_mounted_login(paths),
    );
    if !targets.any() {
        checks.info(
            "sandbox writes",
            format!(
                "{uid}: with --sandbox-bridge a run's directories go into the sandbox, not as mounts, and this host holds no Claude or Codex login to mount"
            ),
        );
        return;
    }
    let Some(image) = image else {
        checks.info(
            "sandbox writes",
            "not probed: no runner image yet (`images build`)",
        );
        return;
    };
    match sandbox_probe::probe_writes(
        &docker,
        &image,
        sandbox_args.sandbox_runtime.clone(),
        paths,
        targets,
    )
    .await
    {
        Ok(report) => match report.refusal(sandbox_probe::effective_uid()) {
            Some(why) => checks.fail("sandbox writes", why),
            None if report.unknown() => checks.warn(
                "sandbox writes",
                format!("the probe with {image} could not tell whether the sandbox's user writes what this host mounts"),
            ),
            None => {
                let mut what = Vec::new();
                if report.workspace == Some(Written::Yes) {
                    what.push("a run's workspace");
                }
                if report.login_dir == Some(Written::Yes) {
                    what.push("a login");
                }
                checks.ok(
                    "sandbox writes",
                    format!(
                        "the sandbox's user (uid 1000) writes {} as this host ({uid}) makes it",
                        what.join(" and ")
                    ),
                );
            }
        },
        Err(e) => checks.warn("sandbox writes", format!("cannot probe: {e:#}")),
    }
}

/// The model credentials (presence and format only; no network call), and the server.
async fn doctor_credentials(checks: &mut Checks, paths: &Paths, login: &LoginArgs) {
    let store = CredentialStore::new(paths);
    match store.list() {
        Ok(list) if list.is_empty() => {
            checks.warn("credentials", "none; add one with `credential add`")
        }
        Ok(list) => {
            for c in list {
                let what = format!("credential {}", c.label);
                let mut problems = Vec::new();
                match c.kind {
                    CredentialKind::CodexChatgptAuth => {
                        problems.extend(credentials::check_codex_home(&store.codex_home(&c.label)))
                    }
                    CredentialKind::ClaudeLogin => problems.extend(
                        credentials::check_claude_login(&store.claude_login(&c.label)),
                    ),
                    CredentialKind::AnthropicApiKey | CredentialKind::OpenaiApiKey => {
                        match &c.secret {
                            Some(s) => problems
                                .extend(credentials::check_secret_format(c.kind, s.expose())),
                            None => problems.push("the secret is missing".into()),
                        }
                    }
                }
                if let Some(mode) = secure_fs::mode_of(&paths.credential_file(&c.label))
                    && mode != 0o600
                {
                    problems.push(format!("file mode {mode:o}; expected 600"));
                }
                if problems.is_empty() {
                    checks.ok(&what, format!("{} (pool {})", c.kind, c.pool_ceiling()));
                } else {
                    checks.fail(&what, format!("{}: {}", c.kind, problems.join("; ")));
                }
            }
        }
        Err(e) => checks.fail("credentials", format!("{e:#}")),
    }
    // A credential file a host of another version wrote (ADR-0085): skipped by `run`, named here.
    for (path, why) in store.unreadable() {
        let file = path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("?")
            .to_string();
        checks.fail(
            &format!("credential file {file}"),
            format!("cannot be read ({why}); `credential remove <label>` deletes it, then add the credential again"),
        );
    }
    // Server connection: WebSocket upgrade with the token, then close. The server and the
    // token are those `run` would take: `--server` with `--token-file` (or their variables),
    // else config.json.
    match login.config(paths) {
        Err(e) => checks.fail("server", format!("{e:#}")),
        Ok(cfg) => {
            if !config::token_looks_valid(cfg.token.expose()) {
                checks.warn(
                    "host token",
                    "does not look like `tfr_` + 43 base64url characters",
                );
            }
            match run_lock(paths, false) {
                // A second connection with the same token would replace (4409) the one
                // of the running `run` process, so do not open one.
                Ok(None) => checks.warn(
                    "server",
                    "a `run` process is active for this config; not opening a second connection (the server would replace the first)",
                ),
                _ => match probe_server(&cfg).await {
                    Ok(detail) => checks.ok("server", detail),
                    Err(e) => checks.fail("server", format!("{e:#}")),
                },
            }
        }
    }
}

/// The level of isolation that `run` would report with these options and environment
/// (`--executor`, `--sandbox-runtime`, `--vm-driver`, with `node` its configuration and the
/// `hardening` its `verify` reported in [`doctor_vm`], and `--isolation-*`), and what an escape
/// from a sandbox reaches on such a host (ADR-0112, decision 7).
fn doctor_isolation(
    checks: &mut Checks,
    sandbox_args: &SandboxArgs,
    vm_args: &VmArgs,
    hardening: Option<&tinfirm_runner_host::vm::Hardening>,
) {
    let sandboxes = match vm_args.executor {
        ExecutorChoice::Vm => match vm_args
            .vm_driver
            .as_deref()
            .map(tinfirm_runner_host::vm::DriverCommand::parse)
        {
            Some(Ok(driver)) => Sandboxes::of_driver(&driver),
            _ => Ok(Sandboxes::OwnDriverVms),
        },
        // Docker's runtime by its name, as `run` reads it; a name that `run` would refuse
        // reads as runc here.
        ExecutorChoice::Docker => Ok(Sandboxes::docker(
            &SandboxSettings::new(sandbox_args.sandbox_runtime.clone(), false, Vec::new())
                .unwrap_or_default(),
        )),
    };
    let sandboxes = match sandboxes {
        // Only the node driver's mark is read; `no` where its `verify` was not asked.
        Ok(sandboxes) => match hardening {
            Some(hardening) => sandboxes.hardened(hardening.hardened),
            None => sandboxes,
        },
        Err(e) => {
            checks.fail("isolation", e);
            return;
        }
    };
    let stated = stated_isolation(vm_args.isolation_level, vm_args.isolation_hardened);
    match isolation::derive(sandboxes, stated) {
        Ok(reported) => {
            let escape = isolation::what_an_escape_reaches(sandboxes, &reported);
            // Why the node driver's host is not hardened: each line that does not hold.
            let why = match (sandboxes, hardening) {
                (Sandboxes::Nodes(_, tinfirm_runner_host::vm::Mark::No), Some(hardening))
                    if !hardening.not_hardened.is_empty() =>
                {
                    format!(" Not hardened: {}.", hardening.not_hardened.join("; "))
                }
                _ => String::new(),
            };
            let detail = format!(
                "reports {} (as `run` with these options and this environment).{why} {escape}",
                isolation::describe(&reported)
            );
            // A VM host of a driver of your own, shown as a container host until you state its
            // level.
            if isolation::unstated(sandboxes, &reported) {
                checks.warn("isolation", detail);
            } else {
                checks.info("isolation", detail);
            }
        }
        Err(e) => checks.fail("isolation", e),
    }
}

/// `2026-09-26 10:00 UTC`, or `fallback`.
fn format_time(time: Option<chrono::DateTime<Utc>>, fallback: &str) -> String {
    time.map(|t| t.format("%Y-%m-%d %H:%M UTC").to_string())
        .unwrap_or_else(|| fallback.to_string())
}

fn list_mirrors(paths: &Paths) -> Result<()> {
    let mirrors = Mirrors::new(paths.mirrors_dir());
    let list = mirrors.list()?;
    if list.is_empty() {
        println!("No mirrors in {}.", mirrors.dir().display());
        return Ok(());
    }
    println!(
        "{:<32}  {:>10}  {:<20}  {:<20}  REPOSITORY",
        "KEY", "SIZE", "LAST USED", "LAST GC"
    );
    for m in &list {
        let state = m.state.clone().unwrap_or_default();
        let known = m.state.is_some();
        println!(
            "{:<32}  {:>10}  {:<20}  {:<20}  {}",
            m.key,
            format_bytes(m.size_bytes),
            format_time(state.last_used_at, "unknown"),
            format_time(state.last_gc_at, if known { "never" } else { "unknown" }),
            state.repo_url.as_deref().unwrap_or("unknown")
        );
    }
    println!(
        "{} mirror(s), {} in {}",
        list.len(),
        format_bytes(list.iter().map(|m| m.size_bytes).sum()),
        mirrors.dir().display()
    );
    Ok(())
}

async fn prune_mirrors(paths: &Paths, older_than_days: Option<u32>, dry_run: bool) -> Result<()> {
    // `run` maintains the mirrors itself; its locks are in its own process, so a second
    // process must not touch them meanwhile. Holding `run.lock` also keeps `run` from starting.
    let _lock = if dry_run || !paths.config_dir.is_dir() {
        None
    } else {
        match run_lock(paths, true)? {
            Some(lock) => Some(lock),
            None => bail!(
                "a `tinfirm-runner-host run` process is active for {}; it prunes the mirrors itself every 6 hours. Stop it first to prune now.",
                paths.config_dir.display()
            ),
        }
    };
    let mut policy = Policy::from_env();
    if let Some(days) = older_than_days {
        policy.mirror_max_idle = chrono::TimeDelta::days(days.into());
    }
    let mirrors = Mirrors::new(paths.mirrors_dir());
    if !dry_run {
        // No `run` is active: temporary directories are left over from a crash.
        mirrors.remove_stale_temp_dirs();
    }
    let report = maintenance::maintain_mirrors(
        &mirrors,
        &policy,
        Utc::now(),
        dry_run,
        &CancellationToken::new(),
    )
    .await;
    print_prune_report(&report, &policy);
    if !report.failed.is_empty() {
        bail!("{} mirror(s) could not be pruned", report.failed.len());
    }
    Ok(())
}

fn print_prune_report(report: &MirrorReport, policy: &Policy) {
    let (delete, gc) = if report.dry_run {
        ("would delete", "would gc")
    } else {
        ("deleted", "gc")
    };
    for d in &report.deleted {
        let why = match d.reason {
            DeleteReason::Idle { days } => format!("not used for {days} days"),
            DeleteReason::OverCap => format!(
                "least recently used, over the cap of {}",
                format_bytes(policy.mirror_max_bytes.unwrap_or(0))
            ),
        };
        println!(
            "{delete:<12}  {}  {:>10}  {why}  {}",
            d.key,
            format_bytes(d.bytes),
            d.repo_url.as_deref().unwrap_or("unknown")
        );
    }
    for c in &report.collected {
        let freed = if report.dry_run {
            String::new()
        } else {
            format!(", freed {}", format_bytes(c.freed_bytes))
        };
        println!(
            "{gc:<12}  {}  ({}{freed})  {}",
            c.key,
            c.reason,
            c.repo_url.as_deref().unwrap_or("unknown")
        );
    }
    for key in &report.busy {
        println!("{:<12}  {key}  in use by a run; skipped", "busy");
    }
    for (key, error) in &report.failed {
        println!("{:<12}  {key}  {error}", "failed");
    }
    let deleted_bytes: u64 = report.deleted.iter().map(|d| d.bytes).sum();
    if report.dry_run {
        println!(
            "Dry run: would delete {} mirror(s) ({}) and collect garbage in {}; nothing was changed.",
            report.deleted.len(),
            format_bytes(deleted_bytes),
            report.collected.len()
        );
    } else {
        println!(
            "Deleted {} mirror(s) ({}), collected garbage in {} (freed {}); {} mirror(s), {} left.",
            report.deleted.len(),
            format_bytes(deleted_bytes),
            report.collected.len(),
            format_bytes(report.collected.iter().map(|c| c.freed_bytes).sum()),
            report.remaining,
            format_bytes(report.remaining_bytes)
        );
    }
}

/// Opens the runner WebSocket, waits for the upgrade, and closes it again without `hello`.
async fn probe_server(cfg: &HostConfig) -> Result<String> {
    use tokio_tungstenite::tungstenite::client::IntoClientRequest;
    connection::init_tls();
    let url = cfg.websocket_url()?;
    let mut request = url.as_str().into_client_request()?;
    let mut value = tokio_tungstenite::tungstenite::http::HeaderValue::from_str(&format!(
        "Bearer {}",
        cfg.token.expose()
    ))?;
    value.set_sensitive(true);
    request.headers_mut().insert("Authorization", value);
    let connect = tokio_tungstenite::connect_async(request);
    match tokio::time::timeout(std::time::Duration::from_secs(10), connect).await {
        Err(_) => bail!("{url}: timed out"),
        Ok(Err(tokio_tungstenite::tungstenite::Error::Http(response))) => {
            bail!("{url}: HTTP {} (bad token or wrong URL)", response.status())
        }
        Ok(Err(e)) => bail!("{url}: {e}"),
        Ok(Ok((mut socket, _))) => {
            let _ = socket.close(None).await;
            Ok(format!("{url} accepted the token"))
        }
    }
}

/// The lock that marks a running `run` process for this config directory. Returns
/// `Ok(None)` when another process holds it. Whoever takes it empties it: only `run` writes
/// its PID into it ([`RunLock::write_pid`]), so `drain` never finds a stale one while
/// `mirrors prune` or `doctor` holds the lock.
fn run_lock(paths: &Paths, create: bool) -> Result<Option<RunLock>> {
    use std::os::unix::fs::OpenOptionsExt;
    let path = paths.run_lock_file();
    if !create && !path.exists() {
        return Ok(Some(RunLock {
            file: tempfile_placeholder()?,
            owned: false,
        }));
    }
    let file = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .mode(0o600)
        .open(&path)
        .with_context(|| format!("cannot open {}", path.display()))?;
    match file.try_lock() {
        Ok(()) => {
            file.set_len(0)
                .with_context(|| format!("cannot empty {}", path.display()))?;
            Ok(Some(RunLock { file, owned: true }))
        }
        Err(std::fs::TryLockError::WouldBlock) => Ok(None),
        Err(std::fs::TryLockError::Error(e)) => Err(e).context("cannot lock run.lock"),
    }
}

/// `run.lock`, held until dropped. Dropping it empties the file first, so the PID of a `run`
/// that has ended is not left behind.
struct RunLock {
    file: std::fs::File,
    /// `false` for the stand-in when there is no config directory yet.
    owned: bool,
}

impl RunLock {
    /// Writes this process's PID (decimal, then a newline) for `drain`.
    fn write_pid(&mut self) -> Result<()> {
        use std::io::{Seek, SeekFrom};
        self.file.set_len(0)?;
        self.file.seek(SeekFrom::Start(0))?;
        writeln!(self.file, "{}", std::process::id())?;
        self.file.sync_data()?;
        Ok(())
    }
}

impl RunLock {
    /// For `run`: empties the file, and keeps the lock until the process ends, when the
    /// kernel lets it go. `drain` waits for the lock, so it returns only once `run` is gone.
    fn hold_until_exit(self) {
        if self.owned {
            let _ = self.file.set_len(0);
        }
        // Never closed: the process's end closes it.
        std::mem::forget(self);
    }
}

impl Drop for RunLock {
    fn drop(&mut self) {
        if self.owned {
            let _ = self.file.set_len(0);
        }
    }
}

/// A handle standing in for "no lock needed" (no config yet, so no `run` either).
fn tempfile_placeholder() -> Result<std::fs::File> {
    Ok(std::fs::File::open("/dev/null")?)
}

#[allow(clippy::too_many_arguments)]
async fn run(
    paths: &Paths,
    max_concurrent_runs: u32,
    protocol_version: Option<u32>,
    login: LoginArgs,
    no_image_rebuild: bool,
    upload_max_bytes: u64,
    push_client: tinfirm_runner_host::git_push::PushClient,
    sandbox_args: SandboxArgs,
    vm_args: VmArgs,
) -> Result<()> {
    // No other process of this user reads this one's memory, where it holds the tokens
    // (ADR-0112, open question 1).
    if let Err(e) = tinfirm_runner_host::confine::protect_host_process() {
        tracing::warn!(
            "this host's memory can be read by any process of its user ({e}): the tokens it holds are no better protected than its files"
        );
    }
    // First: a forbidden combination is refused before anything else happens.
    let vm_options = vm_args.options()?;
    check_ceiling(max_concurrent_runs, vm_options.is_some())?;
    let sandbox_env = parse_entries(
        "--sandbox-env",
        &sandbox_args.sandbox_env,
        sandbox::parse_env_entry,
    )?;
    let settings = if vm_options.is_some() {
        SandboxSettings::for_vms(
            sandbox_args.sandbox_runtime,
            sandbox_args.sandbox_docker,
            sandbox_env,
        )?
    } else {
        SandboxSettings::new(
            sandbox_args.sandbox_runtime,
            sandbox_args.sandbox_docker,
            sandbox_env,
        )?
    };
    // The level of isolation (ADR-0113): a statement never overrides what the host sees.
    let sandboxes = match &vm_options {
        Some((options, _)) => Sandboxes::of_driver(&options.driver).map_err(anyhow::Error::msg)?,
        None => Sandboxes::docker(&settings),
    };
    let isolation_stated = stated_isolation(vm_args.isolation_level, vm_args.isolation_hardened);
    // Refused here, before any check: a statement where the host derives its own level.
    isolation::derive(sandboxes, isolation_stated).map_err(anyhow::Error::msg)?;
    // The egress proxy is on unless `--open-network` says otherwise (ADR-0119); a VM's firewall
    // lets nothing out, so the proxy is always its way to the network.
    let network = tinfirm_runner_host::egress_proxy::choose_network(
        sandbox_args.open_network,
        sandbox_args.egress_proxy,
        vm_options.is_some(),
    )?;
    for note in &network.notes {
        tracing::info!("{note}");
    }
    for warning in &network.warnings {
        tracing::warn!("{warning}");
    }
    let egress_on = network.proxy;
    // `--egress-allow-private` lets the model proxy, which is always on, reach a gateway inside
    // the network, and with the egress proxy the allowed hosts too.
    let allow_private = sandbox_args.egress_allow_private;
    let egress = EgressSettings::from_options(
        egress_on,
        &sandbox_args.egress_allow,
        allow_private && egress_on,
        sandbox_args.egress_allow_public,
        &settings.env,
    )?;
    let model_proxy = ModelProxySettings::from_options(
        allow_private,
        sandbox_args.model_proxy_local_gateway.as_deref(),
    )?;
    // The opt-in of 0.1.0, still accepted so that service files keep working.
    if let Some(value) = sandbox_args.model_proxy {
        tracing::warn!(
            value,
            "--model-proxy (TINFIRM_RUNNER_MODEL_PROXY) has no effect and goes in a later release: the model proxy is always on, and nothing turns it off; remove the option"
        );
    }
    let mut cfg = login.config(paths)?;
    if let Some(version) = protocol_version {
        cfg.protocol_version = config::validate_protocol_version(version)?;
    }
    if cfg.protocol_version < tinfirm_protocol::PROTOCOL_VERSION_V2
        && max_concurrent_runs > MAX_CAPACITY
    {
        bail!(
            "--max-concurrent-runs above {MAX_CAPACITY} needs runner protocol 2 (--protocol-version 2)"
        );
    }
    // The server's licence decides whether it takes such a host (ADR-0100): it sees the
    // bridge in `hello.features`, which protocol 1 has not.
    if cfg.protocol_version < tinfirm_protocol::PROTOCOL_VERSION_V2
        && (sandbox_args.sandbox_bridge || vm_options.is_some())
    {
        bail!("--sandbox-bridge and --executor vm need runner protocol 2 (--protocol-version 2)");
    }
    secure_fs::ensure_private_dir(&paths.data_dir)?;
    secure_fs::ensure_private_dir(&paths.config_dir)?;
    // The reader of what the sandboxes send back and a probe of their front, before any image
    // is built: a host that cannot confine either is refused at once.
    let mut own_files = None;
    let reader_and_front = if sandbox_args.sandbox_bridge || vm_options.is_some() {
        own_files = make_room_to_pass_descriptors();
        Some(check_reader_and_front(paths, sandbox_args.allow_unconfined_reader).await?)
    } else {
        None
    };
    // One `run` per config: two would replace each other's connection (4409) forever.
    let Some(mut lock) = run_lock(paths, true)? else {
        bail!(
            "another `tinfirm-runner-host run` is already running with {}",
            paths.config_dir.display()
        );
    };
    // Before the PID is out: from then on `drain` may send SIGHUP, whose default is to end
    // the process.
    let mut signals = Signals::register()?;
    lock.write_pid().with_context(|| {
        format!(
            "cannot write the PID to {}",
            paths.run_lock_file().display()
        )
    })?;
    let started = match vm_options {
        Some((options, pool)) => {
            vm_executor(
                paths,
                options,
                pool,
                &cfg,
                max_concurrent_runs,
                &settings,
                &egress,
            )
            .await?
        }
        None => {
            let started = docker_executor(
                paths,
                &cfg,
                max_concurrent_runs,
                no_image_rebuild,
                sandbox_args.sandbox_bridge,
                sandbox_args.sandbox_bridge_ports,
                &settings,
                &egress,
                &mut signals,
            )
            .await?;
            let Some(started) = started else {
                return Ok(());
            };
            started
        }
    };
    let (mut opts, endpoint) = started;
    if let Some(bridge) = opts.bridge.as_mut() {
        (bridge.reader, bridge.front) =
            reader_and_front.context("a host with the bridge has a reader")?;
    }
    opts.egress = egress;
    // A host that passes descriptors to fronts: its sandboxes' containers may hold fewer files
    // than it does itself, so that they cannot use its room up (confine::sandbox_files).
    if let Some(own) = own_files {
        opts.resources.files = tinfirm_runner_host::confine::sandbox_files(own);
    }
    // The model proxy is always on: a setup where its listeners could never serve a sandbox is
    // refused now, rather than every run with a model gateway later.
    let listeners = tinfirm_runner_host::model_proxy::check_endpoint(endpoint.as_ref()).await?;
    tracing::info!(
        listen = %listeners.bind.ip(),
        sandbox_host = %listeners.sandbox_host,
        allow_private = model_proxy.allow_private,
        local_gateway = model_proxy
            .local_gateway
            .as_ref()
            .map_or_else(|| "-".to_string(), |origin| origin.ascii_serialization()),
        "model proxy always on: a gateway's key stays on this host, the sandboxes get a dummy key"
    );
    opts.model_proxy = model_proxy;
    opts.max_concurrent_runs = max_concurrent_runs;
    opts.upload_max_bytes = upload_max_bytes;
    opts.push_client = push_client;
    if push_client == tinfirm_runner_host::git_push::PushClient::Host {
        tracing::warn!(
            "--push-client host: the runner host's own receive-pack client pushes the runs' work, and the git tokens stay out of git's process tree. It has been checked against a git server run for the test and, for a new branch, GitHub, and not yet against GitLab, Gitea or Azure DevOps; without the option, `git push` pushes"
        );
    }
    opts.sandbox = settings;
    opts.isolation_stated = isolation_stated;
    // What the host reports, as `Host::new` derives it: with the node driver, with the
    // hardening its nodes reported in the start's `verify`.
    let sandboxes = Sandboxes::of(&opts.executor, &opts.sandbox).map_err(anyhow::Error::msg)?;
    let reported = isolation::derive(sandboxes, isolation_stated).map_err(anyhow::Error::msg)?;
    log_isolation(sandboxes, &reported, cfg.protocol_version);
    let connected_with = tinfirm_runner_host::exit::Login::of(&cfg);
    let host = Shared::new(opts, cfg);
    host.warn_operator_public_suffix_wildcards();
    let shutdown = CancellationToken::new();
    tokio::spawn(signals.handle(host.clone(), shutdown.clone()));
    let result = host::serve(host, shutdown).await;
    lock.hold_until_exit();
    // A token that the server rejected stops the service, unless this machine holds another
    // login by now, which the next start reads.
    result.map_err(|e| {
        tinfirm_runner_host::exit::unless_the_login_changed(e, &connected_with, || {
            login.config(paths)
        })
    })
}

/// The host's ceiling for its executor, as `run` and `doctor` both check it: at most
/// [`MAX_CAPACITY`] with Docker, whose machine runs every sandbox; up to the flag's own limit
/// with a VM per run (`vm`).
fn check_ceiling(max_concurrent_runs: u32, vm: bool) -> Result<()> {
    if !vm && max_concurrent_runs > MAX_CAPACITY {
        bail!(
            "--max-concurrent-runs is at most {MAX_CAPACITY} with Docker: the machine runs every sandbox; more need --executor vm, a VM per run"
        );
    }
    Ok(())
}

/// Before a host with fronts starts its first process: `run` raises its own limit of open files
/// to its hard limit, so that no reader or front that a flaw took over can keep it from passing
/// descriptors to its fronts ([`tinfirm_runner_host::confine::raise_descriptor_limit`]). Where
/// the hard limit leaves no room for that, a warning says so and what to set. Returns the
/// limit `run` has from now on, where it can be told.
fn make_room_to_pass_descriptors() -> Option<u64> {
    use tinfirm_runner_host::confine::{
        CONFINED_FILES, FILES_TO_PASS_DESCRIPTORS, MAX_PASSED_AT_ONCE, raise_descriptor_limit,
    };
    let files = raise_descriptor_limit();
    if let Some(files) = files
        && files < FILES_TO_PASS_DESCRIPTORS
    {
        tracing::warn!(
            files,
            "this process may have at most {files} files open (RLIMIT_NOFILE, the hard limit), and Linux lets it pass a descriptor to a sandbox's front only while fewer descriptors of its user are on their way over Unix sockets. A reader or a front that a flaw took over can leave {} there, and keep every sandbox of this host from its connections: start it with a hard limit of {FILES_TO_PASS_DESCRIPTORS} or more (LimitNOFILE= in a systemd unit)",
            CONFINED_FILES + MAX_PASSED_AT_ONCE
        );
    }
    files
}

/// The reader of what the sandboxes send back (ADR-0112, open question 1) and the front process
/// of each sandbox (path C, part 2): this binary, confined. A reader's probe confines itself as
/// a reader that runs git does and tries to open this host's directories, its own memory and a
/// socket; a git whose place would give a reader the host's files is refused there, and counts
/// as a reader that cannot be confined ([`host_reader`]). A
/// front's probe confines itself as a front does and tries those and to reach this process and
/// to start a program ([`probe_front`]). Where either cannot be confined, every host that uses
/// the bridge (`--sandbox-bridge`, `--executor vm`) is refused unless `allow`
/// (`--allow-unconfined-reader`, whose one policy covers both); with it, a warning says what
/// is given up. The host's readers and the command of its fronts come back with that decision
/// in them: each takes an unconfined one only where its probe was not confined here, so that a
/// reader or a front that cannot confine itself later, on a host whose probes were confined,
/// refuses its work.
async fn check_reader_and_front(
    paths: &Paths,
    allow: bool,
) -> Result<(
    tinfirm_runner_host::reader::Reader,
    tinfirm_runner_host::front::handle::FrontCommand,
)> {
    let front = tinfirm_runner_host::front::handle::FrontCommand::this_binary()?;
    let reader = host_reader(paths)?;
    let reader_probe = probe_reader(paths, &reader).await?;
    let front_probe = probe_front(paths)
        .await
        .context("the probe of a sandbox's front failed")?;
    let mut cannot = Vec::new();
    let mut cost = Vec::new();
    if reader_probe.confined() {
        tracing::info!(
            reader = %reader_probe.describe(),
            "the reader of what sandboxes send back is confined: archives and git bundles are parsed in a process per reading that holds no credential"
        );
    } else {
        cannot.push(format!(
            "the reader of what sandboxes send back ({})",
            reader_probe.describe()
        ));
        cost.push(format!(
            "the reader's confinement: {UNCONFINED_READER_COST}"
        ));
    }
    if front_probe.confined() {
        tracing::info!(
            front = %front_probe.describe(),
            "the front process of a sandbox is confined: each sandbox's bridge and the HTTP to its proxies are parsed in a process of its own that holds no credential"
        );
    } else {
        cannot.push(format!(
            "the front process of a sandbox ({})",
            front_probe.describe()
        ));
        cost.push(format!("the fronts' confinement: {UNCONFINED_FRONT_COST}"));
    }
    if cannot.is_empty() {
        return Ok((reader, front));
    }
    let cannot = format!("this system cannot confine {}", cannot.join(" nor "));
    let cost = cost.join("; and ");
    if !allow {
        bail!(
            "{cannot}. A host that runs its sandboxes over the bridge (--sandbox-bridge, --executor vm) refuses to start here: run it on Linux 5.19 or later with Landlock enabled at boot. --allow-unconfined-reader (TINFIRM_RUNNER_ALLOW_UNCONFINED_READER) starts it anyway and gives up {cost}"
        );
    }
    tracing::warn!("{cannot}. --allow-unconfined-reader accepts this and gives up {cost}");
    Ok((
        reader.allowing_unconfined(!reader_probe.confined()),
        front.allowing_unconfined(!front_probe.confined()),
    ))
}

/// What `--allow-unconfined-reader` gives up, for the refusal, the warning and `doctor`.
const UNCONFINED_READER_COST: &str = "the reader still runs as a process of its own without a token, but a flaw in its reading of a sandbox's archive or git bundle reaches every file of this host's user, the host's token and stored credentials among them, and can end `run` and its runs with a signal; where seccomp is missing too, it reaches the network as well";

/// What `--allow-unconfined-reader` gives up of the fronts, for the refusal, the warning and
/// `doctor`. With seccomp alone, a front still makes no socket, starts no program and signals
/// nothing outside its own process group.
const UNCONFINED_FRONT_COST: &str = "each front still runs as a process of its own that holds no credential, but a flaw in its parsing of its sandbox's bridge (the TLS, the frames, the tunnels) or of the HTTP to the sandbox's proxies reaches every file of this host's user, the host's token and stored credentials among them; where seccomp is missing too, it also reaches the network, starts programs and can end `run` and its runs with a signal";

/// This host's readers: this binary, told which places of the host's the directories of a git
/// outside the system's must stay clear of, its config and data directories and its user's home
/// ([`tinfirm_runner_host::confine::Guarded`]).
fn host_reader(paths: &Paths) -> Result<tinfirm_runner_host::reader::Reader> {
    Ok(
        tinfirm_runner_host::reader::Reader::from_current_exe()?.guarding(
            &[&paths.config_dir, &paths.data_dir],
            dirs::home_dir().as_deref(),
        ),
    )
}

/// A reader's probe, with this host's directories and its memory to be refused. It is confined
/// as the readers that run git are, so what it finds holds for them.
async fn probe_reader(
    paths: &Paths,
    reader: &tinfirm_runner_host::reader::Reader,
) -> Result<tinfirm_runner_host::reader::Probe> {
    let deny = vec![
        paths.config_dir.clone(),
        paths.data_dir.clone(),
        PathBuf::from(format!("/proc/{}/mem", std::process::id())),
    ];
    let reader = reader.clone();
    tokio::task::spawn_blocking(move || {
        reader.probe(&deny, None, std::time::Duration::from_secs(30))
    })
    .await
    .context("the reader's probe did not end")?
    .context("the reader's probe failed")
}

/// A front's probe (ADR-0112, path C, part 2), started as `run` starts a front: it confines
/// itself as a front does and tries to open this host's directories and memory, to make a
/// socket, to reach this process and to start a program.
async fn probe_front(paths: &Paths) -> Result<tinfirm_runner_host::front::Probe> {
    let job = tinfirm_runner_host::front::ProbeJob {
        deny_read: vec![
            paths.config_dir.clone(),
            paths.data_dir.clone(),
            PathBuf::from(format!("/proc/{}/mem", std::process::id())),
        ],
        signal: vec![std::process::id()],
        linger: false,
        inside: None,
    };
    let binary = std::env::current_exe().context("cannot find this executable")?;
    tokio::task::spawn_blocking(move || {
        tinfirm_runner_host::front::probe(&binary, &job, std::time::Duration::from_secs(30))
    })
    .await
    .context("the front's probe did not end")?
}

/// What `doctor` says of the front process of a sandbox (ADR-0112, path C, part 2), which `run`
/// starts for each sandbox with --sandbox-bridge or --executor vm: its wire to `run`, and its
/// probe ([`probe_front`]) with the outcome `run` gives it at its start
/// ([`check_reader_and_front`]).
async fn doctor_front(checks: &mut Checks, paths: &Paths, bridged: bool, allow: bool) {
    const USED: &str = "`run` starts one per sandbox, for its bridge and the HTTP of its git proxy, platform tools, model and egress proxies, with --sandbox-bridge or --executor vm";
    // The probe first, since `run` decides by it: it takes an unconfined front only where its
    // probe of one was not confined at its start and --allow-unconfined-reader accepted that
    // ([`check_reader_and_front`]). A probe that fails allows none.
    let probe = probe_front(paths).await;
    let unconfined = allow && probe.as_ref().is_ok_and(|probe| !probe.confined());
    // Its wire to `run`, as `run` will start it: ready, a round trip, a descriptor passed. A
    // front that cannot confine itself serves only where `run` would take it.
    let wire = async {
        let command = tinfirm_runner_host::front::handle::FrontCommand::this_binary()?
            .allowing_unconfined(unconfined);
        let front =
            tinfirm_runner_host::front::handle::FrontHandle::spawn(&command, uuid::Uuid::new_v4())
                .await?;
        front.ping().await?;
        front.check_descriptor().await?;
        anyhow::Ok(())
    }
    .await;
    // With the bridge, a front that cannot start is a run that cannot start: its sandbox's
    // bridge and proxies are served by it. Without it, `run` starts no front.
    match wire {
        Ok(()) => checks.ok("front wire", "ready, a round trip, a descriptor passed"),
        Err(e) if bridged => checks.fail(
            "front wire",
            format!("{e:#} (no run can start: each sandbox's bridge and proxies are served by its front)"),
        ),
        Err(e) => checks.info(
            "front wire",
            format!("{e:#} (only used with --sandbox-bridge or --executor vm)"),
        ),
    }
    match probe {
        Ok(probe) if probe.confined() => {
            checks.ok("front", format!("confined: {} ({USED})", probe.describe()))
        }
        Ok(probe) => {
            let detail = format!("cannot be confined here: {}", probe.describe());
            if bridged && !allow {
                checks.fail(
                    "front",
                    format!(
                        "{detail}. `run` with --sandbox-bridge or --executor vm refuses to start without --allow-unconfined-reader, which gives up the fronts' confinement: {UNCONFINED_FRONT_COST}"
                    ),
                );
            } else if bridged {
                checks.warn(
                    "front",
                    format!(
                        "{detail}. --allow-unconfined-reader accepts this: {UNCONFINED_FRONT_COST}"
                    ),
                );
            } else {
                checks.info("front", format!("{detail} ({USED})"));
            }
        }
        Err(e) if bridged => checks.fail("front", format!("{e:#} ({USED})")),
        Err(e) => checks.info("front", format!("{e:#} ({USED})")),
    }
}

/// What `doctor` says of the reader (ADR-0112, open question 1) and of this process's memory.
async fn doctor_reader(checks: &mut Checks, paths: &Paths, bridged: bool, allow: bool) {
    match tinfirm_runner_host::confine::protect_host_process() {
        Ok(()) => checks.ok(
            "host memory",
            "`run` makes itself not dumpable: no other process of its user reads its memory",
        ),
        Err(e) => checks.warn(
            "host memory",
            format!("any process of this host's user can read `run`'s memory: {e}"),
        ),
    }
    let probe = match host_reader(paths) {
        Ok(reader) => probe_reader(paths, &reader).await,
        Err(e) => Err(e),
    };
    match probe {
        Ok(probe) if probe.confined() => checks.ok(
            "reader",
            format!(
                "confined: {} (the sandboxes' archives and git bundles are read in a process per reading with no credential)",
                probe.describe()
            ),
        ),
        Ok(probe) => {
            let detail = format!("cannot be confined here: {}", probe.describe());
            if bridged && !allow {
                checks.fail(
                    "reader",
                    format!(
                        "{detail}. `run` with --sandbox-bridge or --executor vm refuses to start without --allow-unconfined-reader, which gives up the reader's confinement: {UNCONFINED_READER_COST}"
                    ),
                );
            } else if bridged {
                checks.warn(
                    "reader",
                    format!(
                        "{detail}. --allow-unconfined-reader accepts this: {UNCONFINED_READER_COST}"
                    ),
                );
            } else {
                checks.info(
                    "reader",
                    format!("{detail} (only used with --sandbox-bridge or --executor vm)"),
                );
            }
        }
        Err(e) if bridged => checks.fail("reader", format!("{e:#}")),
        Err(e) => checks.warn("reader", format!("{e:#}")),
    }
}

/// The level of isolation the host reports, and what an escape from a sandbox reaches on a
/// host of that level (ADR-0112, decision 7; ADR-0113).
fn log_isolation(sandboxes: Sandboxes, reported: &isolation::Reported, protocol_version: u32) {
    let escape = isolation::what_an_escape_reaches(sandboxes, reported);
    if protocol_version < tinfirm_protocol::PROTOCOL_VERSION_V2 {
        tracing::info!(
            isolation = "container",
            "runner protocol 1 reports `container`, whatever the host (protocol 2 reports its level). {escape}"
        );
    } else if isolation::unstated(sandboxes, reported) {
        // A VM host of a driver of your own, shown as a container host until you state its
        // level.
        tracing::warn!(isolation = %isolation::describe(reported), "{escape}");
    } else {
        tracing::info!(isolation = %isolation::describe(reported), "{escape}");
    }
}

/// The host's options and its sandboxes' endpoint with this machine's Docker: Docker and its
/// runtime are there, the bridge binary runs in the sandboxes, the images are current, the
/// sandbox's user writes what this host mounts, and with the egress proxy (the default) the
/// sandboxes' network is internal. `None`: a signal came during the image rebuild, and `run`
/// ends.
#[allow(clippy::too_many_arguments)]
async fn docker_executor(
    paths: &Paths,
    cfg: &HostConfig,
    max_concurrent_runs: u32,
    no_image_rebuild: bool,
    sandbox_bridge: bool,
    sandbox_bridge_ports: Option<(u16, u16)>,
    settings: &SandboxSettings,
    egress: &Option<EgressSettings>,
    signals: &mut Signals,
) -> Result<
    Option<(
        HostOptions,
        Option<tinfirm_runner_host::git_proxy::Endpoint>,
    )>,
> {
    let docker = docker::connect()?;
    docker.ping().await.context("Docker is not reachable")?;
    let runtime = sandbox::check_runtime(&docker, settings).await?;
    // The bridge is this binary, mounted into every sandbox: it has to run there.
    let bridge = if sandbox_bridge {
        let binary = BridgeOptions::binary_from_env()?;
        let info = docker.info().await.context("cannot query Docker")?;
        let arch = info.architecture.unwrap_or_default();
        tinfirm_runner_host::bridge::check_static_linux(&binary, &arch)
            .context("--sandbox-bridge needs a bridge binary that runs in the sandboxes")?;
        let mut bridge = BridgeOptions::new(binary);
        bridge.ports = sandbox_bridge_ports;
        Some(bridge)
    } else {
        None
    };
    tracing::info!(
        runner_version = tinfirm_runner_host::version::display(),
        protocol_version = cfg.protocol_version,
        max_concurrent_runs,
        executor = "docker",
        sandbox_runtime = %runtime,
        sandbox_family = settings.family().as_str(),
        sandbox_docker = settings.docker,
        sandbox_bridge = bridge.is_some(),
        sandbox_env = ?settings.env_keys(),
        "runner host starting"
    );
    // Before the connection: the server learns the runtimes and their versions from `hello`.
    // No run is active yet, so a signal (a stop, or the drain of an upgrade) ends the rebuild
    // and `run` at once.
    if no_image_rebuild {
        tracing::info!("image rebuild off (--no-image-rebuild): the images stay as they are");
    } else {
        tokio::select! {
            () = refresh_images(&docker, paths) => {}
            signal = signals.next() => {
                tracing::info!(signal, "image rebuild stopped; exiting before connecting");
                return Ok(None);
            }
        }
    }
    // What the sandbox's user writes through mounts (ADR-0119): without the bridge a run's
    // workspace, and a Claude or Codex login with it too. A host where it cannot is refused now,
    // rather than every run later, with nothing pushed.
    tinfirm_runner_host::sandbox_probe::check_writes(
        &docker,
        paths,
        settings.runtime.clone(),
        tinfirm_runner_host::sandbox_probe::WriteTargets::of(
            bridge.is_some(),
            tinfirm_runner_host::sandbox_probe::holds_mounted_login(paths),
        ),
    )
    .await?;
    let mut opts = HostOptions::new(paths.clone(), Executor::Docker(docker.clone()));
    if egress.is_some() {
        // The sandbox's way out is the proxy: its network must have no other.
        let network = match opts.sandbox_network.clone() {
            None => docker::EGRESS_NETWORK.to_string(),
            Some(name) if name == "none" || name == "host" => bail!(
                "the egress proxy, on by default, needs a Docker network on which the sandboxes reach it; TINFIRM_RUNNER_SANDBOX_NETWORK={name} has none: leave it unset, or give the sandboxes an open network with --open-network (ADR-0119)"
            ),
            Some(name) => name,
        };
        let inspected = docker::ensure_internal_network(&docker, &network).await?;
        // A network made before ADR-0119 has a bridge that a host firewall cannot name ahead.
        if let Some(warning) = docker::unnamed_bridge_warning(&network, &inspected) {
            tracing::warn!("{warning}");
        }
        opts.sandbox_network = Some(network);
    }
    // Where the sandboxes reach this machine: the git proxy listens there, and so do the egress
    // and model proxies' listeners. It decides whether they can reach them.
    let endpoint = tinfirm_runner_host::git_proxy::endpoint(
        &opts.executor,
        opts.sandbox_network.as_deref(),
        &opts.git_proxy,
    )
    .await?;
    if let Some(egress) = egress {
        if let Some(reason) = endpoint.as_ref().and_then(|endpoint| {
            tinfirm_runner_host::egress_proxy::unsupported_sandbox_host(&endpoint.sandbox_host)
        }) {
            bail!("{reason}");
        }
        tracing::info!(
            network = opts.sandbox_network.as_deref().unwrap_or_default(),
            allowed = ?egress.allow.iter().map(ToString::to_string).collect::<Vec<_>>(),
            allow_private = egress.allow_private,
            "egress proxy on (the default): sandboxes have no network but the proxy"
        );
    } else {
        tracing::warn!(
            network = opts.sandbox_network.as_deref().unwrap_or("bridge"),
            "{}",
            tinfirm_runner_host::egress_proxy::OPEN_NETWORK_RISK
        );
    }
    opts.bridge = bridge;
    Ok(Some((opts, endpoint)))
}

/// The host's options with a VM per run (ADR-0096): the driver speaks this host's protocol,
/// the template keeps the contract of a sandbox VM, the account may have as many VMs as the
/// host's ceiling, and every agent runs over the bridge, which this host dials. No Docker.
async fn vm_executor(
    paths: &Paths,
    options: tinfirm_runner_host::vm::VmOptions,
    pool: tinfirm_runner_host::ready_vms::ReadyVmOptions,
    cfg: &HostConfig,
    max_concurrent_runs: u32,
    settings: &SandboxSettings,
    egress: &Option<EgressSettings>,
) -> Result<(
    HostOptions,
    Option<tinfirm_runner_host::git_proxy::Endpoint>,
)> {
    let start_timeout = options.start_timeout;
    let template = options.template.clone();
    let refuse_other_images =
        options.image_version == tinfirm_runner_host::vm::ImageVersion::Refuse;
    let vms = tinfirm_runner_host::vm::Vms::new(options);
    // The VMs this host already holds count as its own room (a restart with runs to take back).
    let (_, state) = tinfirm_runner_host::config::HostStateFile::load(paths);
    let own = state.runner_host_id.map(|id| id.to_string());
    let (hello, verified, own_vms) = vms
        .check(max_concurrent_runs, own.as_deref())
        .await
        .context("--executor vm: the VM driver's checks failed")?;
    tracing::info!(
        runner_version = tinfirm_runner_host::version::display(),
        protocol_version = cfg.protocol_version,
        max_concurrent_runs,
        executor = "vm",
        // The VMs' images must have been built by this build (ADR-0101).
        runner_build = tinfirm_runner_host::images::build_id(),
        vm_image_version = if refuse_other_images { "refuse" } else { "warn" },
        vm_driver = %hello.driver,
        vm_driver_version = hello.version.as_deref().unwrap_or("-"),
        vm_template = %template,
        vm_limit = ?verified.max_vms,
        vm_own = own_vms,
        pool_max_ready = pool.max_ready,
        pool_runtime = if pool.multi_runtime { "any" } else { pool.runtime.as_str() },
        vm_checked = ?verified.checked,
        vm_hardened = verified.hardened.map_or("-", |mark| mark.as_str()),
        vm_not_hardened = ?verified.not_hardened,
        sandbox_family = settings.family().as_str(),
        sandbox_docker = settings.docker,
        sandbox_env = ?settings.env_keys(),
        "runner host starting"
    );
    if let Some(egress) = egress {
        tracing::info!(
            allowed = ?egress.allow.iter().map(ToString::to_string).collect::<Vec<_>>(),
            allow_private = egress.allow_private,
            "egress proxy on: the VMs have no network but the proxy, through their bridge"
        );
    }
    let mut opts = HostOptions::new(paths.clone(), Executor::Vm(vms));
    // The VM's bridge is the image's; this host's listener only takes the connections it
    // dials itself.
    let mut bridge = BridgeOptions::new(BridgeOptions::binary_from_env()?);
    bridge.connect_timeout = start_timeout;
    opts.bridge = Some(bridge);
    opts.ready_vms = pool;
    let endpoint = tinfirm_runner_host::git_proxy::endpoint(
        &opts.executor,
        opts.sandbox_network.as_deref(),
        &opts.git_proxy,
    )
    .await?;
    Ok((opts, endpoint))
}

/// Rebuilds the runner images that were built from other Dockerfiles or build arguments than
/// this binary's, with the build arguments that `images build` recorded (ADR-0062): after an
/// upgrade, `run` starts with the images of its own binary. A failure is logged, and the host
/// goes on with the images it has.
async fn refresh_images(docker: &bollard::Docker, paths: &Paths) {
    let settings = images::ImageSettings::load(&paths.images_file()).unwrap_or_else(|e| {
        tracing::warn!(
            error = %format!("{e:#}"),
            "cannot read the recorded image settings; rebuilding with the default build arguments"
        );
        images::ImageSettings::default()
    });
    let (args, dropped) = settings.args();
    if !dropped.is_empty() {
        tracing::warn!(
            ?dropped,
            "recorded build arguments that the images no longer declare are left out"
        );
    }
    // An image that TINFIRM_RUNNER_IMAGE_* replaces is not ours to rebuild.
    let overrides = images::overrides_from_env();
    let defs: Vec<images::ImageDef> = images::RUNTIME_IMAGES
        .into_iter()
        .filter(|def| def.runtime.is_some_and(|r| !overrides.contains_key(&r)))
        .chain(
            images::multi_override_from_env()
                .is_none()
                .then_some(images::MULTI),
        )
        .collect();
    let present = match images::present_specs(docker, &images::BASE, &defs).await {
        Ok(present) => present,
        Err(e) => {
            tracing::warn!(error = %format!("{e:#}"), "cannot inspect the runner images; they are not rebuilt");
            return;
        }
    };
    let plan = images::plan_refresh(&images::BASE, &defs, &args, &settings, &present);
    if plan.is_empty() {
        tracing::info!("runner images are current");
        return;
    }
    for (def, staleness) in plan
        .base
        .map(|staleness| (images::BASE, staleness))
        .into_iter()
        .chain(plan.runtimes.iter().copied())
    {
        tracing::info!(
            image = def.tag,
            reason = staleness.describe(),
            "rebuilding a runner image before connecting"
        );
    }
    let started = std::time::Instant::now();
    let out = images::refresh(docker, &images::BASE, &plan, &args, |text| {
        for line in text.lines().map(str::trim_end).filter(|l| !l.is_empty()) {
            tracing::debug!(build = line, "image build");
        }
    })
    .await;
    for (tag, staleness) in &out.built {
        tracing::info!(
            image = tag,
            reason = staleness.describe(),
            "rebuilt a runner image"
        );
    }
    for (tag, error) in &out.failed {
        tracing::error!(
            image = tag,
            %error,
            "cannot rebuild a runner image; runs use the one there is, if any (the next start, or `images build`, tries again)"
        );
    }
    tracing::info!(
        seconds = started.elapsed().as_secs(),
        built = out.built.len(),
        failed = out.failed.len(),
        "runner image rebuild done"
    );
}

/// SIGTERM and SIGINT cancel the runs (a second one exits at once); SIGHUP drains
/// (docs/archive/v1/CONVENTIONS.md §15.4 steps 12 and 13).
struct Signals {
    terminate: tokio::signal::unix::Signal,
    interrupt: tokio::signal::unix::Signal,
    hangup: tokio::signal::unix::Signal,
}

impl Signals {
    fn register() -> Result<Signals> {
        use tokio::signal::unix::{SignalKind, signal};
        Ok(Signals {
            terminate: signal(SignalKind::terminate()).context("cannot handle SIGTERM")?,
            interrupt: signal(SignalKind::interrupt()).context("cannot handle SIGINT")?,
            hangup: signal(SignalKind::hangup()).context("cannot handle SIGHUP")?,
        })
    }

    /// The next signal, by name.
    async fn next(&mut self) -> &'static str {
        tokio::select! {
            _ = self.hangup.recv() => "SIGHUP",
            _ = self.terminate.recv() => "SIGTERM",
            _ = self.interrupt.recv() => "SIGINT",
        }
    }

    async fn handle(mut self, host: Host, shutdown: CancellationToken) {
        loop {
            tokio::select! {
                _ = self.hangup.recv() => {
                    if shutdown.is_cancelled() {
                        tracing::info!("SIGHUP ignored: already shutting down");
                    } else if !host.request_drain() {
                        tracing::info!("SIGHUP ignored: already draining");
                    }
                    continue;
                }
                _ = self.terminate.recv() => {}
                _ = self.interrupt.recv() => {}
            }
            if shutdown.is_cancelled() {
                tracing::warn!("second signal: exiting immediately");
                std::process::exit(130);
            }
            tracing::info!("shutting down: cancelling runs, pushing WIP, reporting CANCELLED");
            shutdown.cancel();
        }
    }
}

/// How long `drain` waits for a `run` that holds `run.lock` to write its PID.
const PID_WAIT: std::time::Duration = std::time::Duration::from_secs(3);

/// `drain [--no-wait]` (docs/archive/v1/CONVENTIONS.md §15.2): SIGHUP to the `run` that holds `run.lock`, then
/// wait until it has exited.
async fn drain(paths: &Paths, no_wait: bool) -> Result<()> {
    let path = paths.run_lock_file();
    let nothing = || {
        println!(
            "Nothing to drain: no `run` is active for {}.",
            paths.config_dir.display()
        );
        Ok(())
    };
    let file = match std::fs::File::open(&path) {
        Ok(file) => file,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return nothing(),
        Err(e) => return Err(e).with_context(|| format!("cannot open {}", path.display())),
    };
    match file.try_lock() {
        // Nobody holds it, so no `run` is active; returning lets it go at once.
        Ok(()) => return nothing(),
        Err(std::fs::TryLockError::WouldBlock) => {}
        Err(std::fs::TryLockError::Error(e)) => {
            return Err(e).with_context(|| format!("cannot lock {}", path.display()));
        }
    }
    let deadline = std::time::Instant::now() + PID_WAIT;
    let pid = loop {
        if let Some(pid) = read_pid(&path) {
            break pid;
        }
        if std::time::Instant::now() >= deadline {
            bail!(
                "{} is held, but holds no PID: `mirrors prune` or `doctor` may be running (try again later), or a `run` older than this command, which you have to stop yourself",
                path.display()
            );
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    };
    // No unsafe code: the `kill` utility sends the signal.
    let sent = std::process::Command::new("kill")
        .args(["-s", "HUP", &pid.to_string()])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::piped())
        .output()
        .context("cannot run `kill`")?;
    if !sent.status.success() {
        if matches!(file.try_lock(), Ok(())) {
            // It exited in the meantime.
            return nothing();
        }
        bail!(
            "cannot send SIGHUP to `run` (PID {pid}): {}",
            String::from_utf8_lossy(&sent.stderr).trim()
        );
    }
    println!(
        "Asked `run` (PID {pid}) to drain: it takes no new runs, lets the active ones finish, then exits."
    );
    if no_wait {
        return Ok(());
    }
    println!("Waiting for it to exit…");
    // `run` holds the lock until it exits; the lock is let go again right away.
    tokio::task::spawn_blocking(move || file.lock())
        .await
        .context("waiting for `run` failed")?
        .with_context(|| format!("cannot lock {}", path.display()))?;
    println!("`run` has exited.");
    Ok(())
}

/// The PID in `run.lock`, if one is there. Only `run` writes one, and whoever takes the lock
/// empties it ([`run_lock`]), so a PID there while the lock is held is `run`'s.
fn read_pid(path: &std::path::Path) -> Option<u32> {
    let pid = std::fs::read_to_string(path)
        .ok()?
        .trim()
        .parse::<u32>()
        .ok()?;
    pid_to_signal(pid, pid_1_is_this_program())
}

/// Whether `drain` may signal `pid`. Never 0. PID 1 only where PID 1 is this program
/// (`one_is_us`): in the Helm chart's runner pod `run` is the image's entrypoint, so PID 1,
/// and the pod's preStop `drain` must reach it. Elsewhere PID 1 is the system's init, which a
/// `drain` that does not share `run`'s PID namespace (on the host, for a `run` in a container)
/// must not signal.
fn pid_to_signal(pid: u32, one_is_us: bool) -> Option<u32> {
    match pid {
        0 => None,
        1 if !one_is_us => None,
        pid => Some(pid),
    }
}

/// Whether PID 1 runs this binary, as in a container whose entrypoint it is: the two
/// executables are one file. Linux only (`/proc/1/exe`); elsewhere PID 1 is never this program.
fn pid_1_is_this_program() -> bool {
    let (Ok(one), Ok(own)) = (
        std::fs::canonicalize("/proc/1/exe"),
        std::env::current_exe().and_then(std::fs::canonicalize),
    ) else {
        return false;
    };
    one == own
}

#[cfg(test)]
mod tests {
    use super::*;
    use tinfirm_runner_host::kubernetes::{config, spec};

    #[test]
    fn drain_signals_pid_1_only_where_pid_1_is_this_program() {
        // The runner pod: `run` is the entrypoint, PID 1, and `drain` runs in the same pod.
        assert_eq!(pid_to_signal(1, true), Some(1));
        // A host, or a `drain` outside the container of a `run`: PID 1 is init.
        assert_eq!(pid_to_signal(1, false), None);
        assert_eq!(pid_to_signal(0, true), None);
        assert_eq!(pid_to_signal(4242, false), Some(4242));
        // Here PID 1 is this program only where the test itself runs as PID 1, as `run` does
        // in the runner pod (`unshare --pid --fork --mount-proc <this test binary>`).
        assert_eq!(pid_1_is_this_program(), std::process::id() == 1);
    }

    /// The pod driver's configuration that the chart renders for its CI values.
    const POD_CONFIG: &str =
        include_str!("../../../../deploy/helm/tinfirm/ci/expected/pod-driver.json");

    /// Each command line that a run pod's specification gives this binary, without the binary.
    fn command_lines(config: &config::PodConfig) -> Vec<Vec<String>> {
        let id = spec::VmId::random();
        let labels = std::collections::BTreeMap::from([(
            tinfirm_runner_host::vm::HOST_LABEL.to_string(),
            "host-1".to_string(),
        )]);
        let pod = spec::pod(config, "sandbox-4c8g", &id, &labels, "worker-1").unwrap();
        let mut lines = Vec::new();
        for kind in ["containers", "initContainers"] {
            for container in pod["spec"][kind].as_array().into_iter().flatten() {
                lines.push(container["command"].clone());
                if let Some(probe) = container["readinessProbe"]["exec"].get("command") {
                    lines.push(probe.clone());
                }
            }
        }
        lines
            .into_iter()
            .map(|line| serde_json::from_value::<Vec<String>>(line).unwrap())
            .inspect(|line| assert_eq!(line[0], spec::vm_pod::BINARY, "{line:?}"))
            .collect()
    }

    /// What this binary's parser makes of a command line: the step of `vm-pod` it names.
    fn vm_pod_step(line: &[String]) -> Option<&'static str> {
        match Cli::try_parse_from(line).map(|cli| cli.command) {
            Ok(Command::VmPod { step: None }) => Some("vm-pod"),
            Ok(Command::VmPod {
                step: Some(VmPodStep::Ready),
            }) => Some("ready"),
            Ok(Command::VmPod {
                step: Some(VmPodStep::TapSetup),
            }) => Some("tap-setup"),
            Ok(_) => None,
            Err(e) => panic!("{line:?}: {e}"),
        }
    }

    #[test]
    fn the_run_pods_command_lines_are_this_binarys_vm_pod_steps() {
        let multus = config::PodConfig::from_json(POD_CONFIG).unwrap();
        let steps: Vec<_> = command_lines(&multus)
            .iter()
            .map(|line| vm_pod_step(line))
            .collect();
        assert_eq!(steps, [Some("vm-pod"), Some("ready")]);
        let mut value: serde_json::Value = serde_json::from_str(POD_CONFIG).unwrap();
        value["tap"] = serde_json::json!({"mode": "init", "cidr": "172.30.0.0/30"});
        let init = config::PodConfig::from_json(&value.to_string()).unwrap();
        let steps: Vec<_> = command_lines(&init)
            .iter()
            .map(|line| vm_pod_step(line))
            .collect();
        assert_eq!(steps, [Some("vm-pod"), Some("ready"), Some("tap-setup")]);
        // A step the pod does not name is refused, not taken as the VM's run.
        assert!(Cli::try_parse_from([spec::vm_pod::BINARY, "vm-pod", "start"]).is_err());
    }

    #[test]
    fn the_pod_driver_is_a_subcommand_with_the_charts_paths() {
        let cli = Cli::try_parse_from(["tinfirm-runner-host", "vm-driver", "pod"]).unwrap();
        let Command::VmDriver {
            driver:
                VmDriverCommand::Pod {
                    config,
                    kubernetes_api,
                },
        } = cli.command
        else {
            panic!("not the pod driver");
        };
        // The defaults, unless the environment of this test names others.
        if std::env::var_os(tinfirm_runner_host::kubernetes::CONFIG_ENV).is_none() {
            assert_eq!(
                config,
                PathBuf::from("/etc/tinfirm/pod-driver/pod-driver.json")
            );
        }
        if std::env::var_os("TINFIRM_KUBERNETES_API_DIR").is_none() {
            assert_eq!(kubernetes_api, PathBuf::from("/etc/tinfirm/kubernetes-api"));
        }
        // The command line that `--vm-driver pod` starts.
        let driver = tinfirm_runner_host::vm::DriverCommand::parse("pod").unwrap();
        let line: Vec<String> = std::iter::once("tinfirm-runner-host".to_string())
            .chain(driver.args.iter().cloned())
            .collect();
        let cli = Cli::try_parse_from(&line).unwrap();
        assert!(matches!(
            cli.command,
            Command::VmDriver {
                driver: VmDriverCommand::Pod { .. }
            }
        ));
    }
}
