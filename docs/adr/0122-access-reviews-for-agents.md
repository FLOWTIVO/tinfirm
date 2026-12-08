# ADR-0122: Access reviews for agents

- Status: Proposed
- Date: 2026-12-08
- Decided by: the owner (open; the points under "For the owner to confirm" are the author's choices)
- Edition: the core, in every edition (to confirm, point 1)
- Sources: [ADR-0010](0010-hash-chained-audit-log.md), [ADR-0058](0058-authority-from-the-audience.md), [ADR-0103](0103-shared-agent-changes-need-acceptance.md), [ADR-0077](0077-licence-editions-and-seats.md); [CONVENTIONS.md](../CONVENTIONS.md) §8, §15.5, §15.7; the [threat model](../threat-model.md), 7.14 and 8.24; the code as of this date: `ToolAudit`, `RunCompletion`, `AgentService`, `InboxItems`
- Changes: V092 (`agent_access_usage`, `access_review_settings`, `agent.access_review_from`, `.access_reviewed_at`, `.access_reviewed_by`); the agent module's `AgentAccessUsage`, `AccessReviews` and its port `AgentTriggers`; the audit actions `agent.access_reviewed` and `access_review_settings.changed`; the API's `GET` and `POST /agents/{agentId}/access-review`, `POST /agents/{agentId}/access-review/removals`, `GET /access-reviews`, `GET` and `PUT /access-review-settings`, and the inbox kind `ACCESS_REVIEW`; the web app's panel on the agent's page; CONVENTIONS §15.30

## Context

An agent's ceiling only grows. Its editor adds a system "in case", an approval for good adds a repository or a network host, and nothing ever asks whether the agent still needs them. What an agent can reach is what a prompt-injected agent can use (the threat model's 7.14 and 8.24): the tools it never calls are attack surface that buys nothing. A periodic review of access is also what SOC 2 and ISO 27001 audits ask of every identity that can act, and an agent is one.

The audit log already says what an agent used: every tool call that reached its system is `tool.called`, by the agent, with the system and the tool, and every run's end is `run.finished` with the repositories it pushed to. Nobody reads it that way, and a page must never scan the chain to do so.

## Decision

**An agent's page shows, for each thing the agent can reach, how much it was used. Whoever may edit the agent removes what it does not need, and is reminded every 90 days to look.**

1. **Usage is a small aggregate of what the audit log records.** `agent_access_usage` holds one row per agent, item and UTC day on which the item was used: the count and the latest time. It is written in the transaction that records the audit event, by the code that records it, and V092 fills it from the events the chain already holds.
   - A **tool**: the `tool.called` events of the agent for the system and the tool. Every call counts, whatever its result: the agent reached for the tool.
   - A **repository**: the runs of the agent that pushed to it (`run.finished`, `pushedRepositoryIds`). The audit log records no read of a repository, so a `READ` repository has no usage: the panel says "not recorded", never "unused".
   - A **network host**: the server sees none of a sandbox's traffic, so a host has no usage either, and the panel says so.
   - The panel reads the agent's rows by the table's key: the calls of the last 90 days, and the latest use over every row kept. Rows are never pruned while the agent exists, so "last used" covers the whole history, a yearly report's tool included.
2. **The panel marks what to look at.** `NEVER_USED`, `NOT_IN_90_DAYS`, `USED`, or `NOT_RECORDED`. The agent's editors see it on the agent's page, with the counts beside every item, so that a review reads numbers and is not a rubber stamp.
3. **A removal is a narrowing, through the code that narrows.** `POST …/access-review/removals` removes one item (a tool, a system with its tools and repositories, a repository, a network host) under the agent's lock, by the same writes as the editor's, as a new version audited as `agent.tools_changed`, `agent.repositories_changed` or `agent.hosts_changed`. It reaches everyone at once and needs no acceptance (ADR-0103, decision 5). The endpoint can only remove.
4. **The triggers are shown first.** The review names the live triggers that use the agent: by name for a caller who sees the trigger (its author, its team, OWNER and ADMIN), and as a count for the others. The web app shows them in the removal's confirmation.
5. **A review is due every 90 days.** The interval is a company setting (`access_review_settings.interval_days`, 30 to 365, default 90), which OWNER and ADMIN change. An agent that reaches something is due when the interval has passed since its last review, or since its creation when it has none. An agent that existed before V092 counts from the day of the upgrade.
6. **The reminder is an inbox item, computed.** `ACCESS_REVIEW` shows in the inbox of the agent's owner while the review is due. An agent without an owner (its owner left, and no admin gave it a new one) shows to OWNER and ADMIN. It is not dismissible: the caller is the one to act. Nothing is stored and no job runs: the item follows from the agent's row, as the inbox's other notices do.
7. **"Mark as reviewed" is the record.** `POST …/access-review` by whoever may edit the agent sets who and when on the agent's row, starts the next interval, and is audited as `agent.access_reviewed` with the version reviewed and how many items it had, used and unused.
8. **Admins see what is overdue.** `GET /access-reviews` (OWNER, ADMIN) lists the agents whose review is due, the longest overdue first, with the owner and the last review.
9. **Every rule is the server's.** Who sees the panel and who removes and marks is `Agents.access`' edit right; another company's agent, and an agent the caller does not see, is 404.

## For the owner to confirm

1. **Edition.** The whole feature is in the core, in every edition: it is a safety control (ADR-0077; `docs-site/content/admin-guide/editions.md`, "Safety"). Community shows the audit's last 90 days in the app, and the panel shows a "last used" date older than that: a date and a count, never an event.
2. **Repositories are counted by pushes only.** A `READ` repository, and a `WRITE` one that is only read, show no reads, because the audit log records none. Counting the runs that cloned a repository needs `run.assigned` to name them, a change of an audit action left out of this version.
3. **Network hosts have no usage.** They are listed, removable and marked "not recorded". Usage needs the runner host's egress proxy to report the hosts a run reached: a change of the runner protocol, not in this version.
4. **A failed call counts as use.** A call that the system refused still shows that the agent needs the tool.
5. **The removal has its own endpoint**, although the editor's `PUT …/systems`, `…/repositories` and `…/hosts` could do it: one item under the agent's lock cannot bring back what another editor removed meanwhile, and cannot widen. Its audit is the editor's, without a mark that it came from a review.
6. **The panel removes; it does not lower.** `ALLOW` to `ASK` and `WRITE` to `READ` stay in the editor.
7. **Agents from before the upgrade are due 90 days after it**, not on its first day: no review was possible before, and a company would otherwise meet an inbox full of reminders.
8. **An agent that reaches nothing is never due.** A paused agent still is: it is resumed with the same ceiling.
9. **The interval's range is 30 to 365 days**, and the reminder cannot be turned off.
10. **Only an agent without an owner goes to the admins.** A suspended owner keeps the reminder; admins see the agent in the overdue list. Escalation is out of scope.
11. **The triggers' names** are shown only to a caller who sees the trigger; an agent's owner learns of the others as a number.
12. **The usage rows are kept while the agent's row exists**, a deleted agent's included: at most one row per item and day of use, with no personal data. They are not part of retention.
13. **"Mark as reviewed" does not require that the panel was opened or that every item was used or removed.** The audit event's counts say what the reviewer left.

## Consequences

- Two writes join hot paths: one upsert beside each `tool.called`, and one per pushed repository beside `run.finished`, in their transactions.
- The inbox gains a kind. An owner of many agents gets one item per agent that is due.
- The threat model's 7.14 and 8.24 gain the review as a control. It is detective: nothing is removed automatically.
- V092 reads the audit chain once, at the upgrade, to fill the aggregate. On a large chain that takes the time of one indexed pass over its `tool.called` and `run.finished` events.

## Alternatives considered

- **Query the audit log with a new expression index.** No second table, but every view of the panel would read each call of 90 days, and the index would grow with the chain's busiest action.
- **A stored reminder and a daily job.** Needed only for a notification outside the app, which this version does not send.
- **Remove unused access automatically.** A yearly report's tool would go. A person decides.
