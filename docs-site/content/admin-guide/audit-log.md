# The audit log

This page is for a company's Owners and Admins. It explains what the company's audit log records, how its entries are chained so that a change or a removal shows, and how you read, filter, export and check it.

Open **Security** in the menu, then **Audit log**. It shows every change in the company, newest first.

!!! note "Pro and Enterprise"

    Every edition records every entry and chains it. Community shows the last 90 days. The filters, the export, **Check now** and the daily checks need a Pro or Enterprise licence: [Editions and prices](editions.md).

## What is recorded

Tinfirm makes an entry for every change in the company and for every use of authority: who added a member, who lent a credential, which account and which budget a run used, which tool an agent called with which account, and who approved it. Tinfirm makes entries for what it does by itself too, such as a run that finished or a retention sweep.

An entry holds:

- **When** it happened;
- **Who** did it: a person, an agent, or Tinfirm itself;
- **What** happened, as a code such as `member.added` or `tool.called`;
- what it was **On**, by its kind and id;
- its details: ids, counts and settings, never a person's name, a message's text or the reason someone gave for a switch;
- its **Hash**, and the **Hash of the entry before**.

The log shows names by looking them up when you read it. Someone who is gone shows as *Deleted user*, *Deleted agent*, or *Erased person* for a member whose content was erased after they left.

The audit log is kept for good. Retention never removes it, and neither does erasing a person's content: [Retention, legal holds and erasure](retention.md).

## The hash chain

The company's entries form one chain. Each entry's hash is computed from its own content and from the hash of the entry before. Changing an entry, removing one, or putting one back in another order breaks every hash after it, so computing them again shows where the log was altered.

??? note "How the hash is computed"

    The hash is the SHA-256, in hexadecimal, of the hash of the entry before, a line break, and the entry in a canonical JSON form: its company, its number in the chain (`seq`), when it occurred in UTC, its actor's id and type, its action, its target's type and id, and its details, with the keys of every object sorted and no whitespace. The first entry of a chain has none before it.

The instance has a chain of its own, for what happens outside any company, such as sign-ins and users. Instance admins read it: [The Instance admin pages](../operator-guide/instance-admin.md).

## Read the log

Entries are grouped by day, **Today**, **Yesterday** and then by date. Each row says who did what in words, such as *Jana Nováková*, *Added Petr Svoboda*, with the time and the entry's number.

Choose a row to open the entry:

| Part | What it shows |
|---|---|
| **When**, **Who**, **What**, **On** | The time in your time zone, and the rest in words and by their ids |
| **Allowed** | For a tool call: whether a person approved it or the agent's tools allow it, and whether it failed |
| **Entry** | Its number in the log, and its id |
| **As it is stored** | The whole entry as JSON, with **Copy** |
| **Show only** | **By** this person, **On this** thing, **About** a member or service account, **In this conversation** |
| **How it is chained** | Folded: the two hashes, each with **Copy** |

**Load more** reads older entries.

## Filter the entries

Above the list:

- **Search what happened** takes words, such as *approval*, and offers the kinds of entries that match. It takes a code too: `member.added` for one kind, or `tool.` with the dot at the end for all of them.
- The time: **All**, **Today**, **7 days** or **30 days**.
- Who: **Anyone**, **Any person**, **Any agent**, **Tinfirm itself**, or one member by name.
- **More filters** holds them all, also days you pick on a calendar and what an entry is **On**. Under **More** there you filter by an id, by a conversation (its key, such as `shop-123-dev-1`, or its id), and **About** a member or a service account: what they did, and what was done to them or for them.

On a phone, the time and the person are under **More filters** too.

Each filter in use has a chip, which takes it away; **Clear** removes them all. The address of the page keeps the filters, so you can share a filtered view with another Owner or Admin.

## Export a range

1. Choose **Export**; on a phone, the arrow at the top.
2. Pick the **Entries**: the last 7 days, 30 days or year, **Every entry**, **From one number to another** (both included; empty for the first or the latest), or **From one time to another**, in your time zone. The end of a time is not included.
3. Choose **Export**.

The file is NDJSON, oldest first: a first line that states the range and the hash the first entry chains from, one line for each entry in its canonical form with its hashes, and a last line with the log's last entry at the time of the export. Whoever holds the file can recompute the hashes without Tinfirm. The export itself is recorded in the audit log, as `audit.exported`. One export holds at most a million entries by default; export a long log in ranges.

When a Pro or Enterprise licence has run out, the export keeps working for 90 days more: [When the licence ends](editions.md#when-the-licence-ends).

## Check that nothing was altered

The line above the list says what the last check found, such as **Nothing was altered.** *Checked today at 03:12*. **Check now** computes every hash of the company's log again.

- **Nothing was altered**: every hash matches, so no entry was changed or removed. It says how many it checked.
- **The log was altered**: the hash of an entry, named by its number, does not match. That entry, or one before it, was changed or removed outside Tinfirm.

Choose the line to see the last checks, and the hash of the last entry checked, with **Copy**. Note that hash somewhere else: it proves later that nothing up to that entry changed.

A full check cannot see that the newest entries were cut off the end: what remains is still a valid chain. The daily checks catch that.

Where your operator anchors the audit outside the database (Pro and Enterprise: [Anchor the audit](../operator-guide/audit-anchor.md)), the check also compares the log with the latest signed checkpoint that names it, and says so: **Anchored outside the database at entry 88,123: checkpoint 1,234 of 2026-11-07 10:00 UTC, key k2026.** Note that sentence somewhere of your own, such as your audit records: the checkpoint is kept where whoever can write Tinfirm's database cannot change it, so a log rewritten and computed again there no longer matches it. An export names the same checkpoint in its first line, as `checkpoint`.

## The daily checks

Once a day, Tinfirm checks the log from the last entry that the check before recorded. **The last checks** lists the last five.

A check fails when:

| It found | Meaning |
|---|---|
| The log ends before the last entry of the check before | Its newest entries were removed |
| That entry has another hash now | It was changed |
| An entry does not follow from the one before | It, or one before it, was changed |
| An entry is gone, or has another hash than a signed checkpoint outside the database names (only where the audit is anchored) | The log was rewritten or cut, and its hashes recomputed, by someone who could write the database |

A failure goes to the inbox of every Owner and Admin, **The daily check of the audit log failed**, and stays there until a check passes or an Owner accepts it. The line on the page is red and says what the check found. Look into it first. Then an Owner chooses **Accept it** and writes a **Note** saying why. The note is kept on the check; the audit log records only that it was accepted. The next check starts from the last entry the failed one found.

The check runs in every edition; its results show under Pro and Enterprise.

## In Community

Every entry is still recorded and chained. The page shows the last 90 days, without the filters, the export, or the checks and their results. Enter a licence key to see the whole history: nothing was dropped.

## When an Owner reads a personal conversation

An Owner can read any member's personal conversation in full. Every such read is recorded as `conversation.read`, with what was read: the conversation, its turns, its transcripts, a live turn, its files or its questions and approvals. Each request is a record of its own, with no throttle.

An Owner or Admin who is asked to approve a call that needs [two approvers](../user-guide/agents.md#two-approvers) reads that one call without the conversation. Each such read is recorded as `conversation.read` too, with `approval` as what was read.

The member is shown both: their conversation's page says **The Owner can read this**, with how often it was read, and **Who else read it** lists each reader, what they read, how many times, and when first and last. A trigger's conversations have no person, and their audience reads them by right, so their reads are not recorded.

An instance admin who opens a company they are not a member of cannot read personal conversations. Each request they make there is recorded as `admin.company.accessed`.

## The main families of entries

| Prefix | What it records |
|---|---|
| `member.`, `principal.` | Members added, removed and their roles; suspensions, resumptions, departures, a closed checklist, erasures |
| `group.` | Groups created, changed and deleted, and their members |
| `system.`, `repository.` | Systems registered, changed, paused, resumed and removed; their tools, apps, bots and webhook secrets |
| `account.`, `credential.`, `grant.` | Accounts connected and disconnected; the company's credentials changed, lent and withdrawn |
| `service_identity.` | Who may use a service account |
| `agent.`, `skill.`, `access_review_settings.` | Agents and skills created, changed, shared, paused, given a new owner or passed to the admins; an agent's access marked as reviewed, and the interval between reviews; an agent's test cases saved, changed and deleted, the tests run on it and how each was judged, never with the words of a case |
| `trigger.` | Triggers created, changed, fired, paused, resumed and reassigned; put in shadow mode and taken out of it |
| `proposal.` | A shadow conversation's write recorded as a proposal instead of being carried out, and a person's mark on it. The record names the conversation, the system, the tool and the account, never what would have been written |
| `conversation.`, `decision.`, `run.`, `tool.` | Conversations started, read by an Owner and ended; questions and approvals; runs; every tool call and refusal. For a tool that needs [two approvers](../user-guide/agents.md#two-approvers): each approval (`decision.approval_given`), one that lapsed (`decision.approval_lapsed`), and both approvers on the decision and on its tool call (`approverPrincipalIds`) |
| `run_finding.`, `run_review.` | [Findings](findings.md) raised and triaged, rules run over past runs; what the [checks of tool calls](findings.md#check-tool-calls) found (`run_review.checked`: the tool, what flagged the call, the model and the verdict, never the reason), and each change of their settings |
| `memory.`, `memory_settings.` | Memory notes saved, accepted, refused, tidied and deleted |
| `model_settings.`, `model_key.`, `spend.` | The model gateway, keys and budgets, and spend exports |
| `runner_host.` | Runner hosts registered, changed and removed |
| `secret.` | Secrets created, updated, deleted and used |
| `company.`, `settings.`, `company_settings.`, `chat.` | The company's name, the stop of its runs, and its settings |
| `retention.`, `hold.`, `content.`, `identity.` | Retention periods, legal holds, what a sweep removed, erasures of outside people's words |
| `audit.` | Exports, and acknowledged daily checks |
| `admin.` | An instance admin acting in a company they are not a member of |
