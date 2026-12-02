# Runner protocol v2 on the runner hosts

How a runner host picks the runner protocol version, why it must speak v2, and what v2 carries.
How a conversation maps onto the protocol: [PLATFORM.md §11.1](../PLATFORM.md#111-the-runner). The
protocol itself: the schemas [`protocol/runner-v1.schema.json`](../../protocol/runner-v1.schema.json)
and [`protocol/runner-v2.schema.json`](../../protocol/runner-v2.schema.json), and the host's
[README](../../runner/README.md#protocol-versions).

## What changes with v2

| | v1 | v2 |
|---|---|---|
| Platform requests | `run.ask`, `run.repository_request`, `run.task_create` and their acks | one `run.request {kind: ASK \| ACCESS \| ARTIFACT \| NETWORK \| TOOL}` and one `run.request.ack` per request |
| Tools the agent sees | `ask_human`, `finish_run`, `request_repository`, `create_task`, `upload_attachment`, `list_repositories` | The platform tools `ask`, `finish`, `request_access`, `request_network_access` (only on a host with the egress proxy), `save_artifact` and `list_repositories`, as far as `run.assign.platformTools` names them; plus the server-executed tools of `run.assign.tools`: the systems' tools (`jira_get`, `jira_search`, …) and, while the agent's memory is on, `remember`, `forget` and `recall` |
| Documents | `upload_attachment` only | `/output` in the sandbox, saved as outputs of the conversation when the run ends (`run.finished.artifacts`), and `save_artifact` for files elsewhere and for links. The host refuses a file above `run --upload-max-bytes` (default 25 MiB, the server's default `TINFIRM_ATTACHMENT_MAX_FILE_SIZE`) before it reads it; set the two alike |
| `run.assign` | `task {id, key, title}` | `workItem {id, key, title}` and `job {id}`, which carry the conversation (PLATFORM.md §11.1); `tools[]`; `platformTools[]`, the platform tools the agent may use (`finish` and `list_repositories` always); `allowedHosts[]`, the network hosts approved for the conversation or the agent; `skills[]` (feature `run.skills`, below); and `agent.effort` unless it is the runtime's default |
| `hello.features` | none | The optional features the host implements: `run.steer`, `run.skills`, `run.git.revoke`, `host.health`, `run.event.retry` and others (below) |
| `hello.isolationTiers` | `container`, `gvisor` (and `microvm`, which no v1 host sends); all placed as `container` | The host's level of isolation: `machine`, `vm-jail`, `container`, or `gvisor` (placed as `container`); `microvm` is refused. Beside it `hardened` and `isolationStated` (below) |
| `welcome` | no version | `protocolVersion`: the version the server speaks |
| Usage (USAGE events, `run.finished.usage`) | cache writes counted in `inputTokens` | `cacheWriteTokens` apart from `inputTokens` |
| A run stopped at `limits.maxWallClockSeconds` | `GUARD_STOPPED`, as the other guards | `TIME_LIMIT`, which the server shows as a stop that a retry goes on from |

Epochs, leases, events, heartbeats, capacity settings, drain and reconnects are the same.

**Conversations run on v2 hosts only.** The server accepts a v1 host's connection, but gives it no
turn. A conversation that only v1 hosts may run waits with "Runner host … speaks runner protocol 1;
conversations run on hosts of protocol 2."

## What every v2 host does, whatever its release

A host's runner version (`hello.runnerVersion`, the release it was built from: `1.0.0`, or
`0.1.0-SNAPSHOT` between releases) is shown on its page and decides nothing
([ADR-0109](../adr/0109-runner-version-is-the-release-version.md)). Compatibility is the protocol
version and the features in `hello.features`. Two duties belong to protocol 2 itself, and no
feature names them, since no host of protocol 2 lacks them:

- **The model proxy is always on.** For a run whose model access is a gateway (the server's
  model relay, or a company's own gateway) the sandbox gets the proxy's address and a dummy key;
  the run's one-run token stays on the host. A run paid by a budget therefore goes to any v2 host.
- **The host sends its own token to the model relay.** Every request of the proxy to its
  server's origin carries the host's runner token in `X-Tinfirm-Runner-Token`, next to the run's
  token. The relay refuses a request without it, or with another host's, with `401`. Log the host
  in at the URL the runs reach (`--server`, the public URL): the proxy sends the token to that
  origin only.

So any runner release that speaks protocol 2 works with this server. A breaking change of the
wire would be protocol 3, and a new optional capability is a new feature name, whatever release
ships it.

## Choosing the version on a host

- `config.json` in the host's config directory holds `protocolVersion`; `login` writes 2, and
  a file from before this field means 2 as well. `tinfirm-runner-host run --protocol-version 1`
  (or the variable `TINFIRM_RUNNER_PROTOCOL_VERSION=1`) overrides it for that start; `run`
  logs the version it speaks in its `runner host starting` line.
- Keep the default, 2. A host set to 1 connects to the current server but takes no turn (above).

## Negotiation and the failure modes

- The host names its version in `hello.protocolVersion`. The server accepts 1 and 2 and
  answers with `welcome.protocolVersion` set to the host's version.
- A host started with version 2 that gets a `welcome` without `protocolVersion`, or with
  another version, is talking to a server that does not speak v2: it sends `error`
  `UNSUPPORTED_PROTOCOL`, closes with 1002 and exits non-zero. Its error names the mismatch
  and the `--protocol-version` to start it with instead. There is no fallback to v1 within a
  session, and no reconnect loop. With systemd (`Restart=always`) such a host restarts and
  fails the same way every few seconds until it is started with the right version or the
  server is upgraded: check the journal.
- A server that does not know the host's version at all refuses the `hello` with close code
  1002, which the host treats the same way (it says to update the host or to pass
  `--protocol-version 1`).

## Moving a host to v2

1. Find the hosts on v1: their `runner host starting` line shows `protocol_version` 1, and the
   conversations they could run wait with the reason above.
2. On each, set `"protocolVersion": 2` in `config.json` (or remove the field), and remove
   `--protocol-version 1` or `TINFIRM_RUNNER_PROTOCOL_VERSION=1` from its service file. A host
   whose service file passes no version still runs v1 while its `config.json` has
   `"protocolVersion": 1`.
3. `sudo systemctl reload tinfirm-runner` (or your unit's name): the host drains and starts
   again on v2. A host too old to speak v2 needs a current runner host binary first
   ([runner/README.md](../../runner/README.md#install-from-a-release)).

## The server's side

- `hello.protocolVersion` 1 or 2 is accepted, any other is refused with `error`
  `UNSUPPORTED_PROTOCOL` and close code 1002; `welcome.protocolVersion` echoes it. Every later
  frame is read in that version: a v1 frame from a v2 host (or the reverse) is answered with
  `error` `UNKNOWN_TYPE`.
- Every `run.request` gets exactly one `run.request.ack` with its `requestId`, also for a
  stale epoch or an unknown run (`REJECTED` / `RUN_NOT_ACTIVE`); a request sent again after a
  reconnect gets the same decision, the same link artifact, or the answer of the same tool
  call, never a second one. `ASK`, `ACCESS` and `NETWORK` store a decision of the
  conversation and answer `PENDING`; an approved network host is in the next run's
  `allowedHosts`.
- Server-executed tools read the company's systems with the account the conversation uses on
  that system (the person's own account, or a credential lent to a group or a service account),
  revealed for the call with purpose `run-tool:{runId}`, outside any transaction and on a virtual
  thread, within `TINFIRM_RUN_TOOL_TIMEOUT` (`PT60S`; the host waits 5 s longer). A result
  above 800 KiB is refused with `RESULT_TOO_LARGE`. Each call is audited as `tool.called`
  (the system, the tool, its effect and mode, the account it acted with, whether it worked;
  never the arguments or the result). Since package R the calls are kept in the server's call
  journal in the database (CONVENTIONS §15.14): a request sent again, to any replica and after
  a restart, gets the stored answer, and a call Tinfirm lost track of runs again only when its
  tool is `SAFE`; an `UNSAFE` one is answered with the tool error `TOOL_INTERRUPTED` (`isError`,
  `structuredContent.code`), which tells the agent to check the system before calling again.
  The server always answers a TOOL request within its wait: a request sent again while its call
  still runs on another replica waits for it at most 55 s after the call's claim
  (`tinfirm.conversation.tool-journal.answer-within`), then gets `TOOL_INTERRUPTED` (a `SAFE`
  call `TOOL_FAILED`), and a call the server cannot answer within the tool timeout and 2 s is
  `TOOL_INTERRUPTED` too, never `TOOL_FAILED`. The host waits 65 s from its first send, once
  more from a send after a reconnect, and words its own timeout of a TOOL request as
  `TOOL_INTERRUPTED` (cause `TIMEOUT`). `run.assign.tools[].replay` (`SAFE` or `UNSAFE`,
  optional) carries each tool's class for the runtime's information; a host ignores it.
- **The limits a host must respect** (the security review of 2026-10-27, M4). The server
  enforces them before any work, in memory per replica, and answers each refusal at once:
  - `run.request`: 50 per second per host and 200 per company, ten seconds' worth at once;
    beyond it `REJECTED TOO_MANY_REQUESTS`. At most 4 `TOOL` requests of a run wait for their
    answer; a fifth is `REJECTED TOO_MANY_REQUESTS` and never reaches the system. The agent may
    send it again later, with a new `requestId`.
  - `run.event`: 20 per second per run, 200 per host and 500 per company, ten seconds' worth at
    once; beyond it the event is answered `error TOO_MANY_REQUESTS` with its `runId` and not
    stored, and a `LOG` event is dropped without an answer.
  - An event's payload is at most 256 KiB and an `AGENT_MESSAGE` or `AGENT_THOUGHT` text at
    most 32 KiB, in UTF-8: beyond them `error PAYLOAD_TOO_LARGE`, and the event is not stored.
    The host already cuts to these sizes; an error of this code means a host that does not.
  - A run's stored payloads are at most 64 MiB. The first event past them is stored as a `LOG`
    warning in its place, which the run's page shows; later `LOG` events are dropped and the
    others answered `error RUN_EVENTS_FULL`. The run goes on, and ends as its host says.
  - Usage is kept within `[0, Long.MAX_VALUE / 4]` tokens; a negative or non-finite cost is not
    kept.

  A host logs these errors as warnings and does not send a refused event again. The variables
  `TINFIRM_RUNNER_REQUESTS_PER_SECOND`, `TINFIRM_RUNNER_COMPANY_REQUESTS_PER_SECOND`,
  `TINFIRM_RUNNER_EVENTS_PER_SECOND`, `TINFIRM_RUNNER_HOST_EVENTS_PER_SECOND`,
  `TINFIRM_RUNNER_COMPANY_EVENTS_PER_SECOND` (`0` turns one off),
  `TINFIRM_RUNNER_TOOL_CALLS_IN_FLIGHT` and `TINFIRM_RUNNER_EVENTS_MAX_BYTES` change them
  ([server/README.md](../../server/README.md)). The file and session bundle uploads read their
  body only after the host's token was checked, and a session bundle's body must arrive within
  30 seconds, one upload at a time per host.
- The tools of a run are those the agent may use on its systems, less those the settings switch
  off, plus those an approved `request_access` gave its conversation. A tool is named
  `{system handle}_{tool}` in lower case (`shop_jira_get` for the tool `get` of the system whose
  handle is `shop_jira`); a name longer than 64 characters keeps the handle, cuts the tool's name
  and ends in four hex digits of its hash.
- **Public Suffix List.** The server reads only the list bundled with it
  (`server/src/main/resources/psl/`): it downloads, stores and refreshes nothing, and the
  `TINFIRM_PUBLIC_SUFFIX_*` variables are not read. Right after `hello` it sends that list in
  `psl.update` to a v2 host whose `hello.publicSuffixList.sha256` is absent or differs, so
  that the host refuses the same network wildcards as the server; a host that holds it, and
  a v1 host, get nothing. The list changes only with a server release, so nothing pushes it
  again while the server runs. The frame is about 120 KB; no setting needs to change.
- **Steering** ([ADR-0060](../adr/0060-steering-a-running-turn.md)). A v2 host that lists the
  feature `run.steer` in `hello.features` gets the person's messages written while its run works
  as `run.steer`, and answers each with `run.steer.ack`; a host that does not list it keeps the
  old behaviour, where such a message waits for the next turn. Nothing needs configuring:
  upgrade the hosts, and rebuild the pi image for pi's steering
  (`tinfirm-runner-host images build --runtime pi`). OpenCode has no steering; its messages wait
  for the next turn.
- **Revoking a run's git token** ([ADR-0116](../adr/0116-short-lived-and-revocable-git-tokens.md)).
  A host that lists the feature `run.git.revoke` gets `run.git.revoke {runId, epoch,
  componentIds, reason, message}` when the account that cloned one of its run's repositories can
  no longer be used: the conversation's binding there waits or is gone (an account disconnected
  or to sign in again, a credential disabled, a grant or a lending withdrawn, a person who left
  the grant's group, a holder suspended or gone, a system removed), the system is paused (with
  or without "stop running turns"), or a trigger's binding follows its service account to
  another credential. The host drops those repositories' tokens: its git proxy answers the
  agent's next fetch with 403 and the message, and it does not push them at the run's end, so a
  repository with commits ahead fails the run `GIT_ERROR`. The other repositories go on.
  - The server keeps the revocation as a durable command (`run_command` of type `REVOKE_GIT`),
    sends the frame right after the change's commit (also to the connected host of a run lost
    within the resume window, which may still run it), and again at every `hello` that lists the
    run until the run ends, when the host accepts the run (a frame sent while `run.assign` was on
    its way may have come first), and when a heartbeat resumes a lost run.
  - **The host confirms it.** Once it has dropped the tokens and written its take-back record
    again, the host answers `run.git.revoked {runId, epoch, componentIds}`, naming the
    repositories of that frame that its run has, also when the frame comes twice. The server
    takes it only from the run's host for the run's epoch, ignores any other without an `error`,
    and marks the revocation confirmed. A host sends nothing back for a `run.git.revoke` of an
    unknown run or another epoch, no `error` frame: it ignores it. A host of protocol 1 never gets one, and would answer it `error`
    `UNKNOWN_TYPE`.
  - **Before every `run.cancel`** of a run that a host reports (in its `hello`, a heartbeat or a
    `run.accepted`), the host first gets `run.git.revoke` for that assignment: every revocation
    recorded for it, pending or done, and every repository whose binding no longer holds, whose
    system is paused or removed, or whose binding changed since the run cloned it (reason
    `BINDING_CHANGED`). The second part covers a run the server stopped tracking (it ended, or was
    lost longer ago than the resume window, `TINFIRM_RUNNER_LOST_RESUME_WINDOW`), whose cause came
    later, and an earlier execution of a run that was assigned again: the server keeps what each
    assignment cloned, by epoch, for as long as it keeps the run. It is recorded and audited then.
    A heartbeat of an earlier epoch gets the same. So does a member's machine that reports a run
    of a company its owner left, when that run's assignment went to this machine; a machine that
    did not hold it gets the cancel alone. A cancelled run pushes its work, so it never pushes with
    a token the server would refuse it now.
  - `welcome.done` (no other field) ends the server's answer to a `hello` that lists
    `run.git.revoke`: once per connection, after every frame it sends again for the runs the
    `hello` listed (the revocations, then the cancels), also when there is nothing to send again.
    Every revocation of those runs that committed before `welcome.done` was written went before
    it: while the answer ends, the server holds back the commit of any revocation of the host's
    runs, and sends those that committed meanwhile first. One that commits later goes right after
    its commit; the host applies it when it arrives, and a push it already started finishes. A
    frame may come twice; the host applies it once.
  - A host that took a run back after a restart pushes it, and uses its git tokens, only once
    the current process has had the server's `welcome` and, from a server that lists
    `run.git.revoke` in `welcome.features`, `welcome.done`: there is no time limit, so it never
    pushes with a token the server revoked while it was away. The take-back record stays, marked
    collected, until the run ends. An older server sends no `welcome.done`, and the host goes on
    at `welcome`. When the server cannot complete its answer after `welcome` (a database error,
    for example), it sends `error` `INTERNAL_ERROR` and closes the connection with 1011; the host
    reconnects, and its next `hello` is answered whole.
  - Each revocation is audited `run.git_revoked` (the run, the binding or the paused system,
    the repositories, the reason, and how the host was to be told), and its first confirmation
    `run.git_revoke_confirmed` (the run, the repositories, the host). The run's page shows it on
    the repository: confirmed (`CONFIRMED`, "The runner host dropped the token."), sent and not
    confirmed yet (`SENT`, the frame was written to the host's connection; it goes again when the
    host reconnects), pending (`PENDING`, the host was not connected: it is told when it
    reconnects, before it can push), or the host cannot drop a token (`UNSUPPORTED`).
  - A host that does not list the feature gets nothing: its run keeps its tokens until it ends,
    as before, the audit says `sent: false`, and the conversation says so. Upgrade the hosts to
    revoke at once; nothing needs configuring.
  - A paused agent or trigger, and the company's stop, revoke nothing: those runs finish, or are
    cancelled, by their own rules, and a cancelled run pushes its work (the owner's decision of
    2026-11-20 for the company's stop).
  - A revocation stops only what has not started: a fetch or a push already under way finishes,
    what the sandbox holds stays there, and the token itself stays valid at the code host. Rotate
    a member's personal access token at the code host when it may have been copied. A GitHub
    App's token stays valid at GitHub until its hour ends: the server keeps no run's token, and
    does not ask GitHub to revoke it.
- **Renewing a GitHub App's tokens** ([ADR-0116](../adr/0116-short-lived-and-revocable-git-tokens.md)).
  A host that lists the feature `run.git.refresh` (and `run.git.revoke` with it) gets, for a
  repository whose credential is an installation of a GitHub system's App, `workspaces[].git`
  with `expiresAt` (an hour from the mint) and `mirrorKey` (the key it names the repository's
  mirror by, in place of the token). It renews with `run.request` kind `GIT_TOKEN`,
  `payload {componentIds}`: when ten minutes or less are left, before the push at the run's end
  when twenty or less are left, and after it took a run back, once connected. The server checks
  the conversation's binding again for each, and answers `DONE` with `{git: [{componentId,
  username, token, expiresAt}], refused?: [{componentId, code, message}]}`, or `REJECTED` with
  `GIT_REVOKED` (refused for good: applied as a `run.git.revoke`, and recorded as one),
  `GIT_HELD` (a kill switch holds; ask again later) or `GIT_UNAVAILABLE` (GitHub not answering)
  when no repository got a token and all share the code. At most one `GIT_TOKEN` request of a run
  waits for its answer; the host waits 30 seconds. A run on such a credential goes only to a host
  that lists both features; until one is connected it waits with `NO_HOST_FOR_APP_TOKENS`. A host
  without the feature never gets `expiresAt` or `mirrorKey`.
- **`welcome.features`.** From this release the server's `welcome` names every optional feature
  it implements. A host that took a run back after a restart waits for `welcome.done` before it
  pushes the run's work only when `welcome.features` lists `run.git.revoke`; with an older server
  it pushes as before, without waiting.
- **A host that can take no run** ([ADR-0117](../adr/0117-a-host-reports-that-it-can-take-no-run.md)).
  A host that lists the feature `run.event.retry` sends a `run.event` again that the server refused
  with `error` `TOO_MANY_REQUESTS`: the error names the event's `seq` and `retryAfterMs`, and the
  host waits that long, holding back the run's later events, before it sends the event again. The
  server names the `seq` only to a host that lists the feature; to any other host a refused event
  is lost, and the run's timeline shows a warning where it is missing. A `LOG` event over the rate
  is dropped without an answer, as before.

  A host that lists the feature `host.health`, today a host with a VM per run, tells the server
  when it can take no run, and when it can again:

  | Field | Meaning |
  |---|---|
  | `type` | `host.health` |
  | `problems` | At most 8 `{code, message}`; empty: the host takes runs |
  | `problems[].code` | A closed list, today `VM_DRIVER_NO_VM`: the VM driver's `verify` reports problems and no room |
  | `problems[].message` | The host's own words, one line of at most 1000 characters |
  | `since` | When the current problems began, by the host's clock; absent without problems |

  - **The host** sends the frame only on a connection whose `welcome.features` lists
    `host.health`, after `welcome` and, from a server that lists `run.git.revoke`, after
    `welcome.done`: when it has a problem, at each change of its problems, and once with an empty
    list when it is healthy again. It sends nothing while it is healthy and was healthy on that
    connection. A connection starts healthy on both sides, so after a reconnect a host that still
    has a problem says it again. It sends at most one frame every 5 seconds, the latest state, and
    keeps rejecting a run that arrives while it has a problem (a frame on its way, or an older
    server).
  - **The server** keeps the problems with the host's connection, in memory: a disconnect, a new
    connection and a restart of the server forget them. It assigns no run to such a host. A run that
    only such hosts may take waits with `RUNNER_HOST_UNHEALTHY`, which names the host and its first
    problem ("Runner host … can take no run: …."); no `run.assign`, no audit of an assignment, no
    token and no new epoch happen while it waits. When the host's problems go or come, the runs
    that wait in a back-off after its rejections are placed again at once, and the dispatcher runs:
    once the host takes runs again, they start within seconds. The host's card shows the problems,
    the host's text as text, while it is connected. The audit has `runner_host.health_failed` when
    the host's connection goes from no problem to a problem and `runner_host.health_restored` when
    it goes back; a change among problems is not audited.
  - **Its limits.** A frame from a host that did not list the feature, or outside the schema (an
    unknown code, more than 8 problems, a message of several lines or too long), is answered
    `error BAD_MESSAGE` and not applied. More than 12 frames a minute from one connection (12 at
    once, one more every 5 seconds) are answered `error TOO_MANY_REQUESTS` and not applied: the
    server keeps the state it took last.
  - **Compatibility.** A host of an older release does not list the feature and rejects each run as
    before; the server waits longer after each further rejection of a run by the same host
    (`TINFIRM_RUN_REJECT_BACKOFF`, doubled each time up to `TINFIRM_RUN_REJECT_BACKOFF_MAX`, 5
    minutes by default). A server of an older release does not list the feature in
    `welcome.features`, and the host sends nothing. Nothing needs configuring, and the server and
    the hosts can be upgraded in either order.
- **Skills** ([ADR-0064](../adr/0064-skills-library.md)). A v2 host that lists `run.skills` gets
  the agent's skills in `run.assign.skills` and downloads each from the server before the
  sandbox starts ([runner/README.md](../../runner/README.md#skills-protocol-v2)). A run whose
  agent has skills goes only to such a host; while none is connected it waits with a reason that
  says so.
- **Session bundles** ([ADR-0097](../adr/0097-session-bundles.md)). A company host that lists
  `session.bundle`, as current runner hosts do, uploads the runtime's session folders
  when a run ends and restores them when the conversation's next turn runs on it, so a turn
  resumes on any company host. The server sends `run.assign.sessionBundle` only while it keeps
  bundles: set up a store first ([session-bundles.md](session-bundles.md)), under a Pro or
  Enterprise licence ([ADR-0100](../adr/0100-elastic-runners-in-pro.md)). Without both, nothing
  changes.
- **The sandbox bridge** ([ADR-0095](../adr/0095-sandbox-bridge.md),
  [ADR-0114](../adr/0114-the-secure-sandbox-is-in-the-core.md)). A host with
  `run --sandbox-bridge` or a VM per run lists `sandbox.bridge`, which adds no frame; both need
  protocol 2. The bridge is in the core: every edition accepts it.
- **Elastic runners** ([ADR-0100](../adr/0100-elastic-runners-in-pro.md),
  [ADR-0114](../adr/0114-the-secure-sandbox-is-in-the-core.md)). Two features of the `hello`
  are Pro's and Enterprise's:

  | Feature | The host lists it when | Without a Pro or Enterprise licence, run instead |
  |---|---|---|
  | `sandbox.pool` | it keeps ready VMs | `run --pool-max-ready 0`: every run starts cold |
  | `sandbox.elastic` | its VM driver is one of the binary's paid ones, a provider's (DigitalOcean's) | Docker, or a VM driver of your own: the driver protocol is open |

  A server whose licence does not hold elastic runners answers such a `hello` with `error`
  `EDITION_REQUIRED` and close code 1008, and the host stops with that message, without
  reconnecting. Change the host as the table says, or apply a Pro or Enterprise key, and start
  the host again.
- **Isolation level** ([ADR-0113](../adr/0113-levels-of-isolation-and-placement.md)). A v2
  host sends its level in `hello.isolationTiers`, one value: `machine`, `vm-jail`, `container`,
  or `gvisor` for a host with a `runsc` runtime, which is placed as `container`. A host that
  sends several values is placed by the weakest. Beside it, optional: `hardened` (`yes`, `no`, or
  `none` for a VM per run at a provider; absent is `no`) and `isolationStated` (true when the
  level rests on the operator's statement; absent is false). They add no frame. The server
  stores the report at every `hello` and shows it on the host's card as reported; it checks none
  of it. A host of this release derives its level from what it can see: a host with Docker
  reports `container`, Kata Containers included, and one with `--vm-driver digitalocean` reports
  `machine` with `hardened` `none`. With a VM driver of the operator's own it reports
  `container` unless the operator states a level (`run --isolation-level machine|vm-jail`,
  `--isolation-hardened yes|no|none`), marked `isolationStated`; a statement where the host
  derives its own level stops `run`. Its startup log and `doctor` say the level and what an
  escape from a sandbox reaches ([runner/README.md](../../runner/README.md#isolation-level)).

  `microvm` is no value of v2 any more. A host of an older release sends it for Kata Containers
  and for a VM per run, two different levels, so the server refuses its `hello` with `error`
  `UPGRADE_REQUIRED` and close code 1008. The message names the server's version and says to
  upgrade `tinfirm-runner-host` to it. The host logs the message and stops, without
  reconnecting. Upgrade the server first, then at once every host with a VM per run or Kata;
  Docker hosts keep working and can follow at any time
  ([runner-isolation.md](runner-isolation.md#5-upgrading-the-server-then-the-vm-hosts-at-once)).
  This is the one exception to "compatibility is the protocol and its features" (ADR-0113,
  decision 2, which amends ADR-0109 for this change).

  The server places runs by level (ADR-0113, decision 4;
  [CONVENTIONS §15.6](../CONVENTIONS.md#156-runs-and-turns)): an agent's runs go to the
  strongest level among the company's hosts that may run them, and a member's own host takes
  their runs too when it reports that level or a stronger one. They wait for those hosts rather
  than go to a weaker one. A host that has not connected to a server of this release yet is
  placed as `container`. An agent's editor can choose a level for it
  ([runner-isolation.md](runner-isolation.md)).
- **Ready sandboxes** ([ADR-0098](../adr/0098-ready-vms.md),
  [ADR-0099](../adr/0099-pool-settings.md)). A host with a VM per run (`run --executor vm`)
  and ready VMs lists `sandbox.pool` and reports its operator's `--pool-max-ready` in
  `hello.pool`. An owner or admin sets the schedule on the host's card (Runner hosts › Ready
  sandboxes); the server
  evaluates it every minute (`TINFIRM_RUNNER_POOL_TICK`) and sends the count now and its next
  change in `host.config.pool`. Until a schedule is set, none waits ready. The host reports its
  sandboxes in `host.pool.status`, which the card shows. Such a host may have up to 1000 slots
  (`--max-concurrent-runs`); a host with Docker keeps at most 16.

## Checks

- `run`'s log line `runner host starting` shows `protocol_version`.
- A v2 host's `hello` lists its level in `isolationTiers`, `["container"]` on a Kata host, and
  the host's card says "Reports container". A host of an older release with Kata or a VM per
  run sends `["microvm"]`; its log ends with the server's `UPGRADE_REQUIRED` message and close
  1008.
- The company's audit log has a `tool.called` event per server-executed tool call, and a
  `secret.accessed` event with purpose `run-tool:{runId}` for each.
- After a run, the conversation's outputs hold the files the agent left in `/output`; the run's
  log has one `saved /output/<path> as an artifact` line per file and names every file it
  skipped.
- A finished run says on its page whether it resumed the conversation's session ("Resumed its
  earlier session", or "Started a new session: …" with the reason), and
  `tinfirm_runs_finished_total{resumed, resume_outcome, runtime}` counts it. Many
  `NO_SESSION` runs mean that turns of a conversation land on another host than the turn before.
- A host that lists `sandbox.pool` shows "Ready sandboxes" on its card once it connected; after a
  schedule is saved, its `host.config.applied` carries `pool.readyTarget`, at most its
  `maxReadyCeiling`, and its card shows the ready, starting and busy sandboxes it reported.
- `tinfirm_runner_refused_frames_total{frame, reason}` counts the requests and events the
  limits refused (`rate`, `size`, `budget`, `in_flight`). A steady count of `rate` for one
  company's hosts, or any `size`, points to a host that floods or does not cut its events.
- A host with a VM per run lists `host.health` in its `hello`. While its driver can make no VM,
  its card says **Takes no runs** and why, and its waiting turns show `RUNNER_HOST_UNHEALTHY`;
  the company's audit has one `runner_host.health_failed` per episode and connection.
- A run's page shows its tokens as `in · cache read · cache write · out`
  ([prompt-cache.md](prompt-cache.md)).
