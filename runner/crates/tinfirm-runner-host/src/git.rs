//! Host-side git for one repository of a run (docs/archive/v1/CONVENTIONS.md §15.4 steps 2 and 8).
//!
//! The git token of a repository is passed per command as `http.extraHeader` through the
//! `GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_n`/`GIT_CONFIG_VALUE_n` environment, and only to
//! commands for that repository, so it is never written to any `.git/config`, never appears
//! in the process list, and never enters the sandbox.
//!
//! The workspace is a plain local copy of the host's mirror of the repository
//! ([`crate::mirror`]), cloned with `--no-hardlinks` and without alternates, so nothing in it
//! points back to the mirror. After the clone, `origin` is the real repository URL.
//!
//! The workspace is writable by the agent, so after the agent ran the repository is
//! untrusted input for host-side git: hooks, `core.fsmonitor`, filter drivers, `url.*`
//! rewrites or an `http.proxy` in `.git/config` would all run code or leak the token on the
//! host, and refs, replace refs, grafts, shallow files or commit-graphs could hide commits
//! from the credential scan. Before finalizing, [`Git::sanitize`] restores the `.git/config`
//! written at clone time and removes alternates, grafts, `shallow`, `commondir` and symlinks
//! inside `.git`. Every command runs with hooks, fsmonitor, credential helpers, signing,
//! replace refs and commit-graphs disabled. The credential scan and the ahead count never use
//! the workspace's own refs (`refs/remotes/origin/*` is whatever the agent made of it): they
//! exclude only commits reachable from the mirror's ref tips, which the host controls. The
//! push names the repository URL explicitly, and its lease comes from the mirror's refs at
//! clone time ([`Git::push`]).
//!
//! While the agent runs, the workspace's `origin` points at the runner host's fetch-only
//! git proxy ([`crate::git_proxy`]), so the agent can fetch without credentials. `sanitize`
//! puts the clone-time `origin` back.
//!
//! With the sandbox bridge the host's clone is one the agent never touched, and a sandbox's
//! commits come into it through a reader that holds no credential ([`crate::reader`]): the
//! fetch from the sandbox's bundle with every object checked, and the checkout. From then on
//! the clone holds objects a sandbox made, so every command on it runs in a reader too
//! ([`Git::read_through`]), but the push, which needs the run's git token ([`Git::push`]).
//!
//! A `Git` holds no token of its own: it reads its repository's from the run's holder
//! ([`crate::git_tokens`]) when a command needs it, so a token the server revoked is never
//! used again (ADR-0116).

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::Stdio;

use anyhow::{Context, Result, anyhow, bail};
use tinfirm_protocol::{Secret, WorkspaceSpec};
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

use crate::git_tokens::{RepoTokens, Revocation, RunGitTokens};
use crate::redact::Redactor;

/// Output of a finished git command.
#[derive(Debug)]
pub struct GitOutput {
    pub status: std::process::ExitStatus,
    pub stdout: String,
    pub stderr: String,
}

/// What `git config` writes as `origin` before [`Git::set_origin_url`] puts the real URL
/// into `.git/config`.
const ORIGIN_PLACEHOLDER: &str = "http://tinfirm.invalid/git-proxy-origin";

/// Settings of every host-side git command. They make git ignore what an agent could plant
/// in a workspace, and keep git from asking anyone for anything.
const SAFE_SETTINGS: [&str; 12] = [
    "core.hooksPath=/dev/null",
    "core.fsmonitor=false",
    "core.sshCommand=false",
    "core.commitGraph=false",
    "core.multiPackIndex=false",
    "credential.helper=",
    "commit.gpgsign=false",
    "tag.gpgsign=false",
    "core.pager=cat",
    "protocol.ext.allow=never",
    "advice.detachedHead=false",
    "init.defaultBranch=main",
];

/// git's pack window (`core.packedGitWindowSize`) on every host-side git command: larger than
/// any pack the host fetches or makes, so that git maps a whole pack at once and closes its
/// file descriptor right away. git's bundle transport (2.43 to 2.48; 2.49 is fixed) closes the bundle's descriptor a
/// second time once a fetch from a bundle has updated the refs, and by then the new pack can
/// hold that number: a later read past the pack's first window (1 GiB by default) then failed
/// with "packfile … cannot be mapped: Bad file descriptor", and a sandbox's commits of over
/// 1 GiB did not come back (the reader's import, [`crate::reader::Reader::import_bundle`]). A
/// bundle has 8 GiB at most
/// (`BUNDLE_LIMITS` of the sandbox bridge), plus the bases `index-pack --fix-thin` appends;
/// 1 TiB leaves room for both. git maps at most the pack's size, so the value costs only
/// address space. Not on Windows, whose git reads the value into a 32-bit `unsigned long`.
#[cfg(not(windows))]
pub const PACK_WINDOW_BYTES: u64 = 1 << 40;

/// A git command in `cwd`. With `authorization`, the `Authorization` header goes in through
/// the `GIT_CONFIG_*` environment (never the command line or a config file).
pub(crate) fn command(cwd: &Path, authorization: Option<&Secret>) -> Command {
    configure(Command::new("git"), cwd, authorization)
}

/// Like [`command`] without credentials, at the lowest CPU priority (`nice -n 19 git …`),
/// for maintenance such as `git gc`. Spawning it fails with `NotFound` where there is no
/// `nice`.
pub(crate) fn low_priority_command(cwd: &Path) -> Command {
    let mut cmd = Command::new("nice");
    cmd.args(["-n", "19", "git"]);
    configure(cmd, cwd, None)
}

/// The `-c` arguments of [`SAFE_SETTINGS`] and the pack window, as every host-side git command
/// starts, the reader's included ([`crate::reader`]).
pub(crate) fn safe_config_args() -> Vec<String> {
    let mut args = Vec::with_capacity(2 * SAFE_SETTINGS.len() + 2);
    for setting in SAFE_SETTINGS {
        args.push("-c".to_string());
        args.push(setting.to_string());
    }
    #[cfg(not(windows))]
    {
        args.push("-c".to_string());
        args.push(format!("core.packedGitWindowSize={PACK_WINDOW_BYTES}"));
    }
    args
}

fn configure(mut cmd: Command, cwd: &Path, authorization: Option<&Secret>) -> Command {
    cmd.args(safe_config_args());
    cmd.current_dir(cwd)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_ASKPASS", "true")
        .env("SSH_ASKPASS", "true")
        // `refs/replace/*` in a workspace could swap the objects the scan looks at.
        .env("GIT_NO_REPLACE_OBJECTS", "1")
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .env_remove("GIT_INDEX_FILE")
        .env_remove("GIT_OBJECT_DIRECTORY")
        .env_remove("GIT_ALTERNATE_OBJECT_DIRECTORIES")
        .env_remove("GIT_CONFIG_PARAMETERS")
        .env_remove("GIT_REPLACE_REF_BASE")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    // A process group of its own, git its leader: the helpers git starts (`git-remote-https`,
    // which holds the connection to the remote) go with it when the group is killed, as
    // [`spawn_with`] does once git has ended and when the work is dropped (a deadline, a stop).
    // Killing git alone would leave its transport running, outside the run's accounting.
    #[cfg(unix)]
    cmd.process_group(0);
    match authorization {
        Some(value) => {
            cmd.env("GIT_CONFIG_COUNT", "1")
                .env("GIT_CONFIG_KEY_0", "http.extraHeader")
                .env(
                    "GIT_CONFIG_VALUE_0",
                    format!("Authorization: {}", value.expose()),
                );
        }
        None => {
            cmd.env_remove("GIT_CONFIG_COUNT");
        }
    }
    cmd
}

/// Runs git in `cwd` and collects its output; git and everything it started are killed once it
/// has ended, or when this is dropped ([`spawn_with`]).
pub(crate) async fn run(
    cwd: &Path,
    authorization: Option<&Secret>,
    args: &[&str],
) -> Result<GitOutput> {
    let mut cmd = command(cwd, authorization);
    cmd.args(args);
    collect(cmd, None, cfg!(unix)).await
}

/// Like [`run`], but fails on a non-zero exit and returns stdout.
pub(crate) async fn run_ok(
    cwd: &Path,
    authorization: Option<&Secret>,
    args: &[&str],
) -> Result<String> {
    let out = run(cwd, authorization, args).await?;
    if !out.status.success() {
        bail!(
            "git {} failed: {}",
            args.first().unwrap_or(&""),
            out.stderr.trim()
        );
    }
    Ok(out.stdout)
}

/// Runs `cmd` (git, or a reader that runs git) with `input` on stdin, and collects its output.
/// With `group`, it runs in a process group of its own, which is killed once it has ended:
/// whatever it started, which could hold its output or a connection open, goes with it.
async fn collect(cmd: Command, input: Option<String>, group: bool) -> Result<GitOutput> {
    use tokio::io::AsyncReadExt;
    let (status, stdout, stderr) = spawn_with(cmd, input, group, |mut stdout| async move {
        let mut buf = Vec::new();
        let _ = stdout.read_to_end(&mut buf).await;
        buf
    })
    .await?;
    Ok(GitOutput {
        status,
        stdout: String::from_utf8_lossy(&stdout).into_owned(),
        stderr,
    })
}

/// The bytes of git's output that a scan takes at once ([`scan_output`]).
const SCAN_CHUNK: usize = 1 << 20;

/// Runs `cmd` as [`collect`] does, and scans its stdout for a credential with `redactor` as it
/// comes, in pieces of [`SCAN_CHUNK`] bytes, each scanned on a blocking thread: what it holds is
/// one piece, whatever git writes. Each piece starts with the last [`Redactor::hold_back`] bytes
/// of the one before, so a value that a cut between two pieces splits is still found whole.
/// After a find the rest is read and dropped, so that git's status still counts.
async fn scan_output(
    cmd: Command,
    input: Option<String>,
    group: bool,
    redactor: &Redactor,
) -> Result<(std::process::ExitStatus, bool, String)> {
    use tokio::io::AsyncReadExt;
    let redactor = redactor.clone();
    let (status, found, stderr) = spawn_with(cmd, input, group, |mut stdout| async move {
        let hold = redactor.hold_back();
        let size = hold + SCAN_CHUNK;
        let mut redactor = Some(redactor);
        let mut buf = vec![0u8; size];
        // Bytes in `buf`, and whether some of them are not scanned yet.
        let mut filled = 0;
        let mut fresh = false;
        let mut found = false;
        loop {
            // A failed read fails the scan: what git wrote after it was not scanned.
            let n = match stdout.read(&mut buf[filled..]).await {
                Ok(0) => break,
                Ok(n) => n,
                Err(_) => return None,
            };
            if found {
                continue;
            }
            filled += n;
            fresh = true;
            if filled == size {
                let scanned;
                (buf, redactor, scanned) = scan_piece(buf, filled, redactor).await;
                found = scanned?;
                if found {
                    filled = 0;
                } else {
                    buf.copy_within(size - hold..size, 0);
                    filled = hold;
                }
                fresh = false;
            }
        }
        if fresh && !found {
            found = scan_piece(buf, filled, redactor).await.2?;
        }
        Some(found)
    })
    .await?;
    let found = found.context("the credential scan failed")?;
    Ok((status, found, stderr))
}

/// Scans `buf[..len]` with `redactor` on a blocking thread, and gives both back. `None` when the
/// thread failed.
async fn scan_piece(
    buf: Vec<u8>,
    len: usize,
    redactor: Option<Redactor>,
) -> (Vec<u8>, Option<Redactor>, Option<bool>) {
    let Some(redactor) = redactor else {
        return (buf, None, None);
    };
    match tokio::task::spawn_blocking(move || {
        let found = redactor.contains(&String::from_utf8_lossy(&buf[..len]));
        (buf, redactor, found)
    })
    .await
    {
        Ok((buf, redactor, found)) => (buf, Some(redactor), Some(found)),
        Err(_) => (Vec::new(), None, None),
    }
}

/// Kills the process group it names when dropped: a [`spawn_with`] dropped before its command
/// ended (a run's deadline, a stop) takes git's helpers along, not git alone.
struct GroupKill(Option<u32>);

impl Drop for GroupKill {
    fn drop(&mut self) {
        if let Some(pgid) = self.0.take() {
            crate::confine::kill_group(pgid);
        }
    }
}

/// Runs `cmd` with `input` on stdin, hands its stdout to `consume`, and collects its stderr: the
/// process and its group as [`collect`] says.
async fn spawn_with<F, Fut, T>(
    mut cmd: Command,
    input: Option<String>,
    group: bool,
    consume: F,
) -> Result<(std::process::ExitStatus, T, String)>
where
    F: FnOnce(tokio::process::ChildStdout) -> Fut,
    Fut: std::future::Future<Output = T> + Send + 'static,
    T: Default + Send + 'static,
{
    use tokio::io::AsyncReadExt;
    if input.is_some() {
        cmd.stdin(Stdio::piped());
    }
    let mut child = cmd.spawn().context("cannot run git; is it installed?")?;
    let pgid = child.id();
    // Declared after the child, so dropped before it: a dropped run kills the group while its
    // leader is not reaped yet, before `kill_on_drop` kills the leader alone.
    let mut kill = GroupKill(pgid.filter(|_| group));
    let writer = match (input, child.stdin.take()) {
        (Some(input), Some(mut stdin)) => Some(tokio::spawn(async move {
            let _ = stdin.write_all(input.as_bytes()).await;
            let _ = stdin.shutdown().await;
        })),
        _ => None,
    };
    let stdout = child.stdout.take().context("no stdout")?;
    let mut stderr = child.stderr.take().context("no stderr")?;
    let out = tokio::spawn(consume(stdout));
    let err = tokio::spawn(async move {
        let mut buf = Vec::new();
        let _ = stderr.read_to_end(&mut buf).await;
        buf
    });
    // A reader's group goes while its leader is not reaped yet, so that its id is its own.
    let status = match pgid.filter(|_| group) {
        Some(pgid) => {
            let waited = tokio::task::spawn_blocking(move || crate::confine::wait_unreaped(pgid))
                .await
                .unwrap_or(false);
            if waited {
                crate::confine::kill_group(pgid);
                kill.0 = None;
                child.wait().await
            } else {
                let status = child.wait().await;
                kill.0 = None;
                crate::confine::kill_group(pgid);
                status
            }
        }
        None => child.wait().await,
    };
    let status = status?;
    if let Some(writer) = writer {
        let _ = writer.await;
    }
    let stdout = out.await.unwrap_or_default();
    let stderr = err.await.unwrap_or_default();
    Ok((
        status,
        stdout,
        String::from_utf8_lossy(&stderr).into_owned(),
    ))
}

/// The `Authorization` header value (`Basic …`) for a repository's credentials.
pub fn authorization_for(spec: &WorkspaceSpec) -> Option<Secret> {
    spec.git
        .as_ref()
        .map(|g| crate::git_tokens::basic_authorization(&g.username, &g.token))
}

/// A branch or tag of a mirror and the object it points at.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MirrorRef {
    /// Full ref name, e.g. `refs/heads/main`.
    pub name: String,
    /// Object name (a commit, or an annotated tag).
    pub sha: String,
}

/// Object names of `refs` without duplicates.
pub fn ref_shas(refs: &[MirrorRef]) -> Vec<String> {
    let mut seen = HashSet::new();
    refs.iter()
        .filter(|r| seen.insert(r.sha.as_str()))
        .map(|r| r.sha.clone())
        .collect()
}

/// The tip of `branch` among `refs`.
pub fn branch_tip<'a>(refs: &'a [MirrorRef], branch: &str) -> Option<&'a str> {
    let name = format!("refs/heads/{branch}");
    refs.iter().find(|r| r.name == name).map(|r| r.sha.as_str())
}

/// Host-side git of one repository in a run's workspace.
#[derive(Debug, Clone)]
pub struct Git {
    dir: PathBuf,
    repo_url: String,
    /// The repository's token, read from the run's holder at each use.
    tokens: RepoTokens,
    author_name: String,
    author_email: String,
    config_snapshot: Option<Vec<u8>>,
    /// The mirror's refs when the workspace was cloned (host-controlled).
    base: Vec<MirrorRef>,
    /// Set once the clone holds objects that a sandbox sent ([`Git::read_through`]): every
    /// command that reads them runs in a reader.
    reader: Option<crate::reader::Reader>,
}

impl Git {
    /// `identity` is the (name, email) for commits the host makes (the WIP commit). The token
    /// is `spec`'s, in a holder of its own; a run's repository reads its run's holder instead
    /// ([`Git::with_tokens`]).
    pub fn new(dir: impl Into<PathBuf>, spec: &WorkspaceSpec, identity: (String, String)) -> Git {
        Git {
            dir: dir.into(),
            repo_url: spec.repo_url.clone(),
            tokens: RunGitTokens::standalone(spec),
            author_name: identity.0,
            author_email: identity.1,
            config_snapshot: None,
            base: Vec::new(),
            reader: None,
        }
    }

    /// A clone of an earlier process of this host's, whose run it takes back (ADR-0101): `base`
    /// and `config_snapshot` as the clone kept them.
    pub fn restored(
        dir: impl Into<PathBuf>,
        spec: &WorkspaceSpec,
        identity: (String, String),
        base: Vec<MirrorRef>,
        config_snapshot: Option<Vec<u8>>,
    ) -> Git {
        Git {
            base,
            config_snapshot,
            ..Git::new(dir, spec, identity)
        }
    }

    /// Reads the token from `tokens`, the run's holder, from now on.
    pub fn with_tokens(mut self, tokens: RepoTokens) -> Git {
        self.tokens = tokens;
        self
    }

    /// The holder this repository reads its token from.
    pub fn tokens(&self) -> &RepoTokens {
        &self.tokens
    }

    /// `.git/config` as the clone wrote it.
    pub fn config_snapshot(&self) -> Option<&[u8]> {
        self.config_snapshot.as_deref()
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    pub fn repo_url(&self) -> &str {
        &self.repo_url
    }

    /// The `Authorization` header value now, for the mirror: `Ok(None)` for a public
    /// repository, `Err` once the run's token for it was revoked.
    pub fn authorization(&self) -> Result<Option<Secret>, Revocation> {
        self.tokens.authorization()
    }

    /// Why the run's token for this repository is gone, if it is.
    pub fn revocation(&self) -> Option<Revocation> {
        self.tokens.revocation()
    }

    /// The mirror's refs at clone time.
    pub fn base_refs(&self) -> &[MirrorRef] {
        &self.base
    }

    /// From now on, every git command on this clone but the push runs in a reader of
    /// `reader` that may only read the clone ([`crate::reader::Reader::git_command`]): with the
    /// sandbox bridge, the clone takes objects that a sandbox sent (ADR-0112, open question 1).
    pub fn read_through(&mut self, reader: crate::reader::Reader) {
        self.reader = Some(reader);
    }

    /// Whether the clone's git commands run in readers ([`Git::read_through`]).
    pub fn reads_through_reader(&self) -> bool {
        self.reader.is_some()
    }

    /// The readers this clone's git commands run in, once it holds a sandbox's objects.
    pub(crate) fn reader(&self) -> Option<&crate::reader::Reader> {
        self.reader.as_ref()
    }

    /// git with `args` on this clone: with the token for `auth` (the push alone), in a reader
    /// once the clone holds a sandbox's objects, and otherwise in this host's process tree.
    async fn run_input(
        &self,
        auth: bool,
        args: &[&str],
        input: Option<String>,
    ) -> Result<GitOutput> {
        let (cmd, group) = self.git_command(auth, args)?;
        collect(cmd, input, group).await
    }

    /// The command of [`Git::run_input`], and whether it runs in a process group of its own: a
    /// reader's, and on Unix the host's own git's ([`command`]).
    fn git_command(&self, auth: bool, args: &[&str]) -> Result<(Command, bool)> {
        match (&self.reader, auth) {
            (Some(reader), false) => Ok((reader.git_command(&self.dir, args), true)),
            _ => {
                let authorization = if auth {
                    self.tokens
                        .authorization()
                        .map_err(|revocation| anyhow!("not pushed: {revocation}"))?
                } else {
                    None
                };
                let mut cmd = command(&self.dir, authorization.as_ref());
                cmd.args(args);
                Ok((cmd, cfg!(unix)))
            }
        }
    }

    async fn run(&self, auth: bool, args: &[&str]) -> Result<GitOutput> {
        self.run_input(auth, args, None).await
    }

    async fn run_ok(&self, auth: bool, args: &[&str]) -> Result<String> {
        let out = self.run(auth, args).await?;
        if !out.status.success() {
            bail!(
                "git {} failed: {}",
                args.first().unwrap_or(&""),
                out.stderr.trim()
            );
        }
        Ok(out.stdout)
    }

    /// Clones the workspace from the host's mirror (`mirror`, whose refs are `refs` right
    /// now), sets `origin` to the repository URL, then checks out `branch` from `origin` if
    /// it exists, or creates it from `origin/<default_branch>`. No network and no token: the
    /// mirror is up to date and complete.
    pub async fn clone_from_mirror(
        &mut self,
        mirror: &Path,
        refs: &[MirrorRef],
        spec: &WorkspaceSpec,
    ) -> Result<String> {
        let parent = self
            .dir
            .parent()
            .context("workspace has no parent directory")?
            .to_path_buf();
        let mirror_arg = mirror.to_string_lossy().into_owned();
        let dir_arg = self.dir.to_string_lossy().into_owned();
        // A local clone would hard-link the mirror's object files, and the agent could then
        // write into the mirror through them. `--no-hardlinks` copies them.
        let out = run(
            &parent,
            None,
            &[
                "clone",
                "--no-hardlinks",
                "--no-checkout",
                "--quiet",
                "--origin",
                "origin",
                "--",
                &mirror_arg,
                &dir_arg,
            ],
        )
        .await?;
        if !out.status.success() {
            bail!("git clone from the mirror failed: {}", out.stderr.trim());
        }
        let git_dir = self.dir.join(".git");
        for link in ["objects/info/alternates", "commondir"] {
            if git_dir.join(link).exists() {
                bail!("the workspace clone links back to the mirror ({link})");
            }
        }
        // From here on `origin` is the repository itself (the proxy URL replaces it while
        // the agent runs; `sanitize` brings it back).
        self.run_ok(false, &["config", "remote.origin.url", &self.repo_url])
            .await?;
        let remote_branch = format!("refs/remotes/origin/{}", spec.branch);
        let exists = self
            .run(false, &["rev-parse", "--verify", "--quiet", &remote_branch])
            .await?
            .status
            .success();
        let start = if exists {
            format!("origin/{}", spec.branch)
        } else {
            let default = format!("refs/remotes/origin/{}", spec.default_branch);
            if !self
                .run(false, &["rev-parse", "--verify", "--quiet", &default])
                .await?
                .status
                .success()
            {
                bail!(
                    "the default branch `{}` does not exist in the repository",
                    spec.default_branch
                );
            }
            format!("origin/{}", spec.default_branch)
        };
        let out = self
            .run(
                false,
                &["checkout", "--no-track", "-B", &spec.branch, &start],
            )
            .await?;
        if !out.status.success() {
            bail!("git checkout failed: {}", out.stderr.trim());
        }
        self.snapshot_config()?;
        self.base = refs.to_vec();
        self.head().await
    }

    /// Keeps the `.git/config` written at clone time (it holds no secrets).
    fn snapshot_config(&mut self) -> Result<()> {
        let config = self.dir.join(".git/config");
        self.config_snapshot = Some(
            std::fs::read(&config).with_context(|| format!("cannot read {}", config.display()))?,
        );
        Ok(())
    }

    /// Points `origin` at the git proxy for the agent. The URL holds the route secret, so
    /// git writes a placeholder and the URL goes into `.git/config` directly, never onto a
    /// command line. [`Git::sanitize`] restores the clone-time `origin` before the host runs
    /// git against the remote again.
    pub async fn set_origin_url(&self, url: &str) -> Result<()> {
        // Characters that git config would need quoted; proxy URLs never contain them.
        if url
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || matches!(c, '"' | '\\' | ';' | '#'))
        {
            bail!("the git proxy URL cannot be written to .git/config");
        }
        self.run_ok(false, &["config", "remote.origin.url", ORIGIN_PLACEHOLDER])
            .await?;
        let path = self.dir.join(".git/config");
        let config = std::fs::read_to_string(&path)
            .with_context(|| format!("cannot read {}", path.display()))?;
        if config.matches(ORIGIN_PLACEHOLDER).count() != 1 {
            bail!("cannot set the origin URL in .git/config");
        }
        std::fs::write(&path, config.replace(ORIGIN_PLACEHOLDER, url))
            .with_context(|| format!("cannot write {}", path.display()))?;
        Ok(())
    }

    /// Undoes what an agent could have planted in `.git` to attack host-side git.
    pub fn sanitize(&self) -> Result<()> {
        let git_dir = self.dir.join(".git");
        let meta = std::fs::symlink_metadata(&git_dir).context("the workspace has no .git")?;
        if !meta.is_dir() || meta.file_type().is_symlink() {
            bail!(".git in the workspace is not a directory");
        }
        remove_symlinks(&git_dir)?;
        let config = git_dir.join("config");
        let _ = std::fs::remove_file(&config);
        if let Some(snapshot) = &self.config_snapshot {
            std::fs::write(&config, snapshot)?;
        }
        for planted in [
            "objects/info/alternates",
            "objects/info/http-alternates",
            "objects/info/commit-graph",
            "objects/pack/multi-pack-index",
            "commondir",
            "info/grafts",
            "shallow",
        ] {
            let _ = std::fs::remove_file(git_dir.join(planted));
        }
        for planted in ["hooks", "objects/info/commit-graphs"] {
            let path = git_dir.join(planted);
            if path.exists() {
                let _ = std::fs::remove_dir_all(&path);
            }
        }
        Ok(())
    }

    pub async fn head(&self) -> Result<String> {
        Ok(self
            .run_ok(false, &["rev-parse", "HEAD"])
            .await?
            .trim()
            .to_string())
    }

    /// `git add -A` + commit when the worktree has changes. Returns `true` if it committed.
    pub async fn commit_all(&self, message: &str) -> Result<bool> {
        let status = self.run_ok(false, &["status", "--porcelain"]).await?;
        if status.trim().is_empty() {
            return Ok(false);
        }
        self.run_ok(false, &["add", "-A"]).await?;
        let name = format!("user.name={}", self.author_name);
        let email = format!("user.email={}", self.author_email);
        self.run_ok(
            false,
            &[
                "-c",
                &name,
                "-c",
                &email,
                "commit",
                "--no-verify",
                "-q",
                "-m",
                message,
            ],
        )
        .await?;
        Ok(true)
    }

    /// Of `shas`, the objects that exist in the workspace. An object name is a hash of the
    /// content, so an object the host knows by name is that object.
    pub async fn present(&self, shas: &[String]) -> Result<HashSet<String>> {
        if shas.is_empty() {
            return Ok(HashSet::new());
        }
        let mut input = String::new();
        for sha in shas {
            if !is_object_name(sha) {
                bail!("`{sha}` is not an object name");
            }
            input.push_str(sha);
            input.push('\n');
        }
        let out = self
            .run_input(false, &["cat-file", "--batch-check"], Some(input))
            .await?;
        if !out.status.success() {
            bail!("git cat-file failed: {}", out.stderr.trim());
        }
        Ok(out
            .stdout
            .lines()
            .filter(|line| !line.ends_with(" missing"))
            .filter_map(|line| line.split(' ').next())
            .map(str::to_string)
            .collect())
    }

    /// Moves HEAD (the task branch) and the work tree to `head`, a commit this clone has: the
    /// sandbox made no commit the clone lacks. The clone holds only the host's objects here, so
    /// this runs in the host's process tree, as before the reader; a sandbox's commits come in
    /// through a reader ([`crate::reader::Reader::import_bundle`]).
    pub async fn import_head(&self, head: &str) -> Result<()> {
        if !is_object_name(head) {
            bail!("`{head}` is not an object name");
        }
        let commit = format!("{head}^{{commit}}");
        if !run(&self.dir, None, &["cat-file", "-e", &commit])
            .await?
            .status
            .success()
        {
            bail!("the sandbox's HEAD {head} is not in the repository");
        }
        run_ok(&self.dir, None, &["reset", "--hard", "--quiet", head]).await?;
        Ok(())
    }

    /// Commits on HEAD that are not reachable from `base` (the default branch's tip as the
    /// host knows it).
    pub async fn count_ahead(&self, base: &str) -> Result<u64> {
        if !is_object_name(base) {
            bail!("`{base}` is not an object name");
        }
        let out = self
            .run_input(
                false,
                &["rev-list", "--count", "--stdin"],
                Some(format!("HEAD\n^{base}\n")),
            )
            .await?;
        if !out.status.success() {
            bail!("git rev-list failed: {}", out.stderr.trim());
        }
        out.stdout
            .trim()
            .parse()
            .map_err(|_| anyhow!("unexpected rev-list output `{}`", out.stdout.trim()))
    }

    /// `true` when a credential value appears in anything that would be pushed: author
    /// names, commit messages and every object reachable from HEAD but not from `exclude`
    /// (the mirror's ref tips, which the host controls; never the workspace's own refs).
    /// The objects' content is scanned as `git cat-file --batch` writes it, in pieces
    /// ([`scan_output`]): it is the inflated content, which no bundle limit bounds.
    pub async fn outgoing_contains_secret(
        &self,
        redactor: &Redactor,
        exclude: &[String],
    ) -> Result<bool> {
        let mut revisions = String::from("HEAD\n");
        for sha in exclude {
            if !is_object_name(sha) {
                bail!("`{sha}` is not an object name");
            }
            revisions.push('^');
            revisions.push_str(sha);
            revisions.push('\n');
        }
        let messages = self
            .run_input(
                false,
                &["log", "--format=%an%n%ae%n%cn%n%ce%n%B", "--stdin"],
                Some(revisions.clone()),
            )
            .await?;
        if !messages.status.success() {
            bail!("git log failed: {}", messages.stderr.trim());
        }
        if redactor.contains(&messages.stdout) {
            return Ok(true);
        }
        let objects = self
            .run_input(
                false,
                &[
                    "rev-list",
                    "--objects",
                    "--no-object-names",
                    "--missing=allow-promisor",
                    "--stdin",
                ],
                Some(revisions),
            )
            .await?;
        if !objects.status.success() {
            bail!("git rev-list failed: {}", objects.stderr.trim());
        }
        if objects.stdout.trim().is_empty() {
            return Ok(false);
        }
        let (cmd, group) = self.git_command(false, &["cat-file", "--batch"])?;
        let (status, found, stderr) =
            scan_output(cmd, Some(objects.stdout), group, redactor).await?;
        if !status.success() {
            bail!("git cat-file failed: {}", stderr.trim());
        }
        Ok(found)
    }

    /// Pushes HEAD to `refs/heads/<branch>` of the repository URL with a lease on the tip the
    /// branch had in the mirror at clone time: `--force-with-lease=refs/heads/<branch>:<tip>`,
    /// or `--force-with-lease=refs/heads/<branch>:` when the branch did not exist then, which
    /// requires that it still does not. So the agent may rewrite the branch (a rebase onto the
    /// default branch), but a push that someone else made during the run, or a deletion, is
    /// never overwritten: git refuses the push with `[rejected] (stale info)`, and the
    /// repository checks the expected value again when it updates the ref. Never a plain
    /// force. The URL is named explicitly, so nothing in `.git/config` decides where the push
    /// goes.
    ///
    /// This push (`run --push-client git`, the default) runs in the host's process tree with
    /// the token, also when the clone reads through a reader: git's `pack-objects` then reads
    /// objects that a sandbox sent. They were checked by `fsck` in the reader, the clone's
    /// `.git` was put back by [`Git::sanitize`], and the refspec names the run's branch alone.
    /// What a flaw of git's in reading such objects would still reach from here is the
    /// process's environment (this run's git token) and the files of the host's user; not the
    /// host's memory, which is not dumpable ([`crate::confine::protect_host_process`]).
    /// runner/README.md, "The reader". The runner host's own client closes that
    /// ([`Git::push_with`], [`crate::git_push`]).
    pub async fn push(&self, branch: &str) -> Result<GitOutput> {
        let refname = format!("refs/heads/{branch}");
        let expected = match branch_tip(&self.base, branch) {
            Some(sha) if !is_object_name(sha) => bail!("`{sha}` is not an object name"),
            Some(sha) => sha,
            None => "",
        };
        let lease = format!("--force-with-lease={refname}:{expected}");
        let refspec = format!("HEAD:{refname}");
        self.run(
            true,
            &[
                "push",
                "--porcelain",
                "--no-verify",
                &lease,
                "--",
                &self.repo_url,
                &refspec,
            ],
        )
        .await
    }
}

impl Git {
    /// The push of `head` (HEAD, as the run checked it; read again when `None`) to
    /// `refs/heads/<branch>`, by the client `settings` names, with the same lease as
    /// [`Git::push`]. `run --push-client host` ([`crate::git_push`]): the runner host's own
    /// receive-pack client, for http(s) repositories; the pack is made in a process that holds
    /// no token (a reader, once the clone holds a sandbox's objects), and the token stays in
    /// this process. A repository of another scheme (`file://`, the tests and local
    /// development) is pushed by git, which needs no token for it. The output is in
    /// `git push --porcelain`'s words either way.
    pub async fn push_with(
        &self,
        branch: &str,
        head: Option<String>,
        settings: &crate::git_push::PushSettings,
    ) -> Result<GitOutput> {
        if settings.client == crate::git_push::PushClient::Git {
            return self.push(branch).await;
        }
        // The scheme as `url` reads it (case-insensitive), as the client's own parse does; a
        // plain http repository the client refuses unless the host takes it.
        let scheme = url::Url::parse(&self.repo_url)
            .map(|u| u.scheme().to_string())
            .unwrap_or_default();
        if scheme == "https" || scheme == "http" {
            let head = match head {
                Some(head) => head,
                None => self.head().await?,
            };
            return crate::git_push::push(self, branch, &head, settings.allow_http).await;
        }
        tracing::info!(
            scheme = %scheme,
            "--push-client host takes http(s) repositories alone: git push pushes this one"
        );
        self.push(branch).await
    }
}

/// A full hexadecimal object name (SHA-1 or SHA-256).
pub(crate) fn is_object_name(value: &str) -> bool {
    (value.len() == 40 || value.len() == 64) && value.bytes().all(|b| b.is_ascii_hexdigit())
}

fn remove_symlinks(dir: &Path) -> Result<()> {
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        if file_type.is_symlink() {
            std::fs::remove_file(entry.path())?;
        } else if file_type.is_dir() {
            remove_symlinks(&entry.path())?;
        }
    }
    Ok(())
}

/// `true` when git is on PATH (for `doctor`).
pub async fn git_version() -> Option<String> {
    let out = Command::new("git").arg("--version").output().await.ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn object_names() {
        assert!(is_object_name(&"a".repeat(40)));
        assert!(is_object_name(&"0".repeat(64)));
        assert!(!is_object_name("HEAD"));
        assert!(!is_object_name(&format!("-{}", "a".repeat(39))));
        assert!(!is_object_name(&"g".repeat(40)));
    }

    #[test]
    fn refs_helpers() {
        let refs = vec![
            MirrorRef {
                name: "refs/heads/main".into(),
                sha: "a".repeat(40),
            },
            MirrorRef {
                name: "refs/tags/v1".into(),
                sha: "a".repeat(40),
            },
            MirrorRef {
                name: "refs/heads/agent/X-1".into(),
                sha: "b".repeat(40),
            },
        ];
        assert_eq!(ref_shas(&refs), vec!["a".repeat(40), "b".repeat(40)]);
        assert_eq!(branch_tip(&refs, "main"), Some("a".repeat(40).as_str()));
        assert_eq!(
            branch_tip(&refs, "agent/X-1"),
            Some("b".repeat(40).as_str())
        );
        assert_eq!(branch_tip(&refs, "v1"), None);
    }
}
