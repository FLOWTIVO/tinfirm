# ADR-0137: Linear as a tracker

- Status: Accepted
- Date: 2026-12-30
- Decided by: the owner, who asked on 2026-12-30 for the features of a list whose fourth is this one: Linear with what Jira has, read by polling, with the events created, assigned, mentioned, commented, status, label and closed, a write-back of comments, statuses and labels, and both members' own accounts and service accounts. They answered the points under "Confirmed by the owner" on 2026-12-31
- Edition: the core, in every edition
- Sources: [the package 4 contract](../reviews/2026-10-12-package-4-contract.md) §5.4 to §5.6 (polls, edges, the write-back); [the package 3 contract](../reviews/2026-10-12-package-3-contract.md) §5.4 (fixed tools); [ADR-0093](0093-jira-cloud-service-accounts-by-client-credentials.md); Linear's documentation and its published GraphQL schema, read on 2026-12-30: [GraphQL](https://linear.app/developers/graphql), [filtering](https://linear.app/developers/filtering), [pagination](https://linear.app/developers/pagination), [rate limits](https://linear.app/developers/rate-limiting), [OAuth](https://linear.app/developers/oauth-2-0-authentication)
- Changes: V112 (the kind `LINEAR` in `external_system`, `agent_system` and `trigger`); the package `system.internal.linear`; `SystemKind.workflow`, `jira` and `codeHost`; `SystemPolls.Listing.Kind`; `OAuthProfile`; the API's `SystemKind`; the web app's systems, agents, triggers and accounts; [CONVENTIONS.md](../CONVENTIONS.md) §15.43

## Context

Tinfirm reads four trackers: Jira Data Center, Jira Cloud, GitHub and GitLab. A company whose issues are in Linear could reach them in two weaker ways. Its MCP server gives agents tools and starts no trigger. Its webhooks, since [ADR-0136](0136-webhooks-signed-in-the-senders-own-scheme.md), start a trigger, but the result never goes back to the issue and nobody can say "assigned to me".

Linear differs from the other four in ways that decide the design:

- Its API is GraphQL, at one address for every workspace. The credential decides whose data it answers.
- An error comes in the body, often with the status `200` or `400`.
- An issue's `updatedAt` moves on what Linear calls meaningful changes. A comment need not be one.
- Its cursors page through a listing as it stands. A listing ordered by the last change does not stand still.
- Comment ids are UUIDs, so they say nothing about which comment is newer.
- A status belongs to a team, and an issue may move from any status to any other.

## Decision

1. **A kind of its own, `LINEAR`, among the trackers.** Its base URL is the workspace, `https://linear.app/{workspace}`: what people see in their browser, and what tells two systems apart. The API's address follows from it. When an account connects, Tinfirm asks Linear whose the credential is and of which workspace, and refuses one of another workspace.
2. **Three ways to connect.** A member's personal API key; a sign-in through the system's OAuth application, with the scopes `read,write`; and, for the company's credentials, the application itself by its client credentials, as Atlassian's service accounts connect (ADR-0093). The last one is Linear's service account: it is nobody's seat, and issues are delegated to it.
3. **"Assigned" means assigned or delegated.** Linear lets an issue be assigned to a person and delegated to an application. Both count as assignees, so a trigger with the application's credential fires on what is delegated to it.
4. **A poll reads two listings,** the issues by their last change and the comments by when they were written. Both go on from the instant of the last entry read, leaving out those already seen at that instant, and use none of Linear's cursors.
5. **The events** are those of Jira: created, title or description changed, moved to a status, label added or removed, assigned, mentioned, commented on, closed. An issue is closed when its status is of the type completed, canceled or duplicate. That a status entered closed the issue raises **Closed** alone, as on every tracker.
6. **The tools and the write-back** are `get`, `search`, `comment`, `label` and `transition`, and a trigger's actions are **Move to status**, **Add a label** and **Remove a label**. The conversation and the change requests it opens become links on the issue, which Linear calls attachments.
7. **A label nobody made is refused.** GitHub and GitLab create one. In Linear a label belongs to a team or the workspace and has a colour and a group, so Tinfirm uses those there are.
8. **A search of Tinfirm's own form.** Linear has filters and no query language. The tool takes words and qualifiers, such as `login team:ENG status:"In Progress" is:open`, and the server writes the filter. An agent never sends GraphQL.

## Confirmed by the owner

The owner answered these points on 2026-12-31. A quote in italics is the answer to a question of its own; the points without one were put to them in one list and accepted as built ("Accept them all").

1. **Documents are not uploaded.** Linear takes a file through a separate upload address, with headers of its own. The comment links to the conversation, where the documents are. **Attach the documents** stays Jira's. *"Yes, link only".*
2. **No conditions on the type.** Linear's issues have none; teams use labels.

## Consequences

- A company on Linear gets the triggers, the write-back and the accounts that one on Jira has.
- **It was not tried against Linear itself.** Every document Tinfirm sends was checked against the schema Linear publishes, with the values the tests send, and the tests run against a stand-in that applies the filters. What a real workspace does differently shows only there: how a mention is written in a comment, and which changes move `updatedAt`.
- Linear limits a user's API keys to 2,500 requests an hour together, and an application's user to 5,000. A poll takes two requests, and one more for each changed issue, so a poll every minute takes 120 an hour before anything changes.
- A workspace that changes its URL keeps its accounts working and refuses new ones, since a system's base URL never changes. It is registered again.

## Not decided here

- Projects, cycles, initiatives, priorities and estimates: an agent reads and changes none of them. A company that needs them adds Linear's MCP server.
- Linear's agent sessions, where an application shows its work inside the issue.
- Webhooks from Linear as a hint that starts the next poll at once: polling needs no inbound port.
