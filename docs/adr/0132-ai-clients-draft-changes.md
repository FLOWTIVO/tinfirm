# ADR-0132: People's AI clients draft changes, and drafts get a page of their own

- Status: Accepted
- Date: 2026-12-29
- Decided by: the owner. On 2026-12-29 they asked for "the missing write MCP endpoints in Tinfirm so other agents can create agents, triggers etc.". Of the three ways put to them (tools that change Tinfirm at once under a new level, drafts the person applies in Tinfirm, only new and private things at once with the rest as drafts) they chose the drafts, and asked that "the quality of the UI and UX for the drafts handling" be greatly improved with it. They answered the points under "Confirmed by the owner" on 2026-12-31
- Edition: the core, in every edition, as ADR-0045 and ADR-0127
- Sources: [ADR-0045](0045-mcp-server-for-peoples-clients.md) (the endpoint, its scopes, "no tool changes agents, settings, …"); [ADR-0127](0127-the-setup-assistant.md) (drafts, and the ways weighed there); [ADR-0130](0130-the-setup-assistant-reviews-runs.md) (drafts of changes); [ADR-0103](0103-shared-agent-changes-need-acceptance.md) (a widening needs acceptance); [ADR-0077](0077-licence-editions-and-seats.md) (VIEWER); the [threat model](../threat-model.md) TB9, TB10; [CONVENTIONS](../CONVENTIONS.md) §14.11, §15.11 (a person's erasure), §15.20, §15.35
- Changes: V105 (`setup_draft.client_name`; `conversation_id`, `run_id` and `request_id` may be null; `setup_draft_source_ck`); the assistant module's public port `ClientDrafts`; the MCP endpoint's draft tools (`McpDraftTools`), `list_groups` and `list_system_repositories`; `AgentReads.checkDefinition`, `TriggerReads.preview` and `choices`, `SystemReads.repositories`, `GroupReads`, `BearerClients.nameOf`; the ports `InboxItems` and `PersonContent`, which the assistant module implements for the inbox and for a member who leaves; the API's `GET …/drafts`, `POST …/drafts/{draftId}/restore`, `Draft.source`, `clientName` and `conversationTitle`, the inbox's `DRAFTS` rows and `counts.drafts`, the problem code `TOO_MANY_DRAFTS`, the audit action `draft.restored`; the web app's drafts pages (`pages/company/drafts/`), which replace the cards of ADR-0127 and ADR-0130, and `?draftId=` in the agent and trigger editors; ADR-0045's and ADR-0127's rules on what a client changes; CONVENTIONS §6, §7, §8, §10, §14.11, §15.20, §15.35, §15.38; the threat model (10.8, 10.12, 10.28, R72); the docs site

## Context

A person's AI client reads how the company's automation is set up (ADR-0045, §15.20) but changes none of it: "Triggers, agents, systems, accounts and secrets are changed in Tinfirm only". A person who works in Claude Code and wants an agent for the task in front of them describes it there, then fills in the same agent by hand in the editor.

The rule had a reason. A client is someone else's program with a model that reads text from outside the company, and the endpoint gives it the person's authority. A client that writes agents and triggers directly may, steered by a sentence in an issue, give a tool `ALLOW` or start an agent on every event. What keeps a person between the model and such a change would be the client's own question before each call, which shows JSON, which a client may skip, and which people allow-list.

Tinfirm has an answer to the same problem for its own Setup assistant: a draft, the body of the request the editor would send, that the person applies in the app as themselves (ADR-0127, ADR-0130). Three ways were put to the owner:

- **A. Tools that change Tinfirm at once**, under a level of their own above *Read and write*. The shortest path for the client, and the client's question is the only guard.
- **B. Drafts the person applies in Tinfirm.** Nothing changes until the person presses **Apply**, so no client finishes a setup alone.
- **C. New and private things at once, changes and sharing as drafts.** Two rules for one kind of call, which the person and the model both have to know.

The owner chose B. It makes the review of drafts the place where most of what Tinfirm runs is agreed to, and that place was a stack of cards inside one conversation with the Setup assistant: every card open at full length, a trigger's `cron` and an agent's tool names raw, no way to correct a detail short of asking for a new draft, a discard that could not be taken back, and nothing outside that conversation that said a draft waits.

## Decision

1. **A client drafts; it never applies.** Eight tools, each `tinfirm:write`, propose what the Setup assistant's `draft` may propose: `draft_agent`, `draft_agent_change`, `draft_agent_systems`, `draft_agent_hosts`, `draft_trigger`, `draft_trigger_change`, `draft_personal_server`, `draft_account_connection`. `discard_draft` withdraws one of them. No tool applies a draft, and the tools' answers and descriptions say so and give the link where the person does. There is no new scope: a client that may start conversations with the person's accounts and budget may also propose what the person then reads.
2. **A tool per kind, with typed arguments**, not one `draft` with a free `body` as the assistant's. A client's model sees each tool's schema, and every object in it is closed (`additionalProperties: false`), so that a misspelt field is an error and never a draft that silently lacks it. The tool builds the operation's body; the draft's title is Tinfirm's (the name of what it makes or changes), never the client's.
3. **The same draft, the same checks.** A client's draft is a row of `setup_draft` with the client's name (the connected app's, or the personal token's) in place of a conversation, run and request; the database holds each row to one of the two (`setup_draft_source_ck`). `DraftChecks` checks it as the assistant's: the shape the API reads, 64 KiB, the vault's scan of the body, title and note, only what the person sees, only targets they may edit, no acknowledgement of open events for them.
4. **What the editor would refuse is refused when it is drafted.** The drafter can correct a draft; the person who applies it should not have to. An agent's name, systems, tools, repositories and hosts are held to the rules of the agent's own Save (`AgentReads.checkDefinition`), for the Setup assistant's drafts too, and a client's trigger on an agent that exists is previewed as the editor previews it (`TriggerReads.preview`) and answered with its next firings. The rest of the operation's rules still run when the person applies.
5. **A client's drafts are the person's alone.** They belong to the member who authorized the client: nobody else lists, reads, applies or discards them, OWNER and ADMIN included (`404`). At most 100 wait per person (`409 TOO_MANY_DRAFTS`); the same change proposed again while it waits answers the draft that waits already, so a client that retries makes no second one. They are deleted 30 days after their proposal, and at once when the person leaves the company or is erased (`PersonContent`).
6. **A trigger's accounts.** For an agent that exists, the tool fills in the accounts and the payer from the person's own, or from the service account `runAs` names, as `get_trigger_choices` lists them. For an agent that is itself a draft there is nothing to choose from yet: the draft names none, and the review picks the person's once the agent is made, and shows them before **Apply**.
7. **Drafts have a page**, `/c/{companyId}/drafts`, with every draft of the person's, by who proposed it: an AI client, or a conversation with the Setup assistant. It is a list and one review beside it, on a phone two screens. A review says in this order what it makes and who proposed it, why, what an agent may do in the editor's terms (what it reads freely, what asks first, what it writes without asking), what a trigger is told and when it fires in words, who acts and who pays, what a change changes on the agent or trigger as it is now and what it widens, and last, folded, the request as it is. What holds **Apply** is said beside the button, with the way out of it.
8. **A draft can be adjusted.** **Edit first** opens the agent or trigger editor filled with the draft (`?draftId=`), a change on top of the target as it is now. Its Save is the ordinary one, and the draft is then recorded as applied. The draft itself never changes (ADR-0127, decision 4).
9. **A discard can be undone** (`POST …/drafts/{draftId}/restore`) by the person who discarded it, while the draft is kept. The limit of decision 5 holds what a client adds, not this undo. One that its client or the assistant withdrew stays withdrawn: whoever proposed it no longer stands by it.
10. **The inbox says that drafts wait**, one row per client or conversation, with how many and a link to the first; the sidebar's count takes each row as one. A conversation with the Setup assistant shows its drafts as a short list that opens the same review in a sheet.

## Confirmed by the owner

The owner answered these points on 2026-12-31. A quote in italics is the answer to a question of its own; the points without one were put to them in one list and accepted as built ("Accept them all").

1. **No new level.** *Read and write* includes drafting, so a client connected at that level before this release may draft once the server is updated. It changes nothing without the person, and the consent page's words name it. *"Yes, it comes with write".*
2. **The person's tokens may draft too.** A script with a personal access token of level *Write* can propose; the draft carries the token's name. *"Yes, it comes with write".*
3. **100 waiting drafts, 30 days**, as for the assistant.
4. **The stricter check of agents (decision 4) applies to the Setup assistant** as well, which changes ADR-0127's "it does not run the operation's own rules".

## Consequences

- "Make me an agent for this" works from Claude Code: the client looks at what is there, drafts the agent and its trigger, and hands over a link. The person reads what it may do, corrects a detail, and applies it as themselves, with every rule and audit event of the editor.
- A client steered by what it reads can fill the person's list with drafts, up to 100, or propose one that does harm. It cannot apply one, and the review names what an agent may do without asking and each widening of a change (R72).
- An automation that must set up Tinfirm with nobody present still cannot use the MCP endpoint for it. That was the point of the choice.
- The review of a draft is one component for three places (the page, the conversation's sheet, and the outcome after a decision), so a kind of draft added later is written once.
- The rule "no tool changes agents, triggers or systems" of ADR-0045 now reads "no tool changes them; tools propose changes".

## Not decided here

- Drafts of what neither the assistant nor a client may draft today: a company system, a credential, sharing with single members, skills, a trigger's accounts, payer or model once it exists, pausing, running or deleting. The client says where the person does it.
- A way to apply without the app, for a person who confirms in the client itself (MCP's elicitation), or for an unattended script. It needs its own decision about what stands in for the person's reading.
- Telling the client that its draft was applied. The endpoint is stateless and pushes nothing; `list_drafts` answers it.
- Reviewing several changes of one agent as one.

## Alternatives considered

- **One `draft` tool with the operation's body**, as the assistant's. A client's model has no instructions of ours beyond the tool's description, and would guess the REST schema; the typed tools carry it.
- **A table of its own for clients' drafts.** The checks, the states, the retention and the review are the same; two tables would hold two copies of each rule.
- **A draft that the person edits in place.** It would need a form for each kind beside the editors, which exist and hold every rule.
- **A row in the sidebar for the drafts.** They come seldom and in groups; the inbox is where a person looks for what waits, and the page is one click from it.
