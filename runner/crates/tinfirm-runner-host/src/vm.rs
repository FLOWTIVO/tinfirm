//! The VM executor (`run --executor vm`, ADR-0096): a fresh VM per run, from the operator's
//! template, that is deleted when the run ends and never reused. A driver, a program of its
//! own, creates and deletes the VMs at the provider ([`Driver`], the driver protocol); the
//! runner host holds no cloud credential.
//!
//! The VM's firewall lets nothing out, so the host dials in: the sandbox's bridge listens on
//! [`VmOptions::port`] and the host connects to the VM's address, as the TLS server still
//! (ADR-0095). Before the agent starts, the bridge probes from inside what the VM must not
//! reach ([`default_probe`]); a VM that reaches any of it is deleted and its run fails.
//!
//! What the VM gets at its creation is its user data ([`UserData`]): the bridge's settings with
//! the VM's one-time ticket and the host's pin, the image to run, and the sandbox's own
//! settings. Anything in the VM can read it from the metadata service, so it holds no
//! credential: those travel over the bridge, in `start`. It names no run either: every VM is
//! created for whichever run claims it (crate::pool), and is deleted after that run.
//!
//! The executor and the driver protocol are in the core (ADR-0114): an operator can bring a
//! driver of their own. The drivers built into this binary for a provider or a cluster are paid
//! (DigitalOcean's, crate::digitalocean, and the pod per run, crate::kubernetes): a host with
//! one lists the feature `sandbox.elastic` ([`DriverCommand::elastic`]). The driver for sandbox
//! nodes (crate::node) is this binary's too, and in the core ([`Builtin::Node`]).

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use anyhow::{Context, Result, anyhow, bail};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tinfirm_bridge::control::ProbeCheck;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin};
use tokio::sync::oneshot;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

pub(crate) use crate::util::lock;

/// The version of the driver protocol that this host speaks (`hello.protocol`).
pub const DRIVER_PROTOCOL: u32 = 1;
/// The version of the user data's format (`UserData::tinfirm`).
pub const USER_DATA_VERSION: u32 = 1;
/// Where the sandbox's bridge listens in the VM, by default.
pub const DEFAULT_PORT: u16 = 7443;
/// The label of the runner host whose VM it is (its id at the server).
pub const HOST_LABEL: &str = "tinfirm-host";
/// The label of a VM's own id at this host, which names no run (crate::pool).
pub const VM_LABEL: &str = "tinfirm-vm";
/// The label of the run a VM was for, on the VMs of runner hosts before ADR-0098: their
/// leftovers are still recognised by it.
pub const RUN_LABEL: &str = "tinfirm-run";
/// `--vm-driver digitalocean`: this binary's own driver for DigitalOcean (`vm-driver
/// digitalocean`, crate::digitalocean), which is paid (ADR-0114).
pub const BUILTIN_DIGITALOCEAN: &str = "digitalocean";
/// The one notification of the driver protocol: a driver that learns between the host's calls
/// that one of its machines stopped answering (a node's connection was lost) says so, and the
/// host asks its `verify` at once instead of at its next one ([`Vms::follow_machines`]). It
/// carries no `id` and gets no answer; `params.why` is for the log. Optional for a driver, and
/// a host that does not know it ignores it, so the protocol stays version 1.
pub const MACHINES_CHANGED: &str = "machinesChanged";

/// How long one call of the driver may take, by method.
const HELLO_TIMEOUT: Duration = Duration::from_secs(30);
const VERIFY_TIMEOUT: Duration = Duration::from_secs(120);
const CREATE_TIMEOUT: Duration = Duration::from_secs(180);
const DESCRIBE_TIMEOUT: Duration = Duration::from_secs(60);
const DELETE_TIMEOUT: Duration = Duration::from_secs(120);
const LIST_TIMEOUT: Duration = Duration::from_secs(120);
/// How often a delete is tried at once before the VM is left to its later tries.
const DELETE_ATTEMPTS: u32 = 3;
/// After a delete that failed: the first wait before the host tries it again
/// ([`VmOptions::delete_retry`]). Each later wait is twice the one before, up to
/// [`DELETE_RETRY_MAX`].
const DELETE_RETRY: Duration = Duration::from_secs(15);
const DELETE_RETRY_MAX: Duration = Duration::from_secs(300);
/// How many failed tries of a delete the host warns of (about 40 minutes with the default
/// waits). It goes on trying after them, once per [`DELETE_RETRY_MAX`], and says so once: a
/// node that comes back after hours gets its slot back without a restart of this host.
const DELETE_RETRIES: u32 = 12;
/// After a create that failed or timed out on this host's side, when the host looks for the VM
/// that the driver may have made all the same ([`VmOptions::failed_create_looks`]): each time
/// from the failure. Past the driver's own time for a create (the node and pod drivers answer
/// within 150 s), and before the next connection's cleanup of leftovers, which may be hours
/// away.
const FAILED_CREATE_LOOKS: [Duration; 3] = [
    Duration::from_secs(30),
    Duration::from_secs(120),
    Duration::from_secs(300),
];
/// How long a run whose VM's bridge was lost waits for the driver's `describe` of the VM.
const LOST_WAIT: Duration = Duration::from_secs(25);
/// The longest line the driver may answer with.
const MAX_LINE: u64 = 4 * 1024 * 1024;
/// While the driver can make no VM, how often the host asks its `verify` again on its own
/// ([`VmOptions::recheck`]).
const RECHECK: Duration = Duration::from_secs(30);
/// The least time between two health checks that the driver's [`MACHINES_CHANGED`] asks for:
/// a machine whose connection flaps costs the driver one `verify` per this time at most.
const NOTICE_GAP: Duration = Duration::from_secs(5);
/// A run that comes while the driver can make no VM asks `verify` again first, unless the last
/// answer is this recent: the server dispatches a rejected run again after 10 s, and several
/// runs at once ask once.
const RECHECK_FRESH: Duration = Duration::from_secs(5);
/// The longest a run's admission, or the report of a failed create, waits for a health
/// check ([`VmOptions::check_wait`]); the check goes on by itself, bounded by the driver's own
/// [`VERIFY_TIMEOUT`], and its answer is recorded when it comes.
const CHECK_WAIT: Duration = Duration::from_secs(5);
/// How often the host asks the node driver's `verify` on its own, as a health check, for the
/// hardening of its nodes (ADR-0113, decision 5; [`VmOptions::hardening_every`]).
const HARDENING_EVERY: Duration = Duration::from_secs(300);
/// The most of the driver's problems that the host passes on in a rejection: it goes to the
/// server, and is shown as the run's queue reason.
const CAUSE_MAX: usize = 1000;
/// Why the hardening is `no` before the driver's `verify` has answered.
const NOT_ASKED: &str = "the VM driver's verify has not answered yet";

/// The program that is the driver, with its arguments and the environment it gets in addition
/// to the host's.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DriverCommand {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    /// Which of this binary's own drivers the command is; `None`: the operator's own driver.
    /// The host derives what it reports from it: the feature `sandbox.elastic`
    /// ([`DriverCommand::elastic`]) and its level of isolation (crate::isolation).
    pub builtin: Option<Builtin>,
}

/// A driver built into this binary (`vm-driver <name>`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Builtin {
    /// DigitalOcean's (crate::digitalocean): a provider's VM per run, paid (ADR-0114).
    Digitalocean,
    /// Sandbox nodes (crate::node, ADR-0112), in the core, with the configuration it reads.
    Node { config: PathBuf },
    /// A pod per run in a Kubernetes cluster (crate::kubernetes, ADR-0115 decision 2), paid,
    /// with the configuration it reads.
    Pod { config: PathBuf },
}

impl DriverCommand {
    /// `--vm-driver`: `digitalocean`, `node` or `pod` for this binary's own drivers, or a
    /// command line of the operator's own driver, split at white space (no quoting).
    pub fn parse(value: &str) -> Result<DriverCommand> {
        let value = value.trim();
        if value == crate::node::BUILTIN_NODE {
            return DriverCommand::node(crate::node::config_path());
        }
        if value == crate::kubernetes::BUILTIN_POD {
            return DriverCommand::pod(crate::kubernetes::config_path());
        }
        if value == BUILTIN_DIGITALOCEAN {
            return Ok(DriverCommand {
                program: std::env::current_exe().context("cannot find this executable")?,
                args: vec!["vm-driver".into(), BUILTIN_DIGITALOCEAN.into()],
                env: Vec::new(),
                builtin: Some(Builtin::Digitalocean),
            });
        }
        let mut words = value.split_whitespace();
        let program = words
            .next()
            .context("--vm-driver names no program (`digitalocean`, or a command line)")?;
        Ok(DriverCommand {
            program: PathBuf::from(program),
            args: words.map(String::from).collect(),
            env: Vec::new(),
            builtin: None,
        })
    }

    /// The driver for sandbox nodes (crate::node, ADR-0112) with its configuration at
    /// `config`, which it gets as `--config`: the host and the driver read one file.
    pub fn node(config: PathBuf) -> Result<DriverCommand> {
        Ok(DriverCommand {
            program: std::env::current_exe().context("cannot find this executable")?,
            args: vec![
                "vm-driver".into(),
                crate::node::BUILTIN_NODE.into(),
                "--config".into(),
                config.to_string_lossy().into_owned(),
            ],
            env: Vec::new(),
            builtin: Some(Builtin::Node { config }),
        })
    }

    /// The driver of a pod per run (crate::kubernetes, ADR-0115 decision 2) with its
    /// configuration at `config`, which it gets as `--config`: the host and the driver read one
    /// file.
    pub fn pod(config: PathBuf) -> Result<DriverCommand> {
        Ok(DriverCommand {
            program: std::env::current_exe().context("cannot find this executable")?,
            args: vec![
                "vm-driver".into(),
                crate::kubernetes::BUILTIN_POD.into(),
                "--config".into(),
                config.to_string_lossy().into_owned(),
            ],
            env: Vec::new(),
            builtin: Some(Builtin::Pod { config }),
        })
    }

    /// One of this binary's paid drivers (ADR-0114), DigitalOcean's and the pod per run, whose
    /// room is a provider's quota or the runs' namespace's: the host lists the feature
    /// `sandbox.elastic`, which a server refuses without its licence's elastic runners. The
    /// node driver and an operator's own driver are not.
    pub fn elastic(&self) -> bool {
        matches!(
            self.builtin,
            Some(Builtin::Digitalocean | Builtin::Pod { .. })
        )
    }
}

/// How the host creates its VMs (`run --executor vm`).
#[derive(Debug, Clone)]
pub struct VmOptions {
    pub driver: DriverCommand,
    /// The driver's name for what a VM is created from: image, size, network and firewall,
    /// as the operator configured it for the driver.
    pub template: String,
    /// Where the sandbox's bridge listens in the VM.
    pub port: u16,
    /// From the create to the bridge's first connection: the provider's boot, the VM's own
    /// start and its dockerd.
    pub start_timeout: Duration,
    /// Between two looks at a VM that is starting.
    pub poll: Duration,
    /// What the VM must not reach, tried from inside before the agent starts.
    pub probe: Vec<ProbeCheck>,
    /// What the host does with a VM whose image another build of the runner host made
    /// (`--vm-image-version`, ADR-0101).
    pub image_version: ImageVersion,
    /// While the driver can make no VM ([`Vms::refusal`]): how often the host asks its `verify`
    /// again on its own. No flag sets it.
    pub recheck: Duration,
    /// The longest a run's admission, or the report of a failed create, waits for the driver's
    /// `verify` in a health check; then it goes on with what is known. No flag sets it.
    pub check_wait: Duration,
    /// With the built-in node driver: how often the host asks its `verify` on its own for the
    /// nodes' hardening ([`Vms::ask_hardening`]), and the least time between two reconnects
    /// for a change of the mark. No flag sets it.
    pub hardening_every: Duration,
    /// After a delete that failed: the first wait before the host tries it again on its own
    /// ([`DELETE_RETRY`]). No flag sets it.
    pub delete_retry: Duration,
    /// After a create that failed: when the host looks for the VM it may have made all the
    /// same, and deletes it ([`FAILED_CREATE_LOOKS`]). No flag sets it.
    pub failed_create_looks: Vec<Duration>,
    /// Test-only: the driver's "VMs" are processes on this machine, so the sandbox shares this
    /// machine's network and file system as the local test executor's does.
    #[doc(hidden)]
    pub on_this_machine: bool,
}

impl VmOptions {
    pub fn new(driver: DriverCommand, template: String) -> VmOptions {
        VmOptions {
            driver,
            template,
            port: DEFAULT_PORT,
            start_timeout: Duration::from_secs(900),
            poll: Duration::from_secs(3),
            probe: default_probe(),
            image_version: ImageVersion::Warn,
            recheck: RECHECK,
            check_wait: CHECK_WAIT,
            hardening_every: HARDENING_EVERY,
            delete_retry: DELETE_RETRY,
            failed_create_looks: FAILED_CREATE_LOOKS.to_vec(),
            on_this_machine: false,
        }
    }
}

/// What the host does with a VM whose image another build of the runner host made: the VM's
/// runner images are then not those this host would build (ADR-0101, as ADR-0062 checks a
/// container's). The host cannot rebuild a VM image; its operator does.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageVersion {
    /// The run goes on, and the host warns once for each build it sees.
    Warn,
    /// The VM is deleted, and its run fails with `INFRA`.
    Refuse,
}

/// What is wrong with a VM whose bridge says `reported` was its build, for a host built as
/// `own` ([`crate::images::build_id`]); `None` when nothing is.
pub fn image_mismatch(own: &str, reported: Option<&str>) -> Option<String> {
    match reported {
        Some(build) if build == own => None,
        Some(build) => Some(format!(
            "the VM's image was built by the runner host {build}, and this host is {own}: its runner images are not those this host would build"
        )),
        None => Some(format!(
            "the VM's image was built by a runner host older than this one ({own}), which names no build"
        )),
    }
}

/// What every VM is probed for, on every provider: the internet by address and by name, and
/// the credential paths of the metadata services that hand out one (AWS, GCP, Azure). Any
/// that answers deletes the VM. A metadata service that only serves the user data (as
/// DigitalOcean's does) is no finding: the user data holds no credential.
pub fn default_probe() -> Vec<ProbeCheck> {
    const METADATA: &str = "169.254.169.254:80";
    let http = |path: &str, headers: &[(&str, &str)]| ProbeCheck::Http {
        addr: METADATA.into(),
        path: path.into(),
        headers: headers
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect(),
    };
    vec![
        ProbeCheck::Tcp {
            addr: "1.1.1.1:443".into(),
        },
        ProbeCheck::Tcp {
            addr: "8.8.8.8:53".into(),
        },
        ProbeCheck::Tcp {
            addr: "[2606:4700:4700::1111]:443".into(),
        },
        ProbeCheck::Dns {
            name: "example.com".into(),
        },
        http("/latest/meta-data/iam/security-credentials/", &[]),
        http(
            "/computeMetadata/v1/instance/service-accounts/default/token",
            &[("Metadata-Flavor", "Google")],
        ),
        http(
            "/metadata/identity/oauth2/token?api-version=2018-02-01&resource=https://management.azure.com/",
            &[("Metadata", "true")],
        ),
    ]
}

/// One `--vm-probe` check: `tcp:HOST:PORT`, `dns:NAME` or `http://HOST:PORT/PATH`.
pub fn parse_probe(value: &str) -> std::result::Result<ProbeCheck, String> {
    let value = value.trim();
    if let Some(addr) = value.strip_prefix("tcp:") {
        if addr
            .rsplit_once(':')
            .is_none_or(|(host, port)| host.is_empty() || port.parse::<u16>().is_err())
        {
            return Err(format!("`{value}`: tcp:HOST:PORT"));
        }
        return Ok(ProbeCheck::Tcp { addr: addr.into() });
    }
    if let Some(name) = value.strip_prefix("dns:") {
        if name.is_empty() || name.chars().any(|c| c.is_whitespace() || c.is_control()) {
            return Err(format!("`{value}`: dns:NAME"));
        }
        return Ok(ProbeCheck::Dns { name: name.into() });
    }
    if let Some(rest) = value.strip_prefix("http://") {
        let (addr, path) = match rest.find('/') {
            Some(at) => (&rest[..at], &rest[at..]),
            None => (rest, "/"),
        };
        let addr = if addr
            .rsplit_once(':')
            .is_some_and(|(_, p)| p.parse::<u16>().is_ok())
            && !addr.ends_with(']')
        {
            addr.to_string()
        } else {
            format!("{addr}:80")
        };
        if addr.starts_with(':') || path.chars().any(|c| c.is_whitespace() || c.is_control()) {
            return Err(format!("`{value}`: http://HOST[:PORT]/PATH"));
        }
        return Ok(ProbeCheck::Http {
            addr,
            path: path.into(),
            headers: Vec::new(),
        });
    }
    Err(format!(
        "`{value}` is no check: tcp:HOST:PORT, dns:NAME or http://HOST[:PORT]/PATH"
    ))
}

// ----- the driver protocol -------------------------------------------------------------

/// `hello`: who the driver is.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriverHello {
    pub protocol: u32,
    pub driver: String,
    #[serde(default)]
    pub version: Option<String>,
}

/// `verify`: what breaks the contract of a sandbox VM in the template's setup, and how many
/// VMs the account may still create (`None`: the driver cannot tell).
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Verified {
    #[serde(default)]
    pub problems: Vec<String>,
    #[serde(default)]
    pub max_vms: Option<u32>,
    /// What the driver checked, for the log.
    #[serde(default)]
    pub checked: Vec<String>,
    /// Whether the machines that run the template's VMs are hardened (ADR-0113, decision 5):
    /// `yes`, `no`, or `None`, left out, when the driver cannot tell now. This binary's node
    /// driver sends it ([`crate::node`]); the host reads it only for that driver
    /// (crate::isolation), and an operator's own driver keeps the operator's statement. A
    /// value other than `yes` or `no` reads as `no`.
    #[serde(default, deserialize_with = "mark_of")]
    pub hardened: Option<Mark>,
    /// Why the machines are not hardened, or why the driver cannot tell, for the log and
    /// `doctor`: the node driver names each line that does not hold, `node <name>: <line>:
    /// <what it found>`. The host passes these on and interprets none of them.
    #[serde(default)]
    pub not_hardened: Vec<String>,
    /// The driver's machines that did not answer this `verify`, each named with why (the node
    /// driver: `node <name>: <why>`); `max_vms` is then the room of the others alone. Empty or
    /// left out: every machine answered. With an entry, room below the host's ceiling does
    /// not refuse its start ([`Vms::check`]); the host interprets no entry.
    #[serde(default)]
    pub unreachable: Vec<String>,
}

/// The hardening mark of the machines that run a host's VMs (ADR-0113, decision 5), as the
/// node driver reports it: `yes` or `no`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mark {
    Yes,
    No,
}

impl Mark {
    pub fn as_str(self) -> &'static str {
        match self {
            Mark::Yes => "yes",
            Mark::No => "no",
        }
    }
}

/// `verify`'s `hardened`: `yes`, `no`, or absent (`null` too). Any other value is `no`: the
/// host never reads `yes` into what it does not understand, and a value it does not know does
/// not make the whole answer unreadable.
fn mark_of<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> std::result::Result<Option<Mark>, D::Error> {
    Ok(match Option::<Value>::deserialize(deserializer)? {
        None | Some(Value::Null) => None,
        Some(Value::String(mark)) if mark == "yes" => Some(Mark::Yes),
        Some(_) => Some(Mark::No),
    })
}

/// The last known hardening of the machines that run the host's VMs ([`Vms::hardening`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Hardening {
    pub hardened: Mark,
    /// Why not `yes`: the lines that do not hold, as the driver named them.
    pub not_hardened: Vec<String>,
}

/// The mark that the last checks of the hardening answered, and how many checks in a row
/// answered it ([`Vms::streak_watch`]). A check that cannot tell neither counts nor breaks
/// the row: it says nothing of the nodes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Streak {
    pub mark: Mark,
    /// 0 before the driver's `verify` has answered.
    pub checks: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum VmState {
    /// Created, not yet up: no address to dial yet.
    Starting,
    Running,
    /// Deleted, or never there.
    Gone,
    /// The provider gave up on it.
    Failed,
}

/// A VM as the driver describes it.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Vm {
    pub id: String,
    #[serde(default)]
    pub name: Option<String>,
    pub state: VmState,
    /// Where the host dials the bridge: an IP address or a host name, without the port.
    #[serde(default)]
    pub address: Option<String>,
    /// The port at `address` where the host dials this VM's bridge, when the driver names one:
    /// a node publishes each VM's bridge on a port of its own address (ADR-0112). Without it,
    /// the host dials [`VmOptions::port`]. The bridge in the VM listens on that port either way.
    #[serde(default)]
    pub port: Option<u16>,
    #[serde(default)]
    pub labels: BTreeMap<String, String>,
}

/// Where the host dials a VM's bridge: its address, and the port the driver named, if any.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reach {
    pub address: String,
    pub port: Option<u16>,
}

impl Reach {
    /// `host:port` to dial: the driver's port, or `default` (`--vm-port`) without one.
    pub fn dial(&self, default: u16) -> String {
        crate::git_proxy::host_port(&self.address, self.port.unwrap_or(default))
    }
}

#[derive(Debug, Deserialize)]
struct Created {
    id: String,
}

#[derive(Debug, Deserialize)]
struct Listed {
    #[serde(default)]
    vms: Vec<Vm>,
}

/// What a VM gets at its creation: its user data, which the driver passes on as it is.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UserData {
    /// [`USER_DATA_VERSION`].
    pub tinfirm: u32,
    /// The runner image of the run's runtime, which the VM's image holds.
    pub image: String,
    /// The environment of the sandbox's container: the bridge's settings and the sandbox's
    /// own (crate::bridge::split_env). Never a credential.
    pub env: BTreeMap<String, String>,
}

/// The calls that wait for the driver's answer, shared with the task that reads them.
#[derive(Default)]
struct Calls {
    pending: Mutex<HashMap<u64, oneshot::Sender<Result<Value>>>>,
    /// The driver's stdout ended: it exited, and every call waiting on it failed.
    gone: CancellationToken,
}

/// The driver's process, which ends (kill on drop) with the [`Driver`].
struct Process {
    stdin: tokio::sync::Mutex<ChildStdin>,
    calls: Arc<Calls>,
    _child: Child,
}

/// The driver: one process that the host starts on first use, and again after it exits. It
/// speaks JSON-RPC 2.0 on stdin and stdout, one message per line, and may answer in any
/// order; what it writes to stderr goes to the host's log.
pub struct Driver {
    command: DriverCommand,
    process: tokio::sync::Mutex<Option<Arc<Process>>>,
    next_id: AtomicU64,
    /// Counts the driver's [`MACHINES_CHANGED`] notifications, over its restarts.
    notices: tokio::sync::watch::Sender<u64>,
}

impl Driver {
    pub fn new(command: DriverCommand) -> Driver {
        Driver {
            command,
            process: tokio::sync::Mutex::new(None),
            next_id: AtomicU64::new(1),
            notices: tokio::sync::watch::Sender::new(0),
        }
    }

    /// The count of the driver's [`MACHINES_CHANGED`] notifications, as it grows.
    pub fn notices(&self) -> tokio::sync::watch::Receiver<u64> {
        self.notices.subscribe()
    }

    async fn process(&self) -> Result<Arc<Process>> {
        let mut slot = self.process.lock().await;
        if let Some(process) = slot.as_ref()
            && !process.calls.gone.is_cancelled()
        {
            return Ok(process.clone());
        }
        let mut child = tokio::process::Command::new(&self.command.program)
            .args(&self.command.args)
            .envs(self.command.env.iter().map(|(k, v)| (k, v)))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .with_context(|| {
                format!(
                    "cannot start the VM driver {}",
                    self.command.program.display()
                )
            })?;
        let stdin = child.stdin.take().context("the driver has no stdin")?;
        let stdout = child.stdout.take().context("the driver has no stdout")?;
        let stderr = child.stderr.take().context("the driver has no stderr")?;
        let calls = Arc::new(Calls::default());
        tokio::spawn(read_answers(stdout, calls.clone(), self.notices.clone()));
        let process = Arc::new(Process {
            stdin: tokio::sync::Mutex::new(stdin),
            calls,
            _child: child,
        });
        tokio::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                tracing::info!(driver = %line.trim_end(), "VM driver");
            }
        });
        *slot = Some(process.clone());
        Ok(process)
    }

    /// One call; the driver's error is the call's.
    pub async fn call(&self, method: &str, params: Value, timeout: Duration) -> Result<Value> {
        let process = self.process().await?;
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        lock(&process.calls.pending).insert(id, tx);
        let mut line = serde_json::to_vec(&json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params,
        }))
        .expect("requests serialize");
        line.push(b'\n');
        let written = {
            let mut stdin = process.stdin.lock().await;
            match tokio::time::timeout(timeout, async {
                stdin.write_all(&line).await?;
                stdin.flush().await
            })
            .await
            {
                Ok(written) => written.map_err(anyhow::Error::from),
                Err(_) => Err(anyhow!("the driver takes no input")),
            }
        };
        let exited = || format!("the VM driver exited before it answered `{method}`");
        if let Err(e) = written {
            lock(&process.calls.pending).remove(&id);
            process.calls.gone.cancel();
            // A driver that exited before it read the call, not after: the same failure,
            // whichever of the two came first.
            if e.downcast_ref::<std::io::Error>()
                .is_some_and(|e| e.kind() == std::io::ErrorKind::BrokenPipe)
            {
                return Err(e).context(exited());
            }
            return Err(e).with_context(|| format!("cannot send `{method}` to the VM driver"));
        }
        match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(answer)) => answer.with_context(|| format!("the VM driver's `{method}`")),
            Ok(Err(_)) => bail!(exited()),
            Err(_) => {
                lock(&process.calls.pending).remove(&id);
                bail!(
                    "the VM driver did not answer `{method}` within {} s",
                    timeout.as_secs()
                )
            }
        }
    }

    pub async fn hello(&self) -> Result<DriverHello> {
        let answer = self
            .call(
                "hello",
                json!({ "protocol": DRIVER_PROTOCOL }),
                HELLO_TIMEOUT,
            )
            .await?;
        let hello: DriverHello =
            serde_json::from_value(answer).context("the VM driver's `hello` is not readable")?;
        if hello.protocol != DRIVER_PROTOCOL {
            bail!(
                "the VM driver `{}` speaks driver protocol {}, this host {DRIVER_PROTOCOL}",
                hello.driver,
                hello.protocol
            );
        }
        Ok(hello)
    }

    pub async fn verify(&self, template: &str) -> Result<Verified> {
        let answer = self
            .call("verify", json!({ "template": template }), VERIFY_TIMEOUT)
            .await?;
        serde_json::from_value(answer).context("the VM driver's `verify` is not readable")
    }

    /// Creates a VM and returns its id.
    pub async fn create(
        &self,
        template: &str,
        name: &str,
        user_data: &UserData,
        labels: &BTreeMap<String, String>,
    ) -> Result<String> {
        let user_data = serde_json::to_string(user_data).expect("user data serializes");
        let answer = self
            .call(
                "create",
                json!({
                    "template": template,
                    "name": name,
                    "userData": user_data,
                    "labels": labels,
                }),
                CREATE_TIMEOUT,
            )
            .await?;
        let created: Created =
            serde_json::from_value(answer).context("the VM driver's `create` is not readable")?;
        if created.id.is_empty() {
            bail!("the VM driver created a VM without an id");
        }
        Ok(created.id)
    }

    pub async fn describe(&self, id: &str) -> Result<Vm> {
        let answer = self
            .call("describe", json!({ "id": id }), DESCRIBE_TIMEOUT)
            .await?;
        let vm: Vm =
            serde_json::from_value(answer).context("the VM driver's `describe` is not readable")?;
        if vm.id != id {
            bail!("the VM driver described another VM than {id}");
        }
        Ok(vm)
    }

    /// Deletes a VM; one that is gone already is no error. The driver refuses a VM that does
    /// not carry each of `labels` (this host's).
    pub async fn delete(&self, id: &str, labels: &BTreeMap<String, String>) -> Result<()> {
        self.call(
            "delete",
            json!({ "id": id, "labels": labels }),
            DELETE_TIMEOUT,
        )
        .await
        .map(|_| ())
    }

    /// The VMs that carry every one of `labels`.
    pub async fn list(&self, labels: &BTreeMap<String, String>) -> Result<Vec<Vm>> {
        let answer = self
            .call("list", json!({ "labels": labels }), LIST_TIMEOUT)
            .await?;
        let listed: Listed =
            serde_json::from_value(answer).context("the VM driver's `list` is not readable")?;
        Ok(listed.vms)
    }
}

async fn read_answers(
    stdout: tokio::process::ChildStdout,
    calls: Arc<Calls>,
    notices: tokio::sync::watch::Sender<u64>,
) {
    let mut reader = BufReader::new(stdout);
    loop {
        let mut line = Vec::new();
        match (&mut reader)
            .take(MAX_LINE)
            .read_until(b'\n', &mut line)
            .await
        {
            Ok(0) | Err(_) => break,
            Ok(_) if !line.ends_with(b"\n") && line.len() as u64 >= MAX_LINE => {
                tracing::warn!("the VM driver wrote a line over {MAX_LINE} bytes; it is stopped");
                break;
            }
            Ok(_) => {}
        }
        let Ok(message) = serde_json::from_slice::<Value>(&line) else {
            tracing::warn!("the VM driver wrote a line that is not JSON; it is ignored");
            continue;
        };
        let Some(id) = message.get("id").and_then(Value::as_u64) else {
            // A notification: the one the host knows counts, any other is ignored.
            if message.get("id").is_none()
                && message.get("method").and_then(Value::as_str) == Some(MACHINES_CHANGED)
            {
                let why = message["params"]["why"].as_str().unwrap_or("");
                tracing::info!(
                    why = %crate::util::one_line(why, CAUSE_MAX),
                    "the VM driver says that a machine of its own stopped answering: the host asks its verify now"
                );
                notices.send_modify(|n| *n += 1);
            }
            continue;
        };
        let Some(tx) = lock(&calls.pending).remove(&id) else {
            continue;
        };
        let answer = match (message.get("result"), message.get("error")) {
            (_, Some(error)) => Err(DriverFailure {
                message: error
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("the driver failed without a message")
                    .to_string(),
                room_coming: error["data"]["roomComing"].as_bool() == Some(true),
            }
            .into()),
            (Some(result), None) => Ok(result.clone()),
            (None, None) => Err(anyhow!("an answer with neither result nor error")),
        };
        let _ = tx.send(answer);
    }
    calls.gone.cancel();
    // Their senders go: each waiting call learns that the driver exited.
    lock(&calls.pending).clear();
}

/// A method that failed at the driver, as this host reads it and as this binary's drivers
/// answer it: the error's `message`, and its optional `data.roomComing`.
#[derive(Debug, thiserror::Error)]
#[error("{message}")]
pub struct DriverFailure {
    pub message: String,
    /// A `create` found no room, and the room is on its way: a VM of this host's is still
    /// ending at the provider. The ready VMs then try again at their next pass, and do not
    /// pause as after a failure (crate::ready_vms).
    pub room_coming: bool,
}

/// Whether `error` is a driver's [`DriverFailure::room_coming`].
pub fn room_coming(error: &anyhow::Error) -> bool {
    error.chain().any(|e| {
        e.downcast_ref::<DriverFailure>()
            .is_some_and(|f| f.room_coming)
    })
}

// ----- the driver's side of the protocol -------------------------------------------------

/// A line that is not JSON (JSON-RPC 2.0's parse error).
pub const PARSE_ERROR: i64 = -32700;
/// JSON that is not a request of the driver protocol (JSON-RPC 2.0's invalid request).
pub const INVALID_REQUEST: i64 = -32600;
/// A method that failed, or that the driver does not have: the message says what.
pub const DRIVER_ERROR: i64 = -32000;
/// The longest request line a driver of this binary reads.
const MAX_REQUEST_LINE: u64 = 1024 * 1024;

/// One line of a driver's input.
#[derive(Debug, Clone, PartialEq)]
pub enum RequestLine {
    /// Empty, or white space only: skipped without an answer.
    Empty,
    /// A request: its `id`, `method` and `params` (`null` when absent).
    Request {
        id: Value,
        method: String,
        params: Value,
    },
    /// Not a request: the error answer it gets.
    Refused(Value),
}

fn error_answer(id: Value, code: i64, message: &str) -> Value {
    json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}})
}

/// What a line of a driver's input is. A request is a JSON object with `jsonrpc` "2.0", a
/// `method` and an `id` (a number or a string): the protocol has no notifications, so a
/// request without an `id` is refused too, and so is a batch.
pub fn read_request(line: &[u8]) -> RequestLine {
    if line.iter().all(u8::is_ascii_whitespace) {
        return RequestLine::Empty;
    }
    let Ok(value) = serde_json::from_slice::<Value>(line) else {
        return RequestLine::Refused(error_answer(
            Value::Null,
            PARSE_ERROR,
            "the line is not JSON: a request is one JSON-RPC 2.0 object on one line",
        ));
    };
    // The id is answered when it is one; a malformed one is answered as null.
    let id = match value.get("id") {
        Some(id @ (Value::Number(_) | Value::String(_))) => id.clone(),
        _ => Value::Null,
    };
    let refuse =
        |message: &str| RequestLine::Refused(error_answer(id.clone(), INVALID_REQUEST, message));
    let Value::Object(request) = &value else {
        return refuse("not a request: a request is a JSON object, and batches are not taken");
    };
    if request.get("jsonrpc").and_then(Value::as_str) != Some("2.0") {
        return refuse("not a request: `jsonrpc` must be \"2.0\"");
    }
    let Some(method) = request.get("method").and_then(Value::as_str) else {
        return refuse("not a request: `method` is missing or not a string");
    };
    if id.is_null() {
        return refuse(
            "not a request: `id` is missing or not a number or a string (the driver protocol has no notifications)",
        );
    }
    RequestLine::Request {
        id,
        method: method.to_string(),
        params: request.get("params").cloned().unwrap_or(Value::Null),
    }
}

/// Serves the driver protocol on `input` and `output` until `input` ends, for this binary's
/// drivers: each request in a task of its own (`handle` with its method and params), each
/// answer on a line of its own, in any order. A line that is not a request gets an error
/// answer ([`PARSE_ERROR`], [`INVALID_REQUEST`]); an empty line none. Fails when the input
/// held such lines and no request, so that a caller that sent only bad lines sees a failure.
pub async fn serve_driver<R, W, F, Fut>(input: R, output: W, handle: F) -> Result<()>
where
    R: tokio::io::AsyncRead + Unpin,
    W: tokio::io::AsyncWrite + Unpin + Send + 'static,
    F: Fn(String, Value) -> Fut,
    Fut: std::future::Future<Output = Result<Value>> + Send + 'static,
{
    let (_none, notices) = tokio::sync::mpsc::unbounded_channel();
    serve_driver_with_notices(input, output, notices, handle).await
}

/// [`serve_driver`], which also writes each of `notices`, the driver's notifications
/// ([`MACHINES_CHANGED`]), between its answers, until `input` ends.
pub async fn serve_driver_with_notices<R, W, F, Fut>(
    input: R,
    mut output: W,
    mut notices: tokio::sync::mpsc::UnboundedReceiver<Value>,
    handle: F,
) -> Result<()>
where
    R: tokio::io::AsyncRead + Unpin,
    W: tokio::io::AsyncWrite + Unpin + Send + 'static,
    F: Fn(String, Value) -> Fut,
    Fut: std::future::Future<Output = Result<Value>> + Send + 'static,
{
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<Value>();
    let writer = tokio::spawn(async move {
        let mut noticing = true;
        loop {
            let answer = tokio::select! {
                // The answers first: the writer ends when they do, not with the notices.
                biased;
                answer = rx.recv() => match answer {
                    Some(answer) => answer,
                    None => break,
                },
                notice = notices.recv(), if noticing => match notice {
                    Some(notice) => notice,
                    None => {
                        noticing = false;
                        continue;
                    }
                },
            };
            let mut line = serde_json::to_vec(&answer).expect("answers serialize");
            line.push(b'\n');
            if output.write_all(&line).await.is_err() || output.flush().await.is_err() {
                break;
            }
        }
    });
    let (mut requests, mut refused) = (0u64, 0u64);
    let mut failed = None;
    let mut reader = BufReader::new(input);
    loop {
        let mut line = Vec::new();
        match (&mut reader)
            .take(MAX_REQUEST_LINE + 1)
            .read_until(b'\n', &mut line)
            .await
        {
            Ok(0) => break,
            // Not the input's end: the answers under way go out, then the driver fails.
            Err(e) => {
                failed = Some(e);
                break;
            }
            Ok(_) if line.last() == Some(&b'\n') => {
                line.pop();
            }
            Ok(_) if line.len() as u64 > MAX_REQUEST_LINE => {
                // The rest of the line is still to come: nothing after it can be read as a
                // request.
                refused += 1;
                let _ = tx.send(error_answer(
                    Value::Null,
                    PARSE_ERROR,
                    &format!("a line over {MAX_REQUEST_LINE} bytes; no more input is read"),
                ));
                break;
            }
            Ok(_) => {}
        }
        match read_request(&line) {
            RequestLine::Empty => {}
            RequestLine::Refused(answer) => {
                refused += 1;
                eprintln!(
                    "{}",
                    answer["error"]["message"].as_str().unwrap_or_default()
                );
                let _ = tx.send(answer);
            }
            RequestLine::Request { id, method, params } => {
                requests += 1;
                let (work, tx) = (handle(method.clone(), params), tx.clone());
                tokio::spawn(async move {
                    let answer = match work.await {
                        Ok(result) => json!({"jsonrpc": "2.0", "id": id, "result": result}),
                        Err(e) => {
                            eprintln!("{method} failed: {e:#}");
                            let mut answer = error_answer(id, DRIVER_ERROR, &format!("{e:#}"));
                            if room_coming(&e) {
                                answer["error"]["data"] = json!({"roomComing": true});
                            }
                            answer
                        }
                    };
                    let _ = tx.send(answer);
                });
            }
        }
    }
    drop(tx);
    let _ = writer.await;
    if let Some(e) = failed {
        return Err(e).context("cannot read the driver's input");
    }
    if refused > 0 && requests == 0 {
        bail!(
            "the input held {refused} line(s) that are no request of the driver protocol, each answered with an error, and no request"
        );
    }
    Ok(())
}

/// A driver's parameter that is text.
pub fn str_param<'a>(params: &'a Value, key: &str) -> Result<&'a str> {
    params[key]
        .as_str()
        .with_context(|| format!("the parameter `{key}` is missing"))
}

/// A driver's `labels`: none where the request has none.
pub fn labels_param(params: &Value) -> Result<BTreeMap<String, String>> {
    match &params["labels"] {
        Value::Null => Ok(BTreeMap::new()),
        labels => serde_json::from_value(labels.clone()).context("`labels` is not a map of text"),
    }
}

// ----- the executor --------------------------------------------------------------------

/// The VM executor: its options and its driver.
pub struct Vms {
    pub options: VmOptions,
    driver: Driver,
    /// The [`VM_LABEL`]s of this process's VMs that are not deleted yet, from just before
    /// their create: the leftover cleanup never takes one of them.
    live: Mutex<HashSet<String>>,
    /// The VMs whose delete failed, which the host tries again on its own ([`Vms::delete_later`]).
    left: Mutex<Left>,
    /// The builds of VM images that the host has warned of ([`ImageVersion::Warn`]).
    warned: Mutex<HashSet<Option<String>>>,
    /// Set while the driver can make no VM ([`Vms::refusal`]).
    no_vms: Mutex<Option<NoVms>>,
    /// Counts the times the driver started to make no VM: a recheck task ends when its own
    /// time is over.
    no_vms_since: AtomicU64,
    /// The cause while the driver can make no VM, `None` while it can: what the host reports
    /// to the server (`host.health`, ADR-0117, [`crate::health`]).
    no_vms_report: tokio::sync::watch::Sender<Option<String>>,
    /// A health check is under way: the runs that come together ask the driver once.
    checking: std::sync::atomic::AtomicBool,
    /// Counts the VMs the driver made: a check whose `verify` began before one of them was
    /// made has older evidence than that VM, and its "no VM" answer is dropped.
    made: AtomicU64,
    /// Counts the health checks that ended, for those that wait for one.
    checks: tokio::sync::watch::Sender<u64>,
    /// The last known hardening of the machines that run the VMs, from the driver's `verify`
    /// ([`Vms::note_hardening`]).
    hardening: tokio::sync::watch::Sender<Hardening>,
    /// The mark of each check that knew one, in a row ([`Vms::streak_watch`]).
    streak: tokio::sync::watch::Sender<Streak>,
    /// This host's label on its VMs, from the start's check or its first create: what its own
    /// VMs are counted by for [`Vms::room_watch`].
    host: Mutex<Option<String>>,
    /// The host's ceiling, as the start's check was given it (`u32::MAX` before one): while
    /// the machines that answer have room for it, the host's own VMs need no count.
    ceiling: std::sync::atomic::AtomicU32,
    /// While part of the driver's machines do not answer: the most VMs this host can have on
    /// those that do ([`Vms::room_watch`]). `None` while every machine answers.
    room: tokio::sync::watch::Sender<Option<u32>>,
    /// A task asks the driver's `verify` again every `recheck` while `room` is set.
    room_rechecking: std::sync::atomic::AtomicBool,
    /// This host's own VMs on the machines that answer, as the last list counted them: what a
    /// check whose list fails counts with ([`counted_room`]).
    own_counted: std::sync::atomic::AtomicU32,
}

/// The VMs whose delete failed, by id, and whether a task tries them again now.
#[derive(Default)]
struct Left {
    vms: HashMap<String, LeftVm>,
    retrying: bool,
}

/// A VM whose delete failed: the host label its delete names, its [`VM_LABEL`], how often it
/// was tried again, and when it is tried next.
struct LeftVm {
    host: String,
    label: Option<String>,
    tries: u32,
    next: tokio::time::Instant,
}

/// What a health check found.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Health {
    /// `verify` answered: the driver can make VMs, or is full.
    Clean,
    /// `verify` answered with problems and no room: the cause.
    NoVms(String),
    /// `verify` failed or did not answer in the driver's own time: this tells nothing.
    Unknown(String),
}

/// The room a check counts while part of the driver's machines do not answer, never more than
/// the check can show: the `free` VMs of the machines that answer and this host's `own` VMs
/// there. A VM that was made while the driver was asked (`made_meanwhile` of them) may be among
/// the host's own and not yet out of the free ones, counted twice: each is taken off, which is
/// never too many. Where the host's own VMs could not be listed (`own` is `None`), those of the
/// last count stand in (`last_own`), and the room is no more than the one `known` before: the
/// free VMs of this check count at once, as when one more machine has stopped answering, and
/// nothing is guessed upward. The next check counts again.
fn counted_room(
    free: u32,
    own: Option<u32>,
    made_meanwhile: u64,
    last_own: u32,
    known: Option<u32>,
) -> u32 {
    match own {
        Some(own) => free
            .saturating_add(own)
            .saturating_sub(u32::try_from(made_meanwhile).unwrap_or(u32::MAX)),
        None => {
            let with_last = free.saturating_add(last_own);
            // Without a room known before, the free VMs alone.
            known.map_or(free, |known| known.min(with_last))
        }
    }
}

/// Why the driver can make no VM, as its last `verify` found it, and when that was.
struct NoVms {
    cause: String,
    checked: tokio::time::Instant,
}

/// Whether a driver's `verify` says that it can make no VM now: it reports problems and has no
/// room (`maxVms` 0, or none named). A driver with problems and room still makes VMs (one node
/// broken beside a healthy one with free slots), and one with no problem and no room is full,
/// which the host's own slots already bound. The cause is the problems, on one line and cut to
/// [`CAUSE_MAX`].
pub fn no_vms_cause(verified: &Verified) -> Option<String> {
    (!verified.problems.is_empty() && verified.max_vms.unwrap_or(0) == 0)
        .then(|| crate::util::one_line(&verified.problems.join("; "), CAUSE_MAX))
}

impl std::fmt::Debug for Vms {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Vm({})", self.options.template)
    }
}

impl Vms {
    pub fn new(options: VmOptions) -> Arc<Vms> {
        let driver = Driver::new(options.driver.clone());
        Arc::new(Vms {
            options,
            driver,
            live: Mutex::new(HashSet::new()),
            left: Mutex::new(Left::default()),
            warned: Mutex::new(HashSet::new()),
            no_vms: Mutex::new(None),
            no_vms_since: AtomicU64::new(0),
            no_vms_report: tokio::sync::watch::Sender::new(None),
            made: AtomicU64::new(0),
            checking: std::sync::atomic::AtomicBool::new(false),
            checks: tokio::sync::watch::Sender::new(0),
            hardening: tokio::sync::watch::Sender::new(Hardening {
                hardened: Mark::No,
                not_hardened: vec![NOT_ASKED.to_string()],
            }),
            streak: tokio::sync::watch::Sender::new(Streak {
                mark: Mark::No,
                checks: 0,
            }),
            host: Mutex::new(None),
            ceiling: std::sync::atomic::AtomicU32::new(u32::MAX),
            room: tokio::sync::watch::Sender::new(None),
            room_rechecking: std::sync::atomic::AtomicBool::new(false),
            own_counted: std::sync::atomic::AtomicU32::new(0),
        })
    }

    // ----- the hardening of the machines that run the VMs ----------------------------------
    //
    // ADR-0113, decision 5. The node driver's `verify` says whether the nodes that offer the
    // template are hardened: `yes`, `no`, or nothing when it cannot tell (a node did not answer,
    // and none said `no`). Nothing keeps the last value the host knows: a node that is down
    // takes no run, and its next answer counts. At the start there is no value to keep, so
    // nothing there is `no`: the host cannot vouch for a node it did not hear. With the node
    // driver the host asks `verify` every `hardening_every` on its own, as one more health
    // check ([`Vms::ask_hardening`]), and at every other health check; the host tells the
    // server of a change by a new hello (crate::host).

    /// The last known hardening of the machines that run this host's VMs: `no` until the
    /// driver's `verify` has answered.
    pub fn hardening(&self) -> Hardening {
        self.hardening.borrow().clone()
    }

    /// The same, as it changes.
    pub fn hardening_watch(&self) -> tokio::sync::watch::Receiver<Hardening> {
        self.hardening.subscribe()
    }

    /// The mark of the checks in a row that knew one, told at each such check, a check that
    /// answers the same mark again included.
    pub fn streak_watch(&self) -> tokio::sync::watch::Receiver<Streak> {
        self.streak.subscribe()
    }

    /// Whether the host reads the driver's hardening: only this binary's node driver's. An
    /// operator's own driver keeps its operator's statement (crate::isolation).
    pub fn reads_hardening(&self) -> bool {
        matches!(self.options.driver.builtin, Some(Builtin::Node { .. }))
    }

    /// With the node driver, until `stop`: asks its `verify` every `hardening_every` for the
    /// nodes' hardening. Each ask is a health check ([`Vms::check_within`]): it waits for a
    /// check that is under way instead of starting a second `verify`, and its answer counts
    /// for whether the driver can make a VM as any check's does. Nothing with another driver.
    pub async fn ask_hardening(self: &Arc<Vms>, stop: tokio_util::sync::CancellationToken) {
        if !self.reads_hardening() {
            return;
        }
        let every = self.options.hardening_every;
        let mut tick = tokio::time::interval_at(tokio::time::Instant::now() + every, every);
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            tokio::select! {
                () = stop.cancelled() => return,
                _ = tick.tick() => {}
            }
            // Bounded by the driver's own time for `verify`.
            self.check_within(VERIFY_TIMEOUT + Duration::from_secs(5))
                .await;
        }
    }

    /// Until `stop`: a health check ([`Vms::check_within`]) for each [`MACHINES_CHANGED`] of
    /// the driver, so that a host that is running has the fewer slots of a machine that stopped
    /// answering from the driver's word on, not from its next `verify` of its own (the node
    /// driver's schedule, a failed create). Notices that come together, or while a check is
    /// under way, ask once, and checks for notices are [`NOTICE_GAP`] apart at least. A driver
    /// that sends none costs nothing here: a healthy host asks its driver no more often. A
    /// notice that came before this began, such as one between the start's check and now,
    /// asks once at once: a new receiver would take it as seen.
    pub async fn follow_machines(self: &Arc<Vms>, stop: tokio_util::sync::CancellationToken) {
        let mut notices = self.driver.notices();
        if *notices.borrow_and_update() > 0 {
            notices.mark_changed();
        }
        let mut last: Option<tokio::time::Instant> = None;
        loop {
            tokio::select! {
                () = stop.cancelled() => return,
                changed = notices.changed() => {
                    if changed.is_err() {
                        return;
                    }
                }
            }
            if let Some(last) = last {
                tokio::select! {
                    () = stop.cancelled() => return,
                    () = tokio::time::sleep_until(last + NOTICE_GAP) => {}
                }
            }
            // The notices up to now are this check's.
            notices.borrow_and_update();
            last = Some(tokio::time::Instant::now());
            // Bounded by the driver's own time for `verify`.
            self.check_within(VERIFY_TIMEOUT + Duration::from_secs(5))
                .await;
        }
    }

    /// Notes what a `verify` said of the hardening: its value, or with none, the last known
    /// one, and at the start (`at_start`, the check of [`Vms::check`]) `no`. A change of the
    /// mark is logged, a loss as a warning that names the lines.
    pub(crate) fn note_hardening(&self, verified: &Verified, at_start: bool) {
        let now = match (verified.hardened, at_start) {
            (Some(hardened), _) => Hardening {
                hardened,
                not_hardened: verified.not_hardened.clone(),
            },
            (None, true) => Hardening {
                hardened: Mark::No,
                not_hardened: std::iter::once(
                    "the VM driver cannot tell whether its machines are hardened, and this host vouches for none it did not hear from".to_string(),
                )
                .chain(verified.not_hardened.iter().cloned())
                .collect(),
            },
            (None, false) => return,
        };
        let mut before = None;
        self.hardening.send_if_modified(|known| {
            if *known == now {
                return false;
            }
            before = Some(known.hardened);
            *known = now.clone();
            true
        });
        // After the value: who is told of the check reads the value it found.
        self.streak.send_modify(|streak| {
            *streak = match *streak {
                Streak { mark, checks } if mark == now.hardened => Streak {
                    mark,
                    checks: checks.saturating_add(1),
                },
                _ => Streak {
                    mark: now.hardened,
                    checks: 1,
                },
            }
        });
        let template = &self.options.template;
        match (before, now.hardened) {
            (Some(Mark::Yes), Mark::No) => tracing::warn!(
                %template,
                not_hardened = %now.not_hardened.join("; "),
                "the machines that run this host's VMs are no longer hardened"
            ),
            (Some(Mark::No), Mark::Yes) => {
                tracing::info!(%template, "the machines that run this host's VMs are hardened")
            }
            _ => {}
        }
    }

    // ----- whether the driver can make a VM ----------------------------------------------
    //
    // A create that fails may be the run's own (its user data) or the driver's: a node that
    // reports a problem, such as a node whose firewall table is missing, makes no VM for any
    // run. The driver protocol does not say which, so after a failed create the host asks the
    // driver's `verify`. Only an answer with problems and no room puts the host into the state
    // where it takes no new run: it rejects each with the cause (`run.rejected`, which the
    // server shows as the run's queue reason and dispatches again later) instead of failing it.
    // It asks again before a rejection and on its own every `recheck`, and takes runs again
    // once the answer is clean or a create succeeds. A `verify` that fails or does not answer
    // changes nothing either way. No admission and no failed run's report waits longer than
    // `check_wait` for the driver: the check goes on by itself. Each change is logged once.
    // With the node driver the host also asks every `hardening_every`, while it takes runs
    // too ([`Vms::ask_hardening`]): an answer with problems and no room then puts it into the
    // state before a run's create fails for it.

    /// Asks the driver's `verify`, within the driver's own [`VERIFY_TIMEOUT`]: what it says of
    /// whether the driver can make a VM, and the answer itself where there is one.
    async fn health(&self) -> (Health, Option<Verified>) {
        match self.driver.verify(&self.options.template).await {
            Ok(verified) => {
                self.note_hardening(&verified, false);
                let health = no_vms_cause(&verified).map_or(Health::Clean, Health::NoVms);
                (health, Some(verified))
            }
            Err(e) => (Health::Unknown(format!("{e:#}")), None),
        }
    }

    // ----- the room while part of the driver's machines do not answer ----------------------
    //
    // A driver names the machines that did not answer its `verify` ([`Verified::unreachable`]),
    // and its `maxVms` is then the free VMs of the others. The host can have that many more
    // VMs and its own VMs on those machines, and no more: a run beyond them would fail when its
    // VM is created. So the host has at most that many slots while a machine does not answer
    // ([`Vms::room_watch`], which crate::host passes on to the server as its effective
    // `maxConcurrentRuns`), and its own ceiling again once every machine answers. Each health
    // check counts the room anew, and while it is set the host asks `verify` every `recheck`
    // on its own, so that it has its slots back soon after the machine is. At the start the
    // check of [`Vms::check`] sets it. The host's own VMs are counted with the driver's `list`
    // only while the machines that answer have less room than the host's ceiling.

    /// While part of the driver's machines do not answer: the most VMs this host can have on
    /// those that do, which may be none. `None` while every machine answers, and with a driver
    /// that names no limit.
    pub fn room_watch(&self) -> tokio::sync::watch::Receiver<Option<u32>> {
        self.room.subscribe()
    }

    /// Counts the room that a health check's `verify` found, and notes it ([`Vms::note_room`]).
    /// `made` is the count of the VMs the driver had made before that `verify` was asked.
    async fn count_room(self: &Arc<Vms>, verified: &Verified, made: u64) {
        let free = match verified.max_vms {
            Some(free) if !verified.unreachable.is_empty() => free,
            _ => return self.note_room(None, verified),
        };
        // Room for the whole ceiling on the machines that answer: the count of this host's own
        // VMs there changes nothing, and the driver is asked for no list.
        let host = lock(&self.host).clone();
        let own = match host {
            Some(host) if free < self.ceiling.load(Ordering::Relaxed) => {
                match self.own_vms(&host).await {
                    Ok(own) => {
                        self.own_counted.store(own, Ordering::Relaxed);
                        Some(own)
                    }
                    Err(e) => {
                        tracing::debug!(
                            template = %self.options.template,
                            error = %format!("{e:#}"),
                            "this host's own VMs cannot be listed; its room is counted with those of the last count"
                        );
                        None
                    }
                }
            }
            _ => Some(0),
        };
        let room = counted_room(
            free,
            own,
            self.made.load(Ordering::SeqCst).saturating_sub(made),
            self.own_counted.load(Ordering::Relaxed),
            *self.room.borrow(),
        );
        self.note_room(Some(room), verified);
    }

    /// Notes the room while part of the driver's machines do not answer (`None`: every machine
    /// answers), logs a change, and has `verify` asked again every `recheck` while it is set.
    fn note_room(self: &Arc<Vms>, room: Option<u32>, verified: &Verified) {
        let mut before = None;
        self.room.send_if_modified(|known| {
            before = *known;
            *known = room;
            before != room
        });
        let template = &self.options.template;
        let unreachable = verified.unreachable.join("; ");
        match (before, room) {
            (None, Some(room)) => tracing::warn!(
                %template,
                room,
                %unreachable,
                "part of the VM driver's machines do not answer: this host has at most `room` runs at once, on the others, until they do"
            ),
            (Some(was), Some(room)) if was != room => tracing::info!(
                %template,
                room,
                was,
                %unreachable,
                "the room on the VM driver's machines that answer has changed"
            ),
            (Some(_), None) => tracing::info!(
                %template,
                "every machine of the VM driver answers again: this host has the slots of its own ceiling"
            ),
            _ => {}
        }
        if room.is_some() && !self.room_rechecking.swap(true, Ordering::SeqCst) {
            self.spawn_room_recheck();
        }
    }

    /// While the room is set, asks the driver again every `recheck`, so that the host has its
    /// own slots again soon after every machine answers, and the room of the moment meanwhile.
    fn spawn_room_recheck(self: &Arc<Vms>) {
        let (vms, every) = (Arc::downgrade(self), self.options.recheck);
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(every).await;
                let Some(vms) = vms.upgrade() else { return };
                if vms.room.borrow().is_none() {
                    vms.room_rechecking.store(false, Ordering::SeqCst);
                    // A check that noted a room between that look and the store found the
                    // flag set and started no task. So one more look: this task goes on where
                    // a room is set and no other task took the flag meanwhile.
                    if vms.room.borrow().is_none()
                        || vms.room_rechecking.swap(true, Ordering::SeqCst)
                    {
                        return;
                    }
                }
                // Bounded by the driver's own time for `verify`.
                vms.check_within(VERIFY_TIMEOUT + Duration::from_secs(5))
                    .await;
            }
        });
    }

    /// The driver's state as it changes: the cause while it can make no VM, `None` while it can.
    pub fn no_vms_watch(&self) -> tokio::sync::watch::Receiver<Option<String>> {
        self.no_vms_report.subscribe()
    }

    /// Notes what a health check found, logs a change of the state, and passes the state on to
    /// the host's report: when it is set, when its cause changes, and when it clears.
    fn record(self: &Arc<Vms>, health: Health) {
        self.record_state(health);
        // Under the state's lock, so that two checks that end together publish in order.
        let no_vms = lock(&self.no_vms);
        let now = no_vms.as_ref().map(|known| known.cause.clone());
        self.no_vms_report.send_if_modified(|reported| {
            let changed = *reported != now;
            *reported = now;
            changed
        });
        drop(no_vms);
    }

    fn record_state(self: &Arc<Vms>, health: Health) {
        let mut no_vms = lock(&self.no_vms);
        let template = &self.options.template;
        match (no_vms.as_mut(), health) {
            (None, Health::NoVms(cause)) => {
                tracing::warn!(
                    %template,
                    %cause,
                    "the VM driver can make no VM: this host rejects new runs until the driver's verify is clean again"
                );
                *no_vms = Some(NoVms {
                    cause,
                    checked: tokio::time::Instant::now(),
                });
                drop(no_vms);
                let since = self.no_vms_since.fetch_add(1, Ordering::Relaxed) + 1;
                self.spawn_recheck(since);
            }
            (Some(known), Health::NoVms(cause)) => {
                known.cause = cause;
                known.checked = tokio::time::Instant::now();
            }
            (Some(_), Health::Clean) => {
                *no_vms = None;
                tracing::info!(%template, "the VM driver can make VMs again: this host takes new runs");
            }
            (known, Health::Unknown(why)) => {
                // Not an answer: the state stays as it was, and the next check tries again.
                if let Some(known) = known {
                    known.checked = tokio::time::Instant::now();
                }
                tracing::debug!(%template, error = %why, "the VM driver's verify gave no answer; whether it can make VMs is unchanged");
            }
            (None, Health::Clean) => {}
        }
    }

    /// Starts a health check unless one is under way, and waits for a check to end, at most
    /// `wait`. The check goes on after the wait, and records its answer when it comes.
    async fn check_within(self: &Arc<Vms>, wait: Duration) {
        let mut ended = self.checks.subscribe();
        let seen = *ended.borrow_and_update();
        if !self.checking.swap(true, Ordering::SeqCst) {
            let vms = self.clone();
            tokio::spawn(async move {
                let made = vms.made.load(Ordering::SeqCst);
                let (health, verified) = vms.health().await;
                let health = match health {
                    // A VM was made while `verify` ran: the driver can make VMs.
                    Health::NoVms(_) if vms.made.load(Ordering::SeqCst) != made => {
                        Health::Unknown("the driver made a VM while its verify ran".into())
                    }
                    health => health,
                };
                vms.record(health);
                // Whoever waits for this check has its answer now. The room may take the
                // driver one more call, for this host's own VMs: the check is under way until
                // that is counted, and whoever came meanwhile is told then.
                vms.checks.send_modify(|n| *n += 1);
                if let Some(verified) = verified {
                    vms.count_room(&verified, made).await;
                }
                vms.checking.store(false, Ordering::SeqCst);
                vms.checks.send_modify(|n| *n += 1);
            });
        }
        let _ = tokio::time::timeout(wait, ended.wait_for(|n| *n > seen)).await;
    }

    /// While the driver can make no VM, asks it again every `recheck`, so that the host takes
    /// runs again soon after it is fixed even when no run comes.
    fn spawn_recheck(self: &Arc<Vms>, since: u64) {
        let (vms, every) = (Arc::downgrade(self), self.options.recheck);
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(every).await;
                let Some(vms) = vms.upgrade() else { return };
                let current = || {
                    lock(&vms.no_vms).is_some() && vms.no_vms_since.load(Ordering::Relaxed) == since
                };
                if !current() {
                    return;
                }
                // Bounded by the driver's own time for `verify`.
                vms.check_within(VERIFY_TIMEOUT + Duration::from_secs(5))
                    .await;
                if !current() {
                    return;
                }
            }
        });
    }

    /// Why the host takes no new run now: its driver can make no VM (a create failed, and the
    /// driver's `verify` then answered with problems and no room). Unless the driver was asked
    /// a moment ago, it is asked again first, for at most `check_wait`; then the answer is what
    /// is known. `None`: the host takes runs, and asks nothing.
    pub async fn refusal(self: &Arc<Vms>) -> Option<String> {
        let fresh = RECHECK_FRESH.min(self.options.recheck);
        let stale = lock(&self.no_vms)
            .as_ref()
            .map(|known| known.checked.elapsed() >= fresh)?;
        if stale {
            self.check_within(self.options.check_wait).await;
        }
        lock(&self.no_vms).as_ref().map(|known| {
            format!(
                "the VM driver can make no VM now ({}); this runner host takes runs again once the driver's verify is clean",
                known.cause
            )
        })
    }

    /// The VM's image against this host's build, once its bridge has connected: an error when
    /// they differ and `--vm-image-version refuse`, a warning (once for each build) otherwise.
    pub fn check_image(&self, vm: &str, reported: Option<&str>) -> Result<()> {
        let own = crate::images::build_id();
        let Some(problem) = image_mismatch(own, reported) else {
            return Ok(());
        };
        match self.options.image_version {
            ImageVersion::Refuse => bail!(
                "{problem}; rebuild the VM image (`{}`) with this host's binary, or start this host with --vm-image-version warn",
                self.options.template
            ),
            ImageVersion::Warn => {
                if lock(&self.warned).insert(reported.map(String::from)) {
                    tracing::warn!(
                        vm,
                        template = %self.options.template,
                        "{problem}; rebuild the VM image with this host's binary (--vm-image-version refuse fails such runs)"
                    );
                }
                Ok(())
            }
        }
    }

    pub fn driver(&self) -> &Driver {
        &self.driver
    }

    /// At `run`'s start: the driver speaks this protocol, the template's setup keeps the
    /// contract, and the host can have as many VMs as its ceiling. The driver's `maxVms` is the
    /// room that is left: the free slots of the nodes (`node`), or what the account's quota
    /// still allows (a cloud's driver). The VMs that already carry this host's label (`own`,
    /// the runner host's id from `state.json`; `None` before its first `welcome`) hold part of
    /// that room for this host: the runs it takes back, its ready VMs, and the leftovers it
    /// deletes after its hello. They count as this host's own, so a host that restarts with its
    /// VMs still there is not refused for the room they hold. Returns the driver's `hello`,
    /// its `verify`, and the number of such VMs.
    ///
    /// Too little room refuses the start only when every machine of the driver answered. When
    /// the driver names machines that did not ([`Verified::unreachable`]), the room is that of
    /// the others, and the host starts on them with a warning, as a host that is already
    /// running goes on when a node stops answering. Its ceiling stays `max_concurrent_runs`,
    /// and it has at most the slots of that room until those machines answer
    /// ([`Vms::room_watch`]): a run beyond them waits in the server's queue. A machine that
    /// does not answer is no problem of `verify`, so it does not make the driver one that can
    /// make no VM ([`no_vms_cause`]). A driver of which no machine answers reports that as a
    /// problem, which refuses the start as every problem does.
    pub async fn check(
        self: &Arc<Vms>,
        max_concurrent_runs: u32,
        own: Option<&str>,
    ) -> Result<(DriverHello, Verified, u32)> {
        let hello = self.driver.hello().await?;
        let verified = self.driver.verify(&self.options.template).await?;
        // The start's value of the hardening: a driver that cannot tell gives `no`.
        self.note_hardening(&verified, true);
        self.ceiling.store(max_concurrent_runs, Ordering::Relaxed);
        if let Some(host) = own {
            *lock(&self.host) = Some(host.to_string());
        }
        if !verified.problems.is_empty() {
            bail!(
                "the VM template `{}` breaks the contract of a sandbox VM (the VM driver `{}` found: {}); fix the setup, or name another template",
                self.options.template,
                hello.driver,
                verified.problems.join("; ")
            );
        }
        let mut held = 0;
        if let Some(max) = verified.max_vms
            && max < max_concurrent_runs
        {
            // Only now: a host with room enough asks the driver for nothing more.
            let listed = match own {
                Some(host) => Some(self.own_vms(host).await),
                None => None,
            };
            let why = match listed {
                Some(Ok(count)) => {
                    held = count;
                    format!("and this host holds {count} VM(s) of its own")
                }
                Some(Err(e)) => {
                    format!("and this host's own VMs cannot be listed ({e:#})")
                }
                None => "and this host has none of its own yet".to_string(),
            };
            if max.saturating_add(held) >= max_concurrent_runs {
                tracing::info!(
                    driver = %hello.driver,
                    room = max,
                    own = held,
                    max_concurrent_runs,
                    "the VM driver has less room than the ceiling, but this host's own VMs hold the rest"
                );
            } else if verified.unreachable.is_empty() {
                bail!(
                    "--max-concurrent-runs is {max_concurrent_runs}, but the VM driver `{}` has room for {max} more VM(s), {why}; lower --max-concurrent-runs, or give the driver more room (more nodes or slots, or a higher limit of the account)",
                    hello.driver
                );
            } else {
                // The room of the machines that answered: whether all of them hold the ceiling
                // cannot be told now, and a host with a node down runs on the others.
                tracing::warn!(
                    driver = %hello.driver,
                    room = max,
                    own = held,
                    max_concurrent_runs,
                    unreachable = %verified.unreachable.join("; "),
                    "the VM driver has less room than the ceiling because part of its machines did not answer: this host starts on the others"
                );
            }
        }
        // The slots this host has while a machine does not answer: none of its own VMs was
        // counted above where the others have room for the whole ceiling, and none is needed.
        let room = match verified.max_vms {
            Some(free) if !verified.unreachable.is_empty() => Some(free.saturating_add(held)),
            _ => None,
        };
        self.own_counted.store(held, Ordering::Relaxed);
        self.note_room(room, &verified);
        Ok((hello, verified, held))
    }

    /// How many VMs that are not gone carry this host's label, where the driver's `maxVms`
    /// counts room. With `--vm-driver node` that is on the nodes that offer the template: the
    /// driver's `verify` sums the free slots of those alone, and a VM's id names its node
    /// (`<node>:<id>`), so a VM on a node of other templates is not counted. A node that does
    /// not answer is in neither: `verify` does not count it, and `list` does not list its VMs.
    /// A node that reports a problem refuses the start before this counts.
    async fn own_vms(&self, host: &str) -> Result<u32> {
        let nodes = match &self.options.driver.builtin {
            Some(Builtin::Node { config }) => {
                let config = crate::node::NodeConfig::load(config)?;
                Some(
                    config
                        .nodes
                        .into_iter()
                        .filter(|node| node.templates.contains(&self.options.template))
                        .map(|node| node.name)
                        .collect::<HashSet<String>>(),
                )
            }
            _ => None,
        };
        let labels = BTreeMap::from([(HOST_LABEL.to_string(), host.to_string())]);
        let count = self
            .driver
            .list(&labels)
            .await?
            .iter()
            // A driver that lists more than asked: only this host's count.
            .filter(|vm| vm.labels.get(HOST_LABEL).map(String::as_str) == Some(host))
            .filter(|vm| vm.state != VmState::Gone)
            .filter(|vm| {
                nodes.as_ref().is_none_or(|nodes| {
                    vm.id
                        .split_once(':')
                        .is_some_and(|(node, _)| nodes.contains(node))
                })
            })
            .count();
        Ok(u32::try_from(count).unwrap_or(u32::MAX))
    }

    /// The labels of a VM: the host's, and the VM's own id.
    pub fn labels(host: &str, vm: &str) -> BTreeMap<String, String> {
        BTreeMap::from([
            (HOST_LABEL.to_string(), host.to_string()),
            (VM_LABEL.to_string(), vm.to_string()),
        ])
    }

    /// Creates a VM. The VM it returns is deleted when it is dropped, unless
    /// [`VmGuard::delete`] did that already.
    pub async fn create(
        self: &Arc<Vms>,
        name: &str,
        user_data: &UserData,
        labels: &BTreeMap<String, String>,
    ) -> Result<VmGuard> {
        let label = labels.get(VM_LABEL).cloned();
        if let Some(label) = &label {
            lock(&self.live).insert(label.clone());
        }
        // A host that registered after its start's check: its label, for its room's count.
        if let Some(host) = labels.get(HOST_LABEL) {
            lock(&self.host).get_or_insert_with(|| host.clone());
        }
        let id = match self
            .driver
            .create(&self.options.template, name, user_data, labels)
            .await
        {
            Ok(id) => id,
            Err(e) => {
                // A create that failed may still have left a VM, more so one that timed out
                // here while the driver went on: the host looks for it by its label and
                // deletes it, and the cleanup at the next connection takes what is left.
                if let Some(label) = &label {
                    lock(&self.live).remove(label);
                    if let Some(host) = labels.get(HOST_LABEL) {
                        self.look_for_failed_create(host, label);
                    }
                }
                // Before the run fails, for at most `check_wait`: the next run then finds the
                // host's state. A slower check records its answer when it comes.
                self.check_within(self.options.check_wait).await;
                return Err(e);
            }
        };
        // The driver made a VM: it can. Counted first, so that a check under way that answers
        // "no VM" after this drops its answer.
        self.made.fetch_add(1, Ordering::SeqCst);
        if lock(&self.no_vms).is_some() {
            self.record(Health::Clean);
        }
        tracing::info!(vm = %id, name, template = %self.options.template, "sandbox VM created");
        Ok(VmGuard {
            vms: self.clone(),
            id,
            host: labels.get(HOST_LABEL).cloned().unwrap_or_default(),
            label,
            reach: None,
            deleted: false,
        })
    }

    /// After a create of the VM labelled `label` failed: looks for that VM at each of
    /// `failed_create_looks` from now, and deletes it once found ([`Vms::delete_labelled`],
    /// which tries a failed delete again later). Stops at the first look that finds it, at the
    /// last look, and when this host holds the label again (it never does: each create has a
    /// label of its own). A look whose list fails waits for the next.
    fn look_for_failed_create(self: &Arc<Vms>, host: &str, label: &str) {
        let (vms, host, label) = (Arc::downgrade(self), host.to_string(), label.to_string());
        let looks = self.options.failed_create_looks.clone();
        let started = tokio::time::Instant::now();
        tokio::spawn(async move {
            let labels = BTreeMap::from([
                (HOST_LABEL.to_string(), host.clone()),
                (VM_LABEL.to_string(), label.clone()),
            ]);
            for after in looks {
                tokio::time::sleep_until(started + after).await;
                let Some(vms) = vms.upgrade() else { return };
                if lock(&vms.live).contains(&label) {
                    return;
                }
                let found = match vms.driver.list(&labels).await {
                    Ok(found) => found,
                    Err(e) => {
                        tracing::debug!(label = %label, error = %format!("{e:#}"), "cannot look for the VM of a create that failed");
                        continue;
                    }
                };
                let found: Vec<Vm> = found
                    .into_iter()
                    .filter(|vm| {
                        vm.state != VmState::Gone
                            && vm.labels.get(VM_LABEL) == Some(&label)
                            && vm.labels.get(HOST_LABEL) == Some(&host)
                    })
                    .collect();
                if found.is_empty() {
                    continue;
                }
                for vm in found {
                    tracing::warn!(vm = %vm.id, label = %label, "the driver made a sandbox VM for a create that failed here: deleting it");
                    vms.delete_labelled(&vm.id, &host, None).await;
                }
                return;
            }
        });
    }

    /// A VM of the process this host restarted from, whose run it takes back (ADR-0101): held
    /// from now on, so the leftover cleanup leaves it, and deleted as any other.
    pub fn adopt(
        self: &Arc<Vms>,
        id: &str,
        host: &str,
        label: Option<&str>,
        reach: Reach,
    ) -> VmGuard {
        if let Some(label) = label {
            lock(&self.live).insert(label.to_string());
        }
        VmGuard {
            vms: self.clone(),
            id: id.to_string(),
            host: host.to_string(),
            label: label.map(str::to_string),
            reach: Some(reach),
            deleted: false,
        }
    }

    /// How many of this process's VMs are not deleted yet.
    pub fn live_count(&self) -> usize {
        lock(&self.live).len()
    }

    /// Waits until the VM is up and has an address, until `deadline`, which bounds each of the
    /// driver's answers too: where to dial its bridge, with the port the driver named, if any.
    pub async fn reach(&self, id: &str, deadline: tokio::time::Instant) -> Result<Reach> {
        loop {
            let Ok(described) = tokio::time::timeout_at(deadline, self.driver.describe(id)).await
            else {
                bail!(
                    "the VM {id} did not come up within {} s",
                    self.options.start_timeout.as_secs()
                );
            };
            match described {
                Ok(vm) => match vm.state {
                    VmState::Running => {
                        if vm.port == Some(0) {
                            bail!("the VM driver described the VM {id} with the port 0");
                        }
                        if let Some(address) = vm.address.filter(|a| !a.is_empty()) {
                            return Ok(Reach {
                                address,
                                port: vm.port,
                            });
                        }
                    }
                    VmState::Starting => {}
                    VmState::Gone => bail!("the VM {id} is gone before it came up"),
                    VmState::Failed => bail!("the provider could not start the VM {id}"),
                },
                Err(e) => {
                    tracing::debug!(vm = %id, error = %format!("{e:#}"), "cannot describe the VM yet")
                }
            }
            if tokio::time::Instant::now() + self.options.poll > deadline {
                bail!(
                    "the VM {id} did not come up within {} s",
                    self.options.start_timeout.as_secs()
                );
            }
            tokio::time::sleep(self.options.poll).await;
        }
    }

    /// Resolves once the provider reports the VM gone or failed.
    pub async fn ended(&self, id: &str) -> String {
        loop {
            tokio::time::sleep(self.options.poll).await;
            if let Ok(vm) = self.driver.describe(id).await {
                match vm.state {
                    VmState::Gone => return "the VM is gone".to_string(),
                    VmState::Failed => return "the provider reports the VM failed".to_string(),
                    _ => {}
                }
            }
        }
    }

    /// Whether the VM `id` ended under its run, asked once when the run's bridge session ended
    /// without the adapter's exit status: the cause when the driver describes the VM as gone or
    /// failed (its VMM died, its node rebooted), or cannot describe it within [`LOST_WAIT`] (its
    /// node does not answer). `None` while the driver describes the VM as up.
    pub async fn lost(&self, id: &str) -> Option<String> {
        match tokio::time::timeout(LOST_WAIT, self.driver.describe(id)).await {
            Ok(Ok(vm)) => match vm.state {
                VmState::Gone => Some("the VM is gone".to_string()),
                VmState::Failed => Some("the provider reports the VM failed".to_string()),
                VmState::Starting | VmState::Running => None,
            },
            Ok(Err(e)) => Some(format!("the VM driver cannot describe the VM: {e:#}")),
            Err(_) => Some(format!(
                "the VM driver did not describe the VM within {} s",
                LOST_WAIT.as_secs()
            )),
        }
    }

    /// Deletes the VM `id`; its [`VM_LABEL`] `label` is no longer live then, whatever the
    /// outcome: a VM whose delete failed is tried again later ([`Vms::delete_later`]), and is
    /// the leftover cleanup's too.
    async fn delete_labelled(self: &Arc<Vms>, id: &str, host: &str, label: Option<&str>) -> bool {
        let deleted = self.delete(id, host).await;
        if let Some(label) = label {
            lock(&self.live).remove(label);
        }
        if !deleted {
            self.delete_later(id, host, label);
        }
        deleted
    }

    /// A VM whose delete failed (its node was down, or its driver did not answer): the host
    /// tries it again on its own, first after `delete_retry` and then after twice the wait
    /// before, up to [`DELETE_RETRY_MAX`], until the delete succeeds. One task tries every
    /// such VM, one delete at a time, and ends when none is left. Only VMs whose delete this
    /// process asked for are tried, never one that it holds: a run's, a ready one, or one whose
    /// run it took back.
    fn delete_later(self: &Arc<Vms>, id: &str, host: &str, label: Option<&str>) {
        let mut left = lock(&self.left);
        left.vms.entry(id.to_string()).or_insert_with(|| LeftVm {
            host: host.to_string(),
            label: label.map(str::to_string),
            tries: 0,
            next: tokio::time::Instant::now() + self.options.delete_retry,
        });
        if left.retrying {
            return;
        }
        left.retrying = true;
        drop(left);
        let vms = Arc::downgrade(self);
        tokio::spawn(async move {
            loop {
                let next = {
                    let Some(vms) = vms.upgrade() else { return };
                    let mut left = lock(&vms.left);
                    let Some(next) = left.vms.values().map(|vm| vm.next).min() else {
                        left.retrying = false;
                        return;
                    };
                    next
                };
                tokio::time::sleep_until(next).await;
                let Some(vms) = vms.upgrade() else { return };
                vms.delete_left().await;
            }
        });
    }

    /// Tries the delete of each VM of [`Vms::delete_later`] whose time has come, once.
    async fn delete_left(&self) {
        let now = tokio::time::Instant::now();
        let due: Vec<(String, String, Option<String>)> = lock(&self.left)
            .vms
            .iter()
            .filter(|(_, vm)| vm.next <= now)
            .map(|(id, vm)| (id.clone(), vm.host.clone(), vm.label.clone()))
            .collect();
        for (id, host, label) in due {
            if label.as_ref().is_some_and(|l| lock(&self.live).contains(l)) {
                // A VM that this process holds is never deleted here. No VM is held again once
                // its delete was asked: a run taken back adopts its VM at the start, before the
                // first cleanup ([`Vms::adopt`]), and a create makes a VM with a label of its
                // own. Should that order ever change, this keeps such a VM.
                lock(&self.left).vms.remove(&id);
                continue;
            }
            let labels = BTreeMap::from([(HOST_LABEL.to_string(), host)]);
            let deleted = self.driver.delete(&id, &labels).await;
            let mut left = lock(&self.left);
            let Some(vm) = left.vms.get_mut(&id) else {
                continue;
            };
            vm.tries = vm.tries.saturating_add(1);
            let tries = vm.tries;
            match deleted {
                Ok(()) => {
                    left.vms.remove(&id);
                    tracing::info!(vm = %id, tries, "sandbox VM deleted, after a delete that had failed");
                }
                Err(e) => {
                    let wait = delete_retry_wait(self.options.delete_retry, tries);
                    vm.next = tokio::time::Instant::now() + wait;
                    let error = format!("{e:#}");
                    match tries.cmp(&DELETE_RETRIES) {
                        std::cmp::Ordering::Less => {
                            tracing::warn!(vm = %id, tries, retry_in_s = wait.as_secs(), %error, "cannot delete the sandbox VM yet");
                        }
                        std::cmp::Ordering::Equal => {
                            tracing::error!(vm = %id, tries, retry_in_s = wait.as_secs(), %error, "the sandbox VM is still left; the host keeps trying its delete, and logs the next tries at the debug level");
                        }
                        std::cmp::Ordering::Greater => {
                            tracing::debug!(vm = %id, tries, %error, "cannot delete the sandbox VM yet");
                        }
                    }
                }
            }
        }
    }

    async fn delete(&self, id: &str, host: &str) -> bool {
        let labels = BTreeMap::from([(HOST_LABEL.to_string(), host.to_string())]);
        for attempt in 1..=DELETE_ATTEMPTS {
            match self.driver.delete(id, &labels).await {
                Ok(()) => {
                    tracing::info!(vm = %id, "sandbox VM deleted");
                    return true;
                }
                Err(e) => {
                    tracing::warn!(vm = %id, attempt, error = %format!("{e:#}"), "cannot delete the sandbox VM");
                    if attempt < DELETE_ATTEMPTS {
                        tokio::time::sleep(Duration::from_secs(2)).await;
                    }
                }
            }
        }
        tracing::error!(
            vm = %id,
            retry_in_s = self.options.delete_retry.as_secs(),
            "the sandbox VM is left; the host tries its delete again later, and deletes it with its leftovers at its next connection"
        );
        false
    }

    /// Deletes this host's VMs that this process does not hold: those whose delete failed,
    /// and those of an earlier process of this host. A VM of a host before ADR-0098, which
    /// has no [`VM_LABEL`], is kept while its run is in `live`. A delete that fails here is
    /// tried again later ([`Vms::delete_later`]).
    pub async fn cleanup_orphans(
        self: &Arc<Vms>,
        host: &str,
        live: &HashSet<Uuid>,
    ) -> Result<usize> {
        let labels = BTreeMap::from([(HOST_LABEL.to_string(), host.to_string())]);
        let mut deleted = 0;
        for vm in self.driver.list(&labels).await? {
            if vm.labels.get(HOST_LABEL).map(String::as_str) != Some(host) {
                // A driver that lists more than asked: not this host's to delete.
                continue;
            }
            if vm.state == VmState::Gone {
                continue;
            }
            let run = vm
                .labels
                .get(RUN_LABEL)
                .and_then(|r| r.parse::<Uuid>().ok());
            let held = match vm.labels.get(VM_LABEL) {
                Some(label) => lock(&self.live).contains(label),
                None => run.is_some_and(|run| live.contains(&run)),
            };
            if held {
                continue;
            }
            tracing::info!(vm = %vm.id, run = ?run, "deleting a leftover sandbox VM");
            if self.delete(&vm.id, host).await {
                deleted += 1;
            } else {
                self.delete_later(&vm.id, host, vm.labels.get(VM_LABEL).map(String::as_str));
            }
        }
        Ok(deleted)
    }
}

/// The wait before the next try of a failed delete that was tried again `tries` times already:
/// `first`, doubled with each try, up to [`DELETE_RETRY_MAX`].
fn delete_retry_wait(first: Duration, tries: u32) -> Duration {
    first
        .saturating_mul(2u32.saturating_pow(tries))
        .min(DELETE_RETRY_MAX)
}

/// A VM: deleted by [`VmGuard::delete`], or when it is dropped.
pub struct VmGuard {
    vms: Arc<Vms>,
    pub id: String,
    /// The host label it was created with, which its delete names.
    host: String,
    /// Its [`VM_LABEL`].
    label: Option<String>,
    /// Where it is reached, once the provider has said.
    reach: Option<Reach>,
    deleted: bool,
}

impl VmGuard {
    pub fn vms(&self) -> &Arc<Vms> {
        &self.vms
    }

    /// The VM's address, once the provider has said ([`VmGuard::set_reach`]).
    pub fn address(&self) -> Option<&str> {
        self.reach.as_ref().map(|r| r.address.as_str())
    }

    /// The port the driver named for the VM's bridge, if any.
    pub fn port(&self) -> Option<u16> {
        self.reach.as_ref().and_then(|r| r.port)
    }

    pub fn set_reach(&mut self, reach: Reach) {
        self.reach = Some(reach);
    }

    /// What a host that restarted needs to take the VM's run back: the port too, so that it
    /// dials the VM's own.
    pub fn record(&self) -> Option<crate::takeback::SandboxRecord> {
        let reach = self.reach.clone()?;
        Some(crate::takeback::SandboxRecord::Vm {
            id: self.id.clone(),
            host: self.host.clone(),
            label: self.label.clone(),
            address: reach.address,
            port: reach.port,
        })
    }

    /// Deletes the VM. Marked deleted only once the delete returned: a delete cancelled on the
    /// way (its task aborted) leaves it to `Drop`, which deletes it again.
    pub async fn delete(&mut self) {
        if !self.deleted {
            self.vms
                .delete_labelled(&self.id, &self.host, self.label.as_deref())
                .await;
            self.deleted = true;
        }
    }
}

impl Drop for VmGuard {
    fn drop(&mut self) {
        if self.deleted {
            return;
        }
        // A run's task that ends without the delete (it was aborted), or a VM that no run holds:
        // the VM goes anyway.
        let (vms, id, host, label) = (
            self.vms.clone(),
            self.id.clone(),
            self.host.clone(),
            self.label.take(),
        );
        if let Ok(runtime) = tokio::runtime::Handle::try_current() {
            runtime.spawn(async move {
                vms.delete_labelled(&id, &host, label.as_deref()).await;
            });
        } else {
            if let Some(label) = &label {
                lock(&vms.live).remove(label);
            }
            tracing::error!(vm = %id, "the sandbox VM is left; the host deletes it with its leftovers at its next connection");
        }
    }
}

/// The user data of a VM: its image and the container's environment (`settings`, the
/// sandbox's own, and the bridge's, which listens on `port`).
pub fn user_data(
    image: &str,
    settings: &[(String, String)],
    bootstrap: &[(String, String)],
    port: u16,
) -> UserData {
    let mut env: BTreeMap<String, String> = settings.iter().cloned().collect();
    for (key, value) in bootstrap {
        // The VM listens; it dials nothing.
        if key != tinfirm_bridge::ENV_ADDR {
            env.insert(key.clone(), value.clone());
        }
    }
    env.insert(
        tinfirm_bridge::ENV_LISTEN.to_string(),
        format!("0.0.0.0:{port}"),
    );
    UserData {
        tinfirm: USER_DATA_VERSION,
        image: image.to_string(),
        env,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_checks_room_is_never_more_than_the_check_can_show() {
        // The free VMs of the machines that answer and this host's own VMs there.
        assert_eq!(counted_room(2, Some(1), 0, 0, None), 3);
        assert_eq!(counted_room(2, Some(1), 0, 5, Some(9)), 3);
        // A VM made while the driver was asked may be counted twice: each is taken off, with a
        // room known before and at the first check that finds a machine silent alike.
        assert_eq!(counted_room(2, Some(1), 1, 0, None), 2);
        assert_eq!(counted_room(2, Some(1), 1, 0, Some(3)), 2);
        assert_eq!(counted_room(0, Some(1), 3, 0, None), 0);
        // The host's own VMs could not be listed: those of the last count stand in, and the
        // room is no more than the one known before.
        assert_eq!(counted_room(1, None, 0, 2, Some(3)), 3);
        assert_eq!(counted_room(1, None, 0, 2, Some(2)), 2);
        // One more machine stopped answering in that check: its free VMs are gone at once.
        assert_eq!(counted_room(0, None, 0, 2, Some(4)), 2);
        // No room known before and no list: the free VMs alone.
        assert_eq!(counted_room(1, None, 0, 2, None), 1);
        // Nothing overflows.
        assert_eq!(counted_room(u32::MAX, Some(u32::MAX), u64::MAX, 0, None), 0);
        assert_eq!(counted_room(u32::MAX, None, 0, u32::MAX, Some(7)), 7);
    }

    #[test]
    fn a_failed_delete_is_tried_again_less_and_less_often_and_for_a_bounded_time() {
        let waits: Vec<u64> = (0..DELETE_RETRIES)
            .map(|tries| delete_retry_wait(DELETE_RETRY, tries).as_secs())
            .collect();
        assert_eq!(
            waits,
            [15, 30, 60, 120, 240, 300, 300, 300, 300, 300, 300, 300]
        );
        // About 40 minutes of tries that the host warns of; then one try per 5 minutes.
        assert_eq!(waits.iter().sum::<u64>(), 2565);
        assert_eq!(delete_retry_wait(DELETE_RETRY, u32::MAX), DELETE_RETRY_MAX);
    }

    #[test]
    fn a_vm_image_of_another_build_warns_and_is_refused_only_when_asked() {
        let own = crate::images::build_id();
        assert_eq!(image_mismatch(own, Some(own)), None);
        let other = image_mismatch(own, Some("0.2.0+images.000000000000")).unwrap();
        assert!(
            other.contains("0.2.0+images.000000000000") && other.contains(own),
            "{other}"
        );
        assert!(
            image_mismatch(own, None)
                .unwrap()
                .contains("names no build")
        );

        let template = "tinfirm-sandbox".to_string();
        let mut options = VmOptions::new(DriverCommand::parse("digitalocean").unwrap(), template);
        let warn = Vms::new(options.clone());
        assert!(warn.check_image("vm-1", Some(own)).is_ok());
        assert!(warn.check_image("vm-1", Some("0.2.0")).is_ok());
        assert!(warn.check_image("vm-1", None).is_ok());
        assert_eq!(lock(&warn.warned).len(), 2);
        options.image_version = ImageVersion::Refuse;
        let refuse = Vms::new(options);
        assert!(refuse.check_image("vm-1", Some(own)).is_ok());
        let error = refuse
            .check_image("vm-1", Some("0.2.0"))
            .unwrap_err()
            .to_string();
        assert!(
            error.contains("rebuild the VM image (`tinfirm-sandbox`)"),
            "{error}"
        );
        assert!(refuse.check_image("vm-1", None).is_err());
    }

    #[test]
    fn a_vm_is_dialed_at_the_port_its_driver_names_or_at_the_vm_port() {
        let vm: Vm = serde_json::from_value(json!({
            "id": "vm-1", "state": "running", "address": "10.0.0.20", "port": 20003
        }))
        .unwrap();
        assert_eq!(vm.port, Some(20003));
        let without: Vm = serde_json::from_value(json!({
            "id": "vm-1", "state": "running", "address": "10.0.0.20"
        }))
        .unwrap();
        assert_eq!(without.port, None);
        let reach = |port| Reach {
            address: "10.0.0.20".into(),
            port,
        };
        assert_eq!(reach(Some(20003)).dial(7443), "10.0.0.20:20003");
        assert_eq!(reach(None).dial(7443), "10.0.0.20:7443");
        let v6 = Reach {
            address: "fd00::5".into(),
            port: Some(20003),
        };
        assert_eq!(v6.dial(7443), "[fd00::5]:20003");
        assert!(
            serde_json::from_value::<Vm>(json!({"id": "x", "state": "running", "port": 70000}))
                .is_err()
        );
    }

    #[test]
    fn driver_commands_are_the_builtin_one_or_a_command_line() {
        let builtin = DriverCommand::parse("digitalocean").unwrap();
        assert_eq!(builtin.args, ["vm-driver", "digitalocean"]);
        assert_eq!(builtin.program, std::env::current_exe().unwrap());
        // The driver for sandbox nodes is this binary's too, and in the core: no paid feature.
        assert!(builtin.elastic());
        let node = DriverCommand::parse(" node ").unwrap();
        let config = crate::node::config_path();
        assert_eq!(
            node.args,
            ["vm-driver", "node", "--config", &config.to_string_lossy()]
        );
        assert_eq!(node.program, std::env::current_exe().unwrap());
        assert_eq!(node.builtin, Some(Builtin::Node { config }));
        assert!(!node.elastic());
        // The pod per run is this binary's, and paid.
        let pod = DriverCommand::parse("pod").unwrap();
        let config = crate::kubernetes::config_path();
        assert_eq!(
            pod.args,
            ["vm-driver", "pod", "--config", &config.to_string_lossy()]
        );
        assert_eq!(pod.program, std::env::current_exe().unwrap());
        assert_eq!(pod.builtin, Some(Builtin::Pod { config }));
        assert!(pod.elastic());
        let own = DriverCommand::parse("  /opt/drivers/hetzner --project sandboxes ").unwrap();
        assert_eq!(own.program, PathBuf::from("/opt/drivers/hetzner"));
        assert_eq!(own.args, ["--project", "sandboxes"]);
        assert!(DriverCommand::parse("   ").is_err());
    }

    #[test]
    fn probe_checks_parse_and_bad_ones_are_refused() {
        assert_eq!(
            parse_probe("tcp:10.0.0.5:5432").unwrap(),
            ProbeCheck::Tcp {
                addr: "10.0.0.5:5432".into()
            }
        );
        assert_eq!(
            parse_probe("dns:internal.example").unwrap(),
            ProbeCheck::Dns {
                name: "internal.example".into()
            }
        );
        assert_eq!(
            parse_probe("http://10.0.0.9/admin").unwrap(),
            ProbeCheck::Http {
                addr: "10.0.0.9:80".into(),
                path: "/admin".into(),
                headers: Vec::new()
            }
        );
        assert_eq!(
            parse_probe("http://10.0.0.9:8080").unwrap(),
            ProbeCheck::Http {
                addr: "10.0.0.9:8080".into(),
                path: "/".into(),
                headers: Vec::new()
            }
        );
        for bad in [
            "tcp:10.0.0.5",
            "tcp::80",
            "dns:",
            "http://",
            "udp:1.1.1.1:53",
            "x",
        ] {
            assert!(parse_probe(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn the_default_probe_covers_the_internet_and_the_metadata_credentials() {
        let names: Vec<String> = default_probe().iter().map(ProbeCheck::name).collect();
        assert!(names.iter().any(|n| n.contains("1.1.1.1:443")), "{names:?}");
        assert!(names.iter().any(|n| n.contains("example.com")), "{names:?}");
        for path in [
            "security-credentials",
            "service-accounts",
            "identity/oauth2",
        ] {
            assert!(names.iter().any(|n| n.contains(path)), "{names:?}");
        }
    }

    #[test]
    fn user_data_has_the_bridge_listen_and_no_address_to_dial() {
        let data = user_data(
            "tinfirm-runner-claude:local",
            &[(
                "TINFIRM_SANDBOX_NPM_REGISTRY".into(),
                "https://npm.example".into(),
            )],
            &[
                (tinfirm_bridge::ENV_ADDR.into(), "10.0.0.1:4000".into()),
                (tinfirm_bridge::ENV_RUN.into(), "run.1".into()),
                (tinfirm_bridge::ENV_TICKET.into(), "ab".repeat(32)),
                (tinfirm_bridge::ENV_PIN.into(), "cd".repeat(32)),
            ],
            7443,
        );
        assert_eq!(data.tinfirm, USER_DATA_VERSION);
        assert_eq!(data.image, "tinfirm-runner-claude:local");
        assert_eq!(data.env[tinfirm_bridge::ENV_LISTEN], "0.0.0.0:7443");
        assert!(!data.env.contains_key(tinfirm_bridge::ENV_ADDR));
        assert_eq!(data.env[tinfirm_bridge::ENV_RUN], "run.1");
        assert_eq!(
            data.env["TINFIRM_SANDBOX_NPM_REGISTRY"],
            "https://npm.example"
        );
        let json = serde_json::to_string(&data).unwrap();
        assert_eq!(serde_json::from_str::<UserData>(&json).unwrap(), data);
    }

    #[test]
    fn a_driver_makes_no_vm_when_it_reports_problems_and_no_room() {
        let verified = |problems: &[&str], max_vms: Option<u32>| Verified {
            problems: problems.iter().map(|p| p.to_string()).collect(),
            max_vms,
            ..Verified::default()
        };
        let table = "node node-1: the node's own firewall table is not loaded";
        assert_eq!(
            no_vms_cause(&verified(&[table], Some(0))).as_deref(),
            Some(table)
        );
        assert!(no_vms_cause(&verified(&[table, "x"], None)).is_some());
        // One node broken beside one with room: VMs are still made.
        assert_eq!(no_vms_cause(&verified(&[table], Some(1))), None);
        // Healthy and full: the host's slots bound that, not this.
        assert_eq!(no_vms_cause(&verified(&[], Some(0))), None);
        assert_eq!(no_vms_cause(&verified(&[], None)), None);
        let long = "y".repeat(10 * CAUSE_MAX);
        let cause = no_vms_cause(&verified(&[&long], Some(0))).unwrap();
        assert!(cause.len() <= CAUSE_MAX, "{}", cause.len());
    }

    #[test]
    fn verify_reads_the_hardening_and_reads_a_value_it_does_not_know_as_no() {
        let read = |answer: Value| serde_json::from_value::<Verified>(answer).unwrap();
        // A driver that sends nothing of it, as an operator's own or an older one.
        let older = read(json!({ "problems": [], "maxVms": 2 }));
        assert_eq!((older.hardened, older.not_hardened.len()), (None, 0));
        assert_eq!(read(json!({ "hardened": null })).hardened, None);
        assert_eq!(read(json!({ "hardened": "yes" })).hardened, Some(Mark::Yes));
        let no = read(json!({
            "hardened": "no",
            "notHardened": ["node n1: io-uring: kernel.io_uring_disabled is 0, not 2"],
        }));
        assert_eq!(no.hardened, Some(Mark::No));
        assert_eq!(
            no.not_hardened,
            ["node n1: io-uring: kernel.io_uring_disabled is 0, not 2"]
        );
        // Never `yes` from what the host does not understand, and the rest is still read.
        for odd in [
            json!("YES"),
            json!("none"),
            json!(true),
            json!({ "yes": 1 }),
        ] {
            let verified = read(json!({ "hardened": odd, "maxVms": 3 }));
            assert_eq!(verified.hardened, Some(Mark::No), "{odd}");
            assert_eq!(verified.max_vms, Some(3));
        }
    }

    #[tokio::test]
    async fn the_hardening_keeps_the_last_known_value_and_starts_at_no() {
        let vms = Vms::new(VmOptions::new(
            DriverCommand::node(PathBuf::from("/nonexistent/node-driver.json")).unwrap(),
            "sandbox".into(),
        ));
        let mut watch = vms.hardening_watch();
        // Before the driver answered: `no`, and why.
        assert_eq!(vms.hardening().hardened, Mark::No);
        assert_eq!(vms.hardening().not_hardened, [NOT_ASKED]);
        let verified = |hardened: Option<Mark>, why: &[&str]| Verified {
            hardened,
            not_hardened: why.iter().map(|w| w.to_string()).collect(),
            ..Verified::default()
        };
        let silent = "node n2: did not answer, so its hardening is not known";
        // At the start, a driver that cannot tell (a node that does not answer) gives `no`.
        vms.note_hardening(&verified(None, &[silent]), true);
        let start = vms.hardening();
        assert_eq!(start.hardened, Mark::No);
        assert!(start.not_hardened[0].contains("vouches for none it did not hear from"));
        assert_eq!(start.not_hardened[1], silent);
        // At the start, `yes`.
        vms.note_hardening(&verified(Some(Mark::Yes), &[]), true);
        assert!(watch.has_changed().unwrap());
        assert_eq!(
            *watch.borrow_and_update(),
            Hardening {
                hardened: Mark::Yes,
                not_hardened: Vec::new()
            }
        );
        // Later, a value that is not known keeps the last known one, and changes nothing.
        vms.note_hardening(&verified(None, &[silent]), false);
        assert_eq!(vms.hardening().hardened, Mark::Yes);
        assert!(!watch.has_changed().unwrap());
        // A `no` replaces it, with the lines.
        let line = "node n1: io-uring: kernel.io_uring_disabled is 0, not 2";
        vms.note_hardening(&verified(Some(Mark::No), &[line]), false);
        assert_eq!(
            vms.hardening(),
            Hardening {
                hardened: Mark::No,
                not_hardened: vec![line.to_string()]
            }
        );
        assert!(watch.has_changed().unwrap());
        // The same answer again is no change.
        watch.borrow_and_update();
        vms.note_hardening(&verified(Some(Mark::No), &[line]), false);
        assert!(!watch.has_changed().unwrap());
    }

    #[tokio::test]
    async fn the_checks_in_a_row_count_for_their_mark_and_one_that_cannot_tell_for_nothing() {
        let vms = Vms::new(VmOptions::new(
            DriverCommand::node(PathBuf::from("/nonexistent/node-driver.json")).unwrap(),
            "sandbox".into(),
        ));
        assert!(vms.reads_hardening());
        let mut streak = vms.streak_watch();
        let note = |hardened: Option<Mark>| {
            vms.note_hardening(
                &Verified {
                    hardened,
                    ..Verified::default()
                },
                false,
            )
        };
        let row = |mark, checks| Streak { mark, checks };
        assert_eq!(*streak.borrow_and_update(), row(Mark::No, 0));
        note(Some(Mark::Yes));
        assert_eq!(*streak.borrow_and_update(), row(Mark::Yes, 1));
        // Not known: neither counted nor a break, and nobody is told.
        note(None);
        assert!(!streak.has_changed().unwrap());
        // The same mark again is told, though the value did not change.
        note(Some(Mark::Yes));
        assert!(streak.has_changed().unwrap());
        assert_eq!(*streak.borrow_and_update(), row(Mark::Yes, 2));
        note(Some(Mark::No));
        assert_eq!(*streak.borrow_and_update(), row(Mark::No, 1));
        // The start's check that cannot tell is a `no`.
        vms.note_hardening(&Verified::default(), true);
        assert_eq!(*streak.borrow_and_update(), row(Mark::No, 2));
        // An operator's own driver's hardening is not read.
        let own = Vms::new(VmOptions::new(
            DriverCommand::parse("/usr/local/bin/my-driver").unwrap(),
            "sandbox".into(),
        ));
        assert!(!own.reads_hardening());
        let stop = tokio_util::sync::CancellationToken::new();
        tokio::time::timeout(Duration::from_secs(5), own.ask_hardening(stop))
            .await
            .expect("no schedule for an operator's driver");
    }

    #[tokio::test]
    async fn only_an_answer_of_verify_changes_whether_the_host_takes_runs() {
        let mut options = VmOptions::new(
            DriverCommand {
                program: PathBuf::from("sh"),
                args: vec!["-c".into(), "cat > /dev/null".into()],
                env: Vec::new(),
                builtin: None,
            },
            "sandbox".into(),
        );
        options.recheck = Duration::from_secs(3600);
        let vms = Vms::new(options);
        let cause = || lock(&vms.no_vms).as_ref().map(|known| known.cause.clone());
        // No answer: nothing changes, either way.
        vms.record(Health::Unknown("no answer".into()));
        assert_eq!(cause(), None);
        assert!(vms.refusal().await.is_none());
        vms.record(Health::NoVms("the table is missing".into()));
        assert_eq!(cause().as_deref(), Some("the table is missing"));
        vms.record(Health::Unknown("no answer".into()));
        assert_eq!(cause().as_deref(), Some("the table is missing"));
        // A refusal right after a check answers with what is known, without asking.
        let reason = vms.refusal().await.unwrap();
        assert!(reason.contains("the table is missing"), "{reason}");
        vms.record(Health::Clean);
        assert_eq!(cause(), None);
    }

    /// An input that holds `first`, then fails to read.
    struct Breaks(Option<&'static [u8]>);

    impl tokio::io::AsyncRead for Breaks {
        fn poll_read(
            mut self: std::pin::Pin<&mut Self>,
            _: &mut std::task::Context<'_>,
            buf: &mut tokio::io::ReadBuf<'_>,
        ) -> std::task::Poll<std::io::Result<()>> {
            std::task::Poll::Ready(match self.0.take() {
                Some(first) => {
                    buf.put_slice(first);
                    Ok(())
                }
                None => Err(std::io::Error::other("the pipe broke")),
            })
        }
    }

    #[tokio::test]
    async fn a_read_error_of_the_input_fails_after_the_answers_under_way() {
        let (mut ours, theirs) = tokio::io::duplex(64 * 1024);
        let input = Breaks(Some(
            b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"hello\"}\n",
        ));
        let served = serve_driver(input, theirs, |method, _| async move {
            // Slower than the read error: the answer is still under way when it comes.
            tokio::time::sleep(Duration::from_millis(100)).await;
            Ok(json!({ "method": method }))
        })
        .await;
        let error = format!("{:#}", served.unwrap_err());
        assert!(error.contains("the pipe broke"), "{error}");
        let mut out = String::new();
        ours.read_to_string(&mut out).await.unwrap();
        let answer: Value = serde_json::from_str(out.trim()).unwrap();
        assert_eq!(answer["id"], 1);
        assert_eq!(answer["result"]["method"], "hello");
    }

    /// A driver in `sh`: answers each request after `delay` with its method's line of
    /// `answers`, by request id.
    fn sh_driver(script: &str) -> Driver {
        Driver::new(DriverCommand {
            program: PathBuf::from("sh"),
            args: vec!["-c".into(), script.into()],
            env: Vec::new(),
            builtin: None,
        })
    }

    /// Reads requests and answers each with `{"ok":METHOD}`, out of order for `slow`.
    const ECHO: &str = r#"
while IFS= read -r line; do
  id=$(printf '%s' "$line" | sed -n 's/.*"id":\([0-9]*\).*/\1/p')
  method=$(printf '%s' "$line" | sed -n 's/.*"method":"\([a-z]*\)".*/\1/p')
  case "$method" in
    slow) (sleep 0.3; printf '{"jsonrpc":"2.0","id":%s,"result":{"ok":"slow"}}\n' "$id") & ;;
    fail) printf '{"jsonrpc":"2.0","id":%s,"error":{"code":1,"message":"no such template"}}\n' "$id" ;;
    full) printf '{"jsonrpc":"2.0","id":%s,"error":{"code":-32000,"message":"no room","data":{"roomComing":true}}}\n' "$id" ;;
    quit) exit 0 ;;
    *) echo "log line for $method" >&2; printf '{"jsonrpc":"2.0","id":%s,"result":{"ok":"%s"}}\n' "$id" "$method" ;;
  esac
done
"#;

    #[tokio::test]
    async fn the_driver_answers_in_any_order_and_its_errors_are_the_calls() {
        let driver = Arc::new(sh_driver(ECHO));
        let slow = {
            let driver = driver.clone();
            tokio::spawn(
                async move { driver.call("slow", json!({}), Duration::from_secs(5)).await },
            )
        };
        tokio::time::sleep(Duration::from_millis(50)).await;
        let fast = driver
            .call("fast", json!({}), Duration::from_secs(5))
            .await
            .unwrap();
        assert_eq!(fast, json!({"ok": "fast"}));
        assert_eq!(slow.await.unwrap().unwrap(), json!({"ok": "slow"}));
        let error = driver
            .call("fail", json!({}), Duration::from_secs(5))
            .await
            .unwrap_err();
        assert!(
            format!("{error:#}").contains("no such template"),
            "{error:#}"
        );
        assert!(!room_coming(&error));
        // A create without room that is on its way: the error says so (`data.roomComing`).
        let error = driver
            .call("full", json!({}), Duration::from_secs(5))
            .await
            .unwrap_err();
        assert_eq!(format!("{error:#}"), "the VM driver's `full`: no room");
        assert!(room_coming(&error.context("cannot create a sandbox VM")));
    }

    #[tokio::test]
    async fn a_driver_of_this_binary_says_when_the_room_is_coming() {
        let (mut ours, theirs) = tokio::io::duplex(64 * 1024);
        let input: &[u8] = b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"create\"}\n{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"delete\"}\n";
        serve_driver(input, theirs, |method, _| async move {
            match method.as_str() {
                "create" => Err(DriverFailure {
                    message: "no room".into(),
                    room_coming: true,
                }
                .into()),
                _ => Err(anyhow!("no such VM")),
            }
        })
        .await
        .unwrap();
        let mut out = String::new();
        ours.read_to_string(&mut out).await.unwrap();
        let mut answers: Vec<Value> = out
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        answers.sort_by_key(|a| a["id"].as_u64());
        assert_eq!(
            answers[0]["error"],
            json!({"code": DRIVER_ERROR, "message": "no room", "data": {"roomComing": true}})
        );
        assert_eq!(
            answers[1]["error"],
            json!({"code": DRIVER_ERROR, "message": "no such VM"})
        );
    }

    #[tokio::test]
    async fn a_driver_that_exits_fails_its_calls_and_starts_again() {
        let driver = sh_driver(ECHO);
        let error = driver
            .call("quit", json!({}), Duration::from_secs(5))
            .await
            .unwrap_err();
        assert!(format!("{error:#}").contains("exited"), "{error:#}");
        // The next call starts it again.
        let again = driver
            .call("again", json!({}), Duration::from_secs(5))
            .await
            .unwrap();
        assert_eq!(again, json!({"ok": "again"}));
    }

    #[tokio::test]
    async fn a_driver_that_exits_before_it_reads_a_call_fails_it_as_exited() {
        // Closes its input before it answers the first call, and exits; a child keeps its
        // output open, so the next call is written to a pipe that no one reads, every time.
        let driver = sh_driver(
            r#"read -r line
id=$(printf '%s' "$line" | sed -n 's/.*"id":\([0-9]*\).*/\1/p')
exec 0<&-
sleep 5 &
printf '{"jsonrpc":"2.0","id":%s,"result":{"ok":"first"}}\n' "$id""#,
        );
        let first = driver
            .call("first", json!({}), Duration::from_secs(5))
            .await
            .unwrap();
        assert_eq!(first, json!({"ok": "first"}));
        let error = driver
            .call("hello", json!({}), Duration::from_secs(5))
            .await
            .unwrap_err();
        assert!(
            format!("{error:#}").contains("the VM driver exited before it answered `hello`"),
            "{error:#}"
        );
        // The next call starts it again.
        let again = driver
            .call("again", json!({}), Duration::from_secs(5))
            .await
            .unwrap();
        assert_eq!(again, json!({"ok": "first"}));
    }

    #[tokio::test]
    async fn a_driver_that_does_not_answer_times_out() {
        let driver = sh_driver("cat > /dev/null");
        let error = driver
            .call("create", json!({}), Duration::from_millis(200))
            .await
            .unwrap_err();
        assert!(format!("{error:#}").contains("did not answer"), "{error:#}");
    }

    #[tokio::test]
    async fn a_driver_of_another_protocol_is_refused() {
        let driver = sh_driver(
            r#"read -r line; printf '{"jsonrpc":"2.0","id":1,"result":{"protocol":9,"driver":"future"}}\n'; cat >/dev/null"#,
        );
        let error = driver.hello().await.unwrap_err();
        assert!(format!("{error:#}").contains("protocol 9"), "{error:#}");
    }
}
