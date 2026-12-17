//! End-to-end runs with the VM executor (`run --executor vm`, ADR-0096) and the fake driver of
//! `tests/fake-vm-driver`: the host creates a "VM" per run through the driver protocol, with
//! the run's user data, dials its bridge, which listens on a loopback address of its own,
//! probes it, puts the run's files in, starts the fake agent as the sandbox's own command,
//! takes the work back and deletes the VM. Every run starts cold: the host keeps no VM ready
//! (that is ready VMs', `ee/runner/tinfirm-runner-host/tests/pool_runs.rs`). The VMs here are
//! processes on this machine (`VmOptions::on_this_machine`), so the layout is the local test
//! executor's.

mod common;

use std::time::Duration;

use common::*;
use serde_json::{Value, json};
use tinfirm_bridge::control::ProbeCheck;
use uuid::Uuid;

fn calls_of<'a>(calls: &'a [Value], method: &str) -> Vec<&'a Value> {
    calls.iter().filter(|c| c["method"] == method).collect()
}

fn deleted(calls: &[Value], id: &str) -> bool {
    calls_of(calls, "delete")
        .iter()
        .any(|c| c["params"]["id"] == id)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_run_in_a_vm_clones_runs_commits_pushes_and_deletes_its_vm() {
    with_timeout(120, async {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("driver.log");
        let repo = TestRepo::new();
        let mut server = FakeServer::start().await;
        let host = start_host(&server.url, HostSetup::vm(&log, &[])).await;
        let mut conn = server.accept().await;
        conn.handshake(1).await;
        let spec = AssignSpec::new("happy", Some(&repo.url));
        conn.send(spec.to_json());
        let t = conn.until_finished(spec.run_id).await;
        t.assert_contiguous_seq();
        t.assert_no_secrets();
        let finished = t.finished();
        assert_eq!(finished["outcome"], "SUCCEEDED", "{}", t.text());
        assert_eq!(finished["git"][0]["pushed"], true);
        assert_eq!(finished["git"][0]["commits"], 2);
        assert_eq!(
            repo.file_at("agent/TEST-1", "hello.txt").unwrap(),
            "hello from the fake agent\n"
        );

        // One VM, with the host's label and its own, and its user data, deleted before the
        // run ended. Nothing of it names the run (ADR-0098).
        let calls = vm_driver_calls(&log);
        let creates = calls_of(&calls, "create");
        assert_eq!(creates.len(), 1, "{calls:#?}");
        let create = &creates[0]["params"];
        assert_eq!(create["template"], "sandbox-test");
        let vm_label = create["labels"]["tinfirm-vm"].as_str().unwrap().to_string();
        assert!(vm_label.parse::<Uuid>().is_ok(), "{create}");
        assert_eq!(
            create["labels"],
            json!({
                "tinfirm-host": server.runner_host_id.to_string(),
                "tinfirm-vm": vm_label,
            })
        );
        assert!(
            !create.to_string().contains(&spec.run_id.to_string()),
            "{create}"
        );
        assert!(deleted(&calls, "vm-1"), "{calls:#?}");
        let delete = calls_of(&calls, "delete")[0];
        assert_eq!(
            delete["params"]["labels"],
            json!({"tinfirm-host": server.runner_host_id.to_string()})
        );
        // The user data: the bridge listens, with the VM's ticket and the host's pin; no
        // address to dial, and no credential of any kind.
        let data = &create["userData"];
        assert_eq!(data["tinfirm"], 1);
        assert!(data["image"].as_str().unwrap().contains("claude"), "{data}");
        let env = &data["env"];
        assert_eq!(env["TINFIRM_BRIDGE_LISTEN"], "0.0.0.0:7443");
        assert_eq!(env["TINFIRM_BRIDGE_RUN"], format!("vm-{vm_label}"));
        assert_eq!(env["TINFIRM_BRIDGE_TICKET"].as_str().unwrap().len(), 64);
        assert_eq!(env["TINFIRM_BRIDGE_PIN"].as_str().unwrap().len(), 64);
        assert!(env.get("TINFIRM_BRIDGE_ADDR").is_none(), "{env}");
        let text = data.to_string();
        for secret in [
            TEST_CLAUDE_TOKEN,
            TEST_OPENAI_KEY,
            TEST_GIT_TOKEN,
            TEST_HOST_TOKEN,
        ] {
            assert!(!text.contains(secret), "a credential in the user data");
        }
        assert!(env.get("CLAUDE_CODE_OAUTH_TOKEN").is_none(), "{env}");
        // The driver named no port: the host dialed `--vm-port`, where the bridge listens.
        assert!(calls_of(&calls, "published").is_empty(), "{calls:#?}");
        // The VM's bridge was its front's: the host started no shared listener for it.
        assert!(host.host.started_bridge().await.is_none());
        host.shutdown.cancel();
        host.handle.await.unwrap().unwrap();
    })
    .await;
}

/// ADR-0112: a driver that names a `port` in `describe` (a node publishes each VM's bridge on a
/// port of its own address) is dialed there, while the bridge in the VM still listens where its
/// user data says.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_vm_described_with_a_port_is_dialed_at_that_port() {
    with_timeout(120, async {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("driver.log");
        let mut server = FakeServer::start().await;
        let host = start_host(
            &server.url,
            HostSetup::vm(&log, &[("FAKE_VM_PUBLISH", "1")]),
        )
        .await;
        let mut conn = server.accept().await;
        conn.handshake(1).await;
        let spec = AssignSpec::new("bridge-env", None);
        conn.send(spec.to_json());
        let t = conn.until_finished(spec.run_id).await;
        assert_eq!(t.finished()["outcome"], "SUCCEEDED", "{}", t.text());
        let calls = vm_driver_calls(&log);
        let published = calls_of(&calls, "published");
        assert_eq!(published.len(), 1, "{calls:#?}");
        let port = published[0]["params"]["port"].as_u64().unwrap();
        assert_ne!(port, 7443, "the published port is not --vm-port");
        // The user data is unchanged: the bridge's own port in the VM is still --vm-port.
        let create = calls_of(&calls, "create")[0];
        assert_eq!(
            create["params"]["userData"]["env"]["TINFIRM_BRIDGE_LISTEN"],
            "0.0.0.0:7443"
        );
        assert!(deleted(&calls, "vm-1"));
        host.shutdown.cancel();
        host.handle.await.unwrap().unwrap();
    })
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_agent_in_a_vm_gets_the_runs_environment_over_the_bridge_only() {
    with_timeout(120, async {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("driver.log");
        let mut server = FakeServer::start().await;
        let host = start_host(&server.url, HostSetup::vm(&log, &[])).await;
        let mut conn = server.accept().await;
        conn.handshake(1).await;
        // A key of the host, which reaches the agent in its environment; a Claude login is a file
        // that a VM cannot mount (ADR-0085), and the company host a VM runs on holds none.
        let mut spec = AssignSpec::new("bridge-env", None);
        spec.runtime = "CODEX";
        spec.credential = "openai-test";
        conn.send(spec.to_json());
        let t = conn.until_finished(spec.run_id).await;
        assert_eq!(t.finished()["outcome"], "SUCCEEDED", "{}", t.text());
        let report = t.agent_text();
        assert!(report.contains("token=set"), "{report}");
        assert!(report.contains("run=set"), "{report}");
        assert!(report.contains("bridge-vars=0"), "{report}");
        if cfg!(target_os = "linux") {
            // The sandbox's own command was started by the bridge, which never had the token.
            assert!(report.contains("parent=bridge"), "{report}");
            assert!(report.contains("parent-has-token=no"), "{report}");
        }
        t.assert_no_secrets();
        host.shutdown.cancel();
        host.handle.await.unwrap().unwrap();
    })
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_vm_that_reaches_what_it_must_not_is_deleted_before_the_agent_starts() {
    with_timeout(120, async {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("driver.log");
        // "The internet" that the VM must not reach, but does: a port that takes connections.
        let open = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let open_addr = open.local_addr().unwrap().to_string();
        let closed = {
            let gone = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            gone.local_addr().unwrap().to_string()
        };
        let mut options = vm_options(&log, &[]);
        options.probe = vec![
            ProbeCheck::Tcp { addr: closed },
            ProbeCheck::Tcp {
                addr: open_addr.clone(),
            },
        ];
        let mut server = FakeServer::start().await;
        let host = start_host(&server.url, HostSetup::vm_with(options)).await;
        let mut conn = server.accept().await;
        conn.handshake(1).await;
        let spec = AssignSpec::new("happy", None);
        conn.send(spec.to_json());
        let t = conn.until_finished(spec.run_id).await;
        let finished = t.finished();
        assert_eq!(finished["outcome"], "FAILED");
        assert_eq!(finished["failureClass"], "INFRA");
        let text = t.text();
        assert!(
            text.contains("the sandbox reached what it must not"),
            "{text}"
        );
        assert!(
            text.contains(&format!("a connection to {open_addr}")),
            "{text}"
        );
        // The agent never started, and the VM is gone.
        assert!(t.events_of("AGENT_MESSAGE").is_empty());
        assert!(deleted(&vm_driver_calls(&log), "vm-1"));
        drop(open);
        host.shutdown.cancel();
        host.handle.await.unwrap().unwrap();
    })
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_vm_that_does_not_come_up_fails_the_run_and_is_deleted() {
    with_timeout(120, async {
        let dir = tempfile::tempdir().unwrap();
        for (template, expected) in [
            ("stuck", "did not come up within 2 s"),
            ("failing", "the provider could not start the VM"),
        ] {
            let log = dir.path().join(format!("{template}.log"));
            let mut options = vm_options(&log, &[("FAKE_VM_TEMPLATE", template)]);
            options.start_timeout = Duration::from_secs(2);
            let mut server = FakeServer::start().await;
            let host = start_host(&server.url, HostSetup::vm_with(options)).await;
            let mut conn = server.accept().await;
            conn.handshake(1).await;
            let spec = AssignSpec::new("happy", None);
            conn.send(spec.to_json());
            let t = conn.until_finished(spec.run_id).await;
            let finished = t.finished();
            assert_eq!(finished["outcome"], "FAILED", "{template}");
            assert_eq!(finished["failureClass"], "INFRA", "{template}");
            assert!(t.text().contains(expected), "{template}: {}", t.text());
            assert!(deleted(&vm_driver_calls(&log), "vm-1"), "{template}");
            host.shutdown.cancel();
            host.handle.await.unwrap().unwrap();
        }
    })
    .await;
}

/// The run's claim and its VM's create each have a start timeout of the same length, the
/// VM's from its create, a moment later. A VM that does not come up is deleted before its
/// create fails; with a delete that takes 3 s, the claim's own deadline passes for certain
/// while the delete is in flight. The claim that started the VM waits for that VM's outcome:
/// the run fails with what happened to its VM, once the VM is deleted.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_run_whose_vm_is_still_being_deleted_at_its_deadline_fails_with_its_vms_outcome() {
    with_timeout(120, async {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("driver.log");
        let mut options = vm_options(
            &log,
            &[("FAKE_VM_TEMPLATE", "stuck"), ("FAKE_VM_DELETE_MS", "3000")],
        );
        options.start_timeout = Duration::from_secs(1);
        let mut server = FakeServer::start().await;
        let host = start_host(&server.url, HostSetup::vm_with(options)).await;
        let mut conn = server.accept().await;
        conn.handshake(1).await;
        let spec = AssignSpec::new("happy", None);
        conn.send(spec.to_json());
        let t = conn.until_finished(spec.run_id).await;
        let finished = t.finished();
        assert_eq!(finished["outcome"], "FAILED");
        assert_eq!(finished["failureClass"], "INFRA");
        let text = t.text();
        assert!(
            text.contains("the VM vm-1 did not come up within 1 s"),
            "{text}"
        );
        assert!(!text.contains("no sandbox VM came up"), "{text}");
        // Deleted, the driver's answer in, before the run finished.
        let calls = vm_driver_calls(&log);
        assert!(
            calls_of(&calls, "deleted")
                .iter()
                .any(|c| c["params"]["id"] == "vm-1"),
            "{calls:#?}"
        );
        host.shutdown.cancel();
        host.handle.await.unwrap().unwrap();
    })
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_leftover_vms_of_this_host_are_deleted_and_no_other() {
    with_timeout(120, async {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("driver.log");
        let mut server = FakeServer::start().await;
        let ours = server.runner_host_id.to_string();
        let leftovers = json!([
            {"id": "ours-1", "labels": {"tinfirm-host": ours, "tinfirm-run": Uuid::new_v4().to_string()}},
            {"id": "ours-2", "labels": {"tinfirm-host": ours}},
            {"id": "theirs-1", "labels": {"tinfirm-host": Uuid::new_v4().to_string(), "tinfirm-run": Uuid::new_v4().to_string()}},
        ])
        .to_string();
        let host = start_host(
            &server.url,
            HostSetup::vm(&log, &[("FAKE_VM_LEFTOVERS", &leftovers)]),
        )
        .await;
        let mut conn = server.accept().await;
        conn.handshake(1).await;
        let deadline = tokio::time::Instant::now() + Duration::from_secs(20);
        loop {
            let calls = vm_driver_calls(&log);
            if deleted(&calls, "ours-1") && deleted(&calls, "ours-2") {
                // Listed by this host's label, and never by another's.
                let lists = calls_of(&calls, "list");
                assert!(
                    lists
                        .iter()
                        .all(|c| c["params"]["labels"] == json!({"tinfirm-host": ours})),
                    "{lists:#?}"
                );
                assert!(!deleted(&calls, "theirs-1"), "{calls:#?}");
                break;
            }
            assert!(
                tokio::time::Instant::now() < deadline,
                "the leftovers were not deleted: {calls:#?}"
            );
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        host.shutdown.cancel();
        host.handle.await.unwrap().unwrap();
    })
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_vm_host_of_a_driver_of_ones_own_says_container_and_takes_skills() {
    with_timeout(60, async {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("driver.log");
        let mut server = FakeServer::start().await;
        let setup = HostSetup {
            protocol_version: 2,
            ..HostSetup::vm(&log, &[])
        };
        let host = start_host(&server.url, setup).await;
        let mut conn = server.accept().await;
        let hello = conn.handshake(1).await;
        // The host cannot see where an operator's own driver runs the VMs: it reports
        // `container` until the operator states a level (ADR-0113).
        assert_eq!(hello["isolationTiers"], json!(["container"]));
        assert!(hello.get("hardened").is_none(), "{hello}");
        assert!(hello.get("isolationStated").is_none(), "{hello}");
        assert_eq!(hello["executors"], json!(["docker"]));
        let runtimes = hello["runtimes"].as_array().unwrap();
        assert!(!runtimes.is_empty());
        for runtime in runtimes {
            assert_eq!(runtime["version"], "VM template sandbox-test", "{runtime}");
        }
        let features = hello["features"].as_array().unwrap();
        assert!(features.contains(&json!("run.skills")), "{features:?}");
        // Every agent runs over the bridge (ADR-0095). An operator's own driver and no ready
        // VMs: nothing that a server's licence must hold (ADR-0114).
        assert!(features.contains(&json!("sandbox.bridge")), "{features:?}");
        assert!(
            !features.contains(&json!("sandbox.elastic")),
            "{features:?}"
        );
        assert!(!features.contains(&json!("sandbox.pool")), "{features:?}");
        assert!(hello.get("pool").is_none(), "{hello}");
        assert!(!features.contains(&json!("host.isolation")), "{features:?}");
        host.shutdown.cancel();
        host.handle.await.unwrap().unwrap();
    })
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_vm_host_reports_the_level_its_operator_states() {
    use tinfirm_protocol::{Hardened, IsolationTier};
    use tinfirm_runner_host::isolation::Stated;
    with_timeout(60, async {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("driver.log");
        let mut server = FakeServer::start().await;
        let setup = HostSetup {
            protocol_version: 2,
            options: Some(Box::new(|opts| {
                opts.isolation_stated = Some(Stated {
                    level: IsolationTier::Machine,
                    hardened: Hardened::Yes,
                });
            })),
            ..HostSetup::vm(&log, &[])
        };
        let host = start_host(&server.url, setup).await;
        let mut conn = server.accept().await;
        // The fake server checks the hello against the schema.
        let hello = conn.handshake(1).await;
        assert_eq!(hello["isolationTiers"], json!(["machine"]));
        assert_eq!(hello["hardened"], "yes");
        assert_eq!(hello["isolationStated"], true);
        assert!(
            !hello["features"]
                .as_array()
                .unwrap()
                .contains(&json!("host.isolation")),
            "{hello}"
        );
        host.shutdown.cancel();
        host.handle.await.unwrap().unwrap();
    })
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn run_refuses_a_template_that_breaks_the_contract_or_a_limit_below_its_ceiling() {
    use tinfirm_runner_host::vm::Vms;
    let dir = tempfile::tempdir().unwrap();
    let log = dir.path().join("driver.log");
    let check = |env: &[(&str, &str)], max: u32| {
        let vms = Vms::new(vm_options(&log, env));
        async move { vms.check(max, Some("this-host")).await }
    };
    let (hello, verified, _) = check(&[("FAKE_VM_LIMIT", "4")], 4).await.unwrap();
    assert_eq!(hello.driver, "fake");
    assert_eq!(verified.max_vms, Some(4));
    let error = check(&[("FAKE_VM_LIMIT", "3")], 4).await.unwrap_err();
    let error = format!("{error:#}");
    assert!(error.contains("--max-concurrent-runs is 4"), "{error}");
    assert!(error.contains("room for 3 more VM(s)"), "{error}");
    assert!(
        error.contains("this host holds 0 VM(s) of its own"),
        "{error}"
    );
    let problems = json!(["the firewall allows outbound tcp to 0.0.0.0/0"]).to_string();
    let error = check(&[("FAKE_VM_PROBLEMS", &problems)], 1)
        .await
        .unwrap_err();
    let error = format!("{error:#}");
    assert!(error.contains("breaks the contract"), "{error}");
    assert!(error.contains("allows outbound tcp"), "{error}");
    let calls = vm_driver_calls(&log);
    assert_eq!(calls[0]["method"], "hello");
    assert_eq!(calls[1]["method"], "verify");
    assert_eq!(calls[1]["params"]["template"], "sandbox-test");
}

/// `count` VMs of `host`'s, running, for `FAKE_VM_LEFTOVERS`.
fn vms_of(host: &str, count: usize) -> String {
    json!(
        (0..count)
            .map(|i| json!({"id": format!("vm-{host}-{i}"), "labels": {"tinfirm-host": host, "tinfirm-vm": format!("{host}-{i}")}}))
            .collect::<Vec<_>>()
    )
    .to_string()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_host_whose_own_vms_fill_its_nodes_starts_and_one_with_too_few_slots_does_not() {
    use tinfirm_runner_host::vm::Vms;
    let dir = tempfile::tempdir().unwrap();
    let log = dir.path().join("driver.log");
    let check = |env: Vec<(&'static str, String)>, max: u32, own: Option<&'static str>| {
        let env: Vec<(&str, &str)> = env.iter().map(|(k, v)| (*k, v.as_str())).collect();
        let vms = Vms::new(vm_options(&log, &env));
        async move { vms.check(max, own).await }
    };
    // Nodes with 3 slots, all held by this host's VMs (runs to take back, leftovers): no free
    // slot, and the host starts.
    let (_, verified, own) = check(
        vec![
            ("FAKE_VM_SLOTS", "3".into()),
            ("FAKE_VM_LEFTOVERS", vms_of("host-a", 3)),
        ],
        3,
        Some("host-a"),
    )
    .await
    .unwrap();
    assert_eq!(verified.max_vms, Some(0));
    assert_eq!(own, 3);
    // Two of this host's and one of another's on the same 3 slots: the other host's VM is no
    // room of this host's.
    let both = json!([
        {"id": "a1", "labels": {"tinfirm-host": "host-a"}},
        {"id": "a2", "labels": {"tinfirm-host": "host-a"}},
        {"id": "b1", "labels": {"tinfirm-host": "host-b"}},
    ])
    .to_string();
    let error = check(
        vec![("FAKE_VM_SLOTS", "3".into()), ("FAKE_VM_LEFTOVERS", both)],
        3,
        Some("host-a"),
    )
    .await
    .unwrap_err();
    let error = format!("{error:#}");
    assert!(
        error.contains("room for 0 more VM(s), and this host holds 2 VM(s) of its own"),
        "{error}"
    );
    // Nodes too small for the ceiling: refused, with what is missing.
    let error = check(vec![("FAKE_VM_SLOTS", "2".into())], 3, Some("host-a"))
        .await
        .unwrap_err();
    let error = format!("{error:#}");
    assert!(error.contains("--max-concurrent-runs is 3"), "{error}");
    assert!(error.contains("room for 2 more VM(s)"), "{error}");
    assert!(error.contains("more nodes or slots"), "{error}");
    // A host before its first welcome has no VMs of its own, and is asked for none.
    let error = check(
        vec![
            ("FAKE_VM_SLOTS", "3".into()),
            ("FAKE_VM_LEFTOVERS", vms_of("host-a", 3)),
        ],
        3,
        None,
    )
    .await
    .unwrap_err();
    assert!(
        format!("{error:#}").contains("has none of its own yet"),
        "{error:#}"
    );
}

/// A driver that names machines that did not answer its `verify` (`unreachable`) has the room
/// of the others: too little of it for the ceiling is then no refusal of the start.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_host_starts_with_less_room_than_its_ceiling_only_when_a_node_did_not_answer() {
    use tinfirm_runner_host::vm::Vms;
    let dir = tempfile::tempdir().unwrap();
    let log = dir.path().join("driver.log");
    let check = |env: Vec<(&'static str, String)>, max: u32| {
        let env: Vec<(&str, &str)> = env.iter().map(|(k, v)| (*k, v.as_str())).collect();
        let vms = Vms::new(vm_options(&log, &env));
        async move { vms.check(max, Some("host-a")).await }
    };
    let down = "node node-2: cannot reach the node: connection refused";
    let unreachable = || ("FAKE_VM_UNREACHABLE", json!([down]).to_string());
    // Two nodes of 2 slots for a ceiling of 4, and one of them did not answer: the host starts
    // on the other's 2 slots.
    let (_, verified, own) = check(vec![("FAKE_VM_SLOTS", "2".into()), unreachable()], 4)
        .await
        .unwrap();
    assert_eq!((verified.max_vms, own), (Some(2), 0));
    assert_eq!(verified.unreachable, [down]);
    // And on no free slot at all, with this host's own VM on the node that answers.
    let (_, verified, own) = check(
        vec![
            ("FAKE_VM_SLOTS", "1".into()),
            ("FAKE_VM_LEFTOVERS", vms_of("host-a", 1)),
            unreachable(),
        ],
        4,
    )
    .await
    .unwrap();
    assert_eq!((verified.max_vms, own), (Some(0), 1));
    // Every node answered, with the same room: refused, as the driver's room is all there is.
    for answered in [
        vec![("FAKE_VM_SLOTS", "2".to_string())],
        vec![
            ("FAKE_VM_SLOTS", "2".to_string()),
            ("FAKE_VM_UNREACHABLE", "[]".to_string()),
        ],
    ] {
        let error = format!("{:#}", check(answered, 4).await.unwrap_err());
        assert!(error.contains("--max-concurrent-runs is 4"), "{error}");
        assert!(error.contains("room for 2 more VM(s)"), "{error}");
    }
    // A problem refuses the start whichever node did not answer: no node that answers is one.
    let problems = json!(["no node of the driver answered"]).to_string();
    let error = check(
        vec![
            ("FAKE_VM_PROBLEMS", problems),
            ("FAKE_VM_LIMIT", "0".into()),
            unreachable(),
        ],
        4,
    )
    .await
    .unwrap_err();
    let error = format!("{error:#}");
    assert!(error.contains("breaks the contract"), "{error}");
    assert!(error.contains("no node of the driver answered"), "{error}");
}

/// The fake driver's file that says which "nodes" do not answer, and the others' slots.
fn nodes_down(path: &std::path::Path, slots: u32) {
    let unreachable = ["node node-2: cannot reach the node: connection refused"];
    let down = json!({"unreachable": unreachable, "slots": slots});
    std::fs::write(path, down.to_string()).unwrap();
}

/// While part of the driver's machines do not answer, the host's room is the free VMs of the
/// others and its own VMs there, counted at the start's check and at each check after it; with
/// every machine answering there is none.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_room_is_that_of_the_machines_that_answer_with_this_hosts_own_vms_there() {
    use tinfirm_runner_host::vm::Vms;
    let dir = tempfile::tempdir().unwrap();
    let log = dir.path().join("driver.log");
    let down = dir.path().join("nodes-down");
    let down_path = down.to_string_lossy().into_owned();
    // Two nodes of 2 slots; `leftovers` are the VMs there from the start.
    let vms = |leftovers: Option<String>| {
        let mut env = vec![("FAKE_VM_SLOTS", "4"), ("FAKE_VM_NODE_DOWN", &down_path)];
        if let Some(leftovers) = &leftovers {
            env.push(("FAKE_VM_LEFTOVERS", leftovers));
        }
        let mut options = vm_options(&log, &env);
        options.recheck = Duration::from_millis(200);
        Vms::new(options)
    };
    // Every node answers: no room is set, whatever the ceiling.
    let all = vms(None);
    all.check(4, Some("host-a")).await.unwrap();
    assert_eq!(*all.room_watch().borrow(), None);

    // One node does not answer at the start: the other's 2 slots for a ceiling of 4.
    nodes_down(&down, 2);
    let one = vms(None);
    one.check(4, Some("host-a")).await.unwrap();
    let mut room = one.room_watch();
    assert_eq!(*room.borrow_and_update(), Some(2));
    // It answers again: the host asks on its own, and has no room set from then on.
    std::fs::remove_file(&down).unwrap();
    tokio::time::timeout(Duration::from_secs(20), room.wait_for(Option::is_none))
        .await
        .expect("the host did not ask the driver again")
        .unwrap();

    // This host's own VM on the node that answers is in its room, beside the free slot.
    nodes_down(&down, 2);
    let own = vms(Some(vms_of("host-a", 1)));
    own.check(4, Some("host-a")).await.unwrap();
    assert_eq!(*own.room_watch().borrow(), Some(2));
    // Another host's VM there is not: the free slot alone.
    let other = vms(Some(vms_of("host-b", 1)));
    other.check(4, Some("host-a")).await.unwrap();
    assert_eq!(*other.room_watch().borrow(), Some(1));

    // Room for the whole ceiling on the nodes that answer: their free VMs, and the driver is
    // asked for no list of this host's own.
    nodes_down(&down, 3);
    let from = vm_driver_calls(&log).len();
    let enough = vms(None);
    enough.check(2, Some("host-a")).await.unwrap();
    assert_eq!(*enough.room_watch().borrow(), Some(3));
    let calls = vm_driver_calls(&log);
    assert!(calls_of(&calls[from..], "list").is_empty(), "{calls:#?}");
}

/// A host that is running learns from the driver's `machinesChanged` that a machine stopped
/// answering, and has the fewer slots at once: not at the node driver's next `verify` of its
/// own (5 minutes) or at a create that fails. Without the notice, nothing asks the driver.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_running_host_counts_its_room_again_when_the_driver_says_a_machine_stopped_answering() {
    use tinfirm_runner_host::vm::Vms;
    let dir = tempfile::tempdir().unwrap();
    let log = dir.path().join("driver.log");
    let down = dir.path().join("nodes-down");
    let down_path = down.to_string_lossy().into_owned();
    for notice in [true, false] {
        let mut env = vec![
            ("FAKE_VM_SLOTS", "4"),
            ("FAKE_VM_NODE_DOWN", down_path.as_str()),
        ];
        if notice {
            env.push(("FAKE_VM_NOTICE", "1"));
        }
        let mut options = vm_options(&log, &env);
        options.recheck = Duration::from_millis(200);
        let vms = Vms::new(options);
        vms.check(4, Some("host-a")).await.unwrap();
        let mut room = vms.room_watch();
        assert_eq!(*room.borrow_and_update(), None);
        let stop = tokio_util::sync::CancellationToken::new();
        let follow = tokio::spawn({
            let (vms, stop) = (vms.clone(), stop.clone());
            async move { vms.follow_machines(stop).await }
        });
        // A healthy driver is asked nothing more while it sends no notice.
        let verifies = || calls_of(&vm_driver_calls(&log), "verify").len();
        let before = verifies();
        tokio::time::sleep(Duration::from_millis(500)).await;
        assert_eq!(verifies(), before);

        nodes_down(&down, 2);
        let counted = tokio::time::timeout(
            Duration::from_secs(5),
            room.wait_for(|room| *room == Some(2)),
        )
        .await
        .map(|seen| seen.map(|room| *room));
        if notice {
            counted
                .expect("the host did not count its room at the driver's notice")
                .unwrap();
            let calls = vm_driver_calls(&log);
            assert_eq!(calls_of(&calls, "noticed").len(), 1, "{calls:#?}");
        } else {
            // Without the notice the room waits for the host's next check of its own.
            assert!(counted.is_err(), "{counted:?}");
            assert_eq!(verifies(), before);
        }
        stop.cancel();
        follow.await.unwrap();
        std::fs::remove_file(&down).unwrap();
    }
}

/// A create that failed on this host's side while the driver still made the VM: the host looks
/// for that VM by its label after the failure and deletes it, without waiting for the next
/// connection's cleanup of leftovers.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_vm_of_a_create_that_failed_here_is_found_and_deleted() {
    use tinfirm_runner_host::vm::Vms;
    let dir = tempfile::tempdir().unwrap();
    let log = dir.path().join("driver.log");
    let env = [("FAKE_VM_CREATE_LATE", "the create timed out")];
    let mut options = vm_options(&log, &env);
    options.failed_create_looks = vec![Duration::from_millis(200), Duration::from_millis(600)];
    let vms = Vms::new(options);
    let labels = Vms::labels("host-a", "vm-label-1");
    let user_data = tinfirm_runner_host::vm::UserData {
        tinfirm: tinfirm_runner_host::vm::USER_DATA_VERSION,
        image: "runner".into(),
        env: Default::default(),
    };
    let Err(error) = vms.create("run-1", &user_data, &labels).await else {
        panic!("a create that times out should fail");
    };
    assert!(
        format!("{error:#}").contains("the create timed out"),
        "{error:#}"
    );
    let made = calls_of(&vm_driver_calls(&log), "made")
        .first()
        .map(|call| call["params"]["id"].as_str().unwrap().to_string())
        .expect("the fake driver made the VM");
    // The host looks for it, and deletes it, on its own.
    tokio::time::timeout(Duration::from_secs(5), async {
        while !calls_of(&vm_driver_calls(&log), "deleted")
            .iter()
            .any(|call| call["params"]["id"] == made.as_str())
        {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .expect("the VM of the failed create was not deleted");
    // It looked by the VM's own label, among this host's.
    let calls = vm_driver_calls(&log);
    let looked = calls_of(&calls, "list");
    assert!(
        looked.iter().any(
            |call| call["params"]["labels"]["tinfirm-vm"] == "vm-label-1"
                && call["params"]["labels"]["tinfirm-host"] == "host-a"
        ),
        "{calls:#?}"
    );
}

/// A notice that comes between the start's check and the host's following of the driver's
/// notices is not lost: the host asks `verify` once when it begins to follow them.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_notice_before_the_host_follows_the_driver_still_counts_its_room_again() {
    use tinfirm_runner_host::vm::Vms;
    let dir = tempfile::tempdir().unwrap();
    let log = dir.path().join("driver.log");
    let down = dir.path().join("nodes-down");
    let down_path = down.to_string_lossy().into_owned();
    let env = [
        ("FAKE_VM_SLOTS", "4"),
        ("FAKE_VM_NODE_DOWN", down_path.as_str()),
        ("FAKE_VM_NOTICE", "1"),
    ];
    let mut options = vm_options(&log, &env);
    options.recheck = Duration::from_millis(200);
    let vms = Vms::new(options);
    vms.check(4, Some("host-a")).await.unwrap();
    let mut room = vms.room_watch();
    assert_eq!(*room.borrow_and_update(), None);
    // The node goes down, and the driver's notice comes, before the host follows notices.
    nodes_down(&down, 2);
    tokio::time::timeout(Duration::from_secs(5), async {
        while calls_of(&vm_driver_calls(&log), "noticed").is_empty() {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("the fake driver sent no notice");
    // The host's reader of the driver's output counts it a moment after.
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(*room.borrow(), None);
    let stop = tokio_util::sync::CancellationToken::new();
    let follow = tokio::spawn({
        let (vms, stop) = (vms.clone(), stop.clone());
        async move { vms.follow_machines(stop).await }
    });
    tokio::time::timeout(
        Duration::from_secs(5),
        room.wait_for(|room| *room == Some(2)),
    )
    .await
    .expect("the notice before the host followed them was lost")
    .unwrap();
    stop.cancel();
    follow.await.unwrap();
}

/// A host that starts while a node does not answer has the slots of the others: it tells the
/// server so, a run beyond them waits in the server's queue with the cause and no VM is asked
/// for it, and the host has its ceiling's slots again once the node answers.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_host_has_the_slots_of_the_nodes_that_answer_and_its_own_again_when_all_do() {
    with_timeout(180, async {
        use tinfirm_runner_host::vm::Vms;
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("driver.log");
        let down = dir.path().join("nodes-down");
        let down_path = down.to_string_lossy().into_owned();
        nodes_down(&down, 2);
        let env = [
            ("FAKE_VM_SLOTS", "4"),
            ("FAKE_VM_NODE_DOWN", down_path.as_str()),
        ];
        let mut options = vm_options(&log, &env);
        options.recheck = Duration::from_millis(200);
        // As `run` does at its start: the driver's check, which finds the node that is down.
        let vms = Vms::new(options);
        vms.check(4, None).await.unwrap();
        let setup = HostSetup {
            executor: tinfirm_runner_host::sandbox::Executor::Vm(vms),
            max_concurrent_runs: 4,
            ..HostSetup::vm(&log, &[])
        };
        let mut server = FakeServer::start().await;
        let host = start_host(&server.url, setup).await;
        let mut conn = server.accept().await;
        // The ceiling is the host's own, and its slots are those of the node that answers.
        let (hello, applied) = conn
            .handshake_with(1, Some(host_config(0, None, &[])))
            .await;
        let applied = applied.unwrap();
        assert_eq!(hello["maxConcurrentRuns"], 4, "{hello}");
        assert_eq!(applied["maxConcurrentRuns"], 2, "{applied}");
        assert_eq!(applied["maxConcurrentRunsCeiling"], 4, "{applied}");
        assert_eq!(applied["draining"], false, "{applied}");

        // Two runs take the two slots, each in a VM on the node that answers.
        let first = AssignSpec::new("slow", None);
        let second = AssignSpec::new("slow", None);
        for run in [&first, &second] {
            conn.send(run.to_json());
            conn.wait_running(run.run_id).await;
        }
        // The room is counted again meanwhile, with the host's own two VMs in it: 2 still.
        tokio::time::sleep(Duration::from_millis(1000)).await;
        assert_eq!(host.host.ready_vms_view().pool_size, 2);

        // A third run is not failed when its VM is created: it waits, with the cause. (With
        // another credential than the two, whose pool they fill.)
        let mut third = AssignSpec::new("bridge-env", None);
        third.runtime = "CODEX";
        third.credential = "openai-test";
        conn.send(third.to_json());
        let rejected = conn.take_run("run.rejected", third.run_id).await;
        assert_eq!(rejected["code"], "NO_FREE_SLOT", "{rejected}");
        let reason = rejected["reason"].as_str().unwrap();
        assert!(
            reason.contains("2 of 2 runs active")
                && reason.contains("part of the VM driver's machines do not answer"),
            "{reason}"
        );
        let calls = vm_driver_calls(&log);
        assert_eq!(calls_of(&calls, "create").len(), 2, "{calls:#?}");

        // The node answers again: the host's own recheck finds it and tells the server of its
        // four slots, unprompted.
        std::fs::remove_file(&down).unwrap();
        let applied = conn
            .take_where("the host's own slots again", |f| {
                f["type"] == "host.config.applied" && f["maxConcurrentRuns"] == 4
            })
            .await;
        assert_eq!(applied["maxConcurrentRunsCeiling"], 4, "{applied}");
        // And the next run is taken beside the two.
        let mut fourth = AssignSpec::new("bridge-env", None);
        fourth.runtime = "CODEX";
        fourth.credential = "openai-test";
        conn.send(fourth.to_json());
        let t = conn.until_finished(fourth.run_id).await;
        assert_eq!(t.finished()["outcome"], "SUCCEEDED", "{}", t.text());

        for run in [&first, &second] {
            conn.send(json!({"type": "run.cancel", "runId": run.run_id, "epoch": 1}));
        }
        for run in [&first, &second] {
            let finished = conn.take_run("run.finished", run.run_id).await;
            assert_eq!(finished["outcome"], "CANCELLED", "{finished}");
        }
        host.shutdown.cancel();
        host.handle.await.unwrap().unwrap();
    })
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn with_the_node_driver_only_own_vms_on_nodes_of_the_template_count_as_room() {
    use tinfirm_runner_host::vm::{Builtin, Vms};
    let dir = tempfile::tempdir().unwrap();
    let log = dir.path().join("driver.log");
    // Two nodes as the node driver's file names them: `n1` offers the template, `n2` another.
    let config = dir.path().join("node-driver.json");
    std::fs::write(
        &config,
        json!({"nodes": [
            {"name": "n1", "socket": "/run/tinfirm-node-agent/n1.sock", "templates": ["sandbox-test"]},
            {"name": "n2", "socket": "/run/tinfirm-node-agent/n2.sock", "templates": ["other"]},
        ]})
        .to_string(),
    )
    .unwrap();
    // This host's VMs, with the node driver's ids (`<node>:<id>`): one on `n1`, two on `n2`.
    let own = json!([
        {"id": "n1:a", "labels": {"tinfirm-host": "host-a"}},
        {"id": "n2:b", "labels": {"tinfirm-host": "host-a"}},
        {"id": "n2:c", "labels": {"tinfirm-host": "host-a"}},
    ])
    .to_string();
    let check = |max: u32| {
        let mut options = vm_options(
            &log,
            &[("FAKE_VM_SLOTS", "3"), ("FAKE_VM_LEFTOVERS", own.as_str())],
        );
        // The fake driver stands in for the node driver, whose file the host reads.
        options.driver.builtin = Some(Builtin::Node {
            config: config.clone(),
        });
        let vms = Vms::new(options);
        async move { vms.check(max, Some("host-a")).await }
    };
    // The VMs on `n2` hold no room of the template: one own VM counts, and a ceiling of 3 on
    // no free slot is refused.
    let error = format!("{:#}", check(3).await.unwrap_err());
    assert!(
        error.contains("room for 0 more VM(s), and this host holds 1 VM(s) of its own"),
        "{error}"
    );
    let (_, _, held) = check(1).await.unwrap();
    assert_eq!(held, 1);
}

/// The canonical zip of a skill: `SKILL.md` and a script, deflated.
fn skill_zip(name: &str) -> Vec<u8> {
    use std::io::Write;
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    writer.start_file("SKILL.md", options).unwrap();
    write!(
        writer,
        "---\nname: {name}\ndescription: Fills PDF forms.\n---\nRun scripts/fill.py.\n"
    )
    .unwrap();
    writer.start_file("scripts/fill.py", options).unwrap();
    writer.write_all(b"print('filled')\n").unwrap();
    writer.finish().unwrap().into_inner()
}

/// ADR-0064 in a VM: the skill reaches the VM over the bridge, where the runtime reads it, and
/// the session's own files come back to the host's home without it.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_vm_gets_the_runs_skills_over_the_bridge() {
    with_timeout(120, async {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("driver.log");
        let mut server = FakeServer::start().await;
        let setup = HostSetup {
            protocol_version: 2,
            ..HostSetup::vm(&log, &[])
        };
        let host = start_host(&server.url, setup).await;
        let mut conn = server.accept().await;
        conn.handshake(5).await;
        let zip = skill_zip("pdf");
        let sha256 = sha256_hex(&zip);
        let skill_id = Uuid::new_v4();
        server
            .files
            .lock()
            .unwrap()
            .insert(skill_id.to_string(), zip.clone());
        let spec = AssignSpec::v2("skills", None);
        let mut frame = spec.to_json();
        frame["skills"] = json!([
            {"skillId": skill_id, "version": 2, "name": "pdf", "sha256": sha256, "sizeBytes": zip.len()}
        ]);
        conn.send(frame);
        let t = conn.until_finished(spec.run_id).await;
        assert_eq!(t.finished()["outcome"], "SUCCEEDED", "{}", t.text());
        assert!(
            t.agent_text()
                .contains("skills: [.claude/skills/pdf: name: pdf,"),
            "{}",
            t.agent_text()
        );
        assert!(t.agent_text().ends_with("home writable"), "{}", t.agent_text());
        let home = host.paths.session_home(spec.agent_id, spec.task_id);
        assert!(home.join(".claude/fake-session.json").is_file());
        assert!(!home.join(".claude/skills/pdf/SKILL.md").exists());
        host.shutdown.cancel();
        host.handle.await.unwrap().unwrap();
    })
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_cancelled_run_takes_its_work_back_and_deletes_its_vm() {
    with_timeout(120, async {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("driver.log");
        let repo = TestRepo::new();
        let mut server = FakeServer::start().await;
        let host = start_host(&server.url, HostSetup::vm(&log, &[])).await;
        let mut conn = server.accept().await;
        conn.handshake(1).await;
        let spec = AssignSpec::new("slow", Some(&repo.url));
        conn.send(spec.to_json());
        conn.wait_running(spec.run_id).await;
        assert!(!deleted(&vm_driver_calls(&log), "vm-1"));
        conn.send(json!({"type": "run.cancel", "runId": spec.run_id, "epoch": 1}));
        let t = conn.until_finished(spec.run_id).await;
        assert_eq!(t.finished()["outcome"], "CANCELLED", "{}", t.text());
        // The agent's file came back from the VM and went out as WIP.
        assert!(repo.file_at("agent/TEST-1", "slow.txt").is_some());
        assert!(deleted(&vm_driver_calls(&log), "vm-1"));
        host.shutdown.cancel();
        host.handle.await.unwrap().unwrap();
    })
    .await;
}

/// A run cancelled while its VM boots frees its slot at once, but the VM's create goes on
/// (crate::pool): on a host of one slot, a run of another runtime that the host takes meanwhile
/// creates its own VM only once that one is gone.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_run_creates_its_vm_only_once_the_vm_of_a_cancelled_run_is_gone() {
    with_timeout(120, async {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("driver.log");
        let mut server = FakeServer::start().await;
        let setup = HostSetup {
            max_concurrent_runs: 1,
            ..HostSetup::vm(&log, &[("FAKE_VM_BOOT_MS", "3000")])
        };
        let host = start_host(&server.url, setup).await;
        let mut conn = server.accept().await;
        conn.handshake(1).await;

        let mut cancelled = AssignSpec::new("bridge-env", None);
        cancelled.runtime = "CODEX";
        cancelled.credential = "openai-test";
        conn.send(cancelled.to_json());
        let deadline = tokio::time::Instant::now() + Duration::from_secs(30);
        while calls_of(&vm_driver_calls(&log), "create").is_empty() {
            assert!(tokio::time::Instant::now() < deadline, "no VM created");
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        conn.send(json!({"type": "run.cancel", "runId": cancelled.run_id, "epoch": 1}));
        let t = conn.until_finished(cancelled.run_id).await;
        assert_eq!(t.finished()["outcome"], "CANCELLED", "{}", t.text());
        assert!(!deleted(&vm_driver_calls(&log), "vm-1"), "vm-1 still boots");

        let next = AssignSpec::new("bridge-env", None);
        conn.send(next.to_json());
        let t = conn.until_finished(next.run_id).await;
        assert_eq!(t.finished()["outcome"], "SUCCEEDED", "{}", t.text());
        host.shutdown.cancel();
        host.handle.await.unwrap().unwrap();

        let calls = vm_driver_calls(&log);
        let creates = calls_of(&calls, "create");
        assert_eq!(creates.len(), 2, "{calls:#?}");
        assert!(
            creates[1]["params"]["userData"]["image"]
                .as_str()
                .unwrap()
                .contains("claude"),
            "{calls:#?}"
        );
        // Never two VMs at once on the host of one slot, at any call of the driver.
        assert_eq!(most_vms_held(&calls), 1, "{calls:#?}");
    })
    .await;
}

/// Where the VM restart test's host A keeps its directories, and its server; and whether its
/// driver publishes each VM's bridge on a port of its own.
const RESTART_DIR: &str = "TINFIRM_TEST_VM_RESTART_DIR";
const RESTART_URL: &str = "TINFIRM_TEST_VM_RESTART_URL";
const RESTART_PUBLISH: &str = "TINFIRM_TEST_VM_RESTART_PUBLISH";
/// Set: host A's run halts for good once its outcome is decided in the run's end, after it
/// writes the file `halted` in the test's directory.
const RESTART_HALT: &str = "TINFIRM_TEST_VM_RESTART_HALT";

/// The hosts of the VM restart test: the fake driver keeps its VMs in a file, so the driver
/// of the host that restarted has them, and they outlive the host that is killed. With
/// `publish`, the driver names each VM's port in `describe` (ADR-0112).
fn restart_setup(dir: &std::path::Path, publish: bool) -> HostSetup {
    let state = dir.join("vms.json").to_string_lossy().into_owned();
    let mut env = vec![("FAKE_VM_STATE", state.as_str())];
    if publish {
        env.push(("FAKE_VM_PUBLISH", "1"));
    }
    HostSetup::vm(&dir.join("driver.log"), &env)
}

/// Host A of the VM restart tests, in a process of its own that the test kills as a crash
/// would (SIGKILL): run only by those tests.
#[test]
#[ignore = "host A of the VM restart tests, which start it"]
fn vm_restart_test_host_a() {
    let (Ok(dir), Ok(url)) = (std::env::var(RESTART_DIR), std::env::var(RESTART_URL)) else {
        return;
    };
    let publish = std::env::var(RESTART_PUBLISH).is_ok();
    let dir = std::path::PathBuf::from(dir);
    tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .unwrap()
        .block_on(async {
            let mut setup = restart_setup(&dir, publish);
            if std::env::var_os(RESTART_HALT).is_some() {
                let marker = dir.join("halted");
                setup.options = Some(Box::new(move |opts| {
                    opts.halt_at = Some(tinfirm_runner_host::run::HaltAt {
                        step: tinfirm_runner_host::run::EndStep::Decided,
                        marker,
                        resume: false,
                    });
                }));
            }
            let _host = start_host_at(&dir.join("host"), &url, setup).await;
            std::future::pending::<()>().await;
        });
}

/// Host A of the VM restart tests ([`vm_restart_test_host_a`]), on `dir`, connecting to `url`.
fn vm_host_a(dir: &std::path::Path, url: &str, publish: bool) -> HostProcess {
    vm_host_a_halting(dir, url, publish, false)
}

/// [`vm_host_a`]; with `halt`, its run halts once its outcome is decided ([`RESTART_HALT`]).
fn vm_host_a_halting(dir: &std::path::Path, url: &str, publish: bool, halt: bool) -> HostProcess {
    let mut command = std::process::Command::new(std::env::current_exe().unwrap());
    command
        .args([
            "vm_restart_test_host_a",
            "--exact",
            "--ignored",
            "--nocapture",
        ])
        .env(RESTART_DIR, dir)
        .env(RESTART_URL, url)
        .stdout(std::process::Stdio::null());
    if publish {
        command.env(RESTART_PUBLISH, "1");
    }
    if halt {
        command.env(RESTART_HALT, "1");
    }
    HostProcess::spawn(command)
}

/// A run in a VM whose host is killed and started again: host B takes it back. With `publish`,
/// the run's record keeps the VM's port and host B dials it there; without, the record has no
/// port, as one written before the port existed, and host B dials `--vm-port`. The VM's bridge
/// is its front's, and host B gives it a new front, which it dials for; with `legacy`, host A's
/// record is made one of the version before, whose VMs' bridges were its shared listener's, and
/// host B takes the run back through its own shared listener.
async fn a_host_that_restarted_takes_back_the_run(publish: bool, legacy: bool) {
    let repo = TestRepo::new();
    let mut server = FakeServer::start().await;
    let dir = tempfile::tempdir().unwrap();
    let mut host_a = vm_host_a(dir.path(), &server.url, publish);
    let mut conn = server.accept().await;
    conn.handshake(1).await;
    let spec = AssignSpec::new("slow", Some(&repo.url));
    conn.send(spec.to_json());
    conn.wait_running(spec.run_id).await;
    let record = dir
        .path()
        .join(format!("host/data/runs/{}.json", spec.run_id));
    assert!(record.exists(), "no record of the run");
    conn.until_seq(spec.run_id, 3).await;
    // One front for the VM: it holds the VM's bridge.
    assert_eq!(fronts_of(host_a.id()).len(), 1);
    host_a.crash();
    let log = dir.path().join("driver.log");
    let creates = calls_of(&vm_driver_calls(&log), "create").len();
    let vm_id = {
        let state: Vec<Value> =
            serde_json::from_slice(&std::fs::read(dir.path().join("vms.json")).unwrap()).unwrap();
        let running: Vec<&Value> = state.iter().filter(|vm| vm["state"] == "running").collect();
        assert_eq!(running.len(), 1, "{state:#?}");
        running[0]["id"].as_str().unwrap().to_string()
    };
    // The record keeps the port the driver named, or none.
    let kept: Value = serde_json::from_slice(&std::fs::read(&record).unwrap()).unwrap();
    // The record keeps the VM's bridge's own identity, and no listener: the VM's bridge listens,
    // and its record's sandbox says where. The VM's user data has that identity's pin, and no
    // address of this host.
    let calls = vm_driver_calls(&log);
    let user_data = &calls_of(&calls, "create")[0]["params"]["userData"]["env"];
    assert!(
        user_data.get(tinfirm_bridge::ENV_ADDR).is_none(),
        "{user_data}"
    );
    assert!(
        user_data[tinfirm_bridge::ENV_PIN].is_string(),
        "{user_data}"
    );
    let bridge = &kept["bridge"];
    assert!(
        bridge["cert"].is_string() && bridge["key"].is_string(),
        "{kept}"
    );
    for listener in ["ip", "port", "peer"] {
        assert!(bridge.get(listener).is_none(), "{kept}");
    }
    let published = calls_of(&vm_driver_calls(&log), "published")
        .first()
        .map(|c| c["params"]["port"].clone());
    match published {
        Some(port) => {
            assert!(publish);
            assert_eq!(kept["sandbox"]["port"], port, "{kept}");
            assert_ne!(port, 7443);
        }
        None => {
            assert!(!publish);
            assert!(kept["sandbox"].get("port").is_none(), "{kept}");
        }
    }

    if legacy {
        make_record_of_the_version_before(&dir.path().join("host/data"), spec.run_id);
        let kept: Value = serde_json::from_slice(&std::fs::read(&record).unwrap()).unwrap();
        assert!(kept.get("bridge").is_none(), "{kept}");
    }

    // Nodes with one slot, which host A's VM holds: no room is free. Host B's start check, as
    // `run --executor vm` makes it, counts that VM as its own and lets it start.
    {
        let paths = tinfirm_runner_host::paths::Paths::new(
            dir.path().join("host/config"),
            dir.path().join("host/data"),
        );
        let (_, state) = tinfirm_runner_host::config::HostStateFile::load(&paths);
        let own = state.runner_host_id.map(|id| id.to_string());
        assert_eq!(own, Some(server.runner_host_id.to_string()));
        let state_file = dir.path().join("vms.json").to_string_lossy().into_owned();
        let vms = tinfirm_runner_host::vm::Vms::new(vm_options(
            &log,
            &[("FAKE_VM_STATE", &state_file), ("FAKE_VM_SLOTS", "1")],
        ));
        let (_, verified, held) = vms.check(1, own.as_deref()).await.unwrap();
        assert_eq!((verified.max_vms, held), (Some(0), 1));
    }
    // Host B dials the VM's bridge, as A did, and takes the run back.
    let host = start_host_at(
        &dir.path().join("host"),
        &server.url,
        restart_setup(dir.path(), publish),
    )
    .await;
    let shared = match legacy {
        true => Some(shared_listener_addr(&host.host).await),
        false => None,
    };
    let mut conn = server.accept().await;
    let hello = conn.handshake(1).await;
    assert_eq!(
        hello["activeRuns"][0]["runId"],
        spec.run_id.to_string(),
        "{hello}"
    );
    let t = conn.until_finished(spec.run_id).await;
    t.assert_no_secrets();
    let finished = t.finished();
    assert_eq!(finished["outcome"], "FAILED", "{}", t.text());
    assert_eq!(finished["failureClass"], "INFRA");
    assert_eq!(finished["git"][0]["pushed"], true, "{}", t.text());
    assert_eq!(
        repo.file_at("agent/TEST-1", "slow.txt").as_deref(),
        Some("work in progress\n")
    );
    // The same VM, deleted by host B; no other was created for the run.
    let calls = vm_driver_calls(&log);
    assert_eq!(calls_of(&calls, "create").len(), creates, "{calls:#?}");
    assert!(deleted(&calls, &vm_id), "{calls:#?}");
    assert!(!record.exists());
    // Host B's shared listener serves only a record of the version before, and closes once
    // that run has ended.
    match shared {
        Some(addr) => until_the_shared_listener_closes(&host.host, addr).await,
        None => assert!(
            host.host.started_bridge().await.is_none(),
            "a shared listener without a record of the version before"
        ),
    }
    host.shutdown.cancel();
    host.handle.await.unwrap().unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_host_that_restarted_takes_back_the_run_in_its_vm() {
    with_timeout(180, a_host_that_restarted_takes_back_the_run(false, false)).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_host_that_restarted_dials_the_port_its_record_keeps() {
    with_timeout(180, a_host_that_restarted_takes_back_the_run(true, false)).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_vm_run_of_a_host_before_fronts_is_taken_back_through_the_shared_listener() {
    with_timeout(180, a_host_that_restarted_takes_back_the_run(false, true)).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_host_killed_in_the_end_of_a_vms_run_is_finished_by_the_next_with_the_agents_outcome() {
    with_timeout(180, async {
        let repo = TestRepo::new();
        let mut server = FakeServer::start().await;
        let dir = tempfile::tempdir().unwrap();
        let mut host_a = vm_host_a_halting(dir.path(), &server.url, false, true);
        let mut conn = server.accept().await;
        conn.handshake(1).await;
        let spec = AssignSpec::new("end-window", Some(&repo.url));
        conn.send(spec.to_json());
        // The work came back from the VM, the VM went, and the outcome is in the record.
        let marker = dir.path().join("halted");
        let deadline = std::time::Instant::now() + Duration::from_secs(90);
        while !marker.exists() {
            assert!(std::time::Instant::now() < deadline, "host A never halted");
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        let record = dir
            .path()
            .join(format!("host/data/runs/{}.json", spec.run_id));
        let kept: Value = serde_json::from_slice(&std::fs::read(&record).unwrap()).unwrap();
        assert_eq!(kept["collected"], true, "{kept:#}");
        assert!(kept["end"]["outcome"].is_object(), "{kept:#}");
        host_a.crash();
        let log = dir.path().join("driver.log");
        // Host A deleted the run's VM before it halted.
        assert_eq!(
            calls_of(&vm_driver_calls(&log), "delete").len(),
            1,
            "{:#?}",
            vm_driver_calls(&log)
        );
        assert!(repo.branch_head("agent/TEST-1").is_none());

        // Host B takes the run back from its disk: it needs no VM, and creates none.
        let creates = calls_of(&vm_driver_calls(&log), "create").len();
        let host = start_host_at(
            &dir.path().join("host"),
            &server.url,
            restart_setup(dir.path(), false),
        )
        .await;
        let mut conn = server.accept().await;
        let hello = conn.handshake(1).await;
        assert_eq!(hello["activeRuns"][0]["runId"], spec.run_id.to_string());
        let t = conn.until_finished(spec.run_id).await;
        t.assert_no_secrets();
        let finished = t.finished();
        assert_eq!(finished["outcome"], "SUCCEEDED", "{}", t.text());
        assert_eq!(finished["usage"]["outputTokens"], 20, "{}", t.text());
        assert_eq!(finished["git"][0]["pushed"], true, "{}", t.text());
        assert!(
            finished["summary"]
                .as_str()
                .is_some_and(|s| s.contains("Done: the work is in done.txt.")),
            "{}",
            t.text()
        );
        assert_eq!(
            repo.file_at("agent/TEST-1", "done.txt").as_deref(),
            Some("the finished work\n")
        );
        let calls = vm_driver_calls(&log);
        assert_eq!(calls_of(&calls, "create").len(), creates, "{calls:#?}");
        let state: Vec<Value> =
            serde_json::from_slice(&std::fs::read(dir.path().join("vms.json")).unwrap()).unwrap();
        assert!(
            state.iter().all(|vm| vm["state"] != "running"),
            "{state:#?}"
        );
        assert!(!record.exists());
        assert!(!host.paths.workspace(spec.run_id).exists());
        host.shutdown.cancel();
        host.handle.await.unwrap().unwrap();
    })
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_vms_front_that_ends_during_its_run_is_replaced_once_and_the_work_is_saved() {
    with_timeout(180, async {
        let repo = TestRepo::new();
        let mut server = FakeServer::start().await;
        let dir = tempfile::tempdir().unwrap();
        let mut host_a = vm_host_a(dir.path(), &server.url, false);
        let mut conn = server.accept().await;
        conn.handshake(1).await;
        let spec = AssignSpec::new("slow", Some(&repo.url));
        conn.send(spec.to_json());
        conn.wait_running(spec.run_id).await;
        conn.until_seq(spec.run_id, 3).await;
        let fronts = fronts_of(host_a.id());
        assert_eq!(fronts.len(), 1, "one front for the run's VM: {fronts:?}");
        kill_front(fronts[0]);
        // A new front dials the VM's bridge and takes its session back: the agent stops, and
        // the work comes back.
        let t = conn.until_finished(spec.run_id).await;
        t.assert_no_secrets();
        let finished = t.finished();
        assert_eq!(finished["outcome"], "FAILED", "{}", t.text());
        assert_eq!(finished["failureClass"], "INFRA");
        let message = finished["failureMessage"].as_str().unwrap();
        assert!(
            message.contains("front process ended during the run")
                && message.contains("its work so far was saved"),
            "{message}"
        );
        assert_eq!(finished["git"][0]["pushed"], true, "{}", t.text());
        assert_eq!(
            repo.file_at("agent/TEST-1", "slow.txt").as_deref(),
            Some("work in progress\n")
        );
        // The run's one VM, deleted after it; no other was created.
        let calls = vm_driver_calls(&dir.path().join("driver.log"));
        assert_eq!(calls_of(&calls, "create").len(), 1, "{calls:#?}");
        let deadline = std::time::Instant::now() + Duration::from_secs(30);
        while calls_of(&vm_driver_calls(&dir.path().join("driver.log")), "delete").is_empty() {
            assert!(
                std::time::Instant::now() < deadline,
                "the run's VM was not deleted"
            );
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        host_a.crash();
    })
    .await;
}

// ----- cold starts (crate::pool) -----------------------------------------------------------

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn without_ready_vms_each_run_creates_its_vm_and_none_is_kept() {
    with_timeout(120, async {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("driver.log");
        let mut server = FakeServer::start().await;
        let host = start_host(&server.url, HostSetup::vm(&log, &[])).await;
        assert!(host.host.ready_vms().is_none());
        let mut conn = server.accept().await;
        conn.handshake(1).await;
        // Until a run asks, no VM is created.
        tokio::time::sleep(Duration::from_millis(500)).await;
        assert!(calls_of(&vm_driver_calls(&log), "create").is_empty());

        // Two runs at once: each waits for a VM of its own. (The first's transcript takes the
        // frames of both until it ends, the second's finish too if it came first.)
        let first = AssignSpec::new("bridge-env", None);
        let second = AssignSpec::new("bridge-env", None);
        conn.send(first.to_json());
        conn.send(second.to_json());
        let t = conn.until_finished(first.run_id).await;
        assert_eq!(t.finished()["outcome"], "SUCCEEDED", "{}", t.text());
        assert!(t.text().contains("the run started cold"), "{}", t.text());
        let second_id = second.run_id.to_string();
        let finished = match t
            .frames
            .iter()
            .find(|f| f["type"] == "run.finished" && f["runId"] == second_id)
        {
            Some(finished) => finished.clone(),
            None => conn.take_run("run.finished", second.run_id).await,
        };
        assert_eq!(finished["outcome"], "SUCCEEDED", "{finished}");
        // Each VM is deleted after its run, and no other is created.
        let deadline = tokio::time::Instant::now() + Duration::from_secs(20);
        while !(deleted(&vm_driver_calls(&log), "vm-1") && deleted(&vm_driver_calls(&log), "vm-2"))
        {
            assert!(
                tokio::time::Instant::now() < deadline,
                "the VMs were not deleted"
            );
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
        let calls = vm_driver_calls(&log);
        assert_eq!(calls_of(&calls, "create").len(), 2, "{calls:#?}");
        host.shutdown.cancel();
        host.handle.await.unwrap().unwrap();
    })
    .await;
}

/// A driver that can make no VM (a node whose firewall table is missing) fails the run whose
/// create it refuses, with its cause. The host then
/// asks the driver's `verify`, finds problems and no room, and rejects every new run with the
/// cause instead of failing it, so that the runs wait in the server's queue; no VM is asked for
/// meanwhile. Once the driver is fixed, the host's own recheck finds it, and a run runs.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_driver_that_can_make_no_vm_fails_one_run_and_the_host_takes_none_until_it_can() {
    with_timeout(120, async {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("driver.log");
        let broken = dir.path().join("broken");
        let broken_path = broken.to_string_lossy().into_owned();
        let mut options = vm_options(&log, &[("FAKE_VM_BROKEN", &broken_path)]);
        options.recheck = Duration::from_millis(200);
        let mut server = FakeServer::start().await;
        let host = start_host(&server.url, HostSetup::vm_with(options)).await;
        let mut conn = server.accept().await;
        conn.handshake(1).await;
        std::fs::write(
            &broken,
            r#"["node node-1: the node's own firewall table (inet tinfirm_node) is not loaded"]"#,
        )
        .unwrap();

        // The run whose create fails: it fails, and says why.
        let first = AssignSpec::new("bridge-env", None);
        conn.send(first.to_json());
        let t = conn.until_finished(first.run_id).await;
        assert_eq!(t.finished()["outcome"], "FAILED", "{}", t.text());
        assert_eq!(t.finished()["failureClass"], "INFRA");
        assert!(
            t.text().contains("firewall table (inet tinfirm_node)"),
            "{}",
            t.text()
        );

        // The next runs are rejected with the cause, and no VM is asked for.
        for _ in 0..2 {
            let spec = AssignSpec::new("bridge-env", None);
            conn.send(spec.to_json());
            let rejected = conn.take_run("run.rejected", spec.run_id).await;
            assert_eq!(rejected["code"], "NO_FREE_SLOT", "{rejected}");
            let reason = rejected["reason"].as_str().unwrap();
            assert!(
                reason.contains("the VM driver can make no VM now"),
                "{reason}"
            );
            assert!(
                reason.contains("firewall table (inet tinfirm_node)"),
                "{reason}"
            );
        }
        let calls = vm_driver_calls(&log);
        assert_eq!(calls_of(&calls, "create").len(), 1, "{calls:#?}");

        // Fixed: the host's own recheck finds it without a run, and the next run runs.
        std::fs::remove_file(&broken).unwrap();
        let fixed = vm_driver_calls(&log).len();
        let deadline = tokio::time::Instant::now() + Duration::from_secs(20);
        while calls_of(&vm_driver_calls(&log)[fixed..], "verify").is_empty() {
            assert!(
                tokio::time::Instant::now() < deadline,
                "the host did not ask the driver again"
            );
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        // Its answer is in.
        tokio::time::sleep(Duration::from_millis(500)).await;
        let spec = AssignSpec::new("bridge-env", None);
        conn.send(spec.to_json());
        let id = spec.run_id.to_string();
        let answer = conn
            .take_where("the run's accept or rejection", |f| {
                f["runId"] == id && (f["type"] == "run.accepted" || f["type"] == "run.rejected")
            })
            .await;
        assert_eq!(answer["type"], "run.accepted", "{answer}");
        let t = conn.until_finished(spec.run_id).await;
        assert_eq!(t.finished()["outcome"], "SUCCEEDED", "{}", t.text());
        host.shutdown.cancel();
        host.handle.await.unwrap().unwrap();
    })
    .await;
}

/// A driver whose `verify` is clean after a failed create: the failure was the run's own, and
/// the host goes on taking runs.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_create_that_fails_for_the_run_alone_keeps_the_host_taking_runs() {
    with_timeout(120, async {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("driver.log");
        let options = vm_options(
            &log,
            &[(
                "FAKE_VM_CREATE_FAILS",
                "the user data is over the provider's limit",
            )],
        );
        let mut server = FakeServer::start().await;
        let host = start_host(&server.url, HostSetup::vm_with(options)).await;
        let mut conn = server.accept().await;
        conn.handshake(1).await;
        for _ in 0..2 {
            let spec = AssignSpec::new("bridge-env", None);
            conn.send(spec.to_json());
            conn.take_run("run.accepted", spec.run_id).await;
            let t = conn.until_finished(spec.run_id).await;
            assert_eq!(t.finished()["outcome"], "FAILED", "{}", t.text());
            assert!(
                t.text().contains("over the provider's limit"),
                "{}",
                t.text()
            );
        }
        // Each failed create was followed by a verify, which was clean.
        let calls = vm_driver_calls(&log);
        assert_eq!(calls_of(&calls, "create").len(), 2, "{calls:#?}");
        host.shutdown.cancel();
        host.handle.await.unwrap().unwrap();
    })
    .await;
}

/// A `verify` that fails, or that has not answered yet, after a failed create tells nothing:
/// the host goes on taking runs, each failing at its create as before, and the failed run's
/// report waits at most `check_wait` for the driver.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_verify_that_fails_or_is_slow_after_a_failed_create_keeps_the_host_taking_runs() {
    with_timeout(120, async {
        for mode in ["fail", "slow 5000"] {
            let dir = tempfile::tempdir().unwrap();
            let log = dir.path().join("driver.log");
            let verify = dir.path().join("verify");
            let verify_path = verify.to_string_lossy().into_owned();
            let mut options = vm_options(
                &log,
                &[
                    ("FAKE_VM_CREATE_FAILS", "the provider refused the VM"),
                    ("FAKE_VM_VERIFY", &verify_path),
                ],
            );
            options.check_wait = Duration::from_millis(200);
            let mut server = FakeServer::start().await;
            let host = start_host(&server.url, HostSetup::vm_with(options)).await;
            let mut conn = server.accept().await;
            conn.handshake(1).await;
            std::fs::write(&verify, mode).unwrap();
            for _ in 0..2 {
                let spec = AssignSpec::new("bridge-env", None);
                let sent = std::time::Instant::now();
                conn.send(spec.to_json());
                conn.take_run("run.accepted", spec.run_id).await;
                let t = conn.until_finished(spec.run_id).await;
                assert_eq!(t.finished()["outcome"], "FAILED", "{mode}: {}", t.text());
                assert!(
                    t.text().contains("the provider refused the VM"),
                    "{mode}: {}",
                    t.text()
                );
                // Not the 5 s of the slow verify.
                assert!(
                    sent.elapsed() < Duration::from_secs(4),
                    "{mode}: {:?}",
                    sent.elapsed()
                );
            }
            host.shutdown.cancel();
            host.handle.await.unwrap().unwrap();
        }
    })
    .await;
}

/// While the driver can make no VM and its `verify` is slow, a new run is rejected within
/// `check_wait` with the cause that is known; the state ends when `verify` answers clean.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn with_a_slow_verify_a_run_is_rejected_at_once_with_the_known_cause() {
    with_timeout(120, async {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("driver.log");
        let broken = dir.path().join("broken");
        let verify = dir.path().join("verify");
        let (broken_path, verify_path) = (
            broken.to_string_lossy().into_owned(),
            verify.to_string_lossy().into_owned(),
        );
        let mut options = vm_options(
            &log,
            &[
                ("FAKE_VM_BROKEN", &broken_path),
                ("FAKE_VM_VERIFY", &verify_path),
            ],
        );
        options.recheck = Duration::from_millis(200);
        options.check_wait = Duration::from_millis(300);
        let mut server = FakeServer::start().await;
        let host = start_host(&server.url, HostSetup::vm_with(options)).await;
        let mut conn = server.accept().await;
        conn.handshake(1).await;
        std::fs::write(&broken, r#"["node node-1: the firewall table is missing"]"#).unwrap();
        let first = AssignSpec::new("bridge-env", None);
        conn.send(first.to_json());
        let t = conn.until_finished(first.run_id).await;
        assert_eq!(t.finished()["outcome"], "FAILED", "{}", t.text());

        // The driver's verify now takes 3 s: the run is rejected within the bound.
        std::fs::write(&verify, "slow 3000").unwrap();
        tokio::time::sleep(Duration::from_millis(400)).await;
        let spec = AssignSpec::new("bridge-env", None);
        let sent = std::time::Instant::now();
        conn.send(spec.to_json());
        let rejected = conn.take_run("run.rejected", spec.run_id).await;
        assert!(
            sent.elapsed() < Duration::from_secs(2),
            "{:?}",
            sent.elapsed()
        );
        let reason = rejected["reason"].as_str().unwrap();
        assert!(reason.contains("the firewall table is missing"), "{reason}");

        // Fixed: once a verify answers clean, a run is taken again.
        std::fs::remove_file(&broken).unwrap();
        std::fs::remove_file(&verify).unwrap();
        let deadline = tokio::time::Instant::now() + Duration::from_secs(30);
        loop {
            let spec = AssignSpec::new("bridge-env", None);
            conn.send(spec.to_json());
            let id = spec.run_id.to_string();
            let answer = conn
                .take_where("the run's accept or rejection", |f| {
                    f["runId"] == id && (f["type"] == "run.accepted" || f["type"] == "run.rejected")
                })
                .await;
            if answer["type"] == "run.accepted" {
                let t = conn.until_finished(spec.run_id).await;
                assert_eq!(t.finished()["outcome"], "SUCCEEDED", "{}", t.text());
                break;
            }
            assert!(
                tokio::time::Instant::now() < deadline,
                "the host did not take runs again: {answer}"
            );
            tokio::time::sleep(Duration::from_millis(300)).await;
        }
        host.shutdown.cancel();
        host.handle.await.unwrap().unwrap();
    })
    .await;
}

/// A health check is older evidence than a VM made while its `verify` ran: a failed create
/// starts a slow `verify` while the driver can make no VM; the driver is fixed and the next
/// run's VM is made; then the slow answer "no VM" comes. The host still takes runs.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_no_vm_answer_older_than_a_vm_that_was_made_does_not_stop_the_host() {
    with_timeout(120, async {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("driver.log");
        let broken = dir.path().join("broken");
        let verify = dir.path().join("verify");
        let (broken_path, verify_path) = (
            broken.to_string_lossy().into_owned(),
            verify.to_string_lossy().into_owned(),
        );
        let mut options = vm_options(
            &log,
            &[
                ("FAKE_VM_BROKEN", &broken_path),
                ("FAKE_VM_VERIFY", &verify_path),
            ],
        );
        options.check_wait = Duration::from_millis(200);
        let mut server = FakeServer::start().await;
        let host = start_host(&server.url, HostSetup::vm_with(options)).await;
        let mut conn = server.accept().await;
        conn.handshake(1).await;
        std::fs::write(&verify, "slow 3000").unwrap();
        std::fs::write(&broken, r#"["node node-1: the firewall table is missing"]"#).unwrap();

        // The create fails; its check's verify takes 3 s, and will answer "no VM".
        let first = AssignSpec::new("bridge-env", None);
        let sent = std::time::Instant::now();
        conn.send(first.to_json());
        let t = conn.until_finished(first.run_id).await;
        assert_eq!(t.finished()["outcome"], "FAILED", "{}", t.text());
        assert!(
            sent.elapsed() < Duration::from_secs(2),
            "{:?}",
            sent.elapsed()
        );

        // Fixed while that verify runs: the next run's VM is made.
        std::fs::remove_file(&broken).unwrap();
        let second = AssignSpec::new("bridge-env", None);
        conn.send(second.to_json());
        let t = conn.until_finished(second.run_id).await;
        assert_eq!(t.finished()["outcome"], "SUCCEEDED", "{}", t.text());

        // The slow answer has come by now; it is older than the VM, and changes nothing.
        let wait = Duration::from_millis(3500).saturating_sub(sent.elapsed());
        tokio::time::sleep(wait).await;
        let third = AssignSpec::new("bridge-env", None);
        conn.send(third.to_json());
        let id = third.run_id.to_string();
        let answer = conn
            .take_where("the run's accept or rejection", |f| {
                f["runId"] == id && (f["type"] == "run.accepted" || f["type"] == "run.rejected")
            })
            .await;
        assert_eq!(answer["type"], "run.accepted", "{answer}");
        let t = conn.until_finished(third.run_id).await;
        assert_eq!(t.finished()["outcome"], "SUCCEEDED", "{}", t.text());
        host.shutdown.cancel();
        host.handle.await.unwrap().unwrap();
    })
    .await;
}

/// A run of protocol 2, as a host that lists `host.health` speaks it.
fn v2_spec() -> AssignSpec<'static> {
    let mut spec = AssignSpec::new("bridge-env", None);
    spec.protocol_version = 2;
    spec
}

/// A host of protocol 2 with a VM per run.
fn v2_vm(options: tinfirm_runner_host::vm::VmOptions) -> HostSetup {
    let mut setup = HostSetup::vm_with(options);
    setup.protocol_version = 2;
    setup
}

/// Breaks the fake driver with `cause` and runs one assignment, whose create fails: the host
/// then knows that its driver can make no VM.
async fn break_the_driver(conn: &mut Conn, broken: &std::path::Path, cause: &str) {
    std::fs::write(broken, json!([cause]).to_string()).unwrap();
    let first = v2_spec();
    conn.send(first.to_json());
    // Taken alone: the run's other frames stay, and so does a `host.health` among them.
    let finished = conn.take_run("run.finished", first.run_id).await;
    assert_eq!(finished["outcome"], "FAILED", "{finished}");
}

/// The next `host.health`, checked against the schema.
async fn next_health(conn: &mut Conn) -> Value {
    let frame = conn.take("host.health").await;
    assert_schema_valid_version(&frame, 2);
    frame
}

/// No `host.health` within `wait`.
async fn no_health(conn: &mut Conn, wait: Duration) {
    if let Ok(frame) = tokio::time::timeout(wait, conn.take("host.health")).await {
        panic!("unexpected {frame}");
    }
}

/// ADR-0117: a host with a VM per run lists `host.health`, and tells a server that lists it
/// when its driver can make no VM, when the cause changes, after a reconnect while the state
/// holds (once the server's answer to the hello is complete), and once when it takes runs
/// again; nothing more while it is healthy. It still rejects a run that comes meanwhile.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_host_whose_driver_can_make_no_vm_says_so_to_a_server_that_takes_host_health() {
    with_timeout(120, async {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("driver.log");
        let broken = dir.path().join("broken");
        let broken_path = broken.to_string_lossy().into_owned();
        let mut options = vm_options(&log, &[("FAKE_VM_BROKEN", &broken_path)]);
        options.recheck = Duration::from_millis(200);
        let mut server = FakeServer::start().await;
        let host = start_host(&server.url, v2_vm(options)).await;
        let mut conn = server.accept().await;
        let hello = conn.handshake_listing(1, &["host.health"]).await;
        assert!(
            hello["features"]
                .as_array()
                .unwrap()
                .contains(&json!("host.health")),
            "{hello}"
        );
        // Healthy, and never otherwise on this connection: nothing.
        no_health(&mut conn, Duration::from_millis(500)).await;

        break_the_driver(
            &mut conn,
            &broken,
            "node node-1: the firewall table is missing",
        )
        .await;
        let unhealthy = next_health(&mut conn).await;
        assert_eq!(
            unhealthy["problems"][0]["code"], "VM_DRIVER_NO_VM",
            "{unhealthy}"
        );
        let message = unhealthy["problems"][0]["message"].as_str().unwrap();
        assert!(
            message.contains("the firewall table is missing"),
            "{message}"
        );
        assert!(unhealthy["since"].is_string(), "{unhealthy}");
        let since = unhealthy["since"].clone();
        // A run that still comes is rejected, as before.
        let spec = v2_spec();
        conn.send(spec.to_json());
        let rejected = conn.take_run("run.rejected", spec.run_id).await;
        assert_eq!(rejected["code"], "NO_FREE_SLOT", "{rejected}");

        // Another cause: one frame with it, at least 5 s after the last, with the same start.
        let changed_at = std::time::Instant::now();
        std::fs::write(
            &broken,
            json!(["node node-1: the disk is full"]).to_string(),
        )
        .unwrap();
        let changed = next_health(&mut conn).await;
        let message = changed["problems"][0]["message"].as_str().unwrap();
        assert!(message.contains("the disk is full"), "{message}");
        assert_eq!(changed["since"], since);
        assert!(changed_at.elapsed() < Duration::from_secs(10));

        // A new connection starts healthy on the server's side: the host says it again, once
        // the server's answer to the hello is complete (`welcome.done` from a server that
        // lists `run.git.revoke`).
        conn.kill();
        while conn.next().await.is_some() {}
        let mut conn = server.accept().await;
        conn.handshake_listing(1, &["run.git.revoke", "host.health"])
            .await;
        no_health(&mut conn, Duration::from_millis(500)).await;
        conn.send(json!({"type": "welcome.done"}));
        let again = next_health(&mut conn).await;
        assert_eq!(again["problems"][0]["code"], "VM_DRIVER_NO_VM", "{again}");
        assert!(
            again["problems"][0]["message"]
                .as_str()
                .unwrap()
                .contains("the disk is full"),
            "{again}"
        );

        // Fixed: one frame without problems, then nothing more.
        std::fs::remove_file(&broken).unwrap();
        let healthy = next_health(&mut conn).await;
        assert_eq!(healthy["problems"], json!([]), "{healthy}");
        assert!(healthy.get("since").is_none(), "{healthy}");
        no_health(&mut conn, Duration::from_secs(6)).await;
        host.shutdown.cancel();
        host.handle.await.unwrap().unwrap();
    })
    .await;
}

/// ADR-0117: a server that does not list `host.health` in `welcome.features` (an older one)
/// gets no `host.health`: the host rejects the runs, as before.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_server_without_host_health_gets_no_health_frame() {
    with_timeout(120, async {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("driver.log");
        let broken = dir.path().join("broken");
        let broken_path = broken.to_string_lossy().into_owned();
        let mut options = vm_options(&log, &[("FAKE_VM_BROKEN", &broken_path)]);
        options.recheck = Duration::from_millis(200);
        let mut server = FakeServer::start().await;
        let host = start_host(&server.url, v2_vm(options)).await;
        let mut conn = server.accept().await;
        conn.handshake_listing(1, &["run.git.revoke", "run.git.refresh"])
            .await;
        conn.send(json!({"type": "welcome.done"}));
        break_the_driver(
            &mut conn,
            &broken,
            "node node-1: the firewall table is missing",
        )
        .await;
        let spec = v2_spec();
        conn.send(spec.to_json());
        let rejected = conn.take_run("run.rejected", spec.run_id).await;
        assert_eq!(rejected["code"], "NO_FREE_SLOT", "{rejected}");
        std::fs::remove_file(&broken).unwrap();
        no_health(&mut conn, Duration::from_secs(2)).await;
        host.shutdown.cancel();
        host.handle.await.unwrap().unwrap();
    })
    .await;
}

/// A VM host whose bridge sessions end 2 s after their link is lost, so that a VM that dies
/// ends its run soon.
fn vm_host_losing_soon(log: &std::path::Path, env: &[(&str, &str)]) -> HostSetup {
    HostSetup {
        options: Some(Box::new(|opts| {
            opts.bridge
                .as_mut()
                .expect("a VM host has the bridge")
                .timing
                .gone_after = Duration::from_secs(2);
        })),
        ..HostSetup::vm(log, env)
    }
}

/// Now, in ms since the epoch, as the fake driver's log has it (`at`).
fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as u64
}

/// A VM that dies during its run (its VMM is killed, or its node reboots): the bridge's session
/// ends without the adapter's exit status, the driver then describes the VM as failed, and the
/// run ends as an infrastructure failure that names the VM, not as the agent's.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_vm_that_dies_during_its_run_fails_the_run_as_infra_and_names_the_vm() {
    with_timeout(120, async {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("driver.log");
        let die = dir.path().join("die");
        let die_env = die.to_string_lossy().into_owned();
        let mut server = FakeServer::start().await;
        let host = start_host(
            &server.url,
            vm_host_losing_soon(&log, &[("FAKE_VM_DIE", &die_env)]),
        )
        .await;
        let mut conn = server.accept().await;
        conn.handshake(1).await;
        let spec = AssignSpec::new("slow", None);
        conn.send(spec.to_json());
        conn.until_agent_says(spec.run_id, "tick 1 ").await;
        std::fs::write(&die, "").unwrap();
        let t = conn.until_finished(spec.run_id).await;
        let finished = t.finished();
        assert_eq!(finished["outcome"], "FAILED", "{finished:#}");
        assert_eq!(finished["failureClass"], "INFRA", "{finished:#}");
        let message = finished["failureMessage"].as_str().unwrap();
        assert!(
            message.contains(
                "The sandbox VM ended during the run (the provider reports the VM failed)"
            ),
            "{message}"
        );
        assert!(!message.contains("the agent process exited"), "{message}");
        let calls = vm_driver_calls(&log);
        assert_eq!(calls_of(&calls, "died").len(), 1, "{calls:#?}");
        assert!(deleted(&calls, "vm-1"), "{calls:#?}");
        host.shutdown.cancel();
        host.handle.await.unwrap().unwrap();
    })
    .await;
}

/// An adapter in a VM that exits by itself is the agent's end, as before: `PROTOCOL_ERROR` with
/// its last words, and the driver is not asked about the VM.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_agent_in_a_vm_that_exits_by_itself_is_reported_as_the_agents_end() {
    with_timeout(120, async {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("driver.log");
        let mut server = FakeServer::start().await;
        let host = start_host(&server.url, vm_host_losing_soon(&log, &[])).await;
        let mut conn = server.accept().await;
        conn.handshake(1).await;
        let spec = AssignSpec::new("crash", None);
        conn.send(spec.to_json());
        conn.wait_running(spec.run_id).await;
        let running = now_ms();
        let t = conn.until_finished(spec.run_id).await;
        let finished = t.finished();
        assert_eq!(finished["outcome"], "FAILED", "{finished:#}");
        assert_eq!(finished["failureClass"], "PROTOCOL_ERROR", "{finished:#}");
        let message = finished["failureMessage"].as_str().unwrap();
        assert!(message.contains("simulated crash"), "{message}");
        assert!(!message.contains("sandbox VM"), "{message}");
        // The VM was described while it booted, and never after its agent ran.
        let calls = vm_driver_calls(&log);
        let describes = calls_of(&calls, "describe");
        assert!(!describes.is_empty(), "{calls:#?}");
        assert!(
            describes
                .iter()
                .all(|c| c["at"].as_u64().unwrap() < running),
            "{calls:#?}"
        );
        assert!(deleted(&calls, "vm-1"), "{calls:#?}");
        host.shutdown.cancel();
        host.handle.await.unwrap().unwrap();
    })
    .await;
}

/// The fake driver standing in for this binary's node driver (ADR-0113, decision 5): the host
/// reads the hardening of its `verify` and asks it every `every`, and reports `vm-jail` from a
/// node configuration in `dir`, whose one node is reached over its local socket. The driver
/// adds the content of `hardened` to each `verify` while that file is there
/// (`FAKE_VM_HARDENED`); `env` sets more of its settings.
fn node_like(
    dir: &std::path::Path,
    log: &std::path::Path,
    hardened: &std::path::Path,
    every: Duration,
    env: &[(&str, &str)],
) -> tinfirm_runner_host::vm::VmOptions {
    let config = dir.join("node-driver.json");
    std::fs::write(
        &config,
        json!({"nodes": [{
            "name": "node-1",
            "socket": "/run/tinfirm-node-agent/agent.sock",
            "templates": ["sandbox-test"]
        }]})
        .to_string(),
    )
    .unwrap();
    let hardened = hardened.to_string_lossy().into_owned();
    let mut env = env.to_vec();
    env.push(("FAKE_VM_HARDENED", &hardened));
    let mut options = vm_options(log, &env);
    options.driver.builtin = Some(tinfirm_runner_host::vm::Builtin::Node { config });
    options.hardening_every = every;
    options
}

/// What the "nodes" report of their hardening from now on, written whole: the driver never
/// reads half a file.
fn set_mark(path: &std::path::Path, mark: Value) {
    let next = path.with_extension("next");
    std::fs::write(&next, mark.to_string()).unwrap();
    std::fs::rename(&next, path).unwrap();
}

/// The times of the driver's `verify` calls since the `from`th call of its log.
fn verify_times(log: &std::path::Path, from: usize) -> Vec<u64> {
    calls_of(&vm_driver_calls(log)[from..], "verify")
        .iter()
        .map(|c| c["at"].as_u64().unwrap())
        .collect()
}

/// Waits until the host closes `conn` by itself, with 1000; returns how long that took.
async fn closed_by_the_host(conn: &mut Conn) -> Duration {
    let started = std::time::Instant::now();
    while conn.next().await.is_some() {}
    let close = conn.close_frame.lock().unwrap().clone();
    assert_eq!(
        close.as_ref().map(|(code, _)| *code),
        Some(1000),
        "{close:?}"
    );
    started.elapsed()
}

/// ADR-0113, decision 5: with the node driver the host asks `verify` on its own every
/// `hardening_every`, one call at a time: a health check under way, here after a create that
/// failed, is not doubled, and a slow `verify` holds the next one back. An operator's own
/// driver is not asked on a schedule.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_node_driver_is_asked_for_its_hardening_on_its_interval_one_call_at_a_time() {
    with_timeout(120, async {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("driver.log");
        let hardened = dir.path().join("hardened");
        let verify = dir.path().join("verify");
        let verify_path = verify.to_string_lossy().into_owned();
        let options = node_like(
            dir.path(),
            &log,
            &hardened,
            Duration::from_millis(100),
            &[
                ("FAKE_VM_VERIFY", &verify_path),
                ("FAKE_VM_CREATE_FAILS", "the user data is over the limit"),
            ],
        );
        let mut server = FakeServer::start().await;
        let host = start_host(&server.url, v2_vm(options)).await;
        let mut conn = server.accept().await;
        conn.handshake(1).await;
        // On its interval, from the first call on: the driver's process starts with it.
        let deadline = tokio::time::Instant::now() + Duration::from_secs(20);
        while verify_times(&log, 0).is_empty() {
            assert!(
                tokio::time::Instant::now() < deadline,
                "the host did not ask the driver"
            );
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        let from = vm_driver_calls(&log).len();
        tokio::time::sleep(Duration::from_millis(1500)).await;
        let times = verify_times(&log, from);
        assert!(times.len() >= 5, "{times:?}");

        // A slow `verify` (400 ms), and runs whose create fails, each followed by a health
        // check: never a second call while one is under way.
        std::fs::write(&verify, "slow 400").unwrap();
        tokio::time::sleep(Duration::from_millis(500)).await;
        let from = vm_driver_calls(&log).len();
        for _ in 0..3 {
            let spec = v2_spec();
            conn.send(spec.to_json());
            let finished = conn.take_run("run.finished", spec.run_id).await;
            assert_eq!(finished["outcome"], "FAILED", "{finished}");
        }
        tokio::time::sleep(Duration::from_millis(1500)).await;
        let times = verify_times(&log, from);
        assert!(times.len() >= 2, "{times:?}");
        for pair in times.windows(2) {
            // Each call is logged when it comes; the one before answered 400 ms after its own.
            assert!(pair[1] - pair[0] >= 380, "two calls at once: {times:?}");
        }
        host.shutdown.cancel();
        host.handle.await.unwrap().unwrap();

        // An operator's own driver: no `verify` on a schedule.
        let log = dir.path().join("own.log");
        let mut options = vm_options(&log, &[]);
        options.hardening_every = Duration::from_millis(100);
        let mut server = FakeServer::start().await;
        let host = start_host(&server.url, v2_vm(options)).await;
        let mut conn = server.accept().await;
        conn.handshake(1).await;
        tokio::time::sleep(Duration::from_millis(1000)).await;
        assert!(
            verify_times(&log, 0).is_empty(),
            "{:#?}",
            vm_driver_calls(&log)
        );
        host.shutdown.cancel();
        host.handle.await.unwrap().unwrap();
    })
    .await;
}

/// The scheduled `verify` is a health check like any other: an answer with problems and no
/// room puts the host into the state where it takes no new run, before any run's create fails
/// for it, and the host tells a server that takes `host.health`.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_scheduled_verify_finds_that_the_driver_can_make_no_vm_before_a_run_fails() {
    with_timeout(120, async {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("driver.log");
        let hardened = dir.path().join("hardened");
        let broken = dir.path().join("broken");
        let broken_path = broken.to_string_lossy().into_owned();
        let options = node_like(
            dir.path(),
            &log,
            &hardened,
            Duration::from_millis(200),
            &[("FAKE_VM_BROKEN", &broken_path)],
        );
        let mut server = FakeServer::start().await;
        let host = start_host(&server.url, v2_vm(options)).await;
        let mut conn = server.accept().await;
        conn.handshake_listing(1, &["host.health"]).await;
        std::fs::write(
            &broken,
            r#"["node node-1: the node's own firewall table (inet tinfirm_node) is not loaded"]"#,
        )
        .unwrap();
        let unhealthy = next_health(&mut conn).await;
        assert_eq!(
            unhealthy["problems"][0]["code"], "VM_DRIVER_NO_VM",
            "{unhealthy}"
        );
        let spec = v2_spec();
        conn.send(spec.to_json());
        let rejected = conn.take_run("run.rejected", spec.run_id).await;
        assert_eq!(rejected["code"], "NO_FREE_SLOT", "{rejected}");
        assert!(
            calls_of(&vm_driver_calls(&log), "create").is_empty(),
            "no VM was asked for"
        );
        // Fixed: the next check finds it, and the host says so.
        std::fs::remove_file(&broken).unwrap();
        let healthy = next_health(&mut conn).await;
        assert_eq!(healthy["problems"], json!([]), "{healthy}");
        host.shutdown.cancel();
        host.handle.await.unwrap().unwrap();
    })
    .await;
}

/// ADR-0113, decision 5: a change of the nodes' hardening mark while the host runs reaches the
/// server by a new hello. A gain only once it held for two checks; a loss at once (within the
/// interval); "not known" changes nothing. The host closes the connection with 1000 and
/// connects again at once, and a run in progress goes on through it: the new hello lists it,
/// its frames come on the new connection without a second `run.accepted`, and it ends well.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_change_of_the_nodes_hardening_reaches_the_server_by_a_new_hello_and_a_run_goes_on() {
    with_timeout(120, async {
        const EVERY: Duration = Duration::from_millis(300);
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("driver.log");
        let hardened = dir.path().join("hardened");
        set_mark(&hardened, json!({"hardened": "yes"}));
        let options = node_like(dir.path(), &log, &hardened, EVERY, &[]);
        let mut server = FakeServer::start().await;
        let host = start_host(&server.url, v2_vm(options)).await;
        let mut conn = server.accept().await;
        let hello = conn.handshake(1).await;
        // Before the driver answered (the tests' host has no start check): `no`, left out.
        assert_eq!(hello["isolationTiers"], json!(["vm-jail"]), "{hello}");
        assert!(hello["hardened"].is_null(), "{hello}");
        let from = vm_driver_calls(&log).len();

        // The gain: after the second check that says `yes`.
        closed_by_the_host(&mut conn).await;
        assert!(
            verify_times(&log, from).len() >= 2,
            "{:#?}",
            vm_driver_calls(&log)
        );
        let mut conn = server.accept().await;
        let hello = conn.handshake(1).await;
        assert_eq!(hello["hardened"], "yes", "{hello}");
        assert_eq!(hello["isolationTiers"], json!(["vm-jail"]), "{hello}");

        // A run in progress.
        let mut spec = AssignSpec::new("gate", None);
        spec.protocol_version = 2;
        conn.send(spec.to_json());
        conn.take_run("run.accepted", spec.run_id).await;
        conn.wait_running(spec.run_id).await;

        // The loss: the host reconnects within the interval and the check's own time, and the
        // new hello leaves the mark out.
        set_mark(
            &hardened,
            json!({
                "hardened": "no",
                "notHardened": ["node node-1: io-uring: kernel.io_uring_disabled is 0, not 2"],
            }),
        );
        let took = closed_by_the_host(&mut conn).await;
        assert!(took < EVERY * 2 + Duration::from_secs(2), "{took:?}");
        let mut conn = server.accept().await;
        let hello = conn.handshake(1).await;
        assert!(hello["hardened"].is_null(), "{hello}");
        let active = hello["activeRuns"].as_array().unwrap();
        assert_eq!(active.len(), 1, "{hello}");
        assert_eq!(active[0]["runId"], spec.run_id.to_string());
        assert_eq!(active[0]["epoch"], 1);
        // The run goes on, on the new connection.
        conn.wait_running(spec.run_id).await;

        // "Not known" (no mark in `verify`): no new hello.
        std::fs::remove_file(&hardened).unwrap();
        let (connections, rehellos) = (
            host.host
                .connections
                .load(std::sync::atomic::Ordering::SeqCst),
            host.host.rehellos(),
        );
        tokio::time::sleep(EVERY * 4).await;
        assert_eq!(host.host.rehellos(), rehellos);
        assert_eq!(
            host.host
                .connections
                .load(std::sync::atomic::Ordering::SeqCst),
            connections
        );

        release(&host.paths, spec.run_id);
        let t = conn.until_finished(spec.run_id).await;
        assert_eq!(t.finished()["outcome"], "SUCCEEDED", "{}", t.text());
        assert!(
            !conn.frames.iter().any(|f| f["type"] == "run.accepted"),
            "accepted is not repeated"
        );
        host.shutdown.cancel();
        host.handle.await.unwrap().unwrap();
    })
    .await;
}
