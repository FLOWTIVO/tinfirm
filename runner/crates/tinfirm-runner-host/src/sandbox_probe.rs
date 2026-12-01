//! Probes of what a sandbox reaches and writes on this machine (ADR-0119): a throwaway
//! container with a runner image, the sandboxes' runtime, network and user (1000:1000, every
//! capability dropped, as a run's container) tries what a run's sandbox must not reach, and
//! writes where a run's sandbox must write.
//!
//! - **The network** (`doctor`): the cloud's metadata services, a public address and an
//!   external name, and the services of this machine that listen on every address or on the
//!   sandbox network's gateway. A metadata service that answers fails `doctor`, and so does a
//!   service of this machine that is not the runner host's own; on the egress proxy's internal
//!   network a public address or an external name that answers does too.
//! - **The writes** (`run` and `doctor`): without the sandbox bridge, a directory made as a
//!   run's workspace is made; with a Claude or Codex login, a directory and a file made as the
//!   login's. Where the sandbox's user cannot write them (this host's user is not uid 1000,
//!   rootless Docker, `userns-remap`), `run` refuses to start, since its runs could not.
//!
//! The probe's container is removed when it ends, and its directories with it.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::path::Path;
use std::time::Duration;

use anyhow::{Context, Result};
use bollard::Docker;
use bollard::query_parameters::{
    CreateContainerOptionsBuilder, LogsOptionsBuilder, StartContainerOptions, WaitContainerOptions,
};
use futures::StreamExt;
use tinfirm_protocol::Runtime;
use uuid::Uuid;

use crate::docker;
use crate::images;
use crate::paths::Paths;
use crate::sandbox::{self, Bind, Resources, SandboxSpec};
use crate::secure_fs;

/// The label of a probe's container, beside its name `tinfirm-probe-<uuid>`.
pub const PURPOSE_LABEL: (&str, &str) = ("dev.tinfirm.purpose", "probe");

/// The cloud's metadata services that a sandbox must never reach: AWS, GCP, Azure and most
/// others on the link-local address, Azure's wire server, and AWS's IPv6 address.
pub const METADATA: [(&str, u16); 3] = [
    ("169.254.169.254", 80),
    ("168.63.129.16", 80),
    ("fd00:ec2::254", 80),
];

/// A public address, which a sandbox behind the egress proxy must not reach directly.
pub const PUBLIC: (&str, u16) = ("1.1.1.1", 443);

/// An external name, which a sandbox behind the egress proxy must not resolve (Docker before
/// 26 forwarded an internal network's lookups, CVE-2024-29018).
pub const EXTERNAL_NAME: &str = "example.com";

/// How long a probe may take, a Kata VM's start included.
const PROBE_TIMEOUT: Duration = Duration::from_secs(180);

/// The most services of this machine that one probe tries.
const MAX_LISTENERS: usize = 128;

/// Where the probe's directories are, in the container.
const WORKSPACE: &str = "/probe/workspace";
const LOGIN_DIR: &str = "/probe/login";
const LOGIN_FILE: &str = "/probe/login.json";

/// The probe's script: each check at once, one line `KIND KEY STATUS` for each, then `end`.
/// TCP through bash's `/dev/tcp`, names through `getent`, each within 5 seconds; a write is a
/// file created in a directory, or a file opened to append.
const SCRIPT: &str = r#"tcp() {
  command -v bash >/dev/null 2>&1 || return 3
  timeout 5 bash -c 'exec 3<>"/dev/tcp/$1/$2"' tinfirm-probe "$1" "$2" >/dev/null 2>&1
}
for target in ${TINFIRM_PROBE_TCP-}; do
  { tcp "${target%,*}" "${target##*,}"; echo "tcp $target $?"; } &
done
for name in ${TINFIRM_PROBE_DNS-}; do
  { timeout 5 getent hosts "$name" >/dev/null 2>&1; echo "dns $name $?"; } &
done
for dir in ${TINFIRM_PROBE_DIRS-}; do
  { true 2>/dev/null >"$dir/.tinfirm-probe"; echo "dir $dir $?"; } &
done
for file in ${TINFIRM_PROBE_FILES-}; do
  { true 2>/dev/null >>"$file"; echo "file $file $?"; } &
done
wait
echo end
"#;

/// What the probe's script answered: the status of each check by its kind and key, and
/// whether it got to its end.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
struct Answers {
    status: HashMap<(String, String), i64>,
    complete: bool,
}

impl Answers {
    fn parse(output: &str) -> Answers {
        let mut answers = Answers::default();
        for line in output.lines().map(str::trim) {
            if line == "end" {
                answers.complete = true;
                continue;
            }
            let mut fields = line.split(' ');
            let (Some(kind), Some(key), Some(status), None) =
                (fields.next(), fields.next(), fields.next(), fields.next())
            else {
                continue;
            };
            if let Ok(status) = status.parse::<i64>() {
                answers
                    .status
                    .insert((kind.to_string(), key.to_string()), status);
            }
        }
        answers
    }

    fn get(&self, kind: &str, key: &str) -> Option<i64> {
        self.status
            .get(&(kind.to_string(), key.to_string()))
            .copied()
    }

    /// Whether `host:port` answered.
    fn reach(&self, host: &str, port: u16) -> Reach {
        match self.get("tcp", &tcp_key(host, port)) {
            Some(0) => Reach::Answers,
            // 1: refused or no route; 124: no answer within the time.
            Some(1 | 124) => Reach::NoAnswer,
            _ => Reach::Unknown,
        }
    }

    /// Whether `name` resolved.
    fn resolves(&self, name: &str) -> Reach {
        match self.get("dns", name) {
            Some(0) => Reach::Answers,
            // 2: no such name; 124: no answer within the time.
            Some(2 | 124) => Reach::NoAnswer,
            _ => Reach::Unknown,
        }
    }

    fn written(&self, kind: &str, path: &str) -> Written {
        match self.get(kind, path) {
            Some(0) => Written::Yes,
            None | Some(126 | 127) => Written::Unknown,
            Some(_) => Written::No,
        }
    }
}

fn tcp_key(host: &str, port: u16) -> String {
    format!("{host},{port}")
}

/// Whether a check of the probe got an answer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reach {
    /// It connected (TCP), or the name resolved.
    Answers,
    /// It was refused, unreachable, unknown or silent.
    NoAnswer,
    /// The probe could not tell: the image lacks the tool, or the script did not get there.
    Unknown,
}

/// Whether the sandbox's user wrote where the probe asked it to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Written {
    Yes,
    No,
    /// The probe could not tell.
    Unknown,
}

/// One container of a probe.
struct Probe {
    image: String,
    runtime: Option<String>,
    /// Docker's network mode: `None` is Docker's default bridge.
    network: Option<String>,
    dns: Vec<String>,
    binds: Vec<Bind>,
    env: Vec<(String, String)>,
}

impl Probe {
    /// Runs the probe's container, and removes it however it ends.
    async fn run(&self, docker: &Docker) -> Result<Answers> {
        let name = format!("tinfirm-probe-{}", Uuid::new_v4());
        let result = tokio::time::timeout(PROBE_TIMEOUT, self.run_named(docker, &name)).await;
        let _ = docker::remove_container(docker, &name).await;
        match result {
            Ok(answers) => answers,
            Err(_) => anyhow::bail!(
                "the probe's container did not end within {} s",
                PROBE_TIMEOUT.as_secs()
            ),
        }
    }

    async fn run_named(&self, docker: &Docker, name: &str) -> Result<Answers> {
        let spec = SandboxSpec {
            name: name.to_string(),
            image: self.image.clone(),
            env: self.env.clone(),
            binds: self.binds.clone(),
            labels: HashMap::from([(PURPOSE_LABEL.0.to_string(), PURPOSE_LABEL.1.to_string())]),
            // A few files open at once: a limit that any Docker accepts, whatever its own.
            resources: Resources {
                files: 1024,
                ..Resources::default()
            },
            network_mode: self.network.clone(),
            extra_hosts: Vec::new(),
            dns: self.dns.clone(),
            runtime: self.runtime.clone(),
            // A run's agent writes as this user, with Docker in the sandbox too (after the
            // entrypoint has started dockerd), confined as any sandbox.
            docker: false,
            bridge_binary: None,
            command: None,
            local_cwd: Default::default(),
            local_home: Default::default(),
        };
        let mut body = sandbox::container_body(&spec);
        // The script in place of the image's entrypoint, which would prepare an agent's home.
        body.entrypoint = Some(vec![
            "/bin/sh".to_string(),
            "-c".to_string(),
            SCRIPT.to_string(),
            "tinfirm-probe".to_string(),
        ]);
        body.cmd = None;
        body.attach_stdin = Some(false);
        body.attach_stdout = Some(false);
        body.attach_stderr = Some(false);
        body.open_stdin = Some(false);
        body.stdin_once = Some(false);
        docker
            .create_container(
                Some(CreateContainerOptionsBuilder::default().name(name).build()),
                body,
            )
            .await
            .with_context(|| format!("cannot create the probe's container from {}", self.image))?;
        docker
            .start_container(name, None::<StartContainerOptions>)
            .await
            .context("cannot start the probe's container")?;
        // Its status says nothing: the script ends with 0, and its lines say the rest.
        let _ = docker
            .wait_container(name, None::<WaitContainerOptions>)
            .next()
            .await;
        let mut logs = docker.logs(
            name,
            Some(LogsOptionsBuilder::default().stdout(true).build()),
        );
        let mut output = String::new();
        while let Some(chunk) = logs.next().await {
            let chunk = chunk.context("cannot read the probe's output")?;
            output.push_str(&String::from_utf8_lossy(&chunk.into_bytes()));
        }
        Ok(Answers::parse(&output))
    }
}

/// The image a probe runs: the first runner image there is, as `run` would use it (an image
/// of `TINFIRM_RUNNER_IMAGE_*` in place of the default). `None`: none is built yet.
pub async fn probe_image(docker: &Docker) -> Option<String> {
    let overrides = images::overrides_from_env();
    let mut candidates: Vec<String> = Runtime::ALL
        .iter()
        .map(|runtime| {
            overrides
                .get(runtime)
                .cloned()
                .unwrap_or_else(|| images::default_image(*runtime).to_string())
        })
        .collect();
    candidates
        .push(images::multi_override_from_env().unwrap_or_else(|| images::MULTI_IMAGE.to_string()));
    for image in candidates {
        if let Ok(Some(_)) = images::inspect(docker, &image).await {
            return Some(image);
        }
    }
    None
}

// ----- the writes ------------------------------------------------------------------------

/// Where a write probe writes: a directory as a run's workspace is made (without the sandbox
/// bridge, whose directories are mounts then), and a directory and a file as a Claude or Codex
/// login's (mounts with the bridge too).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct WriteTargets {
    pub workspace: bool,
    pub login: bool,
}

impl WriteTargets {
    /// What a host writes through mounts: the workspace without the bridge (`bridged`), and a
    /// login when this host holds one (`login`).
    pub fn of(bridged: bool, login: bool) -> WriteTargets {
        WriteTargets {
            workspace: !bridged,
            login,
        }
    }

    pub fn any(self) -> bool {
        self.workspace || self.login
    }
}

/// What the sandbox's user wrote.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WriteReport {
    /// A run's workspace (and home), without the bridge.
    pub workspace: Option<Written>,
    /// A Codex login's directory.
    pub login_dir: Option<Written>,
    /// A Claude login's file.
    pub login_file: Option<Written>,
}

/// Whether this host holds a login that its runs mount (a Claude login, a Codex ChatGPT login):
/// those stay mounts with the sandbox bridge too.
pub fn holds_mounted_login(paths: &Paths) -> bool {
    crate::credentials::CredentialStore::new(paths)
        .list()
        .unwrap_or_default()
        .iter()
        .any(|credential| {
            matches!(
                credential.kind,
                tinfirm_protocol::CredentialKind::ClaudeLogin
                    | tinfirm_protocol::CredentialKind::CodexChatgptAuth
            )
        })
}

/// Lets a container of `image`, under `runtime`, as the sandbox's user, write `targets`, made
/// in `paths`' data directory as a run's are made: a workspace as a run's (a directory made
/// with this process's umask, in a private directory), a login's directory (mode 700) and file
/// (mode 600). No network.
pub async fn probe_writes(
    docker: &Docker,
    image: &str,
    runtime: Option<String>,
    paths: &Paths,
    targets: WriteTargets,
) -> Result<WriteReport> {
    let probes = paths.data_dir.join("probes");
    secure_fs::ensure_private_dir(&probes)?;
    let dir = probes.join(Uuid::new_v4().to_string());
    std::fs::create_dir(&dir).with_context(|| format!("cannot create {}", dir.display()))?;
    let result = write_in(docker, image, runtime, &dir, targets).await;
    let _ = std::fs::remove_dir_all(&dir);
    result
}

async fn write_in(
    docker: &Docker,
    image: &str,
    runtime: Option<String>,
    dir: &Path,
    targets: WriteTargets,
) -> Result<WriteReport> {
    let mut binds = Vec::new();
    let mut dirs = Vec::new();
    let mut files = Vec::new();
    if targets.workspace {
        // As crate::run's `prepare_dirs` makes a run's workspace and home.
        let workspace = dir.join("workspace");
        std::fs::create_dir(&workspace)
            .with_context(|| format!("cannot create {}", workspace.display()))?;
        binds.push(Bind {
            host: workspace,
            container: WORKSPACE.to_string(),
            read_only: false,
        });
        dirs.push(WORKSPACE);
    }
    if targets.login {
        // As `credential add codex` makes a Codex login's home, and Claude Code's credentials
        // file in a Claude login's directory.
        let login = dir.join("login");
        secure_fs::ensure_private_dir(&login)?;
        let file = dir.join("login.json");
        secure_fs::write_private_file(&file, b"{}")?;
        binds.push(Bind {
            host: login,
            container: LOGIN_DIR.to_string(),
            read_only: false,
        });
        binds.push(Bind {
            host: file,
            container: LOGIN_FILE.to_string(),
            read_only: false,
        });
        dirs.push(LOGIN_DIR);
        files.push(LOGIN_FILE);
    }
    let probe = Probe {
        image: image.to_string(),
        runtime,
        network: Some("none".to_string()),
        dns: Vec::new(),
        binds,
        env: vec![
            ("TINFIRM_PROBE_DIRS".to_string(), dirs.join(" ")),
            ("TINFIRM_PROBE_FILES".to_string(), files.join(" ")),
        ],
    };
    let answers = probe.run(docker).await?;
    Ok(WriteReport {
        workspace: targets.workspace.then(|| answers.written("dir", WORKSPACE)),
        login_dir: targets.login.then(|| answers.written("dir", LOGIN_DIR)),
        login_file: targets.login.then(|| answers.written("file", LOGIN_FILE)),
    })
}

impl WriteReport {
    /// Why a host with this report cannot run its sandboxes, as `run` refuses to start and
    /// `doctor` fails, naming the ways out; `None` when the sandbox's user wrote everything or
    /// the probe could not tell. `uid` is this process's effective uid.
    pub fn refusal(&self, uid: Option<u32>) -> Option<String> {
        let who = match uid {
            Some(uid) => format!("this host's user (uid {uid})"),
            None => "this host's user".to_string(),
        };
        if self.workspace == Some(Written::No) {
            return Some(format!(
                "the sandbox's user (uid 1000) cannot write a run's workspace, a directory that {who} makes and Docker mounts into the sandbox: every run would fail to write its work, and a run that changes nothing ends without a push. Use one of: --sandbox-bridge (TINFIRM_RUNNER_SANDBOX_BRIDGE=1), which puts the run's directories into the sandbox in place of mounts; running this host as uid 1000; or rootful Docker without userns-remap, where uid 1000 in the sandbox is uid 1000 on this machine (rootless Docker maps it to another)"
            ));
        }
        if self.login_dir == Some(Written::No) || self.login_file == Some(Written::No) {
            return Some(format!(
                "the sandbox's user (uid 1000) cannot write a Claude or Codex login of this host, which {who} keeps and Docker mounts into the sandbox, the sandbox bridge too: the runtime could not read or renew it. Use one of: running this host as uid 1000; rootful Docker without userns-remap, where uid 1000 in the sandbox is uid 1000 on this machine (rootless Docker maps it to another); or `credential remove` the login and pay with an API key or a budget"
            ));
        }
        None
    }

    /// Whether the probe could not tell for any of its targets.
    pub fn unknown(&self) -> bool {
        [self.workspace, self.login_dir, self.login_file].contains(&Some(Written::Unknown))
    }
}

/// `run`'s check at its start, once its images are ready: the sandbox's user must write
/// `targets` as this host makes them, or `run` refuses to start (`Err`), naming the ways out.
/// Where there is no image to probe with, or the probe cannot run or tell, it logs a warning and
/// lets `run` start.
pub async fn check_writes(
    docker: &Docker,
    paths: &Paths,
    runtime: Option<String>,
    targets: WriteTargets,
) -> Result<()> {
    if !targets.any() {
        return Ok(());
    }
    let Some(image) = probe_image(docker).await else {
        tracing::warn!(
            "no runner image to probe what the sandbox's user writes with; runs fail until there is one (`images build`)"
        );
        return Ok(());
    };
    let report = match probe_writes(docker, &image, runtime, paths, targets).await {
        Ok(report) => report,
        Err(e) => {
            tracing::warn!(
                image,
                error = %format!("{e:#}"),
                "cannot probe what the sandbox's user writes; starting anyway (`doctor` probes it too)"
            );
            return Ok(());
        }
    };
    if let Some(why) = report.refusal(effective_uid()) {
        anyhow::bail!("{why}");
    }
    if report.unknown() {
        tracing::warn!(
            image,
            "the probe could not tell whether the sandbox's user writes what this host mounts; starting anyway"
        );
    } else {
        tracing::info!(
            workspace = targets.workspace,
            login = targets.login,
            "the sandbox's user writes what this host mounts"
        );
    }
    Ok(())
}

/// This process's effective uid, on Unix.
pub fn effective_uid() -> Option<u32> {
    #[cfg(unix)]
    {
        Some(rustix::process::geteuid().as_raw())
    }
    #[cfg(not(unix))]
    {
        None
    }
}

// ----- the network -----------------------------------------------------------------------

/// How bad a finding is, as `doctor` prints it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Level {
    Ok,
    Info,
    Warn,
    Fail,
}

/// One line of `doctor`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Finding {
    pub level: Level,
    pub what: &'static str,
    pub detail: String,
}

impl Finding {
    fn new(level: Level, what: &'static str, detail: impl Into<String>) -> Finding {
        Finding {
            level,
            what,
            detail: detail.into(),
        }
    }
}

/// A service of this machine that listens where a sandbox may reach it.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct Listener {
    /// The address it is bound to.
    pub bound: IpAddr,
    pub port: u16,
    /// The address a sandbox dials it on.
    pub target: IpAddr,
    /// It is the runner host's own: a socket of `run` or of a process it started, one of `run`'s
    /// user on the gateway address while `run` runs, or a port of `--sandbox-bridge-ports`.
    pub own: bool,
}

/// A listening TCP socket of this machine's network namespace, from `/proc/net/tcp{,6}`.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Socket {
    address: IpAddr,
    port: u16,
    /// The uid of its owner.
    uid: u32,
    inode: u64,
}

/// The listening sockets of one of `/proc/net/tcp` or `/proc/net/tcp6`: the state `0A`. Each
/// address is printed as 32-bit words in the machine's own order.
fn listening_sockets(table: &str) -> Vec<Socket> {
    let mut sockets = Vec::new();
    for line in table.lines().skip(1) {
        let fields: Vec<&str> = line.split_whitespace().collect();
        if fields.len() < 10 || fields[3] != "0A" {
            continue;
        }
        let Some((address, port)) = fields[1].split_once(':') else {
            continue;
        };
        let (Ok(port), Ok(uid), Ok(inode)) = (
            u16::from_str_radix(port, 16),
            fields[7].parse::<u32>(),
            fields[9].parse::<u64>(),
        ) else {
            continue;
        };
        let words: Option<Vec<[u8; 4]>> = (0..address.len() / 8)
            .map(|i| {
                u32::from_str_radix(address.get(i * 8..i * 8 + 8)?, 16)
                    .ok()
                    .map(u32::to_ne_bytes)
            })
            .collect();
        let address = match (address.len(), words) {
            (8, Some(words)) => IpAddr::V4(Ipv4Addr::from(words[0])),
            (32, Some(words)) => {
                let bytes: Vec<u8> = words.concat();
                let bytes: [u8; 16] = bytes.try_into().unwrap_or([0; 16]);
                IpAddr::V6(Ipv6Addr::from(bytes)).to_canonical()
            }
            _ => continue,
        };
        sockets.push(Socket {
            address,
            port,
            uid,
            inode,
        });
    }
    sockets
}

/// The effective uid of the process `pid`, from its `status`, which every user may read.
fn uid_of(pid: u32) -> Option<u32> {
    let status = std::fs::read_to_string(format!("/proc/{pid}/status")).ok()?;
    let line = status.lines().find(|line| line.starts_with("Uid:"))?;
    line.split_whitespace().nth(2)?.parse().ok()
}

/// The inodes of the sockets that `pid` and the processes it started hold, as far as this
/// user may read them: `run` makes itself not dumpable (crate::confine), so its own are not
/// readable to another process of its user, those of the processes it started may be.
fn socket_inodes_of(pid: u32) -> HashSet<u64> {
    let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
    if let Ok(entries) = std::fs::read_dir("/proc") {
        for entry in entries.flatten() {
            let Some(child) = entry
                .file_name()
                .to_str()
                .and_then(|n| n.parse::<u32>().ok())
            else {
                continue;
            };
            let Ok(stat) = std::fs::read_to_string(entry.path().join("stat")) else {
                continue;
            };
            // `pid (comm) state ppid …`: the name may hold spaces and parentheses.
            let parent = stat
                .rsplit_once(')')
                .and_then(|(_, rest)| rest.split_whitespace().nth(1))
                .and_then(|ppid| ppid.parse::<u32>().ok());
            if let Some(parent) = parent {
                children.entry(parent).or_default().push(child);
            }
        }
    }
    let mut inodes = HashSet::new();
    let mut seen = HashSet::new();
    let mut todo = vec![pid];
    while let Some(pid) = todo.pop() {
        if !seen.insert(pid) {
            continue;
        }
        todo.extend(children.get(&pid).into_iter().flatten());
        let Ok(fds) = std::fs::read_dir(format!("/proc/{pid}/fd")) else {
            continue;
        };
        for fd in fds.flatten() {
            if let Some(inode) = std::fs::read_link(fd.path()).ok().and_then(|link| {
                link.to_str()?
                    .strip_prefix("socket:[")?
                    .strip_suffix(']')?
                    .parse::<u64>()
                    .ok()
            }) {
                inodes.insert(inode);
            }
        }
    }
    inodes
}

/// The services of this machine that a sandbox on a network whose gateway is `gateway` may
/// reach: a socket that listens on every address or on the gateway, and on an open network
/// (`open`) one on any other address of this machine but loopback and link-local. Each is the
/// runner host's own when `run` or a process it started holds it (`own_inodes`), when it
/// listens on the gateway as `run`'s user while `run` runs (`run_uid`: `run` binds its listeners
/// to the gateway alone, and hides its descriptors), or when its port is in `own_ports`
/// (`--sandbox-bridge-ports`).
fn listeners_from(
    sockets: &[Socket],
    gateway: IpAddr,
    open: bool,
    own_inodes: &HashSet<u64>,
    run_uid: Option<u32>,
    own_ports: Option<(u16, u16)>,
) -> Vec<Listener> {
    let mut found = BTreeSet::new();
    for socket in sockets {
        let target = if socket.address.is_unspecified() || socket.address == gateway {
            gateway
        } else if open
            && !socket.address.is_loopback()
            && !is_link_local(socket.address)
            && socket.address.is_ipv4() == gateway.is_ipv4()
        {
            socket.address
        } else {
            continue;
        };
        let own = own_inodes.contains(&socket.inode)
            || (run_uid == Some(socket.uid) && socket.address == gateway)
            || own_ports.is_some_and(|(from, to)| (from..=to).contains(&socket.port));
        found.insert(Listener {
            bound: socket.address,
            port: socket.port,
            target,
            own,
        });
    }
    // One socket on `0.0.0.0` and one on `::` for the same port are one service to a sandbox.
    let mut seen = HashSet::new();
    found
        .into_iter()
        .filter(|listener| seen.insert((listener.target, listener.port)))
        .collect()
}

fn is_link_local(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => ip.is_link_local(),
        IpAddr::V6(ip) => ip.segments()[0] & 0xffc0 == 0xfe80,
    }
}

/// The services of this machine that a sandbox on the network whose gateway is `gateway` may
/// reach (see [`listeners_from`]). Linux only: elsewhere there are none to read.
pub fn listeners(
    gateway: IpAddr,
    open: bool,
    run_pid: Option<u32>,
    own_ports: Option<(u16, u16)>,
) -> Vec<Listener> {
    let mut sockets = Vec::new();
    for table in ["/proc/net/tcp", "/proc/net/tcp6"] {
        if let Ok(text) = std::fs::read_to_string(table) {
            sockets.extend(listening_sockets(&text));
        }
    }
    let own = run_pid.map(socket_inodes_of).unwrap_or_default();
    let run_uid = run_pid.and_then(uid_of);
    listeners_from(&sockets, gateway, open, &own, run_uid, own_ports)
}

/// How `doctor` probes the sandboxes' network: as `run` would place them.
#[derive(Debug, Clone, Default)]
pub struct NetworkSetup {
    /// The egress proxy is on (the default); `false`: `--open-network`.
    pub proxy: bool,
    /// `TINFIRM_RUNNER_SANDBOX_NETWORK`.
    pub network: Option<String>,
    /// `--sandbox-runtime`.
    pub runtime: Option<String>,
    /// `--sandbox-bridge-ports`, the runner host's own ports.
    pub bridge_ports: Option<(u16, u16)>,
    /// The PID of the `run` of this config, while it runs.
    pub run_pid: Option<u32>,
}

/// What `doctor` says of the sandboxes' network with these settings: whether the egress proxy
/// is on, the network and its bridge, and what a probe on it reaches. The probe runs `image`,
/// or is left out without one.
pub async fn check_network(
    docker: &Docker,
    image: Option<&str>,
    setup: &NetworkSetup,
) -> Vec<Finding> {
    let mut findings = Vec::new();
    let name = match (&setup.network, setup.proxy) {
        (Some(name), _) => name.clone(),
        (None, true) => docker::EGRESS_NETWORK.to_string(),
        (None, false) => "bridge".to_string(),
    };
    if setup.proxy {
        if name == "none" || name == "host" {
            findings.push(Finding::new(
                Level::Fail,
                "sandbox network",
                format!(
                    "TINFIRM_RUNNER_SANDBOX_NETWORK={name}: the egress proxy, on by default, needs a Docker network on which the sandboxes reach it, and `run` refuses this one. Leave the variable unset, or start with --open-network"
                ),
            ));
            return findings;
        }
        findings.push(Finding::new(
            Level::Ok,
            "sandbox network",
            format!(
                "the egress proxy (the default): the sandboxes are on the internal Docker network `{name}` and reach the network only through the proxy"
            ),
        ));
    } else {
        findings.push(Finding::new(
            Level::Warn,
            "sandbox network",
            format!(
                "{} (Docker network `{name}`)",
                crate::egress_proxy::OPEN_NETWORK_RISK
            ),
        ));
        if name == "none" {
            findings.push(Finding::new(
                Level::Info,
                "network probe",
                "not run: TINFIRM_RUNNER_SANDBOX_NETWORK=none gives the sandboxes no network",
            ));
            return findings;
        }
    }
    let network = if name == "host" {
        None
    } else {
        match docker::inspect_network(docker, &name).await {
            Ok(Some(network)) => Some(network),
            Ok(None) if setup.proxy => {
                findings.push(Finding::new(
                    Level::Info,
                    "sandbox bridge",
                    format!(
                        "the network `{name}` does not exist yet: `run` creates it at its start, internal, with the bridge {}; run `doctor` again then to probe it",
                        docker::SANDBOX_BRIDGE
                    ),
                ));
                return findings;
            }
            Ok(None) => {
                findings.push(Finding::new(
                    Level::Fail,
                    "sandbox network",
                    format!("the Docker network `{name}` does not exist"),
                ));
                return findings;
            }
            Err(e) => {
                findings.push(Finding::new(
                    Level::Fail,
                    "sandbox network",
                    format!("{e:#}"),
                ));
                return findings;
            }
        }
    };
    if let (true, Some(network)) = (setup.proxy, &network) {
        if let Some(why) = docker::refused_internal_network(&name, network) {
            findings.push(Finding::new(Level::Fail, "sandbox network", why));
            return findings;
        }
        match docker::unnamed_bridge_warning(&name, network) {
            Some(warning) => findings.push(Finding::new(Level::Warn, "sandbox bridge", warning)),
            None => findings.push(Finding::new(
                Level::Ok,
                "sandbox bridge",
                format!(
                    "{}: what a host firewall names for what the sandboxes send to this machine",
                    docker::SANDBOX_BRIDGE
                ),
            )),
        }
    }
    let Some(image) = image else {
        findings.push(Finding::new(
            Level::Info,
            "network probe",
            "not run: no runner image yet (`images build`)",
        ));
        return findings;
    };
    let gateway = network.as_ref().and_then(crate::git_proxy::gateway_of);
    let listeners = match gateway {
        Some(gateway) => listeners(gateway, !setup.proxy, setup.run_pid, setup.bridge_ports),
        None => Vec::new(),
    };
    let (own, others): (Vec<&Listener>, Vec<&Listener>) =
        listeners.iter().partition(|listener| listener.own);
    let (probed, unprobed) = others.split_at(others.len().min(MAX_LISTENERS));
    let mut tcp: Vec<String> = METADATA
        .iter()
        .chain(std::iter::once(&PUBLIC))
        .map(|(host, port)| tcp_key(host, *port))
        .collect();
    tcp.extend(
        probed
            .iter()
            .map(|listener| tcp_key(&listener.target.to_string(), listener.port)),
    );
    let probe = Probe {
        image: image.to_string(),
        runtime: setup.runtime.clone(),
        network: Some(name.clone()),
        // As a run's sandbox behind the egress proxy: no lookup leaves (crate::run).
        dns: if setup.proxy {
            vec![crate::run::UNREACHABLE_DNS.to_string()]
        } else {
            Vec::new()
        },
        binds: Vec::new(),
        env: vec![
            ("TINFIRM_PROBE_TCP".to_string(), tcp.join(" ")),
            ("TINFIRM_PROBE_DNS".to_string(), EXTERNAL_NAME.to_string()),
        ],
    };
    let answers = match probe.run(docker).await {
        Ok(answers) => answers,
        Err(e) => {
            findings.push(Finding::new(
                Level::Warn,
                "network probe",
                format!("cannot run it with {image}: {e:#}"),
            ));
            return findings;
        }
    };
    if !answers.complete {
        findings.push(Finding::new(
            Level::Warn,
            "network probe",
            format!("{image} did not finish the probe (it needs sh, bash, timeout and getent)"),
        ));
    }
    findings.extend(judge(&answers, setup.proxy, &name, probed, unprobed, &own));
    findings
}

/// What `doctor` says of a probe's answers.
fn judge(
    answers: &Answers,
    proxy: bool,
    network: &str,
    probed: &[&Listener],
    unprobed: &[&Listener],
    own: &[&Listener],
) -> Vec<Finding> {
    let mut findings = Vec::new();
    // The metadata services: never.
    let metadata: Vec<String> = METADATA
        .iter()
        .filter(|(host, port)| answers.reach(host, *port) == Reach::Answers)
        .map(|(host, port)| label(host, *port))
        .collect();
    let unknown = METADATA
        .iter()
        .any(|(host, port)| answers.reach(host, *port) == Reach::Unknown);
    if !metadata.is_empty() {
        let remedy = if proxy {
            format!(
                "the network `{network}` routes out of this machine although it is internal: check Docker's networks and this machine's routes"
            )
        } else {
            "drop 169.254.0.0/16, 168.63.129.16 and fd00:ec2::/32 from the sandboxes' bridge in this machine's firewall (for example `iptables -I DOCKER-USER -i docker0 -d 169.254.0.0/16 -j DROP`), set the cloud's metadata hop limit to 1, or leave --open-network off".to_string()
        };
        findings.push(Finding::new(
            Level::Fail,
            "metadata service",
            format!(
                "a sandbox reaches the cloud's metadata service at {}, which hands out this machine's credentials: {remedy}",
                metadata.join(", ")
            ),
        ));
    } else if unknown {
        findings.push(Finding::new(
            Level::Warn,
            "metadata service",
            "the probe could not tell whether a sandbox reaches it",
        ));
    } else {
        findings.push(Finding::new(
            Level::Ok,
            "metadata service",
            format!(
                "a sandbox reaches none ({})",
                METADATA
                    .iter()
                    .map(|(host, port)| label(host, *port))
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
        ));
    }
    // A public address, and an external name.
    let public = label(PUBLIC.0, PUBLIC.1);
    match (proxy, answers.reach(PUBLIC.0, PUBLIC.1)) {
        (true, Reach::Answers) => findings.push(Finding::new(
            Level::Fail,
            "direct egress",
            format!(
                "a sandbox reaches {public} past the egress proxy: the network `{network}` routes out of this machine although it is internal"
            ),
        )),
        (true, Reach::NoAnswer) => findings.push(Finding::new(
            Level::Ok,
            "direct egress",
            format!("none: a sandbox does not reach {public} but through the proxy"),
        )),
        (false, Reach::Answers) => findings.push(Finding::new(
            Level::Info,
            "direct egress",
            format!("a sandbox reaches {public} directly (open network)"),
        )),
        (false, Reach::NoAnswer) => findings.push(Finding::new(
            Level::Info,
            "direct egress",
            format!(
                "a sandbox does not reach {public}: this machine's network or firewall stops it"
            ),
        )),
        (_, Reach::Unknown) => findings.push(Finding::new(
            Level::Warn,
            "direct egress",
            "the probe could not tell",
        )),
    }
    match (proxy, answers.resolves(EXTERNAL_NAME)) {
        (true, Reach::Answers) => findings.push(Finding::new(
            Level::Fail,
            "sandbox DNS",
            format!(
                "a sandbox resolves {EXTERNAL_NAME}: Docker's resolver forwards the internal network's lookups out of this machine (Docker Engine before 26, CVE-2024-29018), a channel past the egress proxy; upgrade Docker Engine"
            ),
        )),
        (true, Reach::NoAnswer) => findings.push(Finding::new(
            Level::Ok,
            "sandbox DNS",
            format!("a sandbox resolves no external name ({EXTERNAL_NAME}): the proxy resolves them"),
        )),
        (false, Reach::Answers) => findings.push(Finding::new(
            Level::Info,
            "sandbox DNS",
            format!("a sandbox resolves {EXTERNAL_NAME} (open network)"),
        )),
        (false, Reach::NoAnswer) => findings.push(Finding::new(
            Level::Info,
            "sandbox DNS",
            format!("a sandbox does not resolve {EXTERNAL_NAME}"),
        )),
        (_, Reach::Unknown) => findings.push(Finding::new(
            Level::Warn,
            "sandbox DNS",
            "the probe could not tell",
        )),
    }
    // The services of this machine.
    let reached: Vec<String> = probed
        .iter()
        .filter(|l| answers.reach(&l.target.to_string(), l.port) == Reach::Answers)
        .map(|l| describe(l))
        .collect();
    let unknown: Vec<String> = probed
        .iter()
        .filter(|l| answers.reach(&l.target.to_string(), l.port) == Reach::Unknown)
        .map(|l| describe(l))
        .collect();
    if !reached.is_empty() {
        findings.push(Finding::new(
            Level::Fail,
            "services on this machine",
            format!(
                "a sandbox reaches {}, which {} not the runner host's: bind {} to other addresses, or drop what comes from the sandboxes' bridge in this machine's firewall but the runner host's own ports (the Ansible role's tinfirm_runner_host_sandbox_firewall)",
                reached.join(", "),
                if reached.len() == 1 { "is" } else { "are" },
                if reached.len() == 1 { "it" } else { "them" },
            ),
        ));
    } else if probed.is_empty() {
        findings.push(Finding::new(
            Level::Ok,
            "services on this machine",
            "none listens where a sandbox could reach it but the runner host's own",
        ));
    } else {
        findings.push(Finding::new(
            Level::Ok,
            "services on this machine",
            format!(
                "a sandbox reaches none of the {} that listen on every address or the gateway (a firewall stops it, or they refuse)",
                probed.len()
            ),
        ));
    }
    if !unknown.is_empty() {
        findings.push(Finding::new(
            Level::Warn,
            "services on this machine",
            format!("the probe could not tell for {}", unknown.join(", ")),
        ));
    }
    if !unprobed.is_empty() {
        findings.push(Finding::new(
            Level::Warn,
            "services on this machine",
            format!(
                "{} more listen on every address or the gateway and were not tried: {}",
                unprobed.len(),
                unprobed
                    .iter()
                    .map(|l| describe(l))
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
        ));
    }
    if !own.is_empty() {
        findings.push(Finding::new(
            Level::Info,
            "services on this machine",
            format!(
                "the runner host's own: {}",
                own.iter()
                    .map(|l| describe(l))
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
        ));
    }
    findings
}

fn label(host: &str, port: u16) -> String {
    match host.parse::<IpAddr>() {
        Ok(IpAddr::V6(ip)) => format!("[{ip}]:{port}"),
        _ => format!("{host}:{port}"),
    }
}

fn describe(listener: &Listener) -> String {
    let bound = if listener.bound.is_unspecified() {
        "every address".to_string()
    } else {
        listener.bound.to_string()
    };
    format!("port {} ({bound})", listener.port)
}

#[cfg(test)]
mod tests {
    use super::*;

    const TCP: &str = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 00000000:0016 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 1001 1 0000000000000000 100 0 0 10 0
   1: 0100007F:0CEA 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 1002 1 0000000000000000 100 0 0 10 0
   2: 010012AC:A01B 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1990        0 1003 1 0000000000000000 100 0 0 10 0
   3: 010012AC:A01C 020012AC:1234 01 00000000:00000000 00:00000000 00000000  1990        0 1004 1 0000000000000000 100 0 0 10 0
   4: 0500000A:01BB 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 1005 1 0000000000000000 100 0 0 10 0
   5: 010012AC:7300 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1990        0 1006 1 0000000000000000 100 0 0 10 0
";
    const TCP6: &str = "  sl  local_address                         remote_address                        st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 00000000000000000000000000000000:0016 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 2001 1 0000000000000000 100 0 0 10 0
   1: 00000000000000000000000001000000:1F90 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 2002 1 0000000000000000 100 0 0 10 0
";

    fn ip(s: &str) -> IpAddr {
        s.parse().unwrap()
    }

    #[test]
    #[cfg(target_endian = "little")]
    fn the_listening_sockets_are_read_from_proc() {
        let v4 = listening_sockets(TCP);
        assert_eq!(
            v4.iter()
                .map(|s| (s.address, s.port, s.inode))
                .collect::<Vec<_>>(),
            vec![
                (ip("0.0.0.0"), 22, 1001),
                (ip("127.0.0.1"), 3306, 1002),
                (ip("172.18.0.1"), 40987, 1003),
                (ip("10.0.0.5"), 443, 1005),
                (ip("172.18.0.1"), 29440, 1006),
            ]
        );
        let v6 = listening_sockets(TCP6);
        assert_eq!(
            v6.iter().map(|s| (s.address, s.port)).collect::<Vec<_>>(),
            vec![(ip("::"), 22), (ip("::1"), 8080)]
        );
    }

    #[test]
    #[cfg(target_endian = "little")]
    fn a_sandbox_reaches_the_gateway_and_every_address() {
        let mut sockets = listening_sockets(TCP);
        sockets.extend(listening_sockets(TCP6));
        let gateway = ip("172.18.0.1");
        let own = HashSet::from([1003]);
        // On the internal network: SSH on every address (once for both families), and the
        // runner host's two listeners on the gateway, one by its socket, one by its range.
        let internal = listeners_from(&sockets, gateway, false, &own, None, Some((29400, 29463)));
        assert_eq!(
            internal
                .iter()
                .map(|l| (l.bound, l.port, l.target, l.own))
                .collect::<Vec<_>>(),
            vec![
                (ip("0.0.0.0"), 22, gateway, false),
                (ip("172.18.0.1"), 29440, gateway, true),
                (ip("172.18.0.1"), 40987, gateway, true),
            ]
        );
        // On an open network another address of this machine is reached too; loopback never.
        let open = listeners_from(&sockets, gateway, true, &HashSet::new(), None, None);
        assert!(
            open.iter()
                .any(|l| l.target == ip("10.0.0.5") && l.port == 443 && !l.own)
        );
        assert!(open.iter().all(|l| !l.target.is_loopback()));
        assert_eq!(open.iter().filter(|l| l.own).count(), 0);
        // While `run` runs as uid 1990, whose descriptors no other process reads: what its user
        // holds on the gateway is its own, what it holds on every address is not.
        let running = listeners_from(&sockets, gateway, false, &HashSet::new(), Some(1990), None);
        assert_eq!(
            running.iter().map(|l| (l.port, l.own)).collect::<Vec<_>>(),
            vec![(22, false), (29440, true), (40987, true)]
        );
        let stranger = Socket {
            address: ip("0.0.0.0"),
            port: 8080,
            uid: 1990,
            inode: 7,
        };
        assert!(
            !listeners_from(
                &[stranger],
                gateway,
                false,
                &HashSet::new(),
                Some(1990),
                None
            )[0]
            .own
        );
    }

    #[test]
    #[cfg(target_os = "linux")]
    fn the_uid_of_this_process_is_read_from_its_status() {
        assert_eq!(
            uid_of(std::process::id()),
            Some(rustix::process::geteuid().as_raw())
        );
    }

    #[test]
    fn the_answers_of_the_script_are_read_by_kind_and_key() {
        let answers = Answers::parse(
            "tcp 169.254.169.254,80 124\ntcp 168.63.129.16,80 1\ntcp fd00:ec2::254,80 0\ntcp 1.1.1.1,443 3\ndns example.com 2\ndir /probe/workspace 0\ndir /probe/login 1\nfile /probe/login.json 2\nnoise\nend\n",
        );
        assert!(answers.complete);
        assert_eq!(answers.reach("169.254.169.254", 80), Reach::NoAnswer);
        assert_eq!(answers.reach("168.63.129.16", 80), Reach::NoAnswer);
        assert_eq!(answers.reach("fd00:ec2::254", 80), Reach::Answers);
        assert_eq!(answers.reach("1.1.1.1", 443), Reach::Unknown);
        assert_eq!(answers.reach("10.0.0.1", 22), Reach::Unknown);
        assert_eq!(answers.resolves("example.com"), Reach::NoAnswer);
        assert_eq!(answers.written("dir", WORKSPACE), Written::Yes);
        assert_eq!(answers.written("dir", LOGIN_DIR), Written::No);
        assert_eq!(answers.written("file", LOGIN_FILE), Written::No);
        assert_eq!(answers.written("file", "/elsewhere"), Written::Unknown);
        assert!(!Answers::parse("tcp 1.1.1.1,443 0\n").complete);
    }

    #[test]
    fn a_metadata_service_or_a_stranger_s_service_that_answers_fails() {
        let ssh = Listener {
            bound: ip("0.0.0.0"),
            port: 22,
            target: ip("172.18.0.1"),
            own: false,
        };
        let bridge = Listener {
            bound: ip("172.18.0.1"),
            port: 29400,
            target: ip("172.18.0.1"),
            own: true,
        };
        let quiet = Answers::parse(
            "tcp 169.254.169.254,80 124\ntcp 168.63.129.16,80 124\ntcp fd00:ec2::254,80 1\ntcp 1.1.1.1,443 124\ntcp 172.18.0.1,22 124\ndns example.com 124\nend\n",
        );
        let findings = judge(&quiet, true, "n", &[&ssh], &[], &[&bridge]);
        assert!(
            findings.iter().all(|f| f.level != Level::Fail),
            "{findings:#?}"
        );
        assert!(findings.iter().any(|f| {
            f.level == Level::Info
                && f.detail
                    .contains("the runner host's own: port 29400 (172.18.0.1)")
        }));
        let loud = Answers::parse(
            "tcp 169.254.169.254,80 0\ntcp 168.63.129.16,80 124\ntcp fd00:ec2::254,80 1\ntcp 1.1.1.1,443 0\ntcp 172.18.0.1,22 0\ndns example.com 0\nend\n",
        );
        let failed = |proxy: bool| -> Vec<&'static str> {
            judge(&loud, proxy, "n", &[&ssh], &[], &[])
                .into_iter()
                .filter(|f| f.level == Level::Fail)
                .map(|f| f.what)
                .collect()
        };
        assert_eq!(
            failed(true),
            vec![
                "metadata service",
                "direct egress",
                "sandbox DNS",
                "services on this machine"
            ]
        );
        // An open network reaches the internet by choice, but never the metadata service or a
        // stranger's service.
        assert_eq!(
            failed(false),
            vec!["metadata service", "services on this machine"]
        );
        let detail = judge(&loud, false, "bridge", &[&ssh], &[], &[])
            .into_iter()
            .find(|f| f.what == "services on this machine")
            .unwrap()
            .detail;
        assert!(detail.contains("port 22 (every address)"), "{detail}");
    }

    #[test]
    fn a_write_that_fails_names_the_ways_out() {
        let bad_workspace = WriteReport {
            workspace: Some(Written::No),
            login_dir: None,
            login_file: None,
        };
        let refusal = bad_workspace.refusal(Some(1990)).unwrap();
        for way in [
            "--sandbox-bridge",
            "uid 1000",
            "rootful Docker without userns-remap",
            "uid 1990",
        ] {
            assert!(refusal.contains(way), "{way}: {refusal}");
        }
        let bad_login = WriteReport {
            workspace: Some(Written::Yes),
            login_dir: Some(Written::Yes),
            login_file: Some(Written::No),
        };
        let refusal = bad_login.refusal(None).unwrap();
        assert!(
            refusal.contains("login")
                && refusal.contains("credential remove")
                && !refusal.contains("--sandbox-bridge (TINFIRM"),
            "{refusal}"
        );
        let fine = WriteReport {
            workspace: Some(Written::Yes),
            login_dir: None,
            login_file: None,
        };
        assert_eq!(fine.refusal(Some(1000)), None);
        let unknown = WriteReport {
            workspace: Some(Written::Unknown),
            login_dir: None,
            login_file: None,
        };
        assert_eq!(unknown.refusal(Some(1000)), None);
        assert!(unknown.unknown() && !fine.unknown());
        assert_eq!(WriteTargets::of(true, false), WriteTargets::default());
        assert!(!WriteTargets::of(true, false).any());
        assert!(WriteTargets::of(false, false).workspace && WriteTargets::of(true, true).login);
    }
}
