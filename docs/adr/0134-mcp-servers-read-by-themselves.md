# ADR-0134: An MCP server is added in one step: "needs no account" at its registration, and Tinfirm reads its tools by itself

- Status: Accepted
- Date: 2026-12-30
- Decided by: the owner asked on 2026-12-30 to "improve this MCP servers adding. We should be able to set that it does not need auth during creation also these tools refreshes should be automatic". They chose decision 9 the same day, after this record was first merged, and answered the points under "Confirmed by the owner" on 2026-12-30 and 2026-12-31
- Sources: [ADR-0071](0071-mcp-servers-without-accounts.md) (a server that needs no account), [ADR-0072](0072-system-credentials-lent-to-groups-and-service-accounts.md) (the company's credentials on a system), [ADR-0079](0079-an-mcp-servers-endpoint-changes.md) (a server that moves), [ADR-0122](0122-networks-of-mcp-servers.md) (networks); the [threat model](../threat-model.md) Q36 (a changed tool loses its confirmation), 8.50, R74; [CONVENTIONS](../CONVENTIONS.md) §10, §15.2, §15.40
- Changes: V107 (`catalogue_read`, `catalogue_read_due`); V124 (`system_tool.confirmation_lost_at`); the system module (`CatalogueReads`, `CatalogueWriter`, the port `SystemCatalogues`) and the account module's listener (`CataloguesOfAccounts`); the API (`SystemCreateRequest.accountsRequired`, `ExternalSystem.toolsToConfirm`, `SystemToolList.readAt`, `nextReadAt`, `readPending`, `readError`); the audit detail `automatic`; the variable `TINFIRM_SYSTEM_CATALOGUE_READ_INTERVAL`; the web app's two add dialogs, the Tools tab and the Systems list; the docs site

## Context

Adding an MCP server took five steps in three places. An admin registered it, opened **Change**, set it to need no account (ADR-0071 left the registration out), opened **Tools**, and chose **Refresh tools**. Only then did anyone see what the server offers and could say which tool reads and which writes. A server with accounts needed its credential first, and then a refresh somebody had to think of.

The refresh was also the only way a change on the server reached Tinfirm. A tool added there was missing here. A tool whose arguments changed was offered to agents with its old schema, so calls failed. And a tool whose description changed kept the confirmation that a person gave to the old one until somebody happened to refresh: the check that Q36 of the threat model decided ran only by hand.

## Decision

1. **"Needs no account" is a choice of the registration**, of a company's server and of a member's own. `POST /systems` takes `accountsRequired`; false is for an MCP server only. The rule of ADR-0071 stays: Tinfirm first reaches the server without a credential, `initialize` then `tools/list`, and registers nothing when it does not answer both (`400 CREDENTIAL_REQUIRED`, with its answer). What it listed is stored with the registration, so the page opens on the tools. The same holds for the change of a server to need no account, and for the move of such a server: the tools that check listed are stored with it.
2. **Tinfirm reads the tools by itself.** A `worker` replica reads an MCP server's tools within seconds after the server was registered or moved, and after a credential or an account it can be read with was added, signed in again or enabled; then every six hours. The operator sets the interval (`TINFIRM_SYSTEM_CATALOGUE_READ_INTERVAL`) or switches the reads off with zero.
3. **It reads with what is there for the server, never with a member's account for the company.** In this order:
   - a server that needs no account: without a credential;
   - a member's own server: with its owner's account;
   - a company's server: with the company's credential that read it last while that works, else with the oldest that works;
   - without any of them: without a credential, once. A server that asks for one is not asked again until it has one.

   A member's own account on a company's server acts for that member when they ask (CONVENTIONS §15.3). An admin whose company has no credential there, as with a server where every member signs in themselves, reads the tools by opening them: the page asks for the refresh as that admin, at most once a day.
4. **A read by itself decides nothing for a person.** It does what a refresh does and no more. A new tool is `UNKNOWN`, counts as a write, and an agent gets it only when its editor names it. A tool whose description, schema or hints changed loses its confirmation. Nothing is ever confirmed or switched on.
5. **It is more careful than a refresh in what it takes away.** It removes no tool when the server lists none at all, nor from a catalogue that a member's own account read last, which may see more than the company's credential. A person's refresh removes them.
6. **People see it.** The Tools tab says when the tools were last read, when they are read next, what is missing for it and why the last read failed. While a read is due it follows it. The Systems list shows on each server how many tools wait for a decision, so that a tool found overnight does not stay unseen.
7. **It is polite to the server.** One read at a time per server over all replicas, eight servers at once per replica, the caps of a refresh (500 tools, 2 MiB). A failure waits 5 minutes, and twice as long after each further one, at most the interval, or as long as the server asks (`Retry-After`). A paused system is not read.
8. **It is recorded as a refresh is.** `system.tools_refreshed`, by SYSTEM with `automatic`, when the catalogue changed. A credential it uses is revealed with the purpose of a refresh (`system-tools:{systemId}`).
9. **Whoever confirmed a tool hears that it changed.** Losing a confirmation can stop work: an agent asks where it did not, a trigger that may only read no longer calls the tool. So the inbox has an item for each server with such tools (`TOOLS_CHANGED`), for the company's OWNERs and ADMINs, or for the owner of a personal server. It names the first tools, opens the server on them, and stays until each is confirmed again, switched off or gone. The reader is the one to act, so it is not dismissible. New tools raise none: no agent gets one by itself, and the count of decision 6 shows them.

## Confirmed by the owner

The owner answered these points on 2026-12-30 (2 and 3) and 2026-12-31. A quote in italics is the answer to a question of its own; the fourth point was one of a list they accepted as built ("Accept them all").

1. **Six hours** between two reads. A shorter time finds a change sooner and asks every server more often. *"Every six hours".*
2. **A changed tool loses its confirmation without anybody present**. It counts as a write from then on: an agent that called it freely asks first, and a trigger that may only read stops calling it, until an admin confirms the tool again. This is what a refresh did; it now happens on the server's change, at night too. The other way, keeping the confirmation, would let a server change what a tool does after a person judged it. Confirmed with the inbox item of decision 9.
3. **Nobody is notified of new tools** beyond the orange count in the Systems list and on the tab. (That nobody was notified of a changed tool either was the author's first choice; the owner chose otherwise: *"Add an inbox item".*)
4. **After the upgrade every MCP server is read once**, those that were not refreshed for long included.

## Consequences

- A server that needs no account is ready to be decided on in one step; one with accounts right after its credential is stored.
- A tool that a server changes is offered to agents with its new schema within six hours, and its confirmation goes with the change.
- Tinfirm sends requests to every registered MCP server on its own, also when no agent uses it. For a server elsewhere, that tells its operator that this installation exists and works (R74).
- A server whose `tools/list` depends on who asks may list differently for the company's credential and for a member. Agents are offered what the catalogue holds; a tool that an account cannot call fails at the call, as before.
- A server that changes its descriptions at each answer, with a date in them for example, loses its confirmations at every read. It did so at every refresh; now it is noticed within hours. The admin switches the server's tool off, or asks its operator.
- `POST /systems/{id}/tools/refresh` stays, for whoever does not want to wait, and for a read with a named credential.

## Not decided here

- The setting inferred from the server's answer. Tinfirm may say "this server answers without a credential", but whether runs may use it so stays a person's choice (ADR-0071).
- Ready-made servers to choose from at the registration, with the address and the setting filled in.
- The choice in `draft_personal_server`, the tool of people's AI clients (ADR-0132): such a draft adds a server that needs an account, and the person sets it with **Change**. The Setup assistant's drafts take the registration's whole request, so they can carry it, and their review shows it.
- `notifications/tools/list_changed` of the MCP specification. It needs a session held open to each server; a read every few hours needs none.

## Alternatives considered

- **Reading at each use**, when an agent's run starts. The tools would be always fresh, but each start would wait for each server, and a server that is down would stop runs that do not need its tools.
- **Reading when somebody opens the Tools tab.** No worker and no schedule. But the catalogue matters to runs, not to who looks at the page, and the changes that matter most come when nobody looks.
- **Reading a company's server with any member's account.** It would work where the company holds no credential. But an account acts for its member, in their conversations; using it in the background for the company is what ADR-0058 ended.
- **Keeping the confirmation of a tool whose description alone changed.** Fewer decisions to repeat. The description is what the model reads and what the person judged by; a server could turn a harmless tool into an instruction to the agent without anybody seeing it.
