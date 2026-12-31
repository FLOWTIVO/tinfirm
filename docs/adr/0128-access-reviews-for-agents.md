# ADR-0128: Access reviews for agents

- Status: Accepted
- Date: 2026-12-08
- Decided by: the owner: the edition on 2026-12-16, and the points under "Confirmed by the owner" on 2026-12-31
- Edition: the core, in every edition (confirmed by the owner on 2026-12-16: "The split is correct.")
- Sources: [ADR-0010](0010-hash-chained-audit-log.md), [ADR-0058](0058-authority-from-the-audience.md), [ADR-0103](0103-shared-agent-changes-need-acceptance.md), [ADR-0077](0077-licence-editions-and-seats.md); [CONVENTIONS.md](../CONVENTIONS.md) §8, §15.5, §15.7; the [threat model](../threat-model.md), 7.14 and 8.24; the code as of this date: `ToolAudit`, `RunCompletion`, `AgentService`, `InboxItems`
- Changes: V098 (`agent_access_usage`, `access_review_settings`, `agent.access_review_from`, `.access_reviewed_at`, `.access_reviewed_by`); the agent module's `AgentAccessUsage`, `AccessReviews` and its port `AgentTriggers`; the audit actions `agent.access_reviewed` and `access_review_settings.changed`; the problem code `AGENT_VERSION_CHANGED`; the API's `GET` and `POST /agents/{agentId}/access-review`, `POST /agents/{agentId}/access-review/removals`, `GET /access-reviews`, `GET` and `PUT /access-review-settings`, and the inbox kind `ACCESS_REVIEW`; the web app's panel on the agent's page; CONVENTIONS §15.30

## Context

An agent's ceiling only grows. Its editor adds a system "in case", an approval for good adds a repository or a network host, and nothing ever asks whether the agent still needs them. What an agent can reach is what a prompt-injected agent can use (the threat model's 7.14 and 8.24): the tools it never calls are attack surface that buys nothing. A periodic review of access is also what SOC 2 and ISO 27001 audits ask of every identity that can act, and an agent is one.

The audit log already says what an agent used: every tool call that reached its system is `tool.called`, by the agent, with the system and the tool, and every run's end is `run.finished` with the repositories it pushed to. Nobody reads it that way, and a page must never scan the chain to do so.

## Decision

**An agent's page shows, for each thing the agent can reach, what is known of its use. Whoever may edit the agent removes what it does not need, and is reminded every 90 days to look.**

1. **Usage is a small aggregate of what the audit log records.** `agent_access_usage` holds one row per agent, item and UTC day on which the item was used: the count and the latest time. The code that records the audit event counts the use, and V098 fills the table from the events the chain already holds.
   - A **tool**: the `tool.called` events of the agent for the system and the tool. Every call counts, whatever its result: the agent reached for the tool.
   - A **system**: the calls of its tools together. It is an item of its own, so that it can be removed whole and stays visible once its last tool is gone.
   - A **repository**: the runs of the agent that pushed to it (`run.finished`, `pushedRepositoryIds`). The audit log records no read of a repository.
   - A **network host**: the server sees none of a sandbox's traffic, so a host has no usage.
   - The panel reads the agent's rows by the table's key: the calls of the last 90 days, and the latest use over every row kept. Rows are never pruned while the agent exists, so "last used" covers the whole history, a yearly report's tool included.
2. **Only what is fully recorded is ever called unused.** A tool, and a system through its tools, is `USED`, `NOT_IN_90_DAYS` or `NEVER_USED`. A repository is `USED` when it was pushed to in the window; otherwise it is `NOT_RECORDED`, with its pushes and its last one said ("never pushed to; reads are not recorded"), because a trigger may clone it every night. A host, and a system without tools, is `NOT_RECORDED`. The panel's "N of M tools unused" and the audit's `unused` count tools only.
3. **The usage rows are written at the commit, in one order.** A usage row is shared by every conversation of its agent and stays locked until the commit of whoever counts in it. A transaction therefore keeps its counts and writes them once, after every other row it locks but the audit chain's head, ordered by the row's key. Two transactions that count the same tools in different orders never wait on each other while holding a row the other needs.
4. **A removal is a narrowing, through the code that narrows.** `POST …/access-review/removals` removes one item (a tool, a system with its tools and repositories, a repository, a network host) under the agent's lock, by the same writes as the editor's, as a new version audited as `agent.tools_changed`, `agent.repositories_changed` or `agent.hosts_changed`. It reaches everyone at once and needs no acceptance (ADR-0103, decision 5). The endpoint can only remove, and what stays is written back as it was: a tool that needs two approvers ([ADR-0124](0124-two-approvers-for-a-tool.md)) still does.
5. **The triggers are shown first.** The review names the live triggers that use the agent: by name for a caller who sees the trigger (its author, its team, OWNER and ADMIN), and as a count for the others. The web app shows them in the removal's confirmation.
6. **A review is due every 90 days.** The interval is a company setting (`access_review_settings.interval_days`, 30 to 365, default 90), which OWNER and ADMIN change. It runs from the agent's last review, or from the moment the agent first reached something: an agent created empty is not overdue the minute it gets its first system, and an emptied agent starts again when it gets access again. An agent that existed before V098 counts from the day of the upgrade. An agent that reaches nothing is never due.
7. **The reminder is an inbox item, computed, for someone who can act.** `ACCESS_REVIEW` shows in the inbox of the agent's owner while the review is due. When the owner cannot act (the agent has none because its owner left, or the owner is suspended or a Viewer), it shows to OWNER and ADMIN instead. It is not dismissible: the caller is the one to act. Nothing is stored and no job runs: the item follows from the agent's row, as the inbox's other notices do.
8. **"Mark as reviewed" attests one version.** `POST …/access-review {version}` by whoever may edit the agent names the version the reviewer was shown. An agent changed since (an approval for good that added a host, another editor) is `409 AGENT_VERSION_CHANGED` and nothing is recorded: nobody attests what they did not see. Otherwise it sets who and when on the agent's row, starts the next interval, and is audited as `agent.access_reviewed` with the version and how many items it had, unused and not recorded.
9. **Admins see what is overdue.** `GET /access-reviews` (OWNER, ADMIN) lists the agents whose review is due, the longest overdue first, with the owner and the last review.
10. **Every rule is the server's.** Who sees the panel and who removes and marks is `Agents.access`' edit right; another company's agent, and an agent the caller does not see, is 404. A Viewer who owns an agent reads its review and changes nothing (`403 VIEWER_READ_ONLY`).

## Confirmed by the owner

The owner answered these points on 2026-12-31. A quote in italics is the answer to a question of its own; the points without one were put to them in one list and accepted as built ("Accept them all"). Point 5 was not in that list: it is the author's choice, as built.

1. **The count of triggers the caller does not see.** `hiddenTriggers` tells an agent's editor how many triggers of other people use the agent. No endpoint tells them that today: what a member may not see is otherwise as an unknown id (CONVENTIONS §6). For it: the editor is warned before a removal breaks someone's trigger, which is what the review is for, and they learn a number, never a name or an author. Against it: it reveals that such triggers exist, and a change of the number tells when one is created or deleted. The alternative is to warn without a number ("other people's triggers may use it"), which says less to an editor of an agent no one else uses. *"Show the number".*
2. **Repositories are counted by pushes only**, and so are never called unused (decision 2). Counting the runs that cloned a repository needs `run.assigned` to name them, a change of an audit action left out of this version.
3. **Network hosts have no usage.** They are listed, removable and marked "not recorded". Usage needs the runner host's egress proxy to report the hosts a run reached: a change of the runner protocol, not in this version.
4. **A failed call counts as use.** A call that the system refused still shows that the agent needs the tool.
5. **The removal has its own endpoint**, although the editor's `PUT …/systems`, `…/repositories` and `…/hosts` could do it: one item under the agent's lock cannot bring back what another editor removed meanwhile, and cannot widen. Its audit is the editor's, without a mark that it came from a review.
6. **The panel removes; it does not lower.** `ALLOW` to `ASK` and `WRITE` to `READ` stay in the editor.
7. **Agents from before the upgrade are due 90 days after it**, not on its first day: no review was possible before, and a company would otherwise meet an inbox full of reminders.
8. **A paused agent is still due**: it is resumed with the same ceiling.
9. **The interval's range is 30 to 365 days**, and the reminder cannot be turned off. *"Always on".*
10. **An owner who cannot act loses the reminder to the admins, not the agent.** The agent stays theirs; when they are resumed, or a member again, the reminder is theirs again. Escalation of a reminder an able owner ignores is out of scope: admins see the agent in the overdue list.
11. **The usage rows are kept while the agent's row exists**, a deleted agent's included: at most one row per item and day of use, with no personal data. They are not part of retention.
12. **"Mark as reviewed" does not require that every item was used or removed**, only that the version is the one shown. The audit event's counts say what the reviewer left.

### Confirmed before

- **Edition** (the owner, 2026-12-16, asked whether these features are core or paid: "The split is correct."). The whole feature is in the core, in every edition: it is a safety control (ADR-0077; `docs-site/content/admin-guide/editions.md`, "Safety"). Community shows the audit's last 90 days in the app, and the panel shows a "last used" date older than that: a date and a count, never an event.

## Consequences

- One upsert per usage row joins the commit of a transaction that recorded `tool.called` or a push, after its other locks and before the audit chain's head.
- The inbox gains a kind. An owner of many agents gets one item per agent that is due.
- The threat model's 7.14 and 8.24 gain the review as a control. It is detective: nothing is removed automatically.
- **V098 and locks.** Its pass over the audit chain, one indexed read of the `tool.called` and `run.finished` events into a temporary table, takes only `ACCESS SHARE` on `audit_event`: the schema owner reads the chains under their forced row-level security (V073's policy), so events are appended meanwhile. After that pass the migration takes `ACCESS EXCLUSIVE` on `agent` and `system_repository` (`ALTER TABLE … NO FORCE ROW LEVEL SECURITY`, which the owner needs to read them, then the review's columns on `agent`) and holds it until it commits: every read and write of those two tables waits for the insert of the aggregated rows and the rest of the migration, which reads no large table. On a rolling update, requests of the old replicas that touch agents wait for that time.

## Alternatives considered

- **Query the audit log with a new expression index.** No second table, but every view of the panel would read each call of 90 days, and the index would grow with the chain's busiest action.
- **Write each usage row as its call is recorded.** Simpler, but the row stays locked until the commit, and two conversations of one agent that settle the same parked calls in different orders deadlock; PostgreSQL then aborts a transaction whose calls already ran at their system.
- **A stored reminder and a daily job.** Needed only for a notification outside the app, which this version does not send.
- **Remove unused access automatically.** A yearly report's tool would go. A person decides.
