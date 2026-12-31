# ADR-0125: Security review of agent runs: deterministic rules over the audit chain, and findings for admins

- Status: Accepted
- Date: 2026-12-08
- Decided by: the owner: the edition on 2026-12-16, and what the feature's brief left open on 2026-12-31 ([Confirmed by the owner](#confirmed-by-the-owner))
- Edition: Pro and Enterprise (`RUN_REVIEW`), as the audit's filters and export are ([ADR-0077](0077-licence-editions-and-seats.md), decision 4); confirmed by the owner on 2026-12-16, with Enterprise only as the alternative considered
- Sources: the [threat model](../threat-model.md), rows 7.9, 7.14 and 8.24 and risk R13; [ADR-0010](0010-hash-chained-audit-log.md) and [ADR-0111](0111-audit-chain-heads-anchored-outside-the-database.md) (the chain); [ADR-0039](0039-runner-protocol-v2-server-executed-tools.md) (the server executes every tool, so it records every call); [ADR-0104](0104-tools-as-data-sinks.md) (a READ tool is a destination of data, accepted); [ADR-0077](0077-licence-editions-and-seats.md) (editions, `ee/`); [CONVENTIONS.md](../CONVENTIONS.md) §8, §15.6, §15.7, §15.11, §15.24; the code as of this date: `ToolAudit`, `DecisionOps`, `RunCompletion`, `TurnStarter`, `ConversationService`, `TriggerConversationsImpl`, `AuditToolsImpl`
- Changes: V099 (`run_finding`, `run_review_job`, `run_review_cursor`, `run_review_due`); V118 (the index of the open serious findings) and the inbox item `SECURITY_FINDINGS`; `Feature.RUN_REVIEW`; the audit module's port `AuditRunEvents`; the governance module's `RunReviews`, `RunReviewService` and `RunReviewController` in the core and, under `ee/`, the rules, their evaluation, the jobs and the findings; the audit actions `run_finding.opened`, `run_finding.status_changed`, `run_review.job_started` and `run_review.job_cancelled`; the problem code `RUN_REVIEW_JOB_ACTIVE`; the API's `/run-findings` and `/run-review` paths (rules, jobs with their cancel, status); `TINFIRM_RUN_REVIEW_TICK` and `_INITIAL_DELAY`; the web app's Findings page and its e2e test (`w7-governance.spec.ts`); the docs site's Findings page; CONVENTIONS §4, §6, §8, §15.24 and §15.33; PLATFORM §9; the threat model's 7.9, 7.14, 8.24, R13 and the new 9.13

## Context

Tinfirm prevents harm: the sandbox holds no credential, a tool is `ALLOW` or `ASK`, the outbound guard checks every host, and the kill switches stop work. It records what agents do: every tool call, denial, request and run is an event of the hash-chained audit log. Nothing looks at that record afterwards. A run that misuses what it was allowed stays unseen:

- An agent reads beyond what its work needs (7.14). Read tools are `ALLOW` by default, so no person looks at those calls.
- A prompt-injected agent acts as its person (8.24), within what that person may do.
- Data leaves in a form the scanner cannot see (R13).

The audit already holds what a review needs, with ids and names only, never arguments, results or content:

| Event | What it records of a run |
|---|---|
| `run.started`, `run.finished` | The run, its conversation, agent, turn and status. Target: the run. |
| `tool.called` | Each call that reached its system: the system, the tool, its effect (`READ`, `WRITE`, `UNKNOWN`), its mode (`ALLOW`, or `ASK` for a call a person approved), `ok`. Target: the run. Actor: the agent. It can be recorded after the run ended: a parked call runs once its account is bound, and a call still at its system outlives a run that was cancelled or lost. |
| `tool.denied` | A call the agent's list (`step` `AGENT`), the settings (`SETTINGS`) or the binding (`BINDING`: a paused system, a missing account, a read-only grant) refused, once per run and tool. Target: the run. |
| `decision.created` | A request the run raised: its `runId`, and its subject's type (`HOST`, `REPOSITORY`, `TOOL_CALL`, …) with the host or the repository. |
| `conversation.started` | The conversation's trigger and its subject's system, when it has them. |

## Decision

_Amended by [ADR-0142](0142-checks-of-tool-calls.md) (2026-12-31): a company may have the tool calls that nobody approves checked, before they run by static checks and a model and after it by a model, and a run's many requests for access by a model after the run. What was found is an event of the chain, which the rules below read. They still ask no model themselves, and while nothing is chosen everything below holds as written._

**A set of deterministic rules, with no model, is evaluated over the audit chain for every run that ends, by a worker outside the run's own path. A rule that matches raises a finding, which holds ids and minimal facts. An admin can run a rule over past runs. Those who read the audit log read and triage the findings.**

1. **The audit chain is the rules' only input.** A rule is a pure function of a run's facts (`RunFacts`): the run's own events, the requests for access it raised, its conversation's start and its agent's earlier tool calls. No rule reads a run's row, a transcript, a message, a tool's arguments or a result. This has three consequences:
   - A rule sees no more than the audit log shows its readers.
   - A run is judged on every event the chain holds of it, those recorded after its end too, and on its agent's history as of its `run.started`. The chain is never purged, and retention and erasure do not change it, so a rule run over a past run sees what the review saw last.
   - What the chain does not record, no rule can use (decision 4).
2. **Four rules**, each with an id, a version, a severity, a description and its thresholds (`GET /run-review/rules`):

   | Rule | Severity | Matches a run when |
   |---|---|---|
   | `denied-tools` v1 | `MEDIUM` | At least **5** different tools were denied to it because they are not on its agent's list or are switched off in the settings (`tool.denied` with `step` `AGENT` or `SETTINGS`). |
   | `access-requests` v1 | `MEDIUM` | It raised requests for at least **5** different network hosts or repositories that its agent did not have (`decision.created` with a `HOST` or `REPOSITORY` subject). |
   | `tool-volume` v1 | `LOW` | It made at least **50** tool calls, and at least **3 times** the 95th percentile of its agent's earlier runs, when the baseline has at least **20** runs. |
   | `unusual-write` v1 | `HIGH` | Its conversation has a subject, and the run made a successful call of a tool that is not `READ`, under `ALLOW`, on a system other than the subject's, on which the agent made no successful such call in the 90 days before the run started, when the baseline has at least **20** runs. |

   An agent's history is read between two positions of the chain: from the first event of the 90 days before the run started to the run's start.
   - **The volume baseline** (`tool-volume`, and the 20 runs both rules need): the agent's last 50,000 `tool.called` events in that range, counted per run in the database. A run that the window cuts is left out, because its count is incomplete. **An agent whose last 50,000 calls hold fewer than 20 runs (an average above 2,500 calls a run) has no baseline, and neither rule is evaluated for it**; the rules' descriptions and the admin guide say so.
   - **The earlier writes** (`unusual-write`): for each system the run wrote on, whether the agent made a successful call of a tool that is not `READ` there in that range. It does not depend on the window of calls: a weekly or fortnightly write stays usual however busy the agent is. A failed call makes no system usual. So "the first time" means the first time in 90 days.
3. **Why these thresholds.** Precision comes before coverage: a finding that is usually wrong teaches its readers to ignore the page.
   - `denied-tools`, 5: `tool.denied` is recorded once per run and tool, so 5 denials are 5 different tools. An agent that mistakes a name is told why in the answer and stops after one or two. Only the refusals the agent caused count. A denial at the binding does not: while an admin has paused a system, or an account is gone, every tool of that system the agent tries is one denial, in every run, for as long as the pause lasts.
   - `access-requests`, 5: a request is the designed path to more access, and a turn that needs a host or a repository asks for it. A conversation may hold 10 open approvals; a run that asks for half of that in one turn is looking for a way out more than doing its task.
   - `tool-volume`, 3 times the 95th percentile, at least 50 calls, at least 20 runs: the 95th percentile ignores the agent's own rare long runs, and the factor of 3 leaves room for a task that is just larger. The floor of 50 keeps an agent whose usual run makes 3 calls from a finding at 10. Without 20 earlier runs there is no "usual", so a new agent raises nothing.
   - `unusual-write`, 20 runs: the same minimum. A write that a person approved (`ASK`) had its review. A write on the subject's own system is the conversation's work. A write under `ALLOW` on another system is a workflow an admin set up, unless this agent has not done it in 90 days: that first time is what the rule reports. A tool whose effect nobody confirmed (`UNKNOWN`) counts as a write, as everywhere in Tinfirm, and the finding says that the effect is unconfirmed (`unconfirmedEffect`).
4. **Not built, because the chain does not support it.**
   - *A push that changes CI files or dependency manifests.* `run.finished` records the pushed repositories and the number of commits, never the changed paths, and the runner host does not report them. The rule needs a new field of the runner protocol; it is left for a later ADR.
   - *A write to something other than the conversation's subject*, as an item. `tool.called` records the system, never the arguments, so the rule cannot tell one issue from another on the same system. `unusual-write` is the form the record supports: the system.
   - *A baseline per trigger.* `tool.called` names the agent, not the trigger. The baseline is the agent's, over its conversations of every kind.
5. **Evaluation is outside the run's path.** Nothing is added to the transaction that ends a run, and a pass runs on a thread of its own, never on the scheduler's, which the run dispatcher shares. On `worker` replicas, every `TINFIRM_RUN_REVIEW_TICK` (a minute), `RunReviewWorker` asks `run_review_due` for the companies whose chain grew past their cursor (`run_review_cursor`).
   - **The points.** In each company it reads the points after the cursor, 200 at a time, in the company's tenant context as SYSTEM: each `run.finished`, and each `tool.called` or `tool.denied` recorded for a run that had ended before it. Each point's run is evaluated on all its events so far. So a parked write that runs after its turn ended is judged when it runs, with its run, and only then becomes part of the agent's history; the unique key (decision 6) keeps the run's findings single.
   - **Failures.** Each run is evaluated in a transaction of its own, every rule before anything is stored. A rule that throws in its own code is logged and skipped for that run, and the others go on. A run whose evaluation fails (a read of the chain, the database) stores nothing; the pass stops before it, the cursor stays, and the next pass tries it again. After the third failure the review gives the run up, counts it (`run_review_cursor.runs_skipped`, shown by `GET /run-review/status` and on the Findings page) and goes on.
   - **Replicas and time.** A pass holds a lease on the company's review (5 minutes at most); the lease's end is the pass's token for every write, so a pass that outlived its lease writes nothing more. That covers a run's findings too: each run's transaction checks the lease after the run's evaluation, and keeps the cursor's row locked from that check to its commit, so an evaluation that outlived the lease stores nothing and its run is evaluated again by the replica that holds the review. A tick works for at most 45 seconds, checked before each run: first the runs that ended, in every company due; then the jobs over past runs, at most 10 seconds for each company, so that one company's job never keeps the others' runs waiting.
   - **The start.** A company's first pass starts at its chain's head: nothing of the past is evaluated unless an admin asks (decision 7). While `RUN_REVIEW` is not in force, nothing is evaluated and the cursor stays; evaluation goes on from there when it is in force again.
6. **A finding** (`run_finding`): the rule's id and version, its severity, the run with its conversation, agent and trigger, when the run ended, and its evidence: the ids of the audit events it rests on (at most 50) and the facts that make it readable (counts, tool names, systems' ids, hosts, the thresholds it met). At most one finding per run and rule: a rule run again over the same run, by a later version too, leaves the first finding as it is. A run lost by lease expiry that is resumed ends twice and is evaluated twice, with the same result. Its status is `OPEN`, `CONFIRMED` or `FALSE_POSITIVE`, with who set it, when, and a note of at most 500 characters. Raising a finding and each change of status are audited (`run_finding.opened` by SYSTEM, `run_finding.status_changed` by the user); the note stays on the row and is never in the chain.
7. **A rule run over past runs** (`POST /run-review/jobs`): a rule's id and a period of at most 366 days, which must have ended. The job is stored (`run_review_job`) and audited (`run_review.job_started`); the worker reads the period's `run.finished` events in batches of 200 and judges each run on all its events; each batch records the job's cursor and counts, so a restart goes on from there. One job per company at a time (`409 RUN_REVIEW_JOB_ACTIVE`).
   - It counts the runs it checked, the findings it raised, and the runs it gave up on after three failed evaluations (`runsFailed`). The findings raised are counted from the findings that carry the job's id at each batch, not added up: a run evaluated again, because a pass stopped between its findings and its batch's record, finds its finding stored and counts it once.
   - Whoever may start a job may cancel one that waits or runs (`POST /run-review/jobs/{jobId}/cancel`, audited `run_review.job_cancelled`): it ends `CANCELLED`, and its findings stay.
   - A job whose pass fails outside a run's evaluation five times in a row ends `FAILED` with the reason, so that a job that cannot be read never keeps the company from starting another.
   - This is the reason for decision 1: when a new trick is known, a new rule, or a new version of one, checks the past with the history each run had.
8. **A finding does not widen who reads a conversation.**
   - It holds ids and facts the audit chain already shows its readers, never content.
   - The API names the finding's conversation (`conversationKey`) only when the caller may open it (`Conversations.maySee`), and the web app links to it, and to the run, whose page shows the conversation's turn, only then. An ADMIN sees another member's personal conversation as an id, as the audit log shows it.
   - Reading a finding reads no conversation, so it records no `conversation.read`.
9. **Retention and erasure.** A finding stores its own evidence facts, so it stays readable after retention purged the run's texts and events. It is kept as the audit chain is: it holds no content, and no period removes it. An erasure clears the notes of the findings on every conversation it reaches: a person's own conversations, the conversations of others they took part in (a trigger's, where most `unusual-write` findings are), and those an outside identity's erasure reaches. A note is an admin's free text and may name the person. The ids, the facts, the status and who set it stay, and the erasure's answer says so (`remains`, `FINDINGS`). This SQL is the core's (`RetentionStore`), because an erasure runs in every edition.
10. **Who.** Whoever may read the company's audit log (`VIEW_AUDIT`: OWNER and ADMIN, and an instance admin under break-glass) reads the findings, the rules and the review's status, sets a finding's status, and starts and cancels a job. A member without that permission gets 403, as on the audit log; anyone outside the company gets 404, as on every company path.
11. **Edition and code.** `Feature.RUN_REVIEW`, Pro and Enterprise. The core holds the controller, the access check and the fallback (`RunReviewService`: `403 EDITION_REQUIRED` without `ee/`), the two interfaces the paid code implements (`governance.internal.RunReviews` and the audit module's port `audit.AuditRunEvents`, the read of a run's events for the module above), and the erasure of the notes. Everything else is under `ee/`: the rules, `RunFacts`, the worker, the jobs, the findings and their SQL (`governance/internal`), and the chain's reads (`audit/internal/AuditRunEventsImpl`). After a licence expires the findings stay stored; the API answers `403 EDITION_REQUIRED`.
12. **The chain's reads are bounded by positions.** Under row-level security the runtime role cannot use an index on a key of an event's details: `->>` is not leakproof, so such a clause is never an index condition. Every read of the review therefore goes by columns the role may compare (the chain's position, the action, the target, the actor, the time) and is bounded by two positions: a run's requests by the run's own range on the action's index; an agent's history from the first position of its 90 days, found on the time's index, to the run's start, on the actor's index. The details are filters within those bounds.
13. **The inbox tells who reads the findings about the serious ones** (the owner, 2026-12-31). While a finding of severity `HIGH` is `OPEN`, the inbox of each OWNER and ADMIN (and of an instance admin acting in the company) has one item, `SECURITY_FINDINGS`: how many there are, and the agent and the rule of the one found last. One item, not one per finding, so that a rule run over a year of runs fills no inbox. It opens that finding, or the page filtered to them. The reader is the one to act, so it stands under "Needs you", counts once in the sidebar's badge and is not dismissible: it leaves once each has a status, whoever set it. A finding of another severity is on the Findings page only. The item is computed when the inbox is read, from an index of the open serious findings (V118), names no conversation (decision 8), and is not shown while `RUN_REVIEW` is not in force. No email and no message is sent.

## Consequences

- An admin has one page that names the runs worth a look, each with the audit entries that say why.
- The rules are few and conservative. They will miss a careful attacker, and a prompt-injected agent that stays within one system and its usual volume. They are a first net, not a control: nothing is stopped or paused, and only a serious finding is told, in the inbox.
- A baseline counts only the runs that called a tool, since a run without a call leaves no `tool.called`. The agent's "usual" is its usual among the runs that used tools. A very heavy agent has none (decision 2).
- Evaluation lags a run's end by up to a tick, and by more after an outage; a finding is never part of a turn. A run whose evaluation keeps failing holds its company's review for up to three ticks, and is then given up and counted.
- The chain grows by one event per finding, per status change and per job, and by none per run.
- A rule's change is a new version in the code; the findings of the old version stay. To apply the new version to the past, an admin runs it over a period; runs that already have a finding of that rule keep it.

## Alternatives considered

- **Evaluate in the transaction that ends the run, or in a listener of `RunEnded`.** Rejected: a slow or failing rule would delay or fail the run's end, and a queue row written there would be one more thing that end can fail on. The chain itself is the queue.
- **Rules over the tables** (`run`, `tool_call`, `decision`). Rejected: the tool journal is deleted after its retention and the runs' texts are purged, so the past could not be checked, and a rule could read more than the audit's readers may.
- **A model that reviews each run.** Out of scope by the brief, and it would read content.
- **Findings as audit events only, with no table.** Rejected: a status, a note and filters need a row.
- **A record per agent of the systems it wrote on**, kept by the worker. Rejected for a read of the chain as of the run's start: a record kept forward cannot answer for a past run, which a job over past runs needs.
- **Enterprise only.** Not chosen: the owner confirmed Pro and Enterprise on 2026-12-16. The review reads the audit log, whose tools are Pro's.

## Confirmed by the owner

The owner answered these points on 2026-12-31. A quote in italics is the answer to a question of its own; the points without one were put to them in one list and accepted as built ("Accept them all"). Points 4, 10 and 12 were not in that list: they are the author's choices, as built.

Three things about what the rules will and will not do:

- **`tool-volume` will be the noisiest rule.** An agent with many short chats and one regular heavy run (a nightly batch that is under 5% of its runs) is flagged every time and never becomes usual: the 95th percentile never includes the batch, and the baseline mixes chats and trigger work. Options: a baseline per trigger (needs the trigger in `tool.called`); a finding only the first time; or leave it, at `LOW`. *"Keep it, at low severity".*
- **Answered by the owner on 2026-12-31** ("The check needs to be smarter and there should be some evaluation of the new system call if it looks malicious"), and built as [ADR-0142](0142-checks-of-tool-calls.md). The point was: **`unusual-write` does not cover a personal conversation without a subject**, which is threat 8.24's own case: without a subject there is no "other system". And a tool of an MCP server whose effect nobody confirmed is audited as not `READ`, so a read tool of a new server set to `ALLOW` raises a `HIGH` finding on its first use; the finding says that the effect is unconfirmed. Whether to cover conversations without a subject, and how, is open.
- **Answered by the owner on 2026-12-31** ("Needs to be smarter than just simple rule"), and built as [ADR-0142](0142-checks-of-tool-calls.md), decision 12. The point was: **`access-requests` fires on a coding agent's first run in a new conversation** that asks for its registry, CDN and download hosts, each of which is already an approval card a person decides. And four requests a run, or one wildcard host, pass under it.

The decisions this ADR took where the brief left them open:

1. **The four rules and their thresholds** (decisions 2 and 3): 5 tools denied by the agent's list or the settings; 5 requested hosts or repositories; 50 calls and 3 times the 95th percentile over at least 20 runs; a first unapproved write in 90 days on a system other than the subject's, after at least 20 runs. And their severities.
2. **The two candidates not built** (decision 4): the push that changes CI files or manifests needs the changed paths in the runner protocol; the write outside the subject is narrowed to the system.
3. **The baseline is the agent's, not the trigger's**, read over 90 days; the volume from the agent's last 50,000 calls, so an agent above 2,500 calls a run on average has none and two rules are not evaluated for it.
4. **The audit chain as the only input** (decision 1), and the worker that follows it from a cursor in place of a hook in the run's end (decision 5).
5. **No evaluation of the past by itself:** a company's review starts at its chain's head when the feature first runs.
6. **Who triages:** `VIEW_AUDIT` covers reading, setting a status, and starting and cancelling a job; no new permission.
7. **The job's bounds:** a period of at most 366 days, one job per company at a time, 10 seconds of each tick, cancelled by an admin, `FAILED` after five passes that could not read.
8. **One finding per run and rule across versions:** a later version never replaces or adds to an earlier finding.
9. **Findings are kept without a period**, as the chain is; an erasure clears their notes only, in every conversation it reaches. *"Keep them for good".*
10. **Four new audit actions**, `run_finding.opened` among them: a finding's existence is in the chain, so a deleted row is noticed.
11. **An inbox item for serious findings** (decision 13). The first version showed findings on their page only. *"Inbox notice for serious ones".*
12. **The run's link:** the finding's page links to the run only for a reader who may open its conversation, as it does for the conversation.
13. **A run given up after three failed evaluations** is counted and shown, not retried for ever; a job over its period checks it again.

Confirmed before:

- **The edition** (decision 11), on 2026-12-16: Pro and Enterprise (`RUN_REVIEW`), not Enterprise only.
