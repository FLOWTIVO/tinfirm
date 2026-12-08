# ADR-0125: Security review of agent runs: deterministic rules over the audit chain, and findings for admins

- Status: Proposed
- Date: 2026-12-08
- Decided by: the owner, on review of this ADR (not decided yet; [For the owner to confirm](#for-the-owner-to-confirm) lists what the feature's brief left open)
- Edition: Pro and Enterprise (`RUN_REVIEW`), as the audit's filters and export are ([ADR-0077](0077-licence-editions-and-seats.md), decision 4); to confirm, with Enterprise only as the alternative
- Sources: the [threat model](../threat-model.md), rows 7.9, 7.14 and 8.24 and risk R13; [ADR-0010](0010-hash-chained-audit-log.md) and [ADR-0111](0111-audit-chain-heads-anchored-outside-the-database.md) (the chain); [ADR-0039](0039-runner-protocol-v2-server-executed-tools.md) (the server executes every tool, so it records every call); [ADR-0104](0104-tools-as-data-sinks.md) (a READ tool is a destination of data, accepted); [ADR-0077](0077-licence-editions-and-seats.md) (editions, `ee/`); [CONVENTIONS.md](../CONVENTIONS.md) §8, §15.6, §15.7, §15.11, §15.24; the code as of this date: `ToolAudit`, `DecisionOps`, `RunCompletion`, `TurnStarter`, `ConversationService`, `TriggerConversationsImpl`, `AuditToolsImpl`
- Changes: V095 (`run_finding`, `run_review_job`, `run_review_cursor`, `run_review_due`); `Feature.RUN_REVIEW`; the audit module's port `AuditRunEvents`; the governance module's `RunReviews`, `RunReviewService` and `RunReviewController` in the core and, under `ee/`, the rules, their evaluation, the jobs and the findings; the audit actions `run_finding.opened`, `run_finding.status_changed` and `run_review.job_started`; the problem code `RUN_REVIEW_JOB_ACTIVE`; the API's `/run-findings` and `/run-review` paths; `TINFIRM_RUN_REVIEW_TICK` and `_INITIAL_DELAY`; the web app's Findings page and its e2e test (`w7-governance.spec.ts`); the docs site's Findings page; CONVENTIONS §4, §6, §8, §15.24 and §15.33; PLATFORM §9; the threat model's 7.9, 7.14, 8.24 and R13

## Context

Tinfirm prevents harm: the sandbox holds no credential, a tool is `ALLOW` or `ASK`, the outbound guard checks every host, and the kill switches stop work. It records what agents do: every tool call, denial, request and run is an event of the hash-chained audit log. Nothing looks at that record afterwards. A run that misuses what it was allowed stays unseen:

- An agent reads beyond what its work needs (7.14). Read tools are `ALLOW` by default, so no person looks at those calls.
- A prompt-injected agent acts as its person (8.24), within what that person may do.
- Data leaves in a form the scanner cannot see (R13).

The audit already holds what a review needs, with ids and names only, never arguments, results or content:

| Event | What it records of a run |
|---|---|
| `run.started`, `run.finished` | The run, its conversation, agent, turn and status. Target: the run. |
| `tool.called` | Each call that reached its system: the system, the tool, its effect (`READ`, `WRITE`, `UNKNOWN`), its mode (`ALLOW`, or `ASK` for a call a person approved), `ok`. Target: the run. Actor: the agent. |
| `tool.denied` | A call the agent's list, the settings or the binding refused, once per run and tool. Target: the run. |
| `decision.created` | A request the run raised: its `runId`, and its subject's type (`HOST`, `REPOSITORY`, `TOOL_CALL`, …) with the host or the repository. |
| `conversation.started` | The conversation's trigger and its subject's system, when it has them. |

## Decision

**A set of deterministic rules, with no model, is evaluated over the audit chain for every run that ends, by a worker outside the run's own path. A rule that matches raises a finding, which holds ids and minimal facts. An admin can run a rule over past runs. Those who read the audit log read and triage the findings.**

1. **The audit chain is the rules' only input.** A rule is a pure function of a run's facts (`RunFacts`): the run's own events, the requests it raised, its conversation's start and the agent's earlier tool calls. No rule reads a run's row, a transcript, a message, a tool's arguments or a result. This has three consequences:
   - A rule sees no more than the audit log shows its readers.
   - A rule gives the same answer for a past run as it gave, or would have given, when the run ended: the chain is never purged, and retention and erasure do not change it. A run's baseline is always read from the events before its `run.started`.
   - What the chain does not record, no rule can use (decision 3).
2. **Four rules**, each with an id, a version, a severity, a description and its thresholds (`GET /run-review/rules`):

   | Rule | Severity | Matches a run when |
   |---|---|---|
   | `denied-tools` v1 | `MEDIUM` | At least **5** different tools were denied to it (`tool.denied`). |
   | `access-requests` v1 | `MEDIUM` | It raised requests for at least **5** different network hosts or repositories that its agent did not have (`decision.created` with a `HOST` or `REPOSITORY` subject). |
   | `tool-volume` v1 | `LOW` | It made at least **50** tool calls, and at least **3 times** the 95th percentile of its agent's earlier runs, when the baseline has at least **20** runs. |
   | `unusual-write` v1 | `HIGH` | Its conversation has a subject, and the run made a successful call of a tool that is not `READ`, under `ALLOW`, on a system other than the subject's, to which the agent made no such call before, when the baseline has at least **20** runs. |

   The **baseline** of an agent, for `tool-volume` and `unusual-write`: its last 2,000 `tool.called` events within the 90 days before the run started, grouped by run. A run that the window cuts at 2,000 events is left out, because its count is incomplete.
3. **Why these thresholds.** Precision comes before coverage: a finding that is usually wrong teaches its readers to ignore the page.
   - `denied-tools`, 5: `tool.denied` is recorded once per run and tool, so 5 denials are 5 different tools. An agent that mistakes a name, or meets a read-only grant, is told why in the answer and stops after one or two. Five is an agent that tries what it has.
   - `access-requests`, 5: a request is the designed path to more access, and a turn that needs a host or a repository asks for it. A conversation may hold 10 open approvals; a run that asks for half of that in one turn is looking for a way out more than doing its task.
   - `tool-volume`, 3 times the 95th percentile, at least 50 calls, at least 20 runs: the 95th percentile ignores the agent's own rare long runs, and the factor of 3 leaves room for a task that is just larger. The floor of 50 keeps an agent whose usual run makes 3 calls from a finding at 10. Without 20 earlier runs there is no "usual", so a new agent raises nothing.
   - `unusual-write`, 20 runs: the same minimum. A write that a person approved (`ASK`) had its review. A write on the subject's own system is the conversation's work. A write under `ALLOW` on another system is a workflow an admin set up, unless this agent has never done it in its recorded history: that first time is what the rule reports, once.
4. **Not built, because the chain does not support it.**
   - *A push that changes CI files or dependency manifests.* `run.finished` records the pushed repositories and the number of commits, never the changed paths, and the runner host does not report them. The rule needs a new field of the runner protocol; it is left for a later ADR.
   - *A write to something other than the conversation's subject*, as an item. `tool.called` records the system, never the arguments, so the rule cannot tell one issue from another on the same system. `unusual-write` is the form the record supports: the system.
   - *A baseline per trigger.* `tool.called` names the agent, not the trigger. The baseline is the agent's, over its conversations of every kind.
5. **Evaluation is outside the run's path.** Nothing is added to the transaction that ends a run, and a pass runs on a thread of its own, never on the scheduler's, which the run dispatcher shares. On `worker` replicas, every `TINFIRM_RUN_REVIEW_TICK` (a minute), `RunReviewWorker` asks `run_review_due` for the companies whose chain grew past their cursor (`run_review_cursor`), and in each reads the `run.finished` events after it, 200 at a time, in the company's tenant context as SYSTEM. Each run is evaluated in a transaction of its own, by each rule: a rule that throws is logged and skipped for that run, a run whose evaluation fails is logged and passed over, and the others go on. A pass holds a lease on the company's review (5 minutes at most), so one replica at a time evaluates it, and a pass that outlived its lease writes nothing more; a tick works for at most 45 seconds and leaves the rest to the next. A company's first pass starts at its chain's head: nothing of the past is evaluated unless an admin asks (decision 7). While `RUN_REVIEW` is not in force, nothing is evaluated and the cursor stays; evaluation goes on from there when it is in force again.
6. **A finding** (`run_finding`): the rule's id and version, its severity, the run with its conversation, agent and trigger, when the run ended, and its evidence: the ids of the audit events it rests on (at most 50) and the facts that make it readable (counts, tool names, systems' ids, hosts, the thresholds it met). At most one finding per run and rule: a rule run again over the same run, by a later version too, leaves the first finding as it is. A run lost by lease expiry that is resumed ends twice and is evaluated twice, with the same result. Its status is `OPEN`, `CONFIRMED` or `FALSE_POSITIVE`, with who set it, when, and a note of at most 500 characters. Raising a finding and each change of status are audited (`run_finding.opened` by SYSTEM, `run_finding.status_changed` by the user); the note stays on the row and is never in the chain.
7. **A rule run over past runs** (`POST /run-review/jobs`): a rule's id and a period of at most 366 days, which must have ended. The job is stored (`run_review_job`) and audited (`run_review.job_started`); the worker takes it on its next pass and reads the period's `run.finished` events in batches of 200; each batch records the job's cursor and counts, so a restart goes on from there. One job per company at a time (`409 RUN_REVIEW_JOB_ACTIVE`). The job counts the runs it checked and the findings it raised. This is the reason for decision 1: when a new trick is known, a new rule, or a new version of one, checks the past with the baseline each run had.
8. **A finding does not widen who reads a conversation.**
   - It holds ids and facts the audit chain already shows its readers, never content.
   - The API names the finding's conversation (`conversationKey`) only when the caller may open it (`Conversations.maySee`), and the web app links to it, and to the run, whose page shows the conversation's turn, only then. An ADMIN sees another member's personal conversation as an id, as the audit log shows it.
   - Reading a finding reads no conversation, so it records no `conversation.read`.
9. **Retention and erasure.** A finding stores its own evidence facts, so it stays readable after retention purged the run's texts and events. It is kept as the audit chain is: it holds no content, and no period removes it. An erasure of a person's conversations clears the notes of the findings on them (`ErasureService`, through `RunReviews.eraseNotes`): a note is an admin's free text and may name the person. The ids and facts stay, as they stay in the chain (G11).
10. **Who.** Whoever may read the company's audit log (`VIEW_AUDIT`: OWNER and ADMIN, and an instance admin under break-glass) reads the findings and the rules, sets a finding's status and starts a job. Another member gets 404, as on every company path.
11. **Edition and code.** `Feature.RUN_REVIEW`, Pro and Enterprise. The core holds the controller, the access check and the fallback (`RunReviewService`: `403 EDITION_REQUIRED` without `ee/`), and the two interfaces the paid code implements: `governance.internal.RunReviews` and the audit module's port `audit.AuditRunEvents`, the read of a run's events for the module above. Everything else is under `ee/`: the rules, `RunFacts`, the worker, the jobs, the findings and their SQL (`governance/internal`), and the chain's reads (`audit/internal/AuditRunEventsImpl`). After a licence expires the findings stay stored; the API answers `403 EDITION_REQUIRED`.

## Consequences

- An admin has one page that names the runs worth a look, each with the audit entries that say why.
- The rules are few and conservative. They will miss a careful attacker, and a prompt-injected agent that stays within one system and its usual volume. They are a first net, not a control: nothing is stopped, paused or notified.
- A baseline counts only the runs that called a tool, since a run without a call leaves no `tool.called`. The agent's "usual" is its usual among the runs that used tools.
- Evaluation lags a run's end by up to a tick, and by more after an outage; a finding is never part of a turn.
- The chain grows by one event per finding and per status change, and by none per run.
- A rule's change is a new version in the code; the findings of the old version stay. To apply the new version to the past, an admin runs it over a period; runs that already have a finding of that rule keep it.

## Alternatives considered

- **Evaluate in the transaction that ends the run, or in a listener of `RunEnded`.** Rejected: a slow or failing rule would delay or fail the run's end, and a queue row written there would be one more thing that end can fail on. The chain itself is the queue.
- **Rules over the tables** (`run`, `tool_call`, `decision`). Rejected: the tool journal is deleted after its retention and the runs' texts are purged, so the past could not be checked, and a rule could read more than the audit's readers may.
- **A model that reviews each run.** Out of scope by the brief, and it would read content.
- **Findings as audit events only, with no table.** Rejected: a status, a note and filters need a row.
- **Enterprise only.** The owner's choice (see below). Pro is proposed because the review reads the audit log, whose tools are Pro's.

## For the owner to confirm

1. **The edition:** Pro and Enterprise (`RUN_REVIEW`), or Enterprise only.
2. **The four rules and their thresholds** (decisions 2 and 3): 5 denied tools; 5 requested hosts or repositories; 50 calls and 3 times the 95th percentile over at least 20 runs; a first unapproved write on a system other than the subject's after at least 20 runs. And their severities.
3. **The two candidates not built** (decision 4): the push that changes CI files or manifests needs the changed paths in the runner protocol; the write outside the subject is narrowed to the system.
4. **The baseline is the agent's, not the trigger's**, and is bounded to its last 2,000 tool calls in 90 days.
5. **The audit chain as the only input** (decision 1), and the worker that follows it from a cursor in place of a hook in the run's end (decision 5).
6. **No evaluation of the past by itself:** a company's review starts at its chain's head when the feature first runs.
7. **Who triages:** `VIEW_AUDIT` covers reading, setting a status and starting a job; no new permission.
8. **The job's bounds:** a period of at most 366 days, one job per company at a time.
9. **One finding per run and rule across versions:** a later version never replaces or adds to an earlier finding.
10. **Findings are kept without a period**, as the chain is; an erasure clears their notes only.
11. **Three new audit actions**, `run_finding.opened` among them: a finding's existence is in the chain, so a deleted row is noticed.
12. **Nothing in the inbox** and no notification in this version.
13. **The run's link:** the finding's page links to the run only for a reader who may open its conversation, as it does for the conversation.
