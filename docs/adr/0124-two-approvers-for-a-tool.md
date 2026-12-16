# ADR-0124: Two approvers for a tool

- Status: Proposed
- Date: 2026-12-08
- Decided by: the owner (to decide in the review of this ADR's pull request; "For the owner to confirm" lists what the request left open)
- Edition: the core, in every edition (confirmed by the owner, 2026-12-16)
- Amends: [ADR-0058](0058-authority-from-the-audience.md), decision 8 (an approval was always one person's) and decision 9 (a tool's mode was `ALLOW` or `ASK`); [ADR-0077](0077-licence-editions-and-seats.md), decision 5 (the Owners and Admins decide what only Viewers could have: they now also decide a personal conversation's approval that needs two approvers)
- Sources: the owner's request of 2026-12-08 (a two-person rule for approvals, first version); [ADR-0036](0036-questions-end-a-run-quietly.md); [ADR-0039](0039-runner-protocol-v2-server-executed-tools.md); [ADR-0045](0045-mcp-server-for-peoples-clients.md) ("Separation of duties"); [ADR-0103](0103-shared-agent-changes-need-acceptance.md); [ADR-0105](0105-the-reveal-is-the-gate.md); [PLATFORM.md](../PLATFORM.md) §8.2, §10; [CONVENTIONS.md](../CONVENTIONS.md) §15.5, §15.7, §15.10, §15.16, §15.17; the [threat model](../threat-model.md), 7.11, 7.12, 9.2
- Changes: `V094` (`agent_tool.two_approvers`, `agent_settings_tool.two_approvers`, `decision.two_approvers`, the table `decision_approval`, the constraint triggers `decision_two_approvers_ck` and `decision_approval_ck`); `AgentDefinition.ToolEntry.twoApprovers` and its rank; `EffectiveSettings.twoApprovers`; `ToolRules.Decision.Ask.twoApprovers`; `DecisionOps.approverOf`, `DecisionService` (the approvals of a decision), `DecisionApprovalStore`, `ApprovedCalls` (the release); the audit actions `decision.approval_given` and `decision.approval_lapsed`, and `approverPrincipalIds` on `decision.decided` and `tool.called`; the API's `AgentTool.twoApprovers`, `AgentToolInput.twoApprovers`, `AgentSettingsToolMode.twoApprovers`, `Decision.twoApprovers`, `.approvals`, `.approvalLapsesAt`, and the problem code `DECISION_ALREADY_APPROVED`; the web app's agent editor, settings form, approval card and inbox; CONVENTIONS §15.32; PLATFORM §8.2 and §10; the threat model's 7.11, 7.12, 9.2 and 9.12

## Context

- Agents never decide (the threat model's 9.2), but one person's approval is always enough. For a tool where one mistake is expensive (a payment, a production deploy, a message to every customer, a deletion), banks, insurers and the public sector require two people.
- One approver is one point of failure three ways: a person talked into approving by a prompt-injected agent's wording (7.11), one compromised account in Tinfirm or in a chat tool, and an insider who acts alone.
- An approved tool call is released in one place: `ApprovedCalls` takes it under the decision's lock and runs it through `ConversationBindings.use` (ADR-0105). A second approver has to be required there, not only where the approval is given.
- In a personal conversation only its person decides today, and that person is the one whose request led to the call: a second approver has to come from somewhere else, and must not read the conversation to approve.

## Decision

**A tool of an agent whose mode is `ASK` may need two approvers. Each call of it runs only after two different members approved that call in the Tinfirm app, neither of them the person who started the conversation.**

1. **The setting.** `twoApprovers` on a tool of an agent (`agent_tool.two_approvers`), set with the tool's mode by whoever edits the agent, and only beside `ASK` (`400 VALIDATION_FAILED` beside `ALLOW`). It applies to the tools an agent calls: not to `open_change_request`, which Tinfirm opens itself (`400`). A person's or a trigger's settings may turn it on for a tool of the agent (`toolModes[]` with `ASK` and `twoApprovers`), never off: layer 3 of PLATFORM §10 only narrows. A save of the agent that does not send the field keeps it for a tool that stays `ASK`; only an explicit `false` turns it off, so a client that does not know the field never removes it.
2. **What widens.** Two approvers is the narrowest mode: below `ASK` in the order of `AgentDefinition` (two approvers, `ASK`, `ALLOW` chosen for a read, `ALLOW` chosen for a write). Turning it on narrows and reaches everyone's next call. Turning it off widens: it is a version that each person and each trigger's author accepts (ADR-0058, ADR-0103), and until then their calls still need two approvers.
3. **Who approves.** Members only; a service account and an agent never do.
   - In a personal conversation: the company's Owners and Admins, less the conversation's person. The decision is routed to them as a request whose only candidate is a Viewer is (`decision.approver_admins`, ADR-0077).
   - In a trigger's conversation: the trigger's team, as today. A trigger without a team has one decider, its author, so its two-approver approvals go to the Owners and Admins instead. A trigger's conversation has no person: any two different deciders count.
4. **What an approver sees.** An approver who may not read the conversation gets the decision alone, in the inbox and through `GET /decisions/{id}`: what would run (the tool, as its system names it, and the call in words), on which system, as whose account (`subject.accountText`), with which arguments, the agent, the conversation's key and who approved so far. Not the conversation's title, its messages, nor the call's result. Who may read a conversation does not change.
5. **Two different people.** An approval is recorded per member (`decision_approval`, one live row per decision and principal). The same member through a second session, a personal access token or an OAuth grant is the same principal, and their second approval is `409 DECISION_ALREADY_APPROVED`. The first approval leaves the decision open; the second decides it `APPROVED`, and only then is the call released. An approval counts only while its giver is still an approver of that decision: an active member, not suspended, not a Viewer, and still an Owner or Admin, or of the trigger's team, as the decision is routed. When the next approval is counted, one whose giver is no longer an approver lapses (`decision.approval_lapsed`, cause `NOT_AN_APPROVER`), so suspending a taken-over account takes its approval back. One window remains at the release (decision 9): a suspension, a role change or a removal that commits in the few statements between the release's read of the approvers and its claim of the call does not stop that one call. Closing it needs locks on the members' and groups' rows, which this version does not take. One denial, by any approver, decides it `DENIED`; an approver who approved may deny afterwards, which takes the approval back.
6. **In the app only.** Such an approval is not decided with a Slack or Teams button (the card has none and says "decided in Tinfirm"; a press is refused), not on the issue (no approval is), and not through the MCP endpoint's `decide` (`409 DECIDE_IN_APP`, as a team's approval).
7. **No shortcut.** An approval of a tool call never covered more than its call (`scope` applies to a repository or a host only); it stays so. Each call of such a tool needs its own two approvals.
8. **The first approval lapses after 24 hours.** An approval older than that no longer counts; the decision stays open and needs two approvals within 24 hours of each other. The member may approve again. The window is enforced where an approval is counted: by the service when the next approval or a denial arrives (which marks the old one lapsed, `decision.approval_lapsed` with cause `WINDOW`), and by the database when the decision is decided `APPROVED`. No job marks a lapse on its own: a first approval that nobody follows stays unmarked until the decision is decided or cancelled, and reads never count it.
9. **The release is the gate.** `ApprovedCalls` runs a call of a decision that needs two approvers, or of a tool that needs them now, only with two live approvals of two principals who are still approvers of it, neither the conversation's person: an approver suspended or gone between the second approval and the release keeps the call from running. The statement that takes the call to run counts the live approvals again, and a call it refuses is settled as not run. The database refuses to decide such a decision `APPROVED` without them (`decision_two_approvers_ck`), and refuses an approval by the conversation's person (`decision_approval_ck`). A one-approver approval given before the setting was turned on does not run: the call is told to be made again.
10. **The audit.** `decision.approval_given` for each approval (the approver, which of the two it is) and `decision.approval_lapsed`; `decision.decided` and `tool.called` name both approvers (`approverPrincipalIds`).

## For the owner to confirm

Each is a decision this ADR took where the request left it open. The first two are limits of the rule itself.

- **Whoever may edit the agent takes the setting off and approves their next call alone.** One save of the agent with the tool as plain `ASK` (an explicit `twoApprovers: false`), and the editor's next call is a one-approver approval addressed to them: they accept their own change, as with every widening (ADR-0058). The call that already waits keeps two approvers. So the rule binds the people who cannot edit the agent; the only trace is `agent.widened`. The owner's choice, not built: a company-level lock, under which the setting is taken off only by a second person, or only by an Owner.
- **An approver who may not read the conversation reads the call's full arguments, with no read record, while the decision is open and after it.** An Owner's read of another person's conversation is recorded and shown to that person; this read is not. The owner's choice, not built: record and show these reads as an Owner's are, or stop showing the arguments to such an approver once the decision is closed, or both.

1. **The approvers of a personal conversation are the Owners and Admins** (less its person), not a group named with the setting. It needs no new object and no new right, and reuses a routing that exists. A company with fewer than two Owners or Admins besides the person cannot complete such an approval; the agent editor says who approves and warns when the company has fewer than three Owners and Admins. A group named per tool is the alternative if admins become a bottleneck.
2. **A trigger without a team:** its two-approver approvals go to the Owners and Admins, since its author alone can never be two. A team with fewer than two members who hold a seat cannot complete one; this version does not check a team's size when the trigger is saved.
3. **The first approval waits 24 hours** for the second, fixed, not a setting.
4. **Not `open_change_request`**: the setting is refused there in this version.
5. **A decision raised before the setting was turned on** and approved by one person does not run; the agent calls again.
6. **A note** is taken with a denial only: an approval of such a call takes none (`400`), since two approvers would write two.
7. **An approver who may not read the conversation** sees the conversation's key and the agent's name, not its title; the call's arguments are shown in full, since they are what is approved.
8. **A person's own MCP server's tools** take no such setting in this version: the person would set it for themselves.
9. **An approval counts only while its giver is still an approver** (decision 5): also when a trigger's team changes before the second approval, or between the second approval and the release.

Confirmed since:

- **Edition: the core, in every edition.** A safety control, as the sandbox is (ADR-0114); no `Feature` gate. Confirmed by the owner on 2026-12-16 ("The split is correct.").

## Consequences

- The person who asks can no longer approve their own expensive call, and neither can one compromised account, one chat user or one AI client.
- Such a call waits for two people, so it is slower by design; the inbox of the Owners and Admins gains these approvals of personal conversations.
- An Owner or Admin approves a call of a conversation they may not read, from the card's facts. The arguments are data from the agent: the card shows them as such.
- The threat model: 9.2, 7.11 and 7.12 updated, 9.12 added for the rule's own bypasses.
- Not in this version: a passkey or other step-up check, risk levels beyond "two approvers", rules on a tool's arguments, approvals in chat tools, a group of approvers per tool.

## Alternatives considered

- **A group named with the setting as the approvers.** More flexible, but a new reference on the agent's definition to validate, to version and to keep when the group is deleted; kept as the next step (point 1).
- **The person as one of the two.** Simpler, and the second approver alone would then stand between an injected request and the call: the request asks for neither approver to be the person.
- **Counting approvals in the chat tool.** A chat user is linked to a member once and pressed buttons carry no argument view; the request excludes it.
- **Enforcing the count only where the approval is given.** Leaves the recovery and any later path to remember it; the release is where the call leaves, so the count is checked there and in the database.
