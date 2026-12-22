//! The CLI commands, run as a real process with private config/data directories.
//! `credential add codex` runs a fake `codex` script from a temporary PATH, never the
//! user's own Codex CLI.

mod common;

use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::process::{Command, Output, Stdio};

use chrono::{TimeDelta, Utc};
use common::output_text;
use tinfirm_runner_host::mirror::{self, Mirrors, mirror_key};

const BIN: &str = env!("CARGO_BIN_EXE_tinfirm-runner-host");
// TEST-ONLY values.
const CLAUDE_TOKEN: &str = "sk-ant-oat01-TEST-ONLY-cli-token-0123456789abcdef";
const HOST_TOKEN: &str = "tfr_TESTONLYclitoken0123456789abcdefghijklmnop";

fn run(dir: &Path, args: &[&str], stdin: Option<&str>, path: Option<&str>) -> Output {
    let mut cmd = Command::new(BIN);
    cmd.args(args)
        .env("TINFIRM_RUNNER_CONFIG_DIR", dir.join("config"))
        .env("TINFIRM_RUNNER_DATA_DIR", dir.join("data"))
        .env("TINFIRM_RUNNER_LOG", "warn")
        .env_remove("TINFIRM_RUNNER_PROTOCOL_VERSION")
        .env_remove("TINFIRM_RUNNER_SERVER")
        .env_remove("TINFIRM_RUNNER_TOKEN_FILE")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(path) = path {
        cmd.env("PATH", path);
    }
    let mut child = cmd.spawn().unwrap();
    {
        let mut input = child.stdin.take().unwrap();
        if let Some(text) = stdin {
            input.write_all(text.as_bytes()).unwrap();
        }
    }
    child.wait_with_output().unwrap()
}

fn mode(path: &Path) -> u32 {
    std::fs::metadata(path).unwrap().permissions().mode() & 0o777
}

#[test]
fn login_reads_the_token_from_stdin_without_a_warning() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let out = run(
        dir,
        &["login", "--server", "http://127.0.0.1:9/"],
        Some(&format!("{HOST_TOKEN}\n")),
        None,
    );
    assert!(out.status.success(), "{}", output_text(&out));
    assert!(
        !output_text(&out).contains("omit --token"),
        "{}",
        output_text(&out)
    );
    assert!(!output_text(&out).contains(HOST_TOKEN));
    // The next steps of every host, and a credential only for a personal one (O-2).
    let printed = String::from_utf8_lossy(&out.stdout);
    assert!(
        printed.contains("Next: `images build`, `doctor` and `run`."),
        "{printed}"
    );
    assert!(
        printed.contains("On a personal host, first `credential add ")
            && printed.contains("a company host needs none"),
        "{printed}"
    );
    assert!(!printed.contains("Next: add a credential"), "{printed}");
    let saved: serde_json::Value =
        serde_json::from_slice(&std::fs::read(dir.join("config/config.json")).unwrap()).unwrap();
    assert_eq!(saved["token"], HOST_TOKEN);
}

#[test]
fn login_and_credentials() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();

    let out = run(
        dir,
        &[
            "login",
            "--server",
            "http://tinfirm.example.com",
            "--token",
            HOST_TOKEN,
        ],
        None,
        None,
    );
    assert!(
        !out.status.success(),
        "plain http to a remote server is refused"
    );

    let out = run(
        dir,
        &[
            "login",
            "--server",
            "http://127.0.0.1:9/",
            "--token",
            HOST_TOKEN,
        ],
        None,
        None,
    );
    assert!(out.status.success(), "{}", output_text(&out));
    // I8 of the security review of 2026-10-27: the token on the command line is warned about,
    // and stdin recommended.
    assert!(
        String::from_utf8_lossy(&out.stderr).contains("omit --token")
            && String::from_utf8_lossy(&out.stderr).contains("stdin"),
        "{}",
        output_text(&out)
    );
    let config = dir.join("config/config.json");
    assert_eq!(mode(&config), 0o600);
    assert_eq!(mode(&dir.join("config")), 0o700);
    let saved: serde_json::Value =
        serde_json::from_slice(&std::fs::read(&config).unwrap()).unwrap();
    assert_eq!(saved["serverUrl"], "http://127.0.0.1:9");
    assert_eq!(saved["token"], HOST_TOKEN);
    assert!(
        !output_text(&out).contains(HOST_TOKEN),
        "the token is not echoed"
    );

    // A Claude login is Claude Code's own sign-in into the credential's directory. With
    // neither `claude` nor `docker` on the PATH, the command explains how to sign in elsewhere
    // and registers the login only once its `.credentials.json` is there (ADR-0085).
    let empty_path = dir.join("empty-path");
    std::fs::create_dir_all(&empty_path).unwrap();
    let no_tools = empty_path.to_str().unwrap();
    let out = run(
        dir,
        &["credential", "add", "claude", "--label", "claude-main"],
        None,
        Some(no_tools),
    );
    assert!(!out.status.success(), "{}", output_text(&out));
    assert!(
        output_text(&out).contains("claude auth login"),
        "{}",
        output_text(&out)
    );
    assert!(
        output_text(&out).contains("is missing"),
        "{}",
        output_text(&out)
    );
    assert!(!dir.join("config/credentials/claude-main.json").exists());

    let login = dir.join("data/claude-logins/claude-main");
    std::fs::create_dir_all(&login).unwrap();
    let credentials = login.join(".credentials.json");
    std::fs::write(
        &credentials,
        format!(r#"{{"claudeAiOauth":{{"accessToken":"{CLAUDE_TOKEN}"}}}}"#),
    )
    .unwrap();
    std::fs::set_permissions(&credentials, std::fs::Permissions::from_mode(0o600)).unwrap();
    let out = run(
        dir,
        &["credential", "add", "claude", "--label", "claude-main"],
        None,
        Some(no_tools),
    );
    assert!(out.status.success(), "{}", output_text(&out));
    assert!(
        !output_text(&out).contains(CLAUDE_TOKEN),
        "the host reads nothing from the login"
    );
    let file = dir.join("config/credentials/claude-main.json");
    assert_eq!(mode(&file), 0o600);
    let stored: serde_json::Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
    assert_eq!(stored["kind"], "CLAUDE_LOGIN");
    assert_eq!(stored["poolSize"], 3);
    assert!(stored.get("secret").is_none(), "no secret of its own");

    let out = run(
        dir,
        &[
            "credential",
            "add",
            "openai-api-key",
            "--label",
            "openai",
            "--pool",
            "2",
        ],
        Some("sk-TEST-ONLY-openai-0123456789abcdef\n"),
        None,
    );
    assert!(out.status.success(), "{}", output_text(&out));
    let out = run(
        dir,
        &["credential", "add", "claude", "--label", "Bad Label"],
        Some("x\n"),
        None,
    );
    assert!(!out.status.success());

    let out = run(dir, &["credential", "list"], None, None);
    let listing = output_text(&out);
    assert!(
        listing.contains("claude-main")
            && listing.contains("CLAUDE_LOGIN")
            && listing.contains("openai")
    );
    assert!(!listing.contains(CLAUDE_TOKEN), "list shows metadata only");

    let out = run(dir, &["credential", "remove", "openai"], None, None);
    assert!(out.status.success());
    let out = run(dir, &["credential", "remove", "openai"], None, None);
    assert!(!out.status.success());
}

#[test]
fn codex_login_uses_a_dedicated_codex_home() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    // A fake `codex` that records its arguments and CODEX_HOME and writes auth.json.
    let bin = dir.join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    let fake = bin.join("codex");
    std::fs::write(
        &fake,
        "#!/bin/sh\necho \"$@\" > \"$CODEX_HOME/args.txt\"\n\
         printf '{\"OPENAI_API_KEY\":null,\"tokens\":{\"id_token\":\"id-TEST\",\"access_token\":\"access-TEST-ONLY\",\"refresh_token\":\"refresh-TEST-ONLY\",\"account_id\":\"a\"}}' > \"$CODEX_HOME/auth.json\"\n",
    )
    .unwrap();
    std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
    let path = format!("{}:/usr/bin:/bin", bin.display());

    let out = run(
        dir,
        &["credential", "add", "codex", "--label", "codex-main"],
        None,
        Some(&path),
    );
    assert!(out.status.success(), "{}", output_text(&out));
    let home = dir.join("data/codex-homes/codex-main");
    assert_eq!(mode(&home), 0o700);
    let args = std::fs::read_to_string(home.join("args.txt")).unwrap();
    assert!(args.starts_with("login"), "{args}");
    assert!(args.contains("cli_auth_credentials_store"));
    assert_eq!(mode(&home.join("auth.json")), 0o600);
    assert!(
        std::fs::read_to_string(home.join("config.toml"))
            .unwrap()
            .contains("\"file\"")
    );
    let stored: serde_json::Value = serde_json::from_slice(
        &std::fs::read(dir.join("config/credentials/codex-main.json")).unwrap(),
    )
    .unwrap();
    assert_eq!(stored["kind"], "CODEX_CHATGPT_AUTH");
    assert_eq!(
        stored["poolSize"], 3,
        "the default pool, as for every credential"
    );
    assert!(stored.get("secret").is_none());

    // Without `codex` on PATH the command explains how to provide auth.json and fails.
    let tmp2 = tempfile::tempdir().unwrap();
    let out = run(
        tmp2.path(),
        &["credential", "add", "codex", "--label", "codex-main"],
        None,
        Some("/usr/bin:/bin"),
    );
    assert!(!out.status.success());
    let message = output_text(&out);
    assert!(
        message.contains("not installed") && message.contains("auth.json"),
        "{message}"
    );
}

#[test]
fn doctor_reports_failures() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let out = run(
        dir,
        &[
            "login",
            "--server",
            "http://127.0.0.1:9",
            "--token",
            HOST_TOKEN,
        ],
        None,
        None,
    );
    assert!(out.status.success());
    let out = run(
        dir,
        &["credential", "add", "anthropic-api-key", "--label", "key"],
        Some("not-a-valid-key-format-000000\n"),
        None,
    );
    assert!(
        out.status.success(),
        "a format warning does not block storing the key"
    );
    assert!(output_text(&out).contains("does not start with `sk-ant-api`"));
    let out = run(dir, &["doctor"], None, None);
    let report = output_text(&out);
    assert!(!out.status.success(), "{report}");
    assert!(report.contains("[ ok ] git"), "{report}");
    assert!(report.contains("[ ok ] mirrors dir"), "{report}");
    assert!(report.contains("[FAIL] credential key"), "{report}");
    assert!(report.contains("[FAIL] server"), "{report}");
    assert!(
        report.contains("[info] mirrors: 0 (0 B in total"),
        "{report}"
    );
    assert!(!report.contains(HOST_TOKEN));
    // A mirrors directory that others can read is flagged.
    let mirrors = dir.join("data/mirrors");
    std::fs::create_dir_all(&mirrors).unwrap();
    std::fs::set_permissions(&mirrors, std::fs::Permissions::from_mode(0o755)).unwrap();
    let report = output_text(&run(dir, &["doctor"], None, None));
    assert!(report.contains("[warn] mirrors dir"), "{report}");
    assert!(report.contains("mode 755"), "{report}");
}

/// `doctor` reads the server and the token as `run` does: `--server` with `--token-file`, or
/// `TINFIRM_RUNNER_SERVER` and `TINFIRM_RUNNER_TOKEN_FILE`, as in the Helm chart's runner pod,
/// which has no config.json. While a `run` holds `run.lock` (as in that pod), it opens no
/// second connection and only warns.
#[test]
fn doctor_takes_the_server_and_token_file_that_run_takes() {
    // TEST-ONLY value, of the form a token file must hold (`tfr_` + 43 base64url characters).
    const TOKEN: &str = "tfr_TESTONLYdoctortoken0123456789abcdefghijklmn";
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let token_file = dir.join("token");
    std::fs::write(&token_file, format!("{TOKEN}\n")).unwrap();
    let token_path = token_file.to_str().unwrap();
    let env = [
        ("TINFIRM_RUNNER_SERVER", "http://127.0.0.1:9"),
        ("TINFIRM_RUNNER_TOKEN_FILE", token_path),
    ];
    let doctor = |args: &[&str], env: &[(&str, &str)]| {
        let mut all = vec!["doctor"];
        all.extend_from_slice(args);
        run_with_env(dir, &all, env)
    };

    // Without them and without `login`, nothing to check the server with.
    let report = output_text(&doctor(&[], &[]));
    assert!(report.contains("[FAIL] server: not logged in"), "{report}");

    // With the variables, or the options, the server is asked with that token.
    for (args, env) in [
        (vec![], &env[..]),
        (
            vec!["--server", "http://127.0.0.1:9", "--token-file", token_path],
            &[][..],
        ),
    ] {
        let report = output_text(&doctor(&args, env));
        assert!(!report.contains("not logged in"), "{report}");
        assert!(
            report.contains("[FAIL] server: ws://127.0.0.1:9/"),
            "{report}"
        );
        assert!(!report.contains(TOKEN), "{report}");
    }

    // A file that holds no token, and one option without the other, are refused as by `run`.
    let not_a_token = dir.join("not-a-token");
    std::fs::write(&not_a_token, "hello").unwrap();
    let report = output_text(&doctor(
        &[],
        &[
            ("TINFIRM_RUNNER_SERVER", "http://127.0.0.1:9"),
            ("TINFIRM_RUNNER_TOKEN_FILE", not_a_token.to_str().unwrap()),
        ],
    ));
    assert!(
        report.contains("[FAIL] server:") && report.contains("does not hold a runner host token"),
        "{report}"
    );
    let out = doctor(&["--server", "http://127.0.0.1:9"], &[]);
    assert!(!out.status.success());
    assert!(
        output_text(&out).contains("--token-file"),
        "{}",
        output_text(&out)
    );

    // A `run` of this config directory holds run.lock: no second connection, a warning.
    let config = dir.join("config");
    std::fs::create_dir_all(&config).unwrap();
    let lock = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(config.join("run.lock"))
        .unwrap();
    lock.try_lock().unwrap();
    let report = output_text(&doctor(&[], &env));
    assert!(
        report.contains("[warn] server: a `run` process is active"),
        "{report}"
    );
    assert!(!report.contains("[FAIL] server"), "{report}");
}

#[test]
fn run_without_login_fails_clearly() {
    let tmp = tempfile::tempdir().unwrap();
    let out = run(tmp.path(), &["run"], None, None);
    assert!(!out.status.success());
    assert!(output_text(&out).contains("not logged in"));
    // An ordinary failure: status 1, after which a service manager starts `run` again. Only
    // a rejected token and a host that another process took have statuses of their own
    // (`exit`).
    assert_eq!(out.status.code(), Some(1));
    assert!(
        !output_text(&out).contains("exiting with status"),
        "{}",
        output_text(&out)
    );
}

/// `run` as a real process, logged in to `server_url`, on a host that needs no Docker: the VM
/// executor with the fake driver. `--allow-unconfined-reader` is for a machine whose kernel
/// has no Landlock (a container build); where it has, the reader is confined as ever.
fn spawn_run_logged_in_to(dir: &Path, server_url: &str) -> tokio::process::Child {
    let out = run(
        dir,
        &["login", "--server", server_url],
        Some(&format!("{HOST_TOKEN}\n")),
        None,
    );
    assert!(out.status.success(), "{}", output_text(&out));
    let driver = format!("node {}", common::fake_vm_driver_script().display());
    let agent =
        serde_json::to_string(&["node", &common::fake_agent_script().to_string_lossy()]).unwrap();
    let log = dir.join("driver.log");
    let mut cmd = Command::new(BIN);
    cmd.args([
        "run",
        "--executor",
        "vm",
        "--vm-driver",
        driver.as_str(),
        "--vm-template",
        "sandbox-test",
        "--isolation-level",
        "machine",
        "--allow-unconfined-reader",
    ]);
    host_env(
        &mut cmd,
        dir,
        &[
            ("FAKE_VM_BRIDGE", BIN),
            ("FAKE_VM_AGENT", agent.as_str()),
            ("FAKE_VM_LOG", &log.to_string_lossy()),
        ],
    )
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());
    tokio::process::Command::from(cmd)
        .kill_on_drop(true)
        .spawn()
        .unwrap()
}

/// Waits for `run` to end and returns its exit status and what it printed.
async fn ended(child: tokio::process::Child) -> (Option<i32>, String) {
    let out = tokio::time::timeout(std::time::Duration::from_secs(60), child.wait_with_output())
        .await
        .expect("`run` exits")
        .unwrap();
    assert!(!output_text(&out).contains(HOST_TOKEN));
    (out.status.code(), output_text(&out))
}

/// The real binary: the exit status of `run` is what a service manager reads. A rejected
/// token and a host that another process took have statuses of their own, which the Ansible
/// role's unit lists in `RestartPreventExitStatus=` (`deploy/ansible/tests/check-rendered.py`
/// holds the two together); a drain exits 0 and any other failure 1, and after those the unit
/// starts `run` again. What the host does with its runs at each of these closes is in
/// `local_runs`.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn run_exits_with_a_status_of_its_own_after_a_rejected_token_and_a_replaced_host() {
    common::with_timeout(240, async {
        // A token the server does not know, or one it revoked: closed with 4401 right after
        // the upgrade, before any frame.
        let mut server = common::FakeServer::start().await;
        let tmp = tempfile::tempdir().unwrap();
        let child = spawn_run_logged_in_to(tmp.path(), &server.url);
        server
            .accept()
            .await
            .close_with(4401, "Invalid or revoked runner host token");
        let (status, printed) = ended(child).await;
        assert_eq!(status, Some(77), "{printed}");
        assert!(
            printed.contains(
                "error: the server rejected the runner host token (close 4401: Invalid or \
                 revoked runner host token); register the host again and run `login`"
            ) && printed
                .contains("exiting with status 77: the next start would send the same token")
                && printed.contains("RestartPreventExitStatus=75 77"),
            "{printed}"
        );
        // No second connection: the host does not try the same token again by itself.
        let again = tokio::time::timeout(std::time::Duration::from_secs(2), server.accept()).await;
        assert!(again.is_err(), "the host must not reconnect after 4401");

        // Another process connected with this host's token: the server closes the older
        // connection with 4409.
        let mut server = common::FakeServer::start().await;
        let tmp = tempfile::tempdir().unwrap();
        let child = spawn_run_logged_in_to(tmp.path(), &server.url);
        let mut conn = server.accept().await;
        conn.handshake(5).await;
        conn.close_with(4409, "Replaced by a newer connection of this host");
        let (status, printed) = ended(child).await;
        assert_eq!(status, Some(75), "{printed}");
        assert!(
            printed.contains("close 4409")
                && printed.contains(
                    "exiting with status 75: another process serves this runner host with the \
                     same token"
                ),
            "{printed}"
        );

        // A drain: SIGHUP, and with no run to wait for the host exits 0 at once.
        let mut server = common::FakeServer::start().await;
        let tmp = tempfile::tempdir().unwrap();
        let child = spawn_run_logged_in_to(tmp.path(), &server.url);
        let mut conn = server.accept().await;
        conn.handshake(5).await;
        let hup = Command::new("kill")
            .args(["-HUP", &child.id().unwrap().to_string()])
            .status()
            .unwrap();
        assert!(hup.success());
        let (status, printed) = ended(child).await;
        assert_eq!(status, Some(0), "{printed}");
        assert!(!printed.contains("exiting with status"), "{printed}");
    })
    .await;
}

#[test]
fn mirrors_list_and_prune() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let out = run(dir, &["mirrors", "list"], None, None);
    assert!(out.status.success(), "{}", output_text(&out));
    assert!(
        output_text(&out).contains("No mirrors in"),
        "{}",
        output_text(&out)
    );

    // Two mirrors, as runs leave them: one last used 45 days ago, one just now.
    let idle = common::TestRepo::new();
    let fresh = common::TestRepo::new();
    let mirrors = Mirrors::new(dir.join("data/mirrors"));
    tokio::runtime::Runtime::new().unwrap().block_on(async {
        drop(mirrors.update(&idle.url, None).await.unwrap());
        drop(mirrors.update(&fresh.url, None).await.unwrap());
    });
    let idle_path = mirrors.path_for(&idle.url, None);
    let mut state = mirror::read_state(&idle_path).unwrap();
    let long_ago = Utc::now() - TimeDelta::days(45);
    state.last_used_at = Some(long_ago);
    mirror::write_state(&idle_path, &state).unwrap();
    let (idle_key, fresh_key) = (mirror_key(&idle.url, None), mirror_key(&fresh.url, None));

    let out = run(dir, &["mirrors", "list"], None, None);
    let listing = output_text(&out);
    assert!(out.status.success(), "{listing}");
    assert!(listing.contains("LAST USED"), "{listing}");
    let line = listing
        .lines()
        .find(|l| l.starts_with(&idle_key))
        .unwrap_or_else(|| panic!("{listing}"));
    assert!(line.contains(&idle.url), "{line}");
    assert!(
        line.contains(&long_ago.format("%Y-%m-%d %H:%M UTC").to_string()),
        "{line}"
    );
    assert!(line.contains("never"), "no gc yet: {line}");
    assert!(line.contains("KiB") || line.contains(" B "), "{line}");
    assert!(listing.contains(&fresh_key), "{listing}");
    assert!(listing.contains("2 mirror(s)"), "{listing}");

    let out = run(dir, &["mirrors", "prune", "--dry-run"], None, None);
    let report = output_text(&out);
    assert!(out.status.success(), "{report}");
    let line = report
        .lines()
        .find(|l| l.starts_with("would delete"))
        .unwrap_or_else(|| panic!("{report}"));
    assert!(
        line.contains(&idle_key) && line.contains("not used for 45 days"),
        "{line}"
    );
    assert!(!report.contains(&fresh_key), "{report}");
    assert!(
        report.contains("Dry run: would delete 1 mirror(s)"),
        "{report}"
    );
    assert!(idle_path.exists(), "a dry run deletes nothing");

    // A longer idle limit keeps it.
    let out = run(
        dir,
        &["mirrors", "prune", "--older-than-days", "60"],
        None,
        None,
    );
    assert!(out.status.success(), "{}", output_text(&out));
    assert!(
        output_text(&out).contains("Deleted 0 mirror(s)"),
        "{}",
        output_text(&out)
    );
    assert!(idle_path.exists());

    // While `run` holds run.lock, pruning is refused (a dry run still works).
    std::fs::create_dir_all(dir.join("config")).unwrap();
    let lock = std::fs::File::create(dir.join("config/run.lock")).unwrap();
    lock.try_lock().unwrap();
    let out = run(dir, &["mirrors", "prune"], None, None);
    assert!(!out.status.success(), "{}", output_text(&out));
    assert!(
        output_text(&out).contains("`tinfirm-runner-host run` process is active"),
        "{}",
        output_text(&out)
    );
    assert!(idle_path.exists());
    let out = run(dir, &["mirrors", "prune", "--dry-run"], None, None);
    assert!(out.status.success(), "{}", output_text(&out));
    drop(lock);

    let out = run(dir, &["mirrors", "prune"], None, None);
    let report = output_text(&out);
    assert!(out.status.success(), "{report}");
    let line = report
        .lines()
        .find(|l| l.starts_with("deleted"))
        .unwrap_or_else(|| panic!("{report}"));
    assert!(line.contains(&idle_key), "{line}");
    assert!(report.contains("Deleted 1 mirror(s)"), "{report}");
    assert!(report.contains("1 mirror(s),"), "{report}");
    assert!(!idle_path.exists());
    assert!(mirrors.path_for(&fresh.url, None).exists());
    let listing = output_text(&run(dir, &["mirrors", "list"], None, None));
    assert!(
        !listing.contains(&idle_key) && listing.contains("1 mirror(s)"),
        "{listing}"
    );
}

#[test]
fn run_takes_up_to_16_concurrent_runs_with_docker_and_1000_with_a_vm_per_run() {
    let tmp = tempfile::tempdir().unwrap();
    for bad in ["0", "1001"] {
        let out = run(
            tmp.path(),
            &["run", "--max-concurrent-runs", bad],
            None,
            None,
        );
        assert!(!out.status.success());
        assert!(
            output_text(&out).contains("1..=1000"),
            "{}",
            output_text(&out)
        );
    }
    // Above 16 only with a VM per run (D12): the machine runs every sandbox with Docker.
    let out = run(
        tmp.path(),
        &["run", "--max-concurrent-runs", "17"],
        None,
        None,
    );
    assert!(!out.status.success());
    assert!(
        output_text(&out).contains("at most 16 with Docker"),
        "{}",
        output_text(&out)
    );
    // 16 passes the check; this `run` then stops because it is not logged in.
    let out = run(
        tmp.path(),
        &["run", "--max-concurrent-runs", "16"],
        None,
        None,
    );
    assert!(!out.status.success());
    assert!(
        output_text(&out).contains("not logged in"),
        "{}",
        output_text(&out)
    );
}

#[test]
fn run_takes_protocol_version_1_or_2() {
    let tmp = tempfile::tempdir().unwrap();
    for bad in ["0", "3", "two"] {
        let out = run(tmp.path(), &["run", "--protocol-version", bad], None, None);
        assert!(!out.status.success());
        assert!(
            output_text(&out).contains("1..=2") || output_text(&out).contains("invalid value"),
            "{}",
            output_text(&out)
        );
    }
    // 2 passes the check; this `run` then stops because it is not logged in.
    let out = run(tmp.path(), &["run", "--protocol-version", "2"], None, None);
    assert!(!out.status.success());
    assert!(
        output_text(&out).contains("not logged in"),
        "{}",
        output_text(&out)
    );
    // The environment variable works the same way.
    let out = run_with_env(
        tmp.path(),
        &["run"],
        &[("TINFIRM_RUNNER_PROTOCOL_VERSION", "3")],
    );
    assert!(!out.status.success());
    assert!(output_text(&out).contains("1..=2"), "{}", output_text(&out));
}

/// Like [`run`], with extra environment variables.
fn run_with_env(dir: &Path, args: &[&str], env: &[(&str, &str)]) -> Output {
    let mut cmd = Command::new(BIN);
    cmd.args(args);
    host_env(&mut cmd, dir, env).output().unwrap()
}

/// The environment of [`run_with_env`]: private directories, none of the options a developer's
/// shell may set, and `env`.
fn host_env<'a>(cmd: &'a mut Command, dir: &Path, env: &[(&str, &str)]) -> &'a mut Command {
    cmd.env("TINFIRM_RUNNER_CONFIG_DIR", dir.join("config"))
        .env("TINFIRM_RUNNER_DATA_DIR", dir.join("data"))
        .env("TINFIRM_RUNNER_LOG", "warn")
        .env_remove("TINFIRM_RUNNER_SANDBOX_RUNTIME")
        .env_remove("TINFIRM_RUNNER_SANDBOX_DOCKER")
        .env_remove("TINFIRM_RUNNER_SANDBOX_ENV")
        .env_remove("TINFIRM_RUNNER_PROTOCOL_VERSION")
        .env_remove("TINFIRM_RUNNER_SERVER")
        .env_remove("TINFIRM_RUNNER_TOKEN_FILE")
        .env_remove("TINFIRM_RUNNER_MODEL_PROXY")
        .env_remove("TINFIRM_RUNNER_MODEL_PROXY_LOCAL_GATEWAY")
        .env_remove("TINFIRM_RUNNER_EXECUTOR")
        .env_remove("TINFIRM_RUNNER_VM_DRIVER")
        .env_remove("TINFIRM_RUNNER_VM_TEMPLATE")
        .env_remove("TINFIRM_RUNNER_VM_PROBE")
        .env_remove("TINFIRM_RUNNER_ISOLATION_LEVEL")
        .env_remove("TINFIRM_RUNNER_ISOLATION_HARDENED")
        .env_remove("TINFIRM_NODE_DRIVER_CONFIG")
        .env_remove("TINFIRM_RUNNER_SANDBOX_BRIDGE")
        .env_remove("TINFIRM_RUNNER_ALLOW_UNCONFINED_READER")
        .env_remove("TINFIRM_RUNNER_EGRESS_PROXY")
        .env_remove("TINFIRM_RUNNER_OPEN_NETWORK")
        .env_remove("TINFIRM_RUNNER_EGRESS_ALLOW")
        .env_remove("TINFIRM_RUNNER_EGRESS_ALLOW_PUBLIC")
        .env_remove("TINFIRM_RUNNER_EGRESS_ALLOW_PRIVATE")
        .env_remove("TINFIRM_RUNNER_SANDBOX_NETWORK")
        .envs(env.iter().copied())
        .stdin(Stdio::null())
}

#[test]
fn the_model_proxy_is_always_on_and_its_old_option_does_nothing() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    const IGNORED: &str = "--model-proxy (TINFIRM_RUNNER_MODEL_PROXY) has no effect";
    // The opt-in of 0.1.0, in any form a service file may have, also one that asks for "off":
    // accepted, with a warning that the proxy is always on. This `run` then stops because it is
    // not logged in.
    for (args, env) in [
        (&["run", "--model-proxy"][..], &[][..]),
        (&["run", "--model-proxy=false"][..], &[][..]),
        (&["run"][..], &[("TINFIRM_RUNNER_MODEL_PROXY", "1")][..]),
        (&["run"][..], &[("TINFIRM_RUNNER_MODEL_PROXY", "0")][..]),
        (
            &["run", "--model-proxy", "--max-concurrent-runs", "3"][..],
            &[][..],
        ),
    ] {
        let out = run_with_env(dir, args, env);
        assert!(!out.status.success(), "{args:?} {env:?}");
        let message = output_text(&out);
        assert!(
            message.contains("not logged in"),
            "{args:?} {env:?}: {message}"
        );
        assert!(
            message.contains(IGNORED) && message.contains("always on"),
            "{args:?} {env:?}: {message}"
        );
    }
    // Without it, no warning.
    let out = run_with_env(dir, &["run"], &[]);
    assert!(
        output_text(&out).contains("not logged in"),
        "{}",
        output_text(&out)
    );
    assert!(
        !output_text(&out).contains(IGNORED),
        "{}",
        output_text(&out)
    );
    // --egress-allow-private widens the model proxy's addresses, so it needs no other option.
    let out = run_with_env(dir, &["run", "--egress-allow-private"], &[]);
    assert!(
        output_text(&out).contains("not logged in"),
        "{}",
        output_text(&out)
    );
    // --help says so.
    let out = run_with_env(dir, &["run", "--help"], &[]);
    assert!(out.status.success(), "{}", output_text(&out));
    let help = output_text(&out)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    assert!(
        help.contains(
            "Deprecated, no effect: the model proxy is always on, and nothing turns it off"
        ),
        "{help}"
    );
}

#[test]
fn the_egress_proxy_is_the_default_and_open_network_turns_it_off() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    const NO_EFFECT: &str = "--egress-proxy (TINFIRM_RUNNER_EGRESS_PROXY) has no effect";
    const OFF: &str =
        "TINFIRM_RUNNER_EGRESS_PROXY=0 (or --egress-proxy=false) turns the egress proxy off";
    let info = ("TINFIRM_RUNNER_LOG", "info");
    // The old opt-in, as service files have it: accepted, with a line that it does nothing.
    // Each `run` here stops because it is not logged in, after its options were taken.
    for (args, env) in [
        (&["run", "--egress-proxy"][..], &[info][..]),
        (
            &["run"][..],
            &[info, ("TINFIRM_RUNNER_EGRESS_PROXY", "1")][..],
        ),
        (
            &[
                "run",
                "--egress-proxy",
                "--egress-allow",
                "registry.npmjs.org",
            ][..],
            &[info][..],
        ),
    ] {
        let message = output_text(&run_with_env(dir, args, env));
        assert!(message.contains("not logged in"), "{args:?}: {message}");
        assert!(message.contains(NO_EFFECT), "{args:?}: {message}");
        assert!(!message.contains(OFF), "{args:?}: {message}");
    }
    // An explicit 0 of the old variable is an open network, warned; --open-network says it.
    let message = output_text(&run_with_env(
        dir,
        &["run"],
        &[("TINFIRM_RUNNER_EGRESS_PROXY", "0")],
    ));
    assert!(
        message.contains("not logged in") && message.contains(OFF),
        "{message}"
    );
    for (args, env) in [
        (&["run", "--open-network"][..], &[][..]),
        (&["run"][..], &[("TINFIRM_RUNNER_OPEN_NETWORK", "1")][..]),
        (&["run", "--egress-allow-public"][..], &[][..]),
        (
            &["run", "--egress-allow", "registry.npmjs.org"][..],
            &[][..],
        ),
        (
            &["run", "--open-network", "--egress-allow-private"][..],
            &[][..],
        ),
    ] {
        let message = output_text(&run_with_env(dir, args, env));
        assert!(message.contains("not logged in"), "{args:?}: {message}");
        assert!(
            !message.contains(NO_EFFECT) && !message.contains(OFF),
            "{args:?}: {message}"
        );
    }
    // What needs the proxy is refused without it, and so is a contradiction: before the login.
    for (args, env, refusal) in [
        (
            &[
                "run",
                "--open-network",
                "--egress-allow",
                "registry.npmjs.org",
            ][..],
            &[][..],
            "need the egress proxy, which --open-network turns off",
        ),
        (
            &["run", "--open-network", "--egress-allow-public"][..],
            &[][..],
            "need the egress proxy, which --open-network turns off",
        ),
        (
            &["run", "--egress-allow-public"][..],
            &[("TINFIRM_RUNNER_EGRESS_PROXY", "false")][..],
            "need the egress proxy, which --open-network turns off",
        ),
        (
            &["run", "--open-network", "--egress-proxy"][..],
            &[][..],
            "ask for opposite things",
        ),
        (
            &["run", "--sandbox-env", "HTTPS_PROXY=http://proxy.corp:3128"][..],
            &[][..],
            "needs --open-network",
        ),
    ] {
        let out = run_with_env(dir, args, env);
        let message = output_text(&out);
        assert!(!out.status.success(), "{args:?}");
        assert!(message.contains(refusal), "{args:?}: {message}");
        assert!(!message.contains("not logged in"), "{args:?}: {message}");
    }
    // An operator's own proxy is for an open network.
    let message = output_text(&run_with_env(
        dir,
        &[
            "run",
            "--open-network",
            "--sandbox-env",
            "HTTPS_PROXY=http://proxy.corp:3128",
        ],
        &[],
    ));
    assert!(message.contains("not logged in"), "{message}");
    // --help says so.
    let out = run_with_env(dir, &["run", "--help"], &[]);
    assert!(out.status.success(), "{}", output_text(&out));
    let help = output_text(&out)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    for wanted in [
        "--open-network",
        "--egress-allow-public",
        "Deprecated, no effect: the sandboxes reach the network only through the egress proxy",
    ] {
        assert!(help.contains(wanted), "{wanted}: {help}");
    }
}

#[test]
fn the_model_proxys_local_gateway_is_checked_at_start() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    // An https origin passes the check, without the old --model-proxy too; this `run` then stops
    // because it is not logged in.
    for (args, env) in [
        (
            &[
                "run",
                "--model-proxy-local-gateway",
                "https://litellm.example.test:4000",
            ][..],
            &[][..],
        ),
        (
            &[
                "run",
                "--model-proxy",
                "--model-proxy-local-gateway",
                "https://litellm.example.test:4000",
            ][..],
            &[][..],
        ),
        (
            &["run"][..],
            &[(
                "TINFIRM_RUNNER_MODEL_PROXY_LOCAL_GATEWAY",
                "https://localhost:4000/",
            )][..],
        ),
    ] {
        let out = run_with_env(dir, args, env);
        assert!(!out.status.success());
        assert!(
            output_text(&out).contains("not logged in"),
            "{}",
            output_text(&out)
        );
    }
    // Refused at once, before the login is read, without repeating the value.
    for (value, why) in [
        ("http://localhost:4000", "only over https"),
        ("https://localhost:4000/v1", "without a path"),
        (
            "https://ci:hunter2@localhost:4000",
            "no user name or password",
        ),
        ("localhost:4000", "only over https"),
        ("not an origin", "expected the gateway's https origin"),
    ] {
        let out = run_with_env(dir, &["run", "--model-proxy-local-gateway", value], &[]);
        assert!(!out.status.success(), "{value}");
        let message = output_text(&out);
        assert!(
            message.contains("--model-proxy-local-gateway: ") && message.contains(why),
            "{value}: {message}"
        );
        assert!(!message.contains("not logged in"), "{message}");
        assert!(
            !message.contains("hunter2") && !message.contains("localhost"),
            "{message}"
        );
    }
}

#[test]
fn docker_in_the_sandbox_is_refused_without_a_kata_runtime() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    for (args, env) in [
        (&["run", "--sandbox-docker"][..], &[][..]),
        (
            &["run", "--sandbox-docker", "--sandbox-runtime", "runc"][..],
            &[][..],
        ),
        (&["run"][..], &[("TINFIRM_RUNNER_SANDBOX_DOCKER", "1")][..]),
        (
            &["run"][..],
            &[
                ("TINFIRM_RUNNER_SANDBOX_DOCKER", "true"),
                ("TINFIRM_RUNNER_SANDBOX_RUNTIME", "runsc"),
            ][..],
        ),
    ] {
        let out = run_with_env(dir, args, env);
        assert!(!out.status.success(), "{args:?} {env:?}");
        let message = output_text(&out);
        // Refused at once, before the login is even read.
        assert!(
            message.contains("--sandbox-docker needs a Kata"),
            "{message}"
        );
        assert!(!message.contains("not logged in"), "{message}");
    }
    // Allowed combinations pass the check; this `run` then stops because it is not logged in.
    for (args, env) in [
        (
            &["run", "--sandbox-docker", "--sandbox-runtime", "kata"][..],
            &[][..],
        ),
        (
            &["run"][..],
            &[
                ("TINFIRM_RUNNER_SANDBOX_DOCKER", "1"),
                ("TINFIRM_RUNNER_SANDBOX_RUNTIME", "kata-clh"),
            ][..],
        ),
        (
            &["run"][..],
            &[("TINFIRM_RUNNER_SANDBOX_DOCKER", "false")][..],
        ),
        (&["run", "--sandbox-runtime", "runsc"][..], &[][..]),
    ] {
        let out = run_with_env(dir, args, env);
        assert!(!out.status.success());
        assert!(
            output_text(&out).contains("not logged in"),
            "{}",
            output_text(&out)
        );
    }
}

#[test]
fn sandbox_env_is_checked() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    // A proxy of the operator's own is for an open network: the egress proxy sets them.
    let out = run_with_env(
        dir,
        &[
            "run",
            "--open-network",
            "--sandbox-env",
            "TINFIRM_SANDBOX_NPM_REGISTRY=https://nexus.example/repository/npm/",
            "--sandbox-env",
            "HTTPS_PROXY=http://proxy.example:3128",
        ],
        &[],
    );
    assert!(
        output_text(&out).contains("not logged in"),
        "{}",
        output_text(&out)
    );
    // One entry per line in the environment variable; empty lines are skipped.
    let out = run_with_env(
        dir,
        &["run"],
        &[
            (
                "TINFIRM_RUNNER_SANDBOX_ENV",
                "TINFIRM_SANDBOX_PIP_INDEX=https://nexus.example/pypi/simple\nNO_PROXY=.internal\n",
            ),
            ("TINFIRM_RUNNER_OPEN_NETWORK", "1"),
        ],
    );
    assert!(
        output_text(&out).contains("not logged in"),
        "{}",
        output_text(&out)
    );

    for (entry, why) in [
        ("NPM_TOKEN=npm_secret_value", "looks like a credential"),
        (
            "TINFIRM_SANDBOX_MAVEN_MIRROR=https://ci:hunter2@nexus.example/maven",
            "user name or password",
        ),
        ("TINFIRM_SANDBOX_DOCKER=1", "set by the runner host"),
        ("no-equals-sign", "expected KEY=VALUE"),
    ] {
        let out = run_with_env(dir, &["run", "--sandbox-env", entry], &[]);
        assert!(!out.status.success(), "{entry}");
        let message = output_text(&out);
        assert!(message.contains(why), "{entry}: {message}");
        assert!(
            !message.contains("hunter2") && !message.contains("npm_secret_value"),
            "{message}"
        );
    }
    let out = run_with_env(
        dir,
        &[
            "run",
            "--sandbox-env",
            "NO_PROXY=a",
            "--sandbox-env",
            "NO_PROXY=b",
        ],
        &[],
    );
    assert!(
        output_text(&out).contains("sets NO_PROXY more than once"),
        "{}",
        output_text(&out)
    );
}

#[test]
fn images_build_checks_its_build_args_before_docker() {
    let tmp = tempfile::tempdir().unwrap();
    // DOCKER_HOST points nowhere: the arguments are checked first.
    let env = [("DOCKER_HOST", "unix:///nonexistent/docker.sock")];
    let out = run_with_env(
        tmp.path(),
        &[
            "images",
            "build",
            "--build-arg",
            "NPM_REGISTERY=https://n.example/",
        ],
        &env,
    );
    assert!(!out.status.success());
    let message = output_text(&out);
    assert!(
        message.contains("no build argument NPM_REGISTERY"),
        "{message}"
    );
    assert!(message.contains("NPM_REGISTRY"), "{message}");
    let out = run_with_env(
        tmp.path(),
        &["images", "build", "--build-arg", "NPM_REGISTRY"],
        &env,
    );
    assert!(!out.status.success());
    assert!(
        output_text(&out).contains("expected KEY=VALUE"),
        "{}",
        output_text(&out)
    );
    let out = run_with_env(
        tmp.path(),
        &[
            "images",
            "build",
            "--build-arg",
            "NPM_REGISTRY=https://ci:hunter2@nexus.example/npm/",
        ],
        &env,
    );
    assert!(!out.status.success());
    let message = output_text(&out);
    assert!(message.contains("user name or password"), "{message}");
    assert!(!message.contains("hunter2"), "{message}");
    // Valid arguments get as far as Docker.
    let out = run_with_env(
        tmp.path(),
        &[
            "images",
            "build",
            "--build-arg",
            "NPM_REGISTRY=https://nexus.example/repository/npm/",
            "--build-arg",
            "APT_MIRROR=http://nexus.example/repository",
        ],
        &env,
    );
    assert!(!out.status.success());
    assert!(
        !output_text(&out).contains("build argument"),
        "{}",
        output_text(&out)
    );
}

#[test]
fn credential_pools_are_between_1_and_16() {
    let tmp = tempfile::tempdir().unwrap();
    for bad in ["0", "17"] {
        let out = run(
            tmp.path(),
            &[
                "credential",
                "add",
                "claude",
                "--label",
                "claude-main",
                "--pool",
                bad,
            ],
            Some(&format!("{CLAUDE_TOKEN}\n")),
            None,
        );
        assert!(!out.status.success());
        assert!(
            output_text(&out).contains("--pool must be between 1 and 16"),
            "{}",
            output_text(&out)
        );
    }
    assert!(
        !tmp.path()
            .join("config/credentials/claude-main.json")
            .exists()
    );
}

#[test]
fn drain_without_a_run_has_nothing_to_drain() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    for args in [&["drain"][..], &["drain", "--no-wait"][..]] {
        let out = run(dir, args, None, None);
        assert!(out.status.success(), "{}", output_text(&out));
        assert!(
            output_text(&out).contains("Nothing to drain"),
            "{}",
            output_text(&out)
        );
    }
    // The run.lock of a `run` that has ended: nobody holds it, so no PID is read and no
    // signal is sent (this number is above every PID limit anyway).
    std::fs::create_dir_all(dir.join("config")).unwrap();
    std::fs::write(dir.join("config/run.lock"), "999999999\n").unwrap();
    let out = run(dir, &["drain"], None, None);
    assert!(out.status.success(), "{}", output_text(&out));
    assert!(
        output_text(&out).contains("Nothing to drain"),
        "{}",
        output_text(&out)
    );
    // Held, but without a PID (as by `mirrors prune`): nothing is signalled.
    let lock = std::fs::File::create(dir.join("config/run.lock")).unwrap();
    lock.try_lock().unwrap();
    let out = run(dir, &["drain"], None, None);
    assert!(!out.status.success(), "{}", output_text(&out));
    assert!(
        output_text(&out).contains("holds no PID"),
        "{}",
        output_text(&out)
    );
    drop(lock);
}

#[test]
fn bridge_is_hidden_and_needs_its_settings() {
    let tmp = tempfile::tempdir().unwrap();
    let help = run(tmp.path(), &["--help"], None, None);
    assert!(help.status.success());
    assert!(
        !output_text(&help).contains("bridge"),
        "{}",
        output_text(&help)
    );
    // Outside a sandbox there are no TINFIRM_BRIDGE_* settings: the bridge says which.
    let out = Command::new(BIN)
        .arg("bridge")
        .env_remove("TINFIRM_BRIDGE_ADDR")
        .env_remove("TINFIRM_BRIDGE_RUN")
        .env_remove("TINFIRM_BRIDGE_TICKET")
        .env_remove("TINFIRM_BRIDGE_PIN")
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(70));
    assert!(
        output_text(&out).contains("TINFIRM_BRIDGE_ADDR is not set"),
        "{}",
        output_text(&out)
    );
    // A pin that is not one is refused before anything connects.
    let out = Command::new(BIN)
        .arg("bridge")
        .env("TINFIRM_BRIDGE_ADDR", "127.0.0.1:9")
        .env("TINFIRM_BRIDGE_RUN", "r")
        .env("TINFIRM_BRIDGE_TICKET", "t")
        .env("TINFIRM_BRIDGE_PIN", "not-a-pin")
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(70));
    assert!(
        output_text(&out).contains("TINFIRM_BRIDGE_PIN"),
        "{}",
        output_text(&out)
    );
}

#[test]
fn the_vm_executor_needs_its_driver_and_template_and_no_docker_runtime() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    for (args, env, expected) in [
        (
            &["run", "--executor", "vm", "--vm-template", "sandbox-4c8g"][..],
            &[][..],
            "--executor vm needs --vm-driver",
        ),
        (
            &["run", "--executor", "vm", "--vm-driver", "digitalocean"][..],
            &[][..],
            "--executor vm needs --vm-template",
        ),
        (
            &["run"][..],
            &[
                ("TINFIRM_RUNNER_EXECUTOR", "vm"),
                ("TINFIRM_RUNNER_VM_DRIVER", "digitalocean"),
                ("TINFIRM_RUNNER_VM_TEMPLATE", "sandbox-4c8g"),
                ("TINFIRM_RUNNER_VM_PROBE", "udp:10.0.0.1:53"),
            ][..],
            "--vm-probe",
        ),
        (
            &[
                "run",
                "--executor",
                "vm",
                "--vm-driver",
                "digitalocean",
                "--vm-template",
                "sandbox-4c8g",
                "--sandbox-runtime",
                "kata",
            ][..],
            &[][..],
            "with --executor vm every sandbox is a VM of its own",
        ),
    ] {
        let out = run_with_env(dir, args, env);
        assert!(!out.status.success(), "{args:?} {env:?}");
        let message = output_text(&out);
        assert!(message.contains(expected), "{message}");
        // Refused at once, before the login is even read.
        assert!(!message.contains("not logged in"), "{message}");
    }
    // The agent's own Docker needs no Kata in a VM of its own: this `run` passes the checks,
    // then stops because it is not logged in.
    let out = run_with_env(
        dir,
        &[
            "run",
            "--executor",
            "vm",
            "--vm-driver",
            "digitalocean",
            "--vm-template",
            "sandbox-4c8g",
            "--sandbox-docker",
            "--vm-probe",
            "tcp:10.0.0.5:5432",
        ],
        &[],
    );
    assert!(!out.status.success());
    assert!(
        output_text(&out).contains("not logged in"),
        "{}",
        output_text(&out)
    );
}

#[test]
fn vm_boot_refuses_user_data_that_is_not_tinfirms() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let data = dir.join("user-data");
    for (user_data, expected) in [
        ("#cloud-config\nruncmd: [id]\n", "not Tinfirm's"),
        (
            r#"{"tinfirm":1,"image":"tinfirm-runner-claude:local","env":{"CLAUDE_CODE_OAUTH_TOKEN":"x"}}"#,
            "not the bridge's nor the sandbox's",
        ),
    ] {
        std::fs::write(&data, user_data).unwrap();
        let out = run(
            dir,
            &["vm-boot", "--user-data", data.to_str().unwrap()],
            None,
            None,
        );
        assert!(!out.status.success());
        assert!(
            output_text(&out).contains(expected),
            "{}",
            output_text(&out)
        );
    }
}

#[test]
fn a_stated_level_of_isolation_is_only_for_a_driver_of_ones_own() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let vm = |driver: &'static str| -> Vec<&'static str> {
        vec![
            "run",
            "--executor",
            "vm",
            "--vm-driver",
            driver,
            "--vm-template",
            "sandbox-4c8g",
        ]
    };
    let with = |mut args: Vec<&'static str>, more: &[&'static str]| {
        args.extend_from_slice(more);
        args
    };
    for (args, env, expected) in [
        (
            vec!["run", "--isolation-level", "machine"],
            &[][..],
            "with the Docker executor this host reports `container` itself",
        ),
        (
            with(vm("digitalocean"), &["--isolation-level", "vm-jail"]),
            &[][..],
            "with --vm-driver digitalocean this host reports `machine` itself",
        ),
        (
            vm("/usr/local/bin/my-driver"),
            &[("TINFIRM_RUNNER_ISOLATION_HARDENED", "yes")][..],
            "--isolation-level",
        ),
        (
            with(
                vm("/usr/local/bin/my-driver"),
                &["--isolation-level", "container"],
            ),
            &[][..],
            "invalid value 'container'",
        ),
    ] {
        let out = run_with_env(dir, &args, env);
        assert!(!out.status.success(), "{args:?} {env:?}");
        let message = output_text(&out);
        assert!(message.contains(expected), "{args:?}: {message}");
        // Refused at once, before the login is even read.
        assert!(!message.contains("not logged in"), "{message}");
    }
    // With a driver of one's own, the statement passes the checks; this `run` then stops
    // because it is not logged in.
    let out = run_with_env(
        dir,
        &with(
            vm("/usr/local/bin/my-driver"),
            &[
                "--isolation-level",
                "vm-jail",
                "--isolation-hardened",
                "yes",
            ],
        ),
        &[],
    );
    assert!(!out.status.success());
    assert!(
        output_text(&out).contains("not logged in"),
        "{}",
        output_text(&out)
    );
}

#[test]
fn doctor_says_what_an_escape_reaches() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let doctor = |env: &[(&str, &str)]| output_text(&run_with_env(dir, &["doctor"], env));
    let report = doctor(&[]);
    assert!(
        report.contains("[info] isolation: reports container, hardened no"),
        "{report}"
    );
    assert!(
        report.contains("the host's token and every run's git token"),
        "{report}"
    );
    // Docker's runtime: Kata reports `container` (its VMM is root on this machine), gVisor
    // `gvisor`; what an escape reaches is a container host's.
    for (runtime, reports) in [
        ("kata", "reports container, hardened no"),
        ("runsc", "reports gvisor, hardened no"),
    ] {
        let report = doctor(&[("TINFIRM_RUNNER_SANDBOX_RUNTIME", runtime)]);
        assert!(
            report.contains(&format!("[info] isolation: {reports}")),
            "{report}"
        );
        assert!(
            report.contains("the host's token and every run's git token"),
            "{report}"
        );
    }
    let report = doctor(&[
        ("TINFIRM_RUNNER_EXECUTOR", "vm"),
        ("TINFIRM_RUNNER_VM_DRIVER", "digitalocean"),
    ]);
    assert!(
        report.contains("[info] isolation: reports machine, hardened none"),
        "{report}"
    );
    assert!(report.contains("nothing of Tinfirm's"), "{report}");
    let own = [
        ("TINFIRM_RUNNER_EXECUTOR", "vm"),
        ("TINFIRM_RUNNER_VM_DRIVER", "/usr/local/bin/my-driver"),
    ];
    let report = doctor(&own);
    // A driver of one's own without a statement: `container`, a warning, and how to state
    // the level.
    assert!(
        report.contains("[warn] isolation: reports container, hardened no"),
        "{report}"
    );
    assert!(
        report.contains("a VM host shown as a container host"),
        "{report}"
    );
    assert!(
        report.contains("--isolation-level machine|vm-jail"),
        "{report}"
    );
    assert!(report.contains("as on a container host"), "{report}");
    let report = doctor(&[
        own[0],
        own[1],
        ("TINFIRM_RUNNER_ISOLATION_LEVEL", "vm-jail"),
    ]);
    assert!(
        report.contains("[info] isolation: reports vm-jail, hardened no, stated by the operator"),
        "{report}"
    );
    let report = doctor(&[
        own[0],
        own[1],
        ("TINFIRM_RUNNER_ISOLATION_LEVEL", "machine"),
        ("TINFIRM_RUNNER_ISOLATION_HARDENED", "none"),
    ]);
    assert!(
        report.contains("[info] isolation: reports machine, hardened none, stated by the operator"),
        "{report}"
    );
    let report = doctor(&[("TINFIRM_RUNNER_ISOLATION_LEVEL", "machine")]);
    assert!(report.contains("[FAIL] isolation"), "{report}");
    let report = doctor(&[
        ("TINFIRM_RUNNER_SANDBOX_RUNTIME", "runsc"),
        ("TINFIRM_RUNNER_ISOLATION_LEVEL", "machine"),
    ]);
    assert!(
        report.contains("[FAIL] isolation: --isolation-level is for a VM driver of your own: with the Docker executor this host reports `gvisor` itself"),
        "{report}"
    );
}

#[test]
fn the_node_driver_reports_what_its_nodes_configuration_reaches() {
    use std::os::unix::fs::PermissionsExt;
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let sockets = dir.join("sockets.json");
    std::fs::write(
        &sockets,
        r#"{"nodes": [{"name": "local", "socket": "/run/tinfirm-node-agent/agent.sock", "templates": ["sandbox-4c8g"]}]}"#,
    )
    .unwrap();
    let (cert, key) = (dir.join("client.crt"), dir.join("client.key"));
    std::fs::write(&cert, b"certificate").unwrap();
    std::fs::write(&key, b"key").unwrap();
    std::fs::set_permissions(&key, std::fs::Permissions::from_mode(0o600)).unwrap();
    let mixed = dir.join("mixed.json");
    std::fs::write(
        &mixed,
        serde_json::json!({"nodes": [
            {"name": "local", "socket": "/run/tinfirm-node-agent/agent.sock", "templates": ["sandbox-4c8g"]},
            {"name": "node-1", "address": "192.0.2.10:7700", "nodeSha256": "ab".repeat(32),
             "certificate": cert, "key": key, "templates": ["sandbox-4c8g"]}
        ]})
        .to_string(),
    )
    .unwrap();
    let node = [
        "run",
        "--executor",
        "vm",
        "--vm-driver",
        "node",
        "--vm-template",
        "sandbox-4c8g",
    ];
    let sockets = sockets.to_string_lossy().into_owned();
    let mixed = mixed.to_string_lossy().into_owned();
    let stated: Vec<&str> = node
        .iter()
        .copied()
        .chain(["--isolation-level", "machine"])
        .collect();
    for (args, config, expected) in [
        (
            &stated[..],
            sockets.as_str(),
            "with --vm-driver node this host reports `vm-jail` itself",
        ),
        (
            &node[..],
            mixed.as_str(),
            "the nodes are reached over sockets and over TLS at once",
        ),
        (
            &node[..],
            "/nonexistent/node-driver.json",
            "--vm-driver node: cannot read",
        ),
    ] {
        let out = run_with_env(dir, args, &[("TINFIRM_NODE_DRIVER_CONFIG", config)]);
        assert!(!out.status.success(), "{args:?} {config}");
        let message = output_text(&out);
        assert!(message.contains(expected), "{config}: {message}");
        assert!(!message.contains("not logged in"), "{message}");
    }
    // A configuration of sockets passes the checks; this `run` then stops: not logged in.
    let out = run_with_env(dir, &node, &[("TINFIRM_NODE_DRIVER_CONFIG", &sockets)]);
    assert!(!out.status.success());
    assert!(
        output_text(&out).contains("not logged in"),
        "{}",
        output_text(&out)
    );
    // `doctor` says what such a host reports, and fails on a mixed configuration.
    let doctor = |config: &str| {
        output_text(&run_with_env(
            dir,
            &["doctor"],
            &[
                ("TINFIRM_RUNNER_EXECUTOR", "vm"),
                ("TINFIRM_RUNNER_VM_DRIVER", "node"),
                ("TINFIRM_NODE_DRIVER_CONFIG", config),
            ],
        ))
    };
    let report = doctor(&sockets);
    assert!(
        report.contains("[info] isolation: reports vm-jail, hardened no"),
        "{report}"
    );
    assert!(report.contains("(KVM)"), "{report}");
    let report = doctor(&mixed);
    assert!(
        report.contains("[FAIL] isolation: --vm-driver node:"),
        "{report}"
    );
}

#[test]
fn doctor_refuses_the_ceiling_that_run_refuses_for_its_executor() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let no_docker = ("DOCKER_HOST", "unix:///nonexistent/docker.sock");
    let report = output_text(&run_with_env(
        dir,
        &["doctor", "--max-concurrent-runs", "17"],
        &[no_docker],
    ));
    assert!(
        report.contains(
            "[FAIL] max concurrent runs: --max-concurrent-runs is at most 16 with Docker"
        ),
        "{report}"
    );
    // `run` refuses the same, before anything else.
    let out = run_with_env(dir, &["run", "--max-concurrent-runs", "17"], &[no_docker]);
    assert!(!out.status.success());
    assert!(
        output_text(&out).contains("--max-concurrent-runs is at most 16 with Docker"),
        "{}",
        output_text(&out)
    );
    let report = output_text(&run_with_env(dir, &["doctor"], &[no_docker]));
    assert!(report.contains("[ ok ] max concurrent runs: 2"), "{report}");
    // With a VM per run, 17 is a ceiling `run` takes.
    let report = output_text(&run_with_env(
        dir,
        &[
            "doctor",
            "--executor",
            "vm",
            "--vm-driver",
            "digitalocean",
            "--max-concurrent-runs",
            "17",
        ],
        &[no_docker],
    ));
    assert!(
        report.contains("[ ok ] max concurrent runs: 17"),
        "{report}"
    );
}

#[test]
fn doctor_on_a_vm_host_checks_the_driver_and_not_docker() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let driver = format!(
        "node {}",
        std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fake-vm-driver/fake-driver.mjs")
            .display()
    );
    let vm = [
        "doctor",
        "--executor",
        "vm",
        "--vm-driver",
        driver.as_str(),
        "--vm-template",
        "sandbox-test",
    ];
    // No Docker on this host: a socket that is not there.
    let no_docker = ("DOCKER_HOST", "unix:///nonexistent/docker.sock");
    let report = output_text(&run_with_env(
        dir,
        &vm,
        &[no_docker, ("FAKE_VM_SLOTS", "4")],
    ));
    assert!(
        report.contains("[ ok ] vm driver: `fake` test; the template `sandbox-test` keeps the contract of a sandbox VM; room for 4 more VM(s) and 0 of this host's own, for --max-concurrent-runs 2"),
        "{report}"
    );
    assert!(report.contains("[info] docker: not used"), "{report}");
    assert!(!report.contains("[FAIL] docker"), "{report}");
    assert!(!report.contains("image CLAUDE_CODE"), "{report}");
    assert!(!report.contains("your uid is not 1000"), "{report}");
    // Without the room `run` would need, or with a template that breaks the contract: it fails
    // as `run` would refuse to start.
    let mut more = vm.to_vec();
    more.extend(["--max-concurrent-runs", "5"]);
    let report = output_text(&run_with_env(
        dir,
        &more,
        &[no_docker, ("FAKE_VM_SLOTS", "4")],
    ));
    assert!(
        report.contains("[FAIL] vm driver: --max-concurrent-runs is 5, but the VM driver `fake` has room for 4 more VM(s)"),
        "{report}"
    );
    let problems = r#"["the firewall allows outbound tcp to 0.0.0.0/0"]"#;
    let report = output_text(&run_with_env(
        dir,
        &vm,
        &[no_docker, ("FAKE_VM_PROBLEMS", problems)],
    ));
    assert!(
        report.contains("[FAIL] vm driver: the VM template `sandbox-test` breaks the contract"),
        "{report}"
    );
    // The options of the environment, as `run` reads them from a service's environment file.
    let out = run_with_env(
        dir,
        &["doctor"],
        &[
            no_docker,
            ("TINFIRM_RUNNER_EXECUTOR", "vm"),
            ("TINFIRM_RUNNER_VM_DRIVER", driver.as_str()),
        ],
    );
    let report = output_text(&out);
    assert!(!out.status.success());
    assert!(
        report.contains("[FAIL] vm driver: --executor vm needs --vm-template"),
        "{report}"
    );
    // The node driver: a client key that others can read fails before any node is asked.
    use std::os::unix::fs::PermissionsExt;
    let (cert, key) = (dir.join("client.crt"), dir.join("client.key"));
    std::fs::write(&cert, b"certificate").unwrap();
    std::fs::write(&key, b"key").unwrap();
    std::fs::set_permissions(&key, std::fs::Permissions::from_mode(0o644)).unwrap();
    let config = dir.join("node-driver.json");
    std::fs::write(
        &config,
        serde_json::json!({"nodes": [
            {"name": "node-1", "address": "192.0.2.10:7700", "nodeSha256": "ab".repeat(32),
             "certificate": cert, "key": key, "templates": ["sandbox-4c8g"]}
        ]})
        .to_string(),
    )
    .unwrap();
    let node = [
        "doctor",
        "--executor",
        "vm",
        "--vm-driver",
        "node",
        "--vm-template",
        "sandbox-4c8g",
    ];
    let config = config.to_string_lossy().into_owned();
    let report = output_text(&run_with_env(
        dir,
        &node,
        &[no_docker, ("TINFIRM_NODE_DRIVER_CONFIG", config.as_str())],
    ));
    assert!(
        report.contains("[FAIL] node driver configuration: node `node-1`")
            && report.contains("readable by it alone (0600)"),
        "{report}"
    );
    assert!(!report.contains("vm driver:"), "{report}");
    // A key of this user's alone: the configuration passes, and the node, which is not there,
    // gives no room.
    std::fs::set_permissions(&key, std::fs::Permissions::from_mode(0o600)).unwrap();
    let report = output_text(&run_with_env(
        dir,
        &node,
        &[no_docker, ("TINFIRM_NODE_DRIVER_CONFIG", config.as_str())],
    ));
    assert!(
        report.contains("[ ok ] node driver configuration:")
            && report.contains("1 node(s) (node-1); every client key is this user's alone"),
        "{report}"
    );
    assert!(report.contains("[FAIL] vm driver:"), "{report}");
}

/// Where [`run_without_landlock`] hands the runner host's arguments to
/// [`launch_without_landlock`]. Linux alone has Landlock and the seccomp filter that stands in
/// for a kernel without it, so these helpers and their two tests are built there only.
#[cfg(target_os = "linux")]
const WITHOUT_LANDLOCK: &str = "TINFIRM_TEST_WITHOUT_LANDLOCK";

/// The system calls that [`launch_without_landlock`] refuses, as JSON numbers; without it,
/// `landlock_create_ruleset` alone.
#[cfg(target_os = "linux")]
const REFUSED_SYSCALLS: &str = "TINFIRM_TEST_REFUSED_SYSCALLS";

/// Like [`run_with_env`], on a system where the reader cannot be confined: this test binary
/// starts itself again, and [`launch_without_landlock`] runs the host there with Landlock refused
/// as a kernel without it refuses it. The host and its readers inherit that.
#[cfg(target_os = "linux")]
fn run_without_landlock(dir: &Path, args: &[&str], env: &[(&str, &str)]) -> Output {
    run_refusing(dir, &[libc::SYS_landlock_create_ruleset], args, env)
}

/// Like [`run_without_landlock`], with `syscalls` refused in its place.
#[cfg(target_os = "linux")]
fn run_refusing(
    dir: &Path,
    syscalls: &[libc::c_long],
    args: &[&str],
    env: &[(&str, &str)],
) -> Output {
    let mut cmd = Command::new(std::env::current_exe().unwrap());
    cmd.args([
        "--exact",
        "launch_without_landlock",
        "--nocapture",
        "--test-threads=1",
    ])
    .env(WITHOUT_LANDLOCK, serde_json::to_string(args).unwrap())
    .env(REFUSED_SYSCALLS, serde_json::to_string(syscalls).unwrap());
    host_env(&mut cmd, dir, env).output().unwrap()
}

/// Not a test of its own: does nothing unless [`run_refusing`] started it. Then it installs a
/// seccomp filter on its thread that answers the system calls it was given (by default
/// `landlock_create_ruleset`, as a kernel without Landlock does) with `ENOSYS`, and replaces
/// itself with the runner host.
#[cfg(target_os = "linux")]
#[test]
fn launch_without_landlock() {
    use std::os::unix::process::CommandExt;

    use seccompiler::{BpfProgram, SeccompAction, SeccompFilter, TargetArch};

    let Ok(args) = std::env::var(WITHOUT_LANDLOCK) else {
        return;
    };
    let args: Vec<String> = serde_json::from_str(&args).unwrap();
    let refused: Vec<libc::c_long> = std::env::var(REFUSED_SYSCALLS).map_or_else(
        |_| vec![libc::SYS_landlock_create_ruleset],
        |refused| serde_json::from_str(&refused).unwrap(),
    );
    let arch = TargetArch::try_from(std::env::consts::ARCH).unwrap();
    let filter: BpfProgram = SeccompFilter::new(
        refused.into_iter().map(|call| (call, Vec::new())).collect(),
        SeccompAction::Allow,
        SeccompAction::Errno(libc::ENOSYS as u32),
        arch,
    )
    .unwrap()
    .try_into()
    .unwrap();
    seccompiler::apply_filter(&filter).unwrap();
    let error = Command::new(BIN)
        .args(args)
        .env_remove(WITHOUT_LANDLOCK)
        .env_remove(REFUSED_SYSCALLS)
        .exec();
    panic!("cannot start the runner host: {error}");
}

#[cfg(target_os = "linux")]
#[test]
fn every_host_with_the_bridge_refuses_a_reader_and_a_front_it_cannot_confine() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let out = run(
        dir,
        &["login", "--server", "http://127.0.0.1:9/"],
        Some(&format!("{HOST_TOKEN}\n")),
        None,
    );
    assert!(out.status.success(), "{}", output_text(&out));
    // No Docker: a host that gets past the reader stops there.
    let no_docker = ("DOCKER_HOST", "unix:///nonexistent/docker.sock");
    let vm = [
        "run",
        "--executor",
        "vm",
        "--vm-driver",
        "digitalocean",
        "--vm-template",
        "sandbox-4c8g",
    ];
    for (args, env) in [
        (&["run", "--sandbox-bridge"][..], &[no_docker][..]),
        (
            &["run"][..],
            &[no_docker, ("TINFIRM_RUNNER_SANDBOX_BRIDGE", "1")][..],
        ),
        (&vm[..], &[][..]),
    ] {
        let out = run_without_landlock(dir, args, env);
        assert!(!out.status.success(), "{args:?} {env:?}");
        let message = output_text(&out)
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        assert!(
            message.contains("cannot confine the reader")
                && message.contains("no Landlock 2")
                && message.contains("refuses to start here")
                && message.contains("--allow-unconfined-reader (TINFIRM_RUNNER_ALLOW_UNCONFINED_READER) starts it anyway and gives up the reader's confinement")
                && message.contains("the host's token and stored credentials"),
            "{args:?} {env:?}: {message}"
        );
        // The front's probe cannot be confined either, and one refusal names both.
        assert!(
            message.contains("nor the front process of a sandbox (no Landlock")
                && message.contains(
                    "and the fronts' confinement: each front still runs as a process of its own"
                )
                && message.contains("its sandbox's bridge"),
            "{args:?} {env:?}: {message}"
        );
        // Refused before Docker is asked for anything.
        assert!(!message.contains("DOCKER_HOST"), "{message}");
    }
    // With the flag, a Docker host starts with a warning that says what it gave up, and stops
    // at Docker here.
    for (args, env) in [
        (
            &["run", "--sandbox-bridge", "--allow-unconfined-reader"][..],
            &[no_docker][..],
        ),
        (
            &["run", "--sandbox-bridge"][..],
            &[no_docker, ("TINFIRM_RUNNER_ALLOW_UNCONFINED_READER", "1")][..],
        ),
    ] {
        let out = run_without_landlock(dir, args, env);
        assert!(!out.status.success(), "{args:?} {env:?}");
        let message = output_text(&out)
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        assert!(
            message.contains("cannot confine the reader")
                && message.contains("--allow-unconfined-reader accepts this")
                && message.contains("can end `run` and its runs with a signal")
                && message.contains("nor the front process of a sandbox")
                && message.contains("and the fronts' confinement"),
            "{args:?} {env:?}: {message}"
        );
        assert!(!message.contains("refuses to start"), "{message}");
        assert!(message.contains("DOCKER_HOST"), "{message}");
    }
    // A Docker host without the bridge uses no reader and no front, and checks neither.
    let out = run_without_landlock(dir, &["run"], &[no_docker]);
    assert!(!out.status.success());
    let message = output_text(&out);
    assert!(!message.contains("reader"), "{message}");
    assert!(!message.contains("front"), "{message}");
    assert!(message.contains("DOCKER_HOST"), "{message}");
}

#[cfg(target_os = "linux")]
#[test]
fn a_host_with_the_bridge_refuses_a_front_it_cannot_confine_beside_a_confined_reader() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let out = run(
        dir,
        &["login", "--server", "http://127.0.0.1:9/"],
        Some(&format!("{HOST_TOKEN}\n")),
        None,
    );
    assert!(out.status.success(), "{}", output_text(&out));
    // `kill` refused: the reader still confines itself, but a front cannot signal its own
    // process group, which it must be able to, so its probe does not count as confined.
    let refused = [libc::SYS_kill];
    let no_docker = ("DOCKER_HOST", "unix:///nonexistent/docker.sock");
    let vm = [
        "run",
        "--executor",
        "vm",
        "--vm-driver",
        "digitalocean",
        "--vm-template",
        "sandbox-4c8g",
    ];
    for (args, env) in [
        (&["run", "--sandbox-bridge"][..], &[no_docker][..]),
        (&vm[..], &[][..]),
    ] {
        let out = run_refusing(dir, &refused, args, env);
        assert!(!out.status.success(), "{args:?}");
        let message = output_text(&out)
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        assert!(
            message.contains("this system cannot confine the front process of a sandbox (Landlock ABI")
                && message.contains("but it could not signal its own process group")
                && message.contains("refuses to start here")
                && message.contains("--allow-unconfined-reader (TINFIRM_RUNNER_ALLOW_UNCONFINED_READER) starts it anyway and gives up the fronts' confinement: each front still runs as a process of its own")
                && message.contains("the host's token and stored credentials"),
            "{args:?}: {message}"
        );
        // The reader is confined, and the refusal does not name it.
        assert!(!message.contains("cannot confine the reader"), "{message}");
        assert!(!message.contains("the reader's confinement"), "{message}");
        assert!(!message.contains("DOCKER_HOST"), "{message}");
    }
    // With the flag, a warning that names what is given up, and the host goes on to Docker.
    let out = run_refusing(
        dir,
        &refused,
        &["run", "--sandbox-bridge", "--allow-unconfined-reader"],
        &[no_docker],
    );
    assert!(!out.status.success());
    let message = output_text(&out)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    assert!(
        message.contains("this system cannot confine the front process of a sandbox")
            && message.contains(
                "--allow-unconfined-reader accepts this and gives up the fronts' confinement"
            ),
        "{message}"
    );
    assert!(!message.contains("refuses to start"), "{message}");
    assert!(message.contains("DOCKER_HOST"), "{message}");
    // `doctor` gives the same outcome: the reader passes, the front fails, or is a warning
    // with the flag.
    let doctor = |env: &[(&str, &str)]| {
        output_text(&run_refusing(dir, &refused, &["doctor"], env))
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
    };
    let report = doctor(&[("TINFIRM_RUNNER_SANDBOX_BRIDGE", "1")]);
    assert!(report.contains("[ ok ] reader: confined"), "{report}");
    assert!(
        report.contains("[FAIL] front: cannot be confined here: Landlock ABI")
            && report.contains("but it could not signal its own process group")
            && report.contains("refuses to start without --allow-unconfined-reader, which gives up the fronts' confinement"),
        "{report}"
    );
    let report = doctor(&[
        ("TINFIRM_RUNNER_SANDBOX_BRIDGE", "1"),
        ("TINFIRM_RUNNER_ALLOW_UNCONFINED_READER", "1"),
    ]);
    assert!(
        report.contains("[warn] front: cannot be confined here")
            && report.contains("--allow-unconfined-reader accepts this: each front still runs"),
        "{report}"
    );
    assert!(!report.contains("[FAIL] front"), "{report}");
}

#[cfg(target_os = "linux")]
#[test]
fn doctor_fails_where_run_would_refuse_an_unconfined_reader_or_front() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let doctor = |env: &[(&str, &str)]| {
        output_text(&run_without_landlock(dir, &["doctor"], env))
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
    };
    for env in [
        &[("TINFIRM_RUNNER_SANDBOX_BRIDGE", "1")][..],
        &[("TINFIRM_RUNNER_EXECUTOR", "vm")][..],
    ] {
        let report = doctor(env);
        assert!(
            report.contains("[FAIL] reader: cannot be confined here")
                && report.contains("refuses to start without --allow-unconfined-reader, which gives up the reader's confinement"),
            "{env:?}: {report}"
        );
        // `run` refuses a front it cannot confine as it refuses the reader.
        assert!(
            report.contains("[FAIL] front: cannot be confined here")
                && report.contains("refuses to start without --allow-unconfined-reader, which gives up the fronts' confinement"),
            "{env:?}: {report}"
        );
        let mut allowed = env.to_vec();
        allowed.push(("TINFIRM_RUNNER_ALLOW_UNCONFINED_READER", "1"));
        let report = doctor(&allowed);
        assert!(
            report.contains("[warn] reader: cannot be confined here")
                && report.contains("--allow-unconfined-reader accepts this"),
            "{allowed:?}: {report}"
        );
        assert!(
            report.contains("[warn] front: cannot be confined here")
                && report.contains("--allow-unconfined-reader accepts this: each front still runs"),
            "{allowed:?}: {report}"
        );
    }
    let report = doctor(&[]);
    // Without the bridge, `run` starts no front: a note.
    assert!(
        report.contains("[info] front: cannot be confined here")
            && report.contains(
                "`run` starts one per sandbox, for its bridge and the HTTP of its git proxy"
            ),
        "{report}"
    );
    assert!(
        report.contains("[info] reader: cannot be confined here")
            && report.contains("only used with --sandbox-bridge or --executor vm"),
        "{report}"
    );
}

#[test]
fn node_identity_writes_a_key_and_certificate_once_and_fingerprint_prints_its_pin() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let cert = dir.join("client.crt");
    let key = dir.join("client.key");
    let (cert_arg, key_arg) = (cert.to_str().unwrap(), key.to_str().unwrap());
    let out = run(
        dir,
        &["node", "identity", "--cert", cert_arg, "--key", key_arg],
        None,
        None,
    );
    assert!(out.status.success(), "{}", output_text(&out));
    let pin = String::from_utf8(out.stdout).unwrap();
    assert_eq!(pin.len(), 65, "{pin}");
    assert!(
        pin.trim()
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    );
    assert_eq!(mode(&key), 0o600);
    let out = run(
        dir,
        &["node", "fingerprint", "--cert", cert_arg],
        None,
        None,
    );
    assert!(out.status.success(), "{}", output_text(&out));
    assert_eq!(String::from_utf8(out.stdout).unwrap(), pin);
    // A second identity on the same files is refused, and the first stays.
    let out = run(
        dir,
        &["node", "identity", "--cert", cert_arg, "--key", key_arg],
        None,
        None,
    );
    assert!(!out.status.success());
    assert!(
        output_text(&out).contains("exists"),
        "{}",
        output_text(&out)
    );
    let out = run(
        dir,
        &["node", "fingerprint", "--cert", cert_arg],
        None,
        None,
    );
    assert_eq!(String::from_utf8(out.stdout).unwrap(), pin);
    // A certificate that is not there has no pin.
    let missing = dir.join("missing.crt");
    let out = run(
        dir,
        &["node", "fingerprint", "--cert", missing.to_str().unwrap()],
        None,
        None,
    );
    assert!(!out.status.success());
}

/// `vm-driver node` answers a line that is not JSON, and JSON that is no request, with a
/// JSON-RPC error, and exits non-zero when its input held no request besides; a request is
/// answered, and an input with no line, or empty lines only, ends with success.
#[test]
fn the_node_driver_answers_a_line_that_is_no_request_with_an_error() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path();
    let config = dir.join("node-driver.json");
    std::fs::write(
        &config,
        r#"{"nodes": [{"name": "local", "socket": "/run/tinfirm-node-agent/agent.sock", "templates": ["sandbox-4c8g"]}]}"#,
    )
    .unwrap();
    let config = config.to_str().unwrap();
    let driver = |input: &str| {
        run(
            dir,
            &["vm-driver", "node", "--config", config],
            Some(input),
            None,
        )
    };
    let answers = |out: &Output| -> Vec<serde_json::Value> {
        String::from_utf8_lossy(&out.stdout)
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect()
    };

    // A line that is not JSON: a parse error with a null id, and a failure.
    let out = driver("{'jsonrpc': '2.0'}\n");
    assert!(!out.status.success(), "{}", output_text(&out));
    let got = answers(&out);
    assert_eq!(got.len(), 1, "{}", output_text(&out));
    assert_eq!(got[0]["jsonrpc"], "2.0");
    assert_eq!(got[0]["id"], serde_json::Value::Null);
    assert_eq!(got[0]["error"]["code"], -32700);

    // JSON that is no request: an invalid request.
    let out = driver("{\"jsonrpc\": \"2.0\", \"id\": 3}\n");
    assert!(!out.status.success(), "{}", output_text(&out));
    let got = answers(&out);
    assert_eq!(got[0]["error"]["code"], -32600, "{}", output_text(&out));
    assert_eq!(got[0]["id"], 3);

    // With a request besides: both answered, and success.
    let out = driver("not json\n{\"jsonrpc\": \"2.0\", \"id\": 1, \"method\": \"hello\"}\n");
    assert!(out.status.success(), "{}", output_text(&out));
    let got = answers(&out);
    assert_eq!(got.len(), 2, "{}", output_text(&out));
    let hello = got.iter().find(|a| a["id"] == 1).unwrap();
    assert_eq!(hello["result"]["driver"], "node");
    assert_eq!(hello["result"]["protocol"], 1);

    // No line, or an empty one: nothing, and success, as before.
    for input in ["", "\n"] {
        let out = driver(input);
        assert!(out.status.success(), "{}", output_text(&out));
        assert!(out.stdout.is_empty(), "{}", output_text(&out));
    }
}
