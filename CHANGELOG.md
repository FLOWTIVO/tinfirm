# Changelog

All notable changes to Tinfirm, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/).

Releases are cut by hand with `.github/workflows/release.yml`, which dates a version's section in the release commit and uses it as the GitHub Release's notes. The server, the web app, the Helm chart and the runner host share the release's version; the runner host and the server agree on the runner protocol, not on a version number ([ADR-0109](docs/adr/0109-runner-version-is-the-release-version.md)).

Between releases, `main` is a development channel: images tagged `sha-<commit>` and `main`, charts `0.0.0-sha-<commit>` and the `rolling` prerelease ([README](README.md#status)).

## [Unreleased]

## [1.1.0] - unreleased

The first release with new features since 1.0.0. An agent can now earn trust before it acts: **test cases** try it on what happened before, and a trigger in **shadow mode** works on live events and only proposes what it would have written. It also works with **Linear**, **Bitbucket**, feeds and webhooks that are signed the sender's own way, and one agent can review what another changed. Every page of the web app is new: the menu has nine places instead of up to 22 pages, each list starts with what needs you, and Tinfirm installs on a phone as an app. The other large ones are the Setup assistant, agents as files with templates, drafts from people's AI clients, notifications outside Tinfirm, security levels for systems and models, two approvers for a tool, access reviews, and the security review of runs with checks of the tool calls that nobody approves. Read the first two upgrade notes before you update.

| Artefact | v1.1.0 |
|---|---|
| Server image (API, web app, MCP endpoints) | `ghcr.io/flowtivo/tinfirm-server:v1.1.0` |
| Runner host image (the Helm chart's runner pod) | `ghcr.io/flowtivo/tinfirm-runner-host:v1.1.0` |
| Egress gateway image (networks of MCP servers) | `ghcr.io/flowtivo/tinfirm-egress:v1.1.0` |
| Helm chart | `oci://ghcr.io/flowtivo/charts/tinfirm --version 1.1.0` |
| Runner host binaries | `tinfirm-runner-host-1.1.0-{x86_64,aarch64}-unknown-linux-musl.tar.gz` and `-aarch64-apple-darwin.tar.gz` |
| Node agent binaries | `tinfirm-node-agent-1.1.0-{x86_64,aarch64}-unknown-linux-musl.tar.gz`, for sandbox nodes |
| Compose files | `tinfirm-compose-1.1.0.tar.gz` |
| Checksums | `SHA256SUMS` over every asset, `REVISION`, and the signature `SHA256SUMS.sig` with `SHA256SUMS.sigstore.json` |

### Added

- **Shadow mode for a trigger.** A tracker, schedule or webhook trigger can run in shadow mode: its conversations start from live events and its agent works as usual, and nothing is written outside Tinfirm. Each write (a tool that writes, the trigger's result and actions, a push and its change request) is recorded as a proposal of the conversation, with exactly what would have been sent and the account it would have run as. The conversation's page lists the proposals beside what people did on the same issue, the trigger's author and team mark each one as matching or not, and the trigger's page shows the record ("12 of 15 proposals were what people then did"). Only the trigger's author takes it out of shadow mode. Tools that read still run, and their arguments reach their systems. From the switch on nothing of the trigger is written, a late result of an ended conversation included; a turn that runs at the switch loses its git token, and a push already under way on its host can still land. A shadow conversation's question is answered in Tinfirm, not by a comment on the issue. New: migration `V100`, `POST /triggers/{id}/shadow` and `/shadow/leave`, `GET /conversations/{id}/proposals` and `PUT …/proposals/{proposalId}/mark`, the audit actions `trigger.shadow_entered`, `trigger.shadow_left`, `proposal.recorded` and `proposal.marked` ([ADR-0126](docs/adr/0126-shadow-mode-for-a-trigger.md), [Shadow mode](docs-site/content/user-guide/triggers.md#shadow-mode-let-an-agent-work-without-acting)).
- **Test cases for an agent** ([ADR-0138](docs/adr/0138-test-cases-for-an-agent.md)). Whoever edits an agent can save how a past conversation began as a test case (**Save as a test case** in the conversation's menu), or write a request of their own, and run it again on the agent, or in the editor on a change that is not saved yet (**Try on test cases**). A test writes nothing outside Tinfirm: what it would write is listed. The new result stands beside the old one, and you judge it better, the same or worse. Each case is one turn, with your accounts and payment. Everyone who edits the agent reads what started a saved case and what its first turn did; a personal conversation is saved by its own person only. A case goes with its conversation at retention or an erasure. In every edition. (V113)
- **Agents as files, copies and templates** ([ADR-0139](docs/adr/0139-agents-as-files.md)). **Duplicate** in an agent's menu starts an agent of your own from one you see. **Export as a file** downloads it as one Markdown file, its settings and instructions, that you can keep in a repository or take to another company; it holds no account, secret or id. **Import a file** under **New agent**, and **Import a change…** in an agent's menu, read such a file and make a draft: you see what it changes and what it widens, and nothing changes until you apply it. What your company does not have is left out and named. **Templates**, a tab beside the agents, has seven to start from, each of which asks before it writes. In every edition. (V114)
- **A review and its fixes wake each other** ([ADR-0140](docs/adr/0140-triggers-that-hear-each-other.md)). A tracker trigger can hear others that you pick in its editor, under **Hear other triggers**: the comments of their agents and the commits they push fire it like a person's, and a comment on a change request goes back to the conversation that opened it. So one agent can review what another changed, and the other fix what the review found. After 3 rounds on an issue or change request, or as many as you choose up to 10, it waits, and the inbox asks the author and the team; **Let it go on** on the trigger's page continues it. Nothing changes for a trigger that does not use the option: what agents write still wakes no one. The user guide has a new part, [Let one agent review and another fix](docs-site/content/user-guide/triggers.md#let-one-agent-review-and-another-fix).
- **Linear as a tracker** ([ADR-0137](docs/adr/0137-linear-as-a-tracker.md)). Register your Linear workspace as a system, with what Jira has. Agents read, search, comment on, move and label its issues. Triggers start when an issue is created, changed, assigned or delegated, moved to a status, labelled, commented on or closed, and when a comment mentions the trigger's account; the result goes back as a comment, a status and labels, with a link to the conversation. Members connect with a personal API key or by signing in, and the company's credential can be a Linear application that acts as itself. Documents are not uploaded to Linear, and a label that does not exist there is not created. (V112)
- **Bitbucket Cloud and Bitbucket Data Center** ([ADR-0141](docs/adr/0141-bitbucket-as-a-code-host.md)). Register Bitbucket as a system, with what GitHub has for pull requests. Agents clone and push, read, search, comment on and decline pull requests, and Tinfirm opens one for the branch a turn pushed. Triggers start when a pull request is opened, gets new commits, is changed, commented on or closed, when a comment mentions the trigger's account and when it is asked to review; each names its repository. Members connect with an API token (Cloud), an HTTP access token (Data Center) or by signing in. Bitbucket has no labels and no issues, so there are none here. A repository you registered under a Git system stays there. (V116)
- **Feeds as a trigger's source** ([ADR-0129](docs/adr/0129-feeds-as-a-trigger-source.md)). A new kind of system, **Feed**, reads an RSS, Atom or JSON Feed: register it with the feed's URL, and pick **A feed has a new item** as a trigger's source. Every item that appears after the feed's first read starts the trigger's agent, once, with the item's title, link, summary, author and categories; the trigger's conditions can narrow it (for example on `/category`, which looks at every category of the item), and the system's page lists them under **Items**. Use it to start an agent for each new CVE or security advisory, release or incident. A feed that is not public can have a token of its own (a bearer token, a username and password, or a header the feed names), which an Owner or Admin stores on the system's page: it is kept in the vault, never shown again and sent to the feed's host only. Tinfirm reads the feed every 5 minutes by default while a feed trigger on the system is active, through the outbound guard, without following redirects, and never reads an XML document with a `DOCTYPE`. A pause, the company's stop and a new URL deliver nothing of what they missed. In every edition ([Read a feed](docs-site/content/admin-guide/feeds.md)).
- **Webhooks from software that signs its own way** ([ADR-0136](docs/adr/0136-webhooks-signed-in-the-senders-own-scheme.md)). A webhook system can now take the deliveries of a sender that signs the body with HMAC-SHA256 and puts the signature in a header of its own, such as Linear, PagerDuty, Sentry or Shopify: **Signed the sender's own way**, with a button for each of the four that fills the form in. A time in the signed body bounds a replay to 5 minutes, and a body Tinfirm took is not taken again under another id for 7 days. For a sender that makes its own secret, enter it under **Rotate the secret**: [Receive webhooks](https://docs.tinfirm.com/admin-guide/webhooks/#a-sender-that-signs-its-own-way).
- **MCP servers behind a company's own network** ([ADR-0122](docs/adr/0122-networks-of-mcp-servers.md)). The operator declares networks, each a VPN client with the gateway `tinfirm-egress` beside it, and whoever manages a company MCP server chooses the one it is reached through: [Reach MCP servers in other networks](https://docs.tinfirm.com/operator-guide/networks/).
- **An MCP server is added in one step** ([ADR-0134](docs/adr/0134-mcp-servers-read-by-themselves.md)). **Needs no account** is now a choice when you register an MCP server, for the company or as your own: Tinfirm checks that the server answers without a credential, registers it with its tools and opens the page on them. Before, you registered it as one that needs accounts, changed it, and refreshed its tools.
- **Tinfirm reads the tools of MCP servers by itself** ([ADR-0134](docs/adr/0134-mcp-servers-read-by-themselves.md)): within seconds after a server is added or moved and after a credential is stored on it, then every six hours. The **Tools** tab says when they were read, when they are read next and why a read failed, and **Systems** shows how many tools of each server wait for your decision. A person still decides on each tool: a new one counts as a write and no agent gets it by itself, and one whose description, arguments or hints changed must be confirmed again. **Refresh** on that tab reads them at once, for whoever does not want to wait.
- **The inbox says when an MCP server changed a tool you had confirmed** ([ADR-0134](docs/adr/0134-mcp-servers-read-by-themselves.md), decision 9). Such a tool counts as a write until it is confirmed again, so an agent that ran it freely asks and a read-only credential no longer calls it. Owners and Admins, and the owner of a personal server, now get an item for each server with such tools; **Review** opens them, those that changed first, with when they did. It stays until each is confirmed again, switched off or gone from the server.
- The Setup assistant ([ADR-0127](docs/adr/0127-the-setup-assistant.md)): every company has a built-in agent, *Setup assistant* (`@setup`), that every member can talk to without a share and that nobody edits. It reads what the member sees in Tinfirm and Tinfirm's documentation, explains, finds out why something does not work, and proposes each change as a draft: a new agent, a trigger, a personal MCP server, or an account to connect. The member applies a draft as themselves, through the same request as the editor's Save, or discards it; the assistant changes nothing itself and never handles a secret (a message that holds one is refused). A draft stands in the conversation as a card that says what it makes, with **Apply** and **See all of it**; a change of what you have, and a draft that writes without asking you, reaches a host on the internet or can be driven by anyone, is reviewed first ([Its drafts](docs-site/content/user-guide/setup-assistant.md#its-drafts)). Each member pays for their own turns with it, within a daily cap that the company's admins set under **Settings**, **Setup assistant** (2 USD at first, 0 to switch it off for everyone); the admins may also choose its model or switch it off. Migration `V102` (`agent.builtin_key`, `assistant_settings`, `setup_draft`); the server image now bundles the documentation site's pages for the assistant to search.
- **The Setup assistant reviews a run** ([ADR-0130](docs/adr/0130-the-setup-assistant-reviews-runs.md)). Ask it why an agent's run went wrong, or choose **Ask about this run** on a finished run's page: it reads the run as you may read it (how it ended, what started it, the approvals it raised, the agent's messages and tool calls), a long one in parts, with any part that holds a secret withheld, and explains what went wrong. It can now draft changes of an agent or a trigger you may edit, beside what it creates: an agent's fields and instructions, its systems and tools, its network hosts, a trigger's settings. The review of a change compares it with the agent or trigger as it is now, shows the instructions line by line and names what it would let the agent do that it cannot now; **Apply** sends it as you only while nobody changed the agent or trigger since the review read it. **Apply all** never applies a change.
- **Your AI client drafts agents and triggers** ([ADR-0132](docs/adr/0132-ai-clients-draft-changes.md)). An AI client on a company's MCP endpoint, Claude Code for example, can now propose a new agent or trigger, a change of one you may edit, a personal MCP server, or an account to connect. It changes nothing: each proposal waits in your inbox and on the new **Drafts** page until you apply it, as yourself, through the same request as the editor's Save. Eight `draft_…` tools and `discard_draft` need **Read and write**; `list_drafts`, `get_trigger_choices`, `list_groups` and `list_system_repositories` need **Read**. Your drafts are yours alone, at most 100 wait, and they are kept for 30 days.
- **A page to review drafts** ([Review drafts](docs-site/content/user-guide/drafts.md)). Everything the Setup assistant and your AI clients proposed to you is on **Drafts**, which the inbox leads to: a list, and a page for each. A review starts with why and what it is, and says what an agent may do (**Reads freely**, **Asks you first**, **Writes without asking**), when a trigger fires in words, who acts and who pays, and, for a change, each field as it was and as it would be. **Apply** is the same button for every draft, and then the page says what to do next: connect the account the agent needs, try it, or open it. **Apply all** first lists what it applies and what starts at once. **Edit first** opens the draft in the agent or trigger editor, whose Save applies it with your corrections; a discarded draft can be restored.
- An agent's draft is now checked by the rules of the agent's own Save when it is proposed (a taken name, a tool its system does not serve, a repository whose code host is missing), so that the assistant or client corrects it, not the person who applies it.
- **Agents notify people by email, on their browsers and phones, and in Slack, Microsoft Teams and Telegram** ([ADR-0133](docs/adr/0133-agents-notify-people.md)). An agent whose editor allows it (**Notifications**, off for every agent) has the tool `notify`: it tells the person of its conversation, or its trigger's author or team, that something is done or needs them. It names no address, so it reaches nobody else, whatever it reads. Every message is a notice in the inbox for 30 days. Owners and Admins choose the channels that carry it out of Tinfirm under **Settings**, **Notifications**: email, over the operator's mail server; push to browsers and phones, encrypted for each; a direct message from the Tinfirm bot of the company's Slack or Teams, to members who linked their chat account; and a Telegram bot of the company's own. Each member chooses theirs under their name, **Notifications**: a switch for each way an agent can reach them, and one **Send a test** for all that are on ([Get notified outside Tinfirm](docs-site/content/user-guide/notifications.md)). A conversation that read a Confidential or Restricted system sends only that something waits, with a link; a trigger in shadow mode sends nothing outside; a message with a credential in it is refused; and an agent notifies at most 10 times an hour in a conversation.
- **Tinfirm as an app on your phone** ([ADR-0145](docs/adr/0145-a-conversation-is-a-screen.md)). **More** on a phone offers to install it where the browser can, and says how on an iPhone or iPad. It has its own icon, with the inbox's count where the phone shows one, and opens without the browser's bars. An iPhone needs it for push notifications. It keeps nothing offline ([Install Tinfirm on your phone](docs-site/content/user-guide/index.md#install-tinfirm-on-your-phone)).
- **What was said last, in the conversations list.** Each row shows the agent's open question or request, else its newest answer or the newest message. An Owner who lists everyone's conversations does not see it: they open a conversation to read it, on record.
- **Static checks and AI models look at the tool calls that nobody approves** (Pro and Enterprise, `RUN_REVIEW`; [ADR-0142](docs/adr/0142-checks-of-tool-calls.md)), in people's chats too. An admin sets them up under **Security**, **Findings**, **What is checked**, in two parts. **Before a tool call:** pick static checks (a tool the agent has not used for 90 days, a secret of the vault or what looks like a key or token, characters nobody can see) and, if you like, a decision model or another AI model that looks at every call or only at one that fails a static check. With both, the AI model looks again at a call that did not pass, so that a wrong doubt asks nobody. A call that is suspicious still waits for a person's approval, and the card says why. **After a tool call:** pick a model. Nothing waits for it, and a suspicious call is a finding of high severity in the Owners' and Admins' inbox. A **decision model** such as Jev, Clef or one you host yourself, which LiteLLM serves, answers in a fraction of a second ([operator guide](docs-site/content/operator-guide/model-gateway.md#decision-models)). After a run that asked for a lot of access, a model judges whether that was ordinary, so a run that only fetched its packages is no longer a finding. The company key pays. Nothing is chosen at first, and nothing changes until an admin does. It is a second look, not a guarantee: a tool that must never run without a person belongs on **Asks first**. (V123)
- **Security review of agent runs** (Pro and Enterprise, `RUN_REVIEW`; [ADR-0125](docs/adr/0125-security-review-of-agent-runs.md)). After each run ends, four deterministic rules, with no model, are evaluated over the audit log by a worker outside the run's own path: many denied tools, many requests for hosts or repositories, tool calls far above the agent's usual, and a first unapproved write on a system other than the conversation's subject's. A rule that matches raises a finding with ids and minimal facts, never content. A tool call recorded after its run ended is reviewed with its run, and a run whose check fails is tried again, then counted where admins see it. Owners and Admins read and triage findings on the new **Findings** page, under **Security** (open, confirmed, not a problem, with a note; each change audited) and can run a rule over the runs of a past period, or cancel that. While a finding of high severity is open, their inbox says so. New: migrations V099 and V118, `TINFIRM_RUN_REVIEW_TICK`, the API's `/run-findings` and `/run-review` paths, the inbox item kind `SECURITY_FINDINGS` with `InboxItem.securityFindings`, the audit actions `run_finding.opened`, `run_finding.status_changed`, `run_review.job_started` and `run_review.job_cancelled` ([Findings](docs-site/content/admin-guide/findings.md)).
- **Two approvers for a tool** ([ADR-0124](docs/adr/0124-two-approvers-for-a-tool.md)). Whoever edits an agent can set a tool that needs approval to **Two approvers**: each call then runs only after two different members approved it in Tinfirm, neither of them the person who started the conversation. In a person's own conversation the two are Owners and Admins, who see the call (the tool, its system, the account it runs as, its arguments) without the conversation. Each time they open it, the read is recorded and the person sees who read it, as with an Owner's reads; the inbox shows them only which tool waits until they choose **Show the call**. In a trigger's conversation they are two members of its team, or two Owners or Admins without a team. A person's or a trigger's settings can turn it on for a tool, never off. Turning it off on the agent is a widening that everyone accepts first. One denial ends it, the first approval lapses after 3 days, and an approval covers one call. Such an approval is never decided with a button in Slack or Teams, nor through an AI client. The audit log names both approvers. In every edition ([user guide](docs-site/content/user-guide/agents.md#two-approvers)).
- **Taking an approval back** ([ADR-0124](docs/adr/0124-two-approvers-for-a-tool.md), decision 5). A member who approved a call that needs two approvers can take the approval back in the app while it waits for the second approver: the decision's card, in the conversation and in the inbox, says when they approved and offers **Take back my approval…**, which denies the call for everyone, with a note or none. The call does not run and does not go back to waiting for two approvers. Such a call no longer needs that member: the inbox keeps it in a group of its own, **You approved**, outside **Needs you**, the menu's count and **Notices**. The API says when the caller may do so (`Decision.mayTakeBack`, always false through an AI client; `DecisionApproval.mine`) and lists the item as `APPROVAL_GIVEN`, in none of the inbox's `counts`. Who may deny, and what a denial does, is unchanged; through an AI client it stays `DECIDE_IN_APP`. The inbox no longer names another person's conversation to an Owner who approves a call of it: they get the decision alone, as an Admin does ([user guide](docs-site/content/user-guide/inbox.md#an-approval-that-needs-two-approvers)).
- **Access reviews for agents.** The tab **Access** of an agent's page shows whoever may edit it what is known of the agent's use of each system, tool, repository and network host it can reach: a tool's calls in the last 90 days and its last one, a repository's pushes, from an aggregate of the audit log. Unused tools are marked; a repository or host, whose reads and traffic are not recorded, is never called unused. One click removes what the agent does not need, for everyone at once, after showing the triggers that use it. Every 90 days (a company setting under **Settings**, **Access reviews**) the agent's owner gets an inbox item to review it, the admins when the owner cannot act; **Mark as reviewed** names the version reviewed and is audited, and admins see what is overdue. In every edition. Migration `V098`, which takes an exclusive lock on the agents' table while it fills the usage ([ADR-0128](docs/adr/0128-access-reviews-for-agents.md)).
- **Security levels for systems and where models run** ([ADR-0131](docs/adr/0131-security-levels-and-model-hosting.md)). Every system, MCP servers included, has a security level: **Standard** (any model), **Confidential** (a model in a private cloud or self-hosted) or **Restricted** (a self-hosted model only), set by whoever manages it. Owners and Admins confirm where each of the gateway's models runs under **Models and spend**, **Models**: **Cloud**, **Private cloud** or **Self-hosted**, with a suggestion Tinfirm reads from the gateway's deployments and never applies by itself; a model nobody confirmed, and every subscription, counts as Cloud. A conversation keeps the highest level of the systems it reads and never comes down, and its model must meet it: when settings are saved, before a start, at a trigger's firing, at every turn and at each request the model relay forwards, so that a runtime's background model or a subagent cannot reach a cloud model either. Memory notes keep their conversation's level, the Setup assistant reviews a run above its own level only on a model that meets it, and people's AI clients see a conversation, note or delivery above Standard without its content, unless an Owner or Admin says under **Settings**, **AI apps** which apps are shown it: only those they choose, or every app except those they choose, and Restricted conversations only with a second choice. In every edition.
- **No budget pays for a model without a price** ([ADR-0135](docs/adr/0135-no-budget-pays-for-a-model-without-a-price.md)). LiteLLM serves a model it has no price for and counts no spend, so a budget did not limit it. Tinfirm now refuses such a model on every budget, and the turn fails with **The model has no price** and names it. **Models**, under **Models and spend**, lists the served models without a price under **Need you**, and every place where people choose a model marks them. A price of 0 is a price, for models you host yourself. An admin can also allow such a model by its name, with **Use it without a price**; no budget limits it then, and every other one stays refused. Subscriptions are not affected.

### Changed

- **The conversations list and the conversation page are new** ([ADR-0145](docs/adr/0145-a-conversation-is-a-screen.md)). The list comes back where you left it, and stands beside the open conversation on a wide screen. A conversation opens at what waits for you, or at its newest answer, and nothing moves while you read. Its files and its details are one tap away on a phone, each detail on a line that unfolds. The filters of the list, its grouping by issue and the Owner's **Everyone's** are under **Filter**. A question is answered with an option or, with **My own answer**, in the one message box.
- **On a phone a bar at the bottom replaces the side menu**: Inbox, Conversations, a new conversation, Agents, and More for every other page.
- **The menu has nine places instead of up to 22 pages** ([ADR-0146](docs/adr/0146-nine-places-in-the-menu.md)). Work: Inbox, Conversations, Agents, Triggers. Company: Systems, Models and spend, People, Security, Settings. Pages that belong together are tabs of one place: Skills and Templates are with the agents, Service accounts and Runner hosts with the systems, and Findings, the Audit log and the Kill switches are Security. Your accounts, notifications and profile are under your name, and so are the theme and **Log out**. The menu folds to its icons, and on a phone **More** says what is in each place. The Setup assistant starts from the Agents page. Links to the old addresses still work.
- **The inbox is a list with the open item beside it** ([ADR-0146](docs/adr/0146-nine-places-in-the-menu.md)). Each row says who asks, what it is about and how long it has waited. Choose one to answer, approve or connect: on a computer beside the list, where the next one then opens by itself, and on a phone over it, with the buttons at your thumb. An approval now opens with what the agent would write, as it is sent, and the whole call is one tap away. The rows no longer have **Approve** and **Deny** of their own, so nothing is decided before it is read.
- **A new conversation is one box** ([ADR-0146](docs/adr/0146-nine-places-in-the-menu.md)). The agent you talked to last is chosen, and what it lacks stands under its name. The issue and the repositories are buttons in the message box, each with a panel of its own, and a pasted link fills in the issue's key and system. One line says who acts and who pays.
- **A run reads as its steps.** What came of it stands first, then what the agent said, read, ran and changed, a line each that opens in place. Who it ran for, where, its cost and its repositories are beside it, or on a tab. A run is now under its conversation (`/conversations/…/runs/…`); links from before lead there.
- **The Outlook add-in lists what it can do with an email**, each in one tap, with a message box at the bottom for your own words. New: **List what I must do** and **Make an issue of it**.
- **Security says in words what happened** ([ADR-0146](docs/adr/0146-nine-places-in-the-menu.md)). The audit log reads as sentences, such as *Added Petr Svoboda*, and its search takes words; the codes, ids and hashes are in the entry, one tap away. One line says whether anything was altered, with **Check now**. The findings are a list beside the open one, decided at its foot with **Confirm** or **Not a problem**. **What is checked** has a page of its own, with the checks of tool calls and the past runs ([Findings](docs-site/content/admin-guide/findings.md), [The audit log](docs-site/content/admin-guide/audit-log.md)).
- **The kill switches are one page** ([Kill switches](docs-site/content/admin-guide/kill-switches.md)): **Stop everything** at the top, then a row for each system, person, agent or trigger that is switched off, with who did it, when and why, and **Resume**. While every agent is stopped, a red line on every page says so, and an Owner or Admin lifts the stop right there.
- **Signing in, allowing an app and linking Slack, Teams or Gmail each ask one question on one card.** Who is in no company yet reads what to give to an admin.
- **The pages of agents and skills are new** ([ADR-0146](docs/adr/0146-nine-places-in-the-menu.md)). An agent or a skill opens beside its list, and on a phone as a screen of its own. Agents that wait for you come first. **New agent** asks how to start: describe it to the Setup assistant, a template, a file, or an empty form. The editor shows one section at a time and what each holds, and **Save** lists what changes before it saves. What an agent used and its access review are on its tab **Access**, your own narrowing of it on **My settings**, and a test case opens with its two results side by side. A skill can be written in three fields, without its front matter. The choices of a tool read **Allowed**, **Asks first** and **Two approvers** ([Make and share an agent](https://docs.tinfirm.com/user-guide/agents/)).
- **Models and spend, and People, are new pages** ([ADR-0146](docs/adr/0146-nine-places-in-the-menu.md)). **Spend** starts with the total and a column for each day, and a row leads to its own spend. **Budgets** lists who is near their limit first, and **Models** the models that need an admin; the gateway has a page of its own. A member, a group and a person who left each have a page, beside the list on a wide screen, with the rare actions behind three dots; **Left** keeps everyone whose work still needs someone. The old addresses lead to the new pages.
- **The pages of triggers, systems, service accounts, runner hosts and your accounts are new** ([ADR-0146](docs/adr/0146-nine-places-in-the-menu.md)). Each list starts with what needs you, and a trigger, a system, a service account or a runner host opens beside its list, on a phone as a screen of its own. A trigger says in plain words when it starts, what its agent does and where the result goes, and its editor shows one section at a time, each with what is set. **Add a system** asks what to connect, then only what that product needs, and opens the system on its next step. The company's credentials are now called **accounts**: each opens with what it is lent to and what you can do with it, and a system says how many agents and triggers use it. **You › Accounts** shows who you act as at each system, and what pays for your work. The Setup assistant is the first choice of a new trigger and of a new system ([Triggers](https://docs.tinfirm.com/user-guide/triggers/), [Systems](https://docs.tinfirm.com/admin-guide/systems/)).
- **Settings, your profile and the instance's pages are new** ([ADR-0146](docs/adr/0146-nine-places-in-the-menu.md)). **Settings** is one list of sections, and each line says how it stands; **Retention**, with legal holds and erasure, is one of them. What changes at once is a switch, and fields wait at the foot of the page until you save or discard them. **Profile** is one short list, with **Access tokens** and **Connected apps** beside it on a computer and a page each on a phone; a token opens to what it may do, and **Renew** keeps it for 90 more days. A new token of somebody in one company works in that company only, not in those they join later. **Instance** begins on a phone with the list of its pages; a user, an error and the licence's key each open in place, and its audit log reads as sentences.

### Fixed

**Runs and runner hosts**

- A run whose agent put a credential in a commit no longer leaves a session bundle behind.
- A shutdown no longer turns an abort into a cancel, and a clone that stalls ends at the run's time limit. Git's helper processes end with the git command that started them.
- A host with a VM per run stays within its limit of VMs while runs are cancelled or drained, and starts none for a run that no longer waits.
- After the company's stop, a run that was lost does not come back. A lost run's spend is settled only once it can no longer resume, so it is counted whole.

**Triggers, chats and MCP servers**

- GitHub: the newest comments of a busy issue, comment lists of more than one page, and issues a pass did not get to are read. A write-back comment is written again only after a read that shows it is missing.
- An MCP server whose tool list does not reach its end keeps the tools it had.
- A Viewer who writes to the chat bot is told once that Viewers only read.
- One person who removed or blocked the Tinfirm app in Microsoft Teams no longer stops the bot for the whole company: Teams answers `403` for that person's chat alone, which Tinfirm took for a refused password, so that the system asked for a new one.
- Feeds after the first 50 are read. A tick reads at most 50 feeds that are due, but the function that picks them did not see when each was read last, so it picked the same 50 every time. An installation with more than 50 feeds with an active trigger never read the others, and their triggers never fired. They are read after the update: the first read of each records what the feed lists and starts nothing, as for a new feed.
- Lists keep their code blocks in Jira and Slack. In what an agent posts there, a code block, a second paragraph or a blank line in a numbered list no longer ends the list, a code block may name more than its language (`` ```java title="A.java" ``), and a quote in a quote reaches Jira Cloud as one quote. Tinfirm now reads the Markdown it converts with commonmark-java ([ADR-0144](docs/adr/0144-commonmark-java-reads-our-markdown.md)). Bold text whose last mark has a colon before it and a letter right after it (`**Goal:**text`) is no Markdown and stays as written.
- A damaged sign-in link from a chat bot or from the Gmail add-on no longer asks about an earlier one. When a link was opened in a browser tab that still held the token of another, and its own token was cut or changed on the way, the page asked to confirm the earlier link. It now says that the link is incomplete.

**People and data**

- An erasure is refused while a legal hold covers a source of a merged memory note, also while memories are being tidied.
- A user who was deactivated for the whole instance stays suspended when an admin lifts their own suspension. SCIM matches a user's first sign-in by the exact external id, and an Entra object id in either case.
- Retention and erasure clear what triggers copied of a conversation. When a conversation's words were removed, by its retention period or by an erasure, the database kept two copies of them: what a trigger's firing said of the event (the comment or the issue, and who wrote it), and the comments and chat posts that Tinfirm had written back. No page shows either. They now go together with the words, a trigger's history stays without them, and a text that still waits to be posted is dropped. An erasure of someone outside Tinfirm also reaches the firings they caused, which its answer counts as `firings`. The update clears what earlier sweeps and erasures left.

**Web app**

- Starting a conversation waits for the agent's settings before repositories can be picked. A trigger whose save got no answer is read again before the next save.
- Going to another company starts the page anew. Before, the inbox of the second company still listed what a person had just settled or dismissed in the first.
- A screen reader reads the line under a token field, which says where the token comes from.

**Deployment**

- `deploy-host.sh` and `tinfirm-auto-deploy` read `.env` as Compose does, so they no longer add a second `LITELLM_SALT_KEY` beside one written in another form. They read a database dump back before they count it as a backup.
- The runner host's Ansible role no longer drains a host right after it starts it. When the play started the service, at a first install or for a host that was stopped or had failed (after a rejected token, for example), its handler reloaded the service seconds later: the host drained with no run and was offline for about 5 seconds, until systemd started it again. The play now reloads only a host that already ran when its binary, its unit or its login changed; `deploy/ansible/README.md`, "What the play does to the service", says what it does to a running host and to a stopped one.
- The role's handler that reloads the runner host no longer starts a service that does not run, and no longer fails on a host that it finds between two starts. A play that failed before it started the service and ran its handlers all the same (`--force-handlers`) started the host through that handler, since Ansible's `reloaded` starts a stopped service: also a control host that the play had just stopped because its user reaches a Docker socket. And where a host failed at each start and systemd started it again every 5 seconds, the reload ended the play with "is not active, cannot reload". The handler now reads the service's state and reloads only a host that runs.

### Upgrade notes

- **Give every model a price before you update.** After the update, a budget no longer pays for a model that LiteLLM has no price for: turns that use one fail until it has a price. Look for models whose `input_cost_per_token` is `null` in LiteLLM's `GET /model/info`, above all self-hosted ones and new ones behind a wildcard, and add `input_cost_per_token` and `output_cost_per_token` to their `litellm_params` (`0` if budgets should not count them): [Prices and provider keys](https://docs.tinfirm.com/operator-guide/model-gateway/#prices-and-provider-keys). After the update, **Models**, under **Models and spend**, lists those that are left under **Need you**. An admin who cannot wait for a price can open the model there and turn on **Use it without a price**: it then works, and no budget limits it.
- **Erase someone outside Tinfirm again if you erased them before this update.** The update clears the copies in conversations whose words are gone. In a conversation that is still kept, what a trigger kept of that person's comments goes only with a new erasure of the same id under **Settings**, **Retention**.
- **MCP servers are read by themselves after the update.** Within minutes, each registered MCP server that has a working credential, or answers without one, is read once, then every six hours. A tool whose description, arguments or hints the server changed since your last **Refresh tools** loses its confirmation then: it counts as a write, so agents ask before they call it and a read-only credential no longer calls it, until an admin confirms it again. The inbox tells Owners and Admins which servers have such tools, and **Systems** counts them. To keep reading only by hand, set `TINFIRM_SYSTEM_CATALOGUE_READ_INTERVAL` to `PT0S` before the update.
- **AI clients with Read and write may draft.** A client you allowed at **Read and write**, or a personal access token with the scope **Write**, can propose drafts after the update, without being allowed again. Nothing it proposes changes anything until its person applies it.
- **Access reviews start by themselves.** 90 days after the update, each agent's owner is asked in their inbox to review what the agent can reach, and then every 90 days. An Owner or Admin chooses another interval, from 30 to 365 days, under **Settings**, **Access reviews**.

**Database.** The server runs the migrations `V092` to `V124` when it starts (`V095` to `V097` and `V111` do not exist). None changes data you entered, only `V117` clears something, and there is no way back to 1.0.0 on the migrated database: back it up first.

- `V092__system_network.sql` checks the network a company MCP server names.
- `V093__company_stopped_runs_and_viewer_chat_refusal.sql` adds the reasons `COMPANY_STOPPED` of a lost run and `VIEWER_READ_ONLY` of a chat message.
- `V094__two_approvers.sql` adds `agent_tool.two_approvers`, `agent_settings_tool.two_approvers`, `decision.two_approvers` and the table `decision_approval`. No data changes: every existing tool keeps one approver.
- `V098__access_reviews.sql` adds `agent_access_usage`, `access_review_settings` and the dates of an agent's last access review.
- `V099__run_review.sql` adds `run_finding`, `run_review_job` and `run_review_cursor`.
- `V100__shadow_mode.sql` adds `trigger.shadow`, `conversation.shadow`, `conversation_proposal` and `conversation_observation`.
- `V101__feeds.sql` adds the system kind and the trigger source `FEED` to their checks, the tables `feed_poll` and `feed_item` and the function `feed_poll_due`. No data changes.
- `V102__setup_assistant.sql` adds `agent.builtin_key`, `assistant_settings` and `setup_draft`.
- `V103__assistant_reviews_runs.sql` adds `setup_draft.target_id` and `target_version`, and the change kinds and their operations to its checks. No data changes.
- `V104__security_levels.sql` adds `security_level` (`STANDARD` by default) to `external_system`, `conversation`, `run`, `run_model_token` and `agent_memory_note`, `run_model_token.model_hosting_refused`, the run failure class `MODEL_HOSTING_REQUIRED` and the table `model_hosting`. Every existing system, conversation and note is Standard, so nothing changes until an admin raises a system's level.
- `V105__drafts_of_ai_clients.sql` adds `setup_draft.client_name`, lets `conversation_id`, `run_id` and `request_id` be null for a client's draft, and adds an index. No data changes.
- `V106__notifications.sql` adds `agent.notifications_allowed` (`false`) and the tables `notification_settings`, `notification_channel`, `notification_device`, `notification_link`, `notification` and `notification_delivery`, and lets `chat_post.purpose` be `NOTIFY`. No data changes, and nothing is sent until an agent's editor allows it.
- `V107__catalogue_reads.sql` adds the table `catalogue_read` and the function `catalogue_read_due`. No data changes.
- `V108__feeds_due.sql` adds a row-level security policy on `feed_poll` for the schema's owner, which `feed_poll_due` runs as. No data changes.
- `V109__models_without_a_price.sql` adds `run_model_token.model_without_price`, `model_settings.allow_without_price` and the run failure class `MODEL_PRICE_MISSING`. No data changes.
- `V110__webhook_body_signatures.sql` adds `webhook_delivery.body_sha256` and an index. No data changes.
- `V112__linear.sql` adds the system kind `LINEAR` to its checks. No data changes.
- `V113__agent_tests.sql` adds the tables `agent_candidate`, `agent_test_case` and `agent_test` and `conversation.agent_candidate_id`. No data changes.
- `V114__agents_as_files.sql` adds `setup_draft.file_name` and the draft kind `AGENT_DEFINITION` to its checks. No data changes.
- `V115__triggers_that_hear.sql` adds `trigger.hears` and `max_rounds`, `system_write.trigger_id`, `trigger_firing.heard_trigger_id` and the outcome `SKIPPED_ROUNDS`. No data changes: no trigger hears another until its author chooses one.
- `V116__bitbucket.sql` adds the system kinds `BITBUCKET_CLOUD` and `BITBUCKET_DC` to its checks. No data changes.
- `V117__copies_go_with_their_words.sql` adds `outbox.body_purged_at` and clears the texts in `outbox` and `trigger_firing` whose conversation has no words any more, and those of firings that never had a conversation. They cannot be brought back. A comment or post among them that still waits to be written is dropped. It reads both tables once: on a large installation the update takes longer.
- `V118__serious_findings.sql` adds an index on `run_finding`. No data changes.
- `V119__two_approvers_window.sql` replaces the check that a released call has two approvals: they may be 72 hours apart. No data changes.
- `V120__feed_tokens.sql` adds `external_system.feed_secret_id` and `feed_secret_set_at`. No data changes.
- `V121__ai_app_policy.sql` adds the table `ai_app_policy`. No data changes, and no AI app is shown a conversation above Standard until an admin says so.
- `V122__models_without_a_price_by_name.sql` adds the table `model_without_price` and drops `model_settings.allow_without_price`. No model without a price is allowed until an admin says so.
- `V123__run_review_settings.sql` adds the table `run_review_settings`. No data changes, and no model is chosen.
- `V124__tools_that_changed.sql` adds `system_tool.confirmation_lost_at` and an index. No data changes: a tool that lost its confirmation before the update gets no inbox item, and stands among the tools to confirm, as before.

**API.** Every change adds something; a client that ignores unknown fields, item kinds and enum values is not affected.

- New paths under `/companies/{companyId}`: `/networks`; `/agents/{agentId}/test-cases` and `/tests`; `/agents/{agentId}/file` and `/definition`, `/agents/import` and `/agent-templates`; `/triggers/{triggerId}/firings/{firingId}/go-on`; `/agents/{agentId}/access-review`, `/access-reviews` and `/access-review-settings`; `/run-findings` and `/run-review`; `/assistant`; `/triggers/{triggerId}/shadow` and `/conversations/{conversationId}/proposals`.
- `AgentTool`, `AgentToolInput` and `AgentSettingsToolMode` gain `twoApprovers`; `Decision` gains `twoApprovers`, `approvals` and `approvalLapsesAt`; `AgentWidenedTool.was` gains `ASK_TWO_APPROVERS`; the new problem code `DECISION_ALREADY_APPROVED` (409). A client that ignores unknown fields is not affected.
- `SystemKind` and `TriggerSource` gain `FEED`; a `FEED` system's feed URL is its `baseUrl` and `pollIntervalSeconds` is a feed's too; `WebhookDeliveryPage` gains `feed` (`WebhookFeedState`). A client that ignores unknown fields is not affected; one that switches over `SystemKind` or `TriggerSource` without a default meets a value it does not know.
- `DraftKind` gains `AGENT_CHANGE`, `AGENT_SYSTEMS`, `AGENT_HOSTS` and `TRIGGER_CHANGE`, and `Draft` gains `targetId` and `targetVersion`. A client that lists drafts should show a kind it does not know as such, not fail.
- The enums `SecurityLevel` and `ModelHosting`; `securityLevel` on `ExternalSystem` and its create and update requests, `Agent`, `AgentSystem`, `AgentReadiness`, `Conversation`, `ConversationSummary`, `InboxConversation`, `MemoryNote` and `WebhookDeliveryPage`; `Decision.conversationSecurityLevel`, `AgentReadinessPayer.hosting`, `GatewayModelList.hosting`; `GET` and `PUT /model-settings/hosting`; `RunFailureClass.MODEL_HOSTING_REQUIRED`; the problem code `MODEL_HOSTING_REQUIRED` (400). Through the MCP endpoint, a conversation, decision, memory note or delivery above Standard answers with its content withheld, unless an Owner or Admin chose to show it to that app, and `decide` on such a decision is `409 DECIDE_IN_APP`. A client that ignores unknown fields is not affected.
- `GET /companies/{companyId}/drafts`, `POST /companies/{companyId}/drafts/{draftId}/restore`; `Draft.source`, `clientName` and `conversationTitle`, and `Draft.conversationId` may be null; the inbox item kind `DRAFTS` with `InboxItem.drafts`, and `InboxCounts.drafts`; the problem code `TOO_MANY_DRAFTS` (409); the audit action `draft.restored`. A client that ignores unknown fields and item kinds is not affected.
- `GET` and `PUT /notifications/settings`, `PUT` and `DELETE /notifications/settings/telegram`, and `GET /me/notifications` with `PUT …/email`, `PUT …/slack`, `PUT …/teams`, `POST` and `DELETE …/telegram`, `PUT …/devices`, `DELETE …/devices/{deviceId}` and `POST …/test`, all under `/companies/{companyId}`; `Agent.notificationsAllowed` and the same field of its create and update requests; the inbox item kind `NOTIFICATION` with `InboxItem.notification`; the problem codes `MAIL_NOT_CONFIGURED`, `TELEGRAM_TOKEN_REFUSED`, `TELEGRAM_BOT_BUSY`, `PUSH_SERVICE_UNKNOWN` and `NOTIFICATION_CHANNEL_OFF`; the audit actions `notification.sent`, `notification_settings.changed`, `notification_channel.connected` and `notification_channel.disconnected`. A client that ignores unknown fields and item kinds is not affected.
- `SystemCreateRequest.accountsRequired` (false for an MCP server only, `400 CREDENTIAL_REQUIRED` when the server asks for a credential); `ExternalSystem.toolsToConfirm`; `SystemToolList` gains `readAt`, `nextReadAt`, `readPending` and `readError`. The audit's `system.tools_refreshed` by SYSTEM has `automatic`, and `system.created` has `accountsRequired` when it is false. A client that ignores unknown fields is not affected.
- `SystemKind` gains `LINEAR`, `BITBUCKET_CLOUD` and `BITBUCKET_DC`. A client that switches over it without a default meets values it does not know.
- A webhook system's `scheme` gains `BODY_SIGNATURE`, with its `signature` settings; `WebhookRotateRequest.secret` stores a secret that the sender made.
- Test cases: `Conversation.test`, and `ConversationEndedReason` gains `TEST_DONE`.
- Agents as files: `DraftKind` gains `AGENT_DEFINITION`, `DraftSource` gains `IMPORT`, and `Draft` gains `fileName`; `AgentCreateRequest.skills`.
- Triggers that hear others: `Trigger.hears` and the same field of its create and update requests; `TriggerFiring.heardTriggerId`, `heardTriggerName` and `waitsForPerson`; `TriggerFiringOutcome` gains `SKIPPED_ROUNDS`, and an inbox item's `trigger.reason` gains `ROUNDS_ENDED`.
- `GatewayModelList.withoutPrice` and `withoutPriceAllowed`, `GET` and `PUT /companies/{companyId}/model-settings/models-without-price`, the audit action `model_without_price.changed`, and `MODEL_PRICE_MISSING` in `RunFailureClass`. A client that ignores unknown fields is not affected; one that switches over `RunFailureClass` without a default meets a value it does not know.
- `GET` and `PUT /companies/{companyId}/run-review/settings`; `Decision.warning`, why Tinfirm held a tool call that needs no approval; `GatewayModelList.decisionModels`, the models that answer questions and write no text; the audit actions `run_review.checked` and `run_review.settings_changed`; the finding rules `suspicious-call` and `suspicious-call-ran`, and `access-requests` and `unusual-write` in version 2, which leave out what a model found ordinary.
- `GET` and `PUT /companies/{companyId}/ai-apps/policy`; the audit action `ai_app_policy.changed`.
- `PUT` and `DELETE /companies/{companyId}/systems/{systemId}/feed/token` (OWNER, ADMIN), `ExternalSystem.feedToken`, and `ConversationTrigger.source`, what starts the conversation's trigger.
- `Decision.contentWithheld`: the inbox keeps back what a call that needs two approvers would do (`subject.what`, `subject.arguments`, `reason`) from an approver who does not read its conversation as their own; `GET /decisions/{decisionId}` answers it and records the read as `conversation.read` with `what` `approval`, which `GET …/reads` lists for the conversation's person. A client that shows a decision from the inbox reads it there first.
- The inbox item kind `SECURITY_FINDINGS` with `InboxItem.securityFindings`, counted in `InboxCounts.notices`. A client that ignores unknown fields and item kinds is not affected.
- The inbox item kind `TOOLS_CHANGED` with `InboxItem.toolsChanged`, counted in `InboxCounts.notices`; `SystemTool.confirmationLostAt`. A client that ignores unknown fields and item kinds is not affected.
- `ServiceIdentity.actsIn` (`ServiceIdentitySystem`), the systems a service account acts in with a credential lent to it, for Owners and Admins; `ExternalSystem.agents`, how many of the company's agents may use a system, for whoever manages it. Both are null for everyone else, and `agents` for a personal MCP server.
- `ConversationSummary.lastLine` (`ConversationLastLine`), what was said last in a conversation; null in a person's conversation that somebody else reads.

**Configuration and network.** Nothing has to be set for the upgrade.

- `TINFIRM_NETWORKS_<KEY>_NAME`, `_PROXY`, `_COMPANIES` and `_ALLOW_HTTP` declare a network of MCP servers.
- `TINFIRM_TRIGGER_FEED_TICK` (`PT30S`), how often a worker looks for feeds due for a read.
- `TINFIRM_MAIL_HOST`, `_PORT`, `_SECURITY`, `_USERNAME`, `_PASSWORD`, `_FROM` and `_TIMEOUT`, all unset by default: without them no company can switch email on. The Helm chart has them under `mail`, with a network policy rule for the mail server's port ([Connect a mail server](https://docs.tinfirm.com/operator-guide/mail-server/)).
- `TINFIRM_SYSTEM_CATALOGUE_READ_INTERVAL` (`PT6H`, at least `PT5M`), how often a worker reads each MCP server's tools again; `PT0S` switches these reads off.
- Once a company switches a channel on, the server calls `api.telegram.org` (Telegram) or the browsers' push services `fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.push.apple.com` and `*.notify.windows.com` (push). The chart's default rule for https allows them; a narrowed one needs them added.
- A Linear system needs `api.linear.app`, and Bitbucket Cloud `api.bitbucket.org` (and `bitbucket.org` for signing in and for git). The chart's default rule for https allows them; a narrowed one needs them added.

## [1.0.0] - 2026-12-06

The first release of Tinfirm: a self-hosted platform on which a company runs AI agents. People talk to them, triggers start them from the company's systems, each run works in a sandbox with the accounts its audience allows, and every decision that needs a person comes to one inbox ([PLATFORM.md](docs/PLATFORM.md)).

Four release candidates came before it, and their sections below list what each one fixed. 1.0.0 is 1.0.0-rc.4 with the changes listed under "Changed since 1.0.0-rc.4".

| Artefact | v1.0.0 |
|---|---|
| Server image (API, web app, MCP endpoints) | `ghcr.io/flowtivo/tinfirm-server:v1.0.0` |
| Runner host image (the Helm chart's runner pod) | `ghcr.io/flowtivo/tinfirm-runner-host:v1.0.0` |
| Helm chart | `oci://ghcr.io/flowtivo/charts/tinfirm --version 1.0.0` |
| Runner host binaries | `tinfirm-runner-host-1.0.0-{x86_64,aarch64}-unknown-linux-musl.tar.gz` and `-aarch64-apple-darwin.tar.gz` |
| Node agent binaries | `tinfirm-node-agent-1.0.0-{x86_64,aarch64}-unknown-linux-musl.tar.gz`, for sandbox nodes |
| Compose files | `tinfirm-compose-1.0.0.tar.gz` |
| Checksums | `SHA256SUMS` over every asset, `REVISION`, and the signature `SHA256SUMS.sig` with `SHA256SUMS.sigstore.json` |

The images and the chart are signed with FLOWTIVO's release key ([`cosign.pub`](docs-site/content/cosign.pub), also at <https://docs.tinfirm.com/cosign.pub>), and each image carries a signed SPDX SBOM. Verify them before you deploy: [Verify your images](docs-site/content/operator-guide/verify-images.md).

### Added

- **Agents and conversations.** Agents hold no credentials and are shared with groups and members. Runtimes: Claude Code, Codex, pi and OpenCode. Live transcripts, steering a running turn, questions, approvals, outputs, automatic retries, agent memory and a skills library ([ADR-0058](docs/adr/0058-authority-from-the-audience.md), [ADR-0060](docs/adr/0060-steering-a-running-turn.md), [ADR-0063](docs/adr/0063-agent-memory.md), [ADR-0064](docs/adr/0064-skills-library.md), [ADR-0073](docs/adr/0073-automatic-retries.md)).
- **Systems and triggers.** Jira Data Center and Cloud, GitHub, GitLab, other git hosts and MCP servers. Triggers on issues, change requests, schedules, chat channels and webhooks. Credentials can be lent to groups and service accounts ([ADR-0071](docs/adr/0071-mcp-servers-without-accounts.md), [ADR-0072](docs/adr/0072-system-credentials-lent-to-groups-and-service-accounts.md), [ADR-0093](docs/adr/0093-jira-cloud-service-accounts-by-client-credentials.md)).
- **GitHub App.** A company's own GitHub App on a GitHub system: runs get short-lived tokens limited to their repositories, renewed through the server ([ADR-0116](docs/adr/0116-short-lived-and-revocable-git-tokens.md), [Set up the GitHub App](docs-site/content/admin-guide/systems.md)).
- **Git token revocation.** When a run's binding stops being valid, or an admin pauses a system, the server tells the run's host to drop the repository's token, and the repository is not pushed. Audited as `run.git_revoked` ([ADR-0116](docs/adr/0116-short-lived-and-revocable-git-tokens.md)).
- **Chats.** Slack and Microsoft Teams: direct messages to the bot and channel triggers.
- **People's own AI clients and email.** An MCP endpoint with Tinfirm as the OAuth 2.1 authorization server, personal access tokens, an Outlook add-in and a Gmail add-on ([ADR-0074](docs/adr/0074-outlook-add-in.md), [ADR-0083](docs/adr/0083-gmail-add-on.md), [ADR-0084](docs/adr/0084-email-attachments-and-gmail-drafts.md)).
- **Model access and budgets.** Bundled LiteLLM with a key and budget per principal, a company's own model key, more than one model gateway, spend views and budget alerts ([ADR-0059](docs/adr/0059-litellm-budgets-and-the-model-proxy.md), [ADR-0094](docs/adr/0094-more-than-one-model-gateway.md)).
- **Governance and audit.** A hash-chained audit with a daily check, retention, legal holds, erasure, kill switches and suspension. Pro and Enterprise can anchor the audit chains' heads outside the database ([ADR-0111](docs/adr/0111-audit-chain-heads-anchored-outside-the-database.md), [Anchor the audit](docs-site/content/operator-guide/audit-anchor.md)).
- **Sign-in.** Local sign-in, OIDC, SAML and SCIM provisioning, with roles and companies from the identity provider ([ADR-0075](docs/adr/0075-companies-and-sign-in-from-the-deployment.md), [ADR-0086](docs/adr/0086-saml-sign-in.md), [ADR-0087](docs/adr/0087-scim-provisioning.md), [ADR-0088](docs/adr/0088-roles-from-the-identity-provider.md)).
- **Runner hosts.** Company and personal hosts, with Docker or Kata Containers sandboxes, or a VM per run. A model proxy keeps a run's model token out of the sandbox, and an egress proxy, the default for the Docker executor's sandboxes, lets a sandbox reach only the model, your mirrors and the hosts you allow. Each host reports its level of isolation, and an agent's runs go to the strongest level available, never to a weaker host on their own ([ADR-0092](docs/adr/0092-personal-runner-hosts-in-every-company.md), [ADR-0113](docs/adr/0113-levels-of-isolation-and-placement.md), [ADR-0114](docs/adr/0114-the-secure-sandbox-is-in-the-core.md), [ADR-0119](docs/adr/0119-the-egress-proxy-is-the-default.md)).
- **The sandbox bridge.** Each sandbox reaches the git proxy, the platform tools, the model proxy and the egress proxy through one bridge port of its own, set with `run --sandbox-bridge-ports`. What a sandbox sends is parsed in a confined process that holds no credential ([ADR-0095](docs/adr/0095-sandbox-bridge.md), [ADR-0112](docs/adr/0112-no-credential-on-a-sandbox-machine.md), [Runner hosts](docs-site/content/operator-guide/runner-hosts.md#the-sandbox)).
- **Host health.** A runner host that can take no run says so (`host.health`); the server then sends it none, and its turns wait with `RUNNER_HOST_UNHEALTHY` ([ADR-0117](docs/adr/0117-a-host-reports-that-it-can-take-no-run.md)).
- **Editions and licence.** Community, Pro and Enterprise from one image, with an offline licence key and seats counted by role. MIT core, commercial `ee/` ([ADR-0077](docs/adr/0077-licence-editions-and-seats.md)).
- **Deployment.** A Helm chart on GHCR, Docker Compose, Ansible for runner hosts, signed release images and assets, and public docs at <https://docs.tinfirm.com> ([ADR-0080](docs/adr/0080-helm-chart-published-to-ghcr.md), [ADR-0081](docs/adr/0081-signed-release-images.md)).

API and runner protocol changes for integrators are in [api/openapi.yaml](api/openapi.yaml) and [runner-protocol-v2.md](docs/operations/runner-protocol-v2.md).

### Changed since 1.0.0-rc.4

- The runner host's Ansible role supports Ubuntu 26.04, where it ran with the distribution's ansible-core 2.20, sudo-rs and Docker 29. A target with Ubuntu 26.04 needs ansible-core 2.20 or newer on the control node, for the target's Python 3.14.
- The role's patterns for `doctor`'s lines no longer make Python warn about a possible nested set, which ansible-core showed as a warning of two tasks at every run.

### Known limitations

These are limits of 1.0 ([PLATFORM.md §14](docs/PLATFORM.md#14-later-work-and-open-items), [threat model](docs/threat-model.md)):

- **Run one server replica.** Runner connections, event streams and several rate limits live in the server's process. High availability across replicas is not built.
- **Not built:** Enterprise's audit streaming to a SIEM, an air-gapped installation bundle, reusing agents (templates, export and import), a GitHub App's user tokens, and GitLab per-run tokens.
- **Sandbox nodes are not ready for production** ([ADR-0112](docs/adr/0112-no-credential-on-a-sandbox-machine.md)). The `node` VM driver, `tinfirm-node-agent` and their Ansible roles have run on single test nodes only, and Tinfirm publishes no VM image: you build it with `runner/images/vm/local-disk.sh` ([Sandbox nodes](docs-site/content/operator-guide/sandbox-nodes.md)).
- **A pod per run in Kubernetes is not ready for use** ([ADR-0115](docs/adr/0115-sandbox-vms-in-a-kubernetes-cluster.md)). The `pod` VM driver has run on one cluster only, AKS, in the test round of 1.0.0-rc.3, and what 1.0.0-rc.4 changed in it after that round has not run on a cluster ([Sandbox VMs in your Kubernetes cluster](docs-site/content/operator-guide/kubernetes-pod-per-run.md)).
- **The push runs in the runner host** with the run's git token by default. `run --push-client host` pushes without the token in the confined process; it is checked against GitHub only.
- **Git credentials other than a GitHub App's are long-lived.** They can be revoked, not shortened.
- **A revocation does not reach** a request already under way, what the sandbox already fetched, the token at the code host, or a runner host older than this release.
- **The GitHub App is untested against GitHub itself**; every call ran against a stub.
- **The server pod runs the migrations**, so it holds the `tinfirm_owner` password. The chart has no pre-upgrade backup hook.
- **The SAML and SCIM guides** for Entra ID, Okta and AD FS follow the providers' documentation and have not been checked against live tenants.
- **Runner host binaries:** no Windows build, and the macOS binary is not signed by Apple.
- **Sandbox hardening** that the threat model accepts as a risk (its section 7).

### Upgrading from a release candidate

An installation of 1.0.0-rc.4 moves to v1.0.0 with no step of its own: there is no migration and no changed setting between the two. Upgrade the server, then the runner hosts ([Upgrade, back up and rotate secrets](docs-site/content/operator-guide/maintenance.md)).

An installation of 1.0.0-rc.1, rc.2 or rc.3 also meets what 1.0.0-rc.4 changed:

- **Runner hosts that ran without `--egress-proxy` lose direct internet**: the egress proxy is the default for the Docker executor's sandboxes ([ADR-0119](docs/adr/0119-the-egress-proxy-is-the-default.md)). Package registries must be mirrors, `--egress-allow` entries or covered by `--egress-allow-public`; SSH git, raw TCP and UDP stop working. These need `run --open-network`: Docker Desktop and other engines in a VM (personal hosts on a Mac or Windows), hosts whose sandboxes use a corporate proxy (`--sandbox-env HTTPS_PROXY=…`), and `TINFIRM_RUNNER_SANDBOX_NETWORK=host`. `--open-network` and `--egress-allow-public` need a runner host of 1.0.0-rc.4 or later.
- **An existing `tinfirm-sandbox-egress` network** keeps its `br-<id>` bridge: drain the host, run `docker network rm tinfirm-sandbox-egress`, and start it again. `run` then makes the network with the bridge `tinfirm-sbx0`. Until then `run` warns at each start, and the Ansible role's firewall covers the old bridge.
- **The Ansible role's firewall**, on by default (`tinfirm_runner_host_sandbox_firewall`), cuts the host's services off from every container on `docker0`, a registry on the same machine included; another firewall of the machine must admit 29400-29463 from the sandboxes' bridges.
- **A runner host's systemd unit that you wrote yourself** needs `RestartPreventExitStatus=75 77` beside `Restart=always`: without it, a host whose token the server rejects is started again every few seconds. The Ansible role writes the line and reloads the service, which drains it. A service that failed this way is started with `systemctl start` once the cause is fixed, not with `reload`.
- **`doctor` fails on a Linux machine whose SSH, or another service, listens on every address**: a sandbox reaches it on its network's gateway. `run` starts all the same. Bind the service to other addresses, or drop what comes from the sandboxes' bridges in the machine's firewall, as the Ansible role does ([Firewalls](docs-site/content/operator-guide/runner-hosts.md#firewalls)).
- **Hosts without the sandbox bridge whose sandbox user cannot write** refuse to start: use `--sandbox-bridge`, run as uid 1000, or use rootful Docker without userns-remap.
- **The run pods' disks become ephemeral volumes** at `helm upgrade`, unless `runner.vm.pod.disk.volume` is set. The cluster needs a default StorageClass, or `runner.vm.pod.disk.storageClassName`, whose volumes bind on the pod's worker (`volumeBindingMode: WaitForFirstConsumer`) and are deleted with their claim (`reclaimPolicy: Delete`). To keep the disks on the workers, set `runner.vm.pod.disk.volume: emptyDir`.
- **Claude Code's small model:** Claude Code 2.1.293 knows Claude Haiku 5.5. If its turns fail with **The gateway does not serve the model**, serve the model name the conversation names.
- **The audit's anchor** (`TINFIRM_AUDIT_ANCHOR_SINK`, `auditAnchor.sink`) defaults to empty, meaning not decided. An existing `none` stays valid ([Anchor the audit](docs-site/content/operator-guide/audit-anchor.md)).

### Upgrading from development builds

An installation that followed the development channel (images `sha-<commit>`, a chart `0.0.0-sha-<commit>`, or Compose on `main`) moves to v1.0.0 in this order. Each procedure is in [Upgrade, back up and rotate secrets](docs-site/content/operator-guide/maintenance.md). The notes for release candidates above apply to it as well.

1. **Back up** Tinfirm's and LiteLLM's databases, and keep the vault keys and LiteLLM's salt key. Migrations only move forward. An installation that ran an image built from pull request #37's branch, outside CI, checks its Flyway checksums before it upgrades: the [notes of 1.0.0-rc.4](https://github.com/FLOWTIVO/tinfirm/releases/tag/v1.0.0-rc.4) have the steps.
2. **Replace the development secrets.** The server refuses to start with `.env.example`'s vault key, LiteLLM master key or admin password unless the public URL is a localhost URL ([Rotate the vault master key](docs-site/content/operator-guide/maintenance.md#rotate-the-vault-master-key)).
3. **Remove the model port** ([ADR-0110](docs/adr/0110-no-model-port.md)). Helm refuses `litellm.modelApi`: move its `from` to `litellm.from`. Services that called port 4001 call LiteLLM on port 4000 with a key of `key_type` `llm_api`. On Compose, remove the `model-api` container and the `TINFIRM_MODEL_API_*` variables.
4. **Remove provider-run tool settings** ([ADR-0108](docs/adr/0108-no-provider-run-tools.md)): `providerTools`, `MODEL_API_PROVIDER_TOOLS`, `litellm.modelApi.providerTools` and `TINFIRM_MODEL_API_PROVIDER_TOOLS`. Agents search the web through a search MCP server.
5. **Rename the gateway variables** ([ADR-0094](docs/adr/0094-more-than-one-model-gateway.md)) to `TINFIRM_MODEL_GATEWAY_ADMIN_URL`, `_MODEL_URL` and `_ADMIN_KEY`. The old `TINFIRM_LITELLM_*` names still work while the new ones are unset.
6. **Upgrade the server.** Helm: `helm upgrade tinfirm oci://ghcr.io/flowtivo/charts/tinfirm --version 1.0.0`, with `image.tag` empty or `v1.0.0`. Compose: the files of `tinfirm-compose-1.0.0.tar.gz`, with `TINFIRM_SERVER_IMAGE` set to the `v1.0.0` image by digest.
7. **At once, upgrade runner hosts with a VM per run or Kata Containers** ([ADR-0113](docs/adr/0113-levels-of-isolation-and-placement.md)). The new server refuses older ones with `UPGRADE_REQUIRED`, and an older server refuses new ones. Before upgrading, run `tinfirm-runner-host doctor` of 1.0.0 on every host with a VM per run or `--sandbox-bridge`: those need Linux 5.19 or later with Landlock enabled, or `--allow-unconfined-reader` ([docs/operations/runner-isolation.md](docs/operations/runner-isolation.md)).
8. **Then upgrade the other runner hosts** at your own pace. Each must be logged in at the server's public URL (`TINFIRM_PUBLIC_URL`). `TINFIRM_MODEL_RELAY_REQUIRE_HOST_TOKEN` and `--model-proxy` no longer do anything and can be removed. With the chart's runner pod, rebuild the VM image with the 1.0.0 runner host.
9. **Re-provision company hosts** with the Ansible role's defaults. The service user's uid moves from 1000 to 1990, so drain each host first ([deploy/ansible/README.md](deploy/ansible/README.md)).
10. **Set up a GitHub App only once the company's hosts run this release.** Until a connected host can renew tokens, the App's runs wait with `NO_HOST_FOR_APP_TOKENS` ([ADR-0116](docs/adr/0116-short-lived-and-revocable-git-tokens.md)).
11. **Ready VMs are off by default.** `run --pool-max-ready` and `runner.pool.maxReady` now default to 0 (4 before). Set the value to keep ready VMs; it needs a Pro or Enterprise key ([ADR-0114](docs/adr/0114-the-secure-sandbox-is-in-the-core.md)).
12. **Set up MCP servers' apps again** with **Set up the app**, which now checks endpoints against the issuer's origin. Name split-hosted providers in `TINFIRM_OAUTH_DISCOVERY_ALLOWEDENDPOINTORIGINS` first.
13. **Tell people that personal access tokens now expire** after 90 days, existing tokens included. A password change revokes them.
14. **On instances with several companies,** review SCIM-provisioned users who never signed in and belong to more than one company.

## [1.0.0-rc.4] - 2026-12-04

The fourth release candidate of 1.0.0. It contains the features listed under "Added" of 1.0.0 above, plus the fixes of the test rounds 18 to 20 on 1.0.0-rc.2 and rc.3. Install 1.0.0, not this candidate.

### Changed

**Runner hosts**

- **The egress proxy is the default** for the Docker executor's sandboxes ([ADR-0119](docs/adr/0119-the-egress-proxy-is-the-default.md), amending ADR-0044). `run --open-network` (`TINFIRM_RUNNER_OPEN_NETWORK`) turns it off; `--egress-proxy` now does nothing, and `TINFIRM_RUNNER_EGRESS_PROXY=0` means `--open-network`, with a warning. Read the upgrade notes below.
- New `run --egress-allow-public`: the egress proxy admits any public host and port, but never loopback, link-local, a cloud metadata service, a private address or the machine's own addresses.
- `run` creates the sandboxes' internal network with the bridge `tinfirm-sbx0`.
- With the egress proxy, `run` refuses an existing sandbox network of another driver than `bridge`, such as macvlan or ipvlan: only the bridge driver keeps the network's containers from each other.
- `doctor` probes the sandboxes' network from a throwaway container: it fails when a cloud metadata service, a service of the machine that is not the runner host's, or, behind the egress proxy, a direct route out or external DNS answers, and it warns on an open network.
- Without `--sandbox-bridge`, `run` refuses to start and `doctor` fails when the sandbox's user (uid 1000) cannot write the workspace (another uid, rootless Docker, userns-remap). Hosts with a Claude or Codex login are checked with the bridge too.
- A runner host rejects a run with `DISK_SPACE_LOW` while its data directory, or the data root of Docker on the same machine, has less than `TINFIRM_RUNNER_MIN_FREE_DISK` free (2 GiB by default; `0` turns the check off). The server places the run on another host.
- `doctor` takes `--server` and `--token-file` (`TINFIRM_RUNNER_SERVER`, `TINFIRM_RUNNER_TOKEN_FILE`) as `run` does.
- `login` names the next steps of every host, and a credential only for a personal host.
- A runner host sends an event again that the server refused for its rates (the protocol 2 feature `run.event.retry`).
- A VM driver may say that a `create` found no room while a VM of the host's is still ending (the error's `data.roomComing`): the ready VMs then try again at their next pass instead of pausing. `vm-driver pod` does, and its `create` waits for that room while the pod is ending.
- Runs no longer make requests they don't need: OpenCode keeps its bundled model catalogue, and Codex runs without its update check, analytics and plugins. A refused request to OpenCode's catalogue is logged as info.
- Claude Code 2.1.293 (`claude-agent-acp` 0.89.1, Agent SDK 0.3.293), which knows Claude Haiku 5.5, its price and its 1M context window. pi 1.7.0, which knows Claude Haiku 5.5, without the undici override, and with cross-spawn 7.1.2 and minimatch 11.0.10 over the versions it pins (CVE-2026-137199, CVE-2026-140008). Hosts rebuild the claude, pi and multi images at their next start.

**Ansible role**

- It loads a firewall for the sandboxes (`inet tinfirm_runner_host`, `tinfirm_runner_host_sandbox_firewall`, on by default): from the sandboxes' bridges it admits only the runner host's own ports.
- It creates the internal network itself, and defaults `tinfirm_runner_host_sandbox_bridge_ports` to `29400-29463`.
- New `tinfirm_runner_host_egress_allow_public`.

**Server and web app**

- **A run's cost comes from the server** ([ADR-0121](docs/adr/0121-the-cost-of-a-run-before-it-settles.md)): the gateway's figure once the run's spend settles, and until then an estimate from the relay's tokens at the gateway's prices, marked `~` and labelled as an estimate (`Run.cost`). The runtime's own figure is no longer shown as a cost. `Run.contextWindow` is the gateway's context window of the run's model, which the transcript's context bar measures against.
- A conversation works on a branch of its own, `agent/{key}-{suffix}`, the suffix taken from its id ([ADR-0120](docs/adr/0120-a-conversations-own-branch.md)). Conversations started before keep `agent/{key}`.
- A conversation is told once when its agent's session can no longer be kept between runner hosts: its bundle was refused, for example because it holds what looks like a credential.
- The audit's anchor (`TINFIRM_AUDIT_ANCHOR_SINK`, `auditAnchor.sink`) defaults to empty, meaning not decided: no checkpoints, and a warning at start only under a licence that includes the anchor. `none` logs once at INFO; Community logs nothing. An existing `none` stays valid.
- What still conflicts when two writers change one record at the same moment answers `409 CONCURRENT_CHANGE` instead of `500`.
- A `GET`, `HEAD`, `DELETE` or `OPTIONS` request under `/api/` that declares a body of more than 64 KiB answers `413`. Tomcat sends `100 Continue` only once a handler reads the body, and Spring's form-content filter is off.
- A session bundle store that cannot be reached answers a runner host `503` with `Retry-After`, and the server logs one warning a minute instead of an error with a stack trace. The server warns at start about a plain-http S3 endpoint off its own machine.

**Helm chart**

- **A run pod's disk is an ephemeral volume by default** (`runner.vm.pod.disk.volume: ephemeral`), of the cluster's default StorageClass unless `disk.storageClassName` names one. Read the upgrade notes below.
- The runs' default quota has room for one pod more than `maxConcurrentRuns` plus `pool.maxReady`: for a deleted pod that is still ending.

**Release and CI**

- Migrations are locked by checksum (`server/src/test/resources/db/migrations.sha256`): a new migration adds its line, and CI and the release refuse a change to a migration on `main` or in the previous release.
- A new CI job runs the chart's run-pod admission policy in a kind cluster with the admission plugins AKS turns on.

### Fixed

**Runs and runner hosts**

- A network interruption of about 30 to 40 seconds could show "The turn was lost" and ask to retry while the run was still working; retrying then cancelled it. A silent host's runs now get the reconnect grace whichever of the server's checks notices the silence first, and a host that missed its pongs takes no new run.
- After an outage longer than the reconnect grace, a run could lose hundreds of events for good: the server refused the host's replay as a flood. The replay now passes the server's rates, and an event a rate refuses shows in the run's timeline as a warning where it is missing.
- A new conversation whose key repeated an earlier one's, after a restore, on a second instance or in another company working on the same repositories, built on that conversation's branch and took its pull request.
- On hosts set up by the Ansible role, sandboxes reached SSH and other services of the host on their network's gateway.
- Without `--sandbox-bridge`, a host whose sandbox user could not write the workspace ran every run read-only; a run that changed nothing ended `SUCCEEDED` without a push.
- A clone or mirror fetch that failed on a full disk failed the run as `GIT_ERROR`, and the host kept taking runs. It now fails with `INFRA`, "the runner host's disk is full", and a host low on disk rejects runs.
- With the pod driver, a deleted run pod lingered for about 2.5 minutes, holding its share of the quota, whenever another run pod on its worker was copying its disk into an `emptyDir`; ready VMs then waited minutes for room. The copy now sends its data to the volume every 64 MiB and drops it from the page cache, the disk is an ephemeral volume by default, and the driver logs when a pod that was still ending after its delete is gone, and how long after its delete.
- `doctor` in the chart's runner pod failed with "not logged in". It now warns that a `run` process is active.
- `doctor` read the owner of `$HOME` as the uid, and warned about a uid other than 1000 with `--sandbox-bridge`, where it does not matter.
- A resumed Claude Code session reported the whole session's cost as the turn's, and the context bar used a 200K window for a 1M model.
- A run that kept no session bundle said nothing about why.
- A runner host whose token the server had revoked was started again by its systemd unit every 5 seconds without end, and the unit never failed. `run` now exits with status 77 when the server rejects its token, and with 75 when another process serves the host with the same token; the Ansible role's unit names both in `RestartPreventExitStatus=`, so the service ends as `failed` and says why. A drain, a crash and any other failure start it again as before, a host that the server refuses for its licence or its version included.

**Server**

- Four sign-ins of one user at the same moment could still answer `500`, and so could an admin's or SCIM's change of a user who signed in at that moment.
- Problem documents carry `instance`, the request's path, again.
- The relay's fallback settlement priced prompts above a model's price tier (Claude Haiku 5.5 above 100K tokens) and writes to the 1-hour cache at the base prices.

**Helm chart**

- On AKS the run-pod admission policy refused every run pod, because it did not admit the tolerations that the ExtendedResourceToleration and PodTolerationRestriction plugins add. It admits exactly those now; any other toleration is still refused, and the message names it. `helm upgrade` is enough, and the workaround's three entries in `runner.vm.pod.tolerations` can be removed.

### Upgrade notes

- **Runner hosts that ran without `--egress-proxy` lose direct internet.** Package registries must be mirrors, `--egress-allow` entries or covered by `--egress-allow-public`; SSH git, raw TCP and UDP stop working. These need `--open-network`: Docker Desktop and other engines in a VM (personal hosts on a Mac or Windows), hosts whose sandboxes use a corporate proxy (`--sandbox-env HTTPS_PROXY=…`), and `TINFIRM_RUNNER_SANDBOX_NETWORK=host`.
- **An existing `tinfirm-sandbox-egress` network** keeps its `br-<id>` bridge: drain the host, run `docker network rm tinfirm-sandbox-egress`, and start it again. Until then the role's firewall covers the old bridge.
- **The role's firewall** cuts the host's services off from every container on `docker0`, a registry on the same machine included; another firewall must admit 29400-29463. `--open-network` and `--egress-allow-public` need a runner host of this release.
- **A runner host's systemd unit that you wrote yourself** needs `RestartPreventExitStatus=75 77` beside `Restart=always`: without it, a host whose token the server rejects is still started every few seconds. The Ansible role writes the line and reloads the service, which drains it. A service that failed this way is started with `systemctl start` once the cause is fixed, not with `reload`.
- **Hosts without the sandbox bridge whose sandbox user cannot write** now refuse to start: use `--sandbox-bridge`, run as uid 1000, or use rootful Docker without userns-remap.
- **The run pods' disks become ephemeral volumes** at `helm upgrade`, unless `runner.vm.pod.disk.volume` is set. The cluster needs a default StorageClass, or `runner.vm.pod.disk.storageClassName`, whose volumes bind on the pod's worker (`volumeBindingMode: WaitForFirstConsumer`) and are deleted with their claim (`reclaimPolicy: Delete`). Each run pod then has a volume of its template's `diskMib` while it runs; the volume's provisioning and attach add to its start, which is not measured yet. To keep the disks on the workers, set `runner.vm.pod.disk.volume: emptyDir`.
- **Claude Code's small model:** Claude Code 2.1.293 knows Claude Haiku 5.5. If its turns fail with **The gateway does not serve the model**, serve the model name the conversation names.
- **A dev-channel install that ran an image built from pull request #37's branch** (`claude/zen-faraday-irqn49`, built outside CI between 2026-11-18 and 2026-11-24) may stop at start with a Flyway checksum mismatch for V085, V087 or V088. Every image CI built (`main`, `rolling`, rc.2, rc.3) has the released files; nothing else is affected.
  1. Back up the database.
  2. As `tinfirm_owner`: `SELECT version, checksum, success FROM flyway_schema_history WHERE version IN ('085','087','088') ORDER BY version;`
  3. The released checksums are 085 = −29385670, 087 = −615880642 and 088 = 1369202757.
     - All three match: nothing to do.
     - Only when 085 = −29385670, 088 = 1369202757 and 087 = 2022503913, as `tinfirm_owner`:
       ```sql
       BEGIN;
       CREATE INDEX run_command_pending_idx ON run_command (run_id) WHERE status = 'PENDING';
       UPDATE flyway_schema_history SET checksum = -615880642 WHERE version = '087' AND checksum = 2022503913;
       COMMIT;
       ```
     - Any other value: do not change the checksums. Restore a backup from before V085 first ran and upgrade from there, or install again. An earlier V087 lacks a column, a table, its row policy, a grant and a backfill; an earlier V088 lacks a queue reason.

## [1.0.0-rc.3] - 2026-11-30

The third release candidate of 1.0.0. It contains the features listed under "Added" of 1.0.0 above, plus the fixes since 1.0.0-rc.2. Install 1.0.0, not this candidate.

### Changed

- The bundled LiteLLM is 1.110.4, in the Compose files and in the chart.
- The model relay also removes the request fields that LiteLLM's proxy itself refuses in a body, such as SageMaker's base URL and SAP's deployment URL, and the new request fields of LiteLLM 1.110.4.
- The runner protocol's model access `baseUrl` may be plain http on loopback (`localhost`, `127.0.0.1`, `[::1]`), for a server on the runner host's own machine.
- Release images carry their version, commit and build time in their labels, and the server's `/api/system/info` names its commit.
- Toasts are announced by the toaster's live region, which exists before the first toast; an important toast interrupts.
- Dependencies: Spring Boot 4.2.0 with Spring Security 7.2.0, Spring AI 2.1.0, Spring Modulith 2.2.0, the AWS SDK 2.59, Angular 22.3, spartan 1.10.1, Playwright 1.65.1, the runner host's crates (agent-client-protocol 5.6.0, zip 9.8.2, hyper 1.13.0, landlock 0.4.8), the server's base image, and the release's actions setup-java 6.3.0 and create-github-app-token 3.4.0.

### Fixed

**Runs and runner hosts**

- A runner host logged in at a plain-http server on its own machine, as the Quick Start has it (`http://localhost:8080`), rejected every run: "the model access base URL must be an https URL". It now reaches that server's model relay over plain http on loopback, at exactly the address it logged in to; every other plain-http gateway stays refused.
- A control host whose sandbox nodes all stopped answering reported no slot while not draining, which the server refused (`BAD_MESSAGE`), so the host's card kept its earlier number. The host now reports one slot, takes no run, and reports that its VM driver can make no VM.

**Server**

- Two sign-ins of one user at the same moment could answer `500` to one of them. A local, OIDC or SAML sign-in now runs again on the user as committed, up to three times.

**Documentation**

- The Quick Start now sets up model access before it connects the runner host. Without it, every conversation was refused.

## [1.0.0-rc.2] - 2026-11-27

The second release candidate of 1.0.0. It contains the features listed under "Added" of 1.0.0 above, plus the fixes since 1.0.0-rc.1. Install 1.0.0, not this candidate.

### Changed

- A cancelled run whose agent leaked a credential now fails with `CREDENTIAL_LEAK` instead of `CANCELLED`.
- A run that a runner host rejected is offered to another free host before the one that rejected it.
- A bundle whose head has more than 1,000,000 files, more than 16 GiB in total, or a path longer than 4096 bytes is refused before checkout. Each git the reader runs is limited to 4 GiB of memory.
- On an orderly stop, the runner host waits up to 5 s for the server to answer its close.
- A run pod that finds no node for 60 s is a warning in `verify`, not a problem that stops the runner host from starting.
- The pod driver answers a `create` within 150 s.
- The node agent's hardening waits up to 60 s for udev before it turns module loading off.
- The VM image and the runner host's Ansible role accept Docker's apt key only when the downloaded file holds that one key.
- Upload limits: an authenticated upload over the file limit is read to its end and answered `413 ATTACHMENT_TOO_LARGE`, up to the new `TINFIRM_ATTACHMENT_MAX_DRAIN_SIZE` (64 MB).
- Multipart requests are accepted under `/api/**` only, and need the `X-XSRF-TOKEN` header.
- A request that finds no free database connection in time answers `503 SERVER_BUSY` with `Retry-After` when nothing of it was saved yet. When a change may already be saved, it answers `500` with "The request did not finish, but a change of it may already be saved. Look at the result before you send it again."

### Fixed

**Runs and runner hosts**

- A leaked credential in the agent's output after another stop (a cancel, a guard, a time or usage limit) was ignored, and the run's work was pushed. Nothing of such a run leaves the host now.
- A runner host that died hard after a run's agent finished lost the run. The host now keeps the run until its report reaches the server, and the next start pushes its work and reports it.
- On an orderly stop, a run's end could be lost when the connection broke after it was written or the server answered it with an error. The report now stays for the next start.
- A killed write of a run's record left a copy with the run's credentials in `runs/`. The next start removes it.
- An abort could delete the workspace of a newer execution of the same run, and the homes' cleanup could delete directories a collection was still using.
- A run over the sandbox bridge could fail with `GIT_ERROR` ("the sandbox's bridge is gone") when its agent ended just as the host stopped it.
- A runner host with a VM per run could refuse to start after a restart while its own VMs still held the driver's room.
- A VM whose create timed out at the host kept its node's room until the next cleanup. The host now finds and deletes it within 5 minutes.
- `drain` refused to signal a run that is PID 1, as in the chart's runner pod.
- The model proxy refused a `--model-proxy-local-gateway` on its own address with another port.
- The node driver tried a dead node twice per call, and a host did not learn that a node went down until its next health check.
- The runner host builds for macOS again.

**Sandbox bounds**

- A tunnel stream could be made to queue frames without limit. It now holds at most its window.
- The scan of outgoing commits for a credential held all of git's output in memory, and a failed read ended the scan as if it had finished. It now reads in 1 MiB pieces and fails on a read error.
- The shared bridge listener of a host from before the per-sandbox fronts was never closed. It closes after its last run.

**Server**

- U+0000 (NUL) in a search, a JSON string, a form field or a file name answered `500`. It now answers `400 VALIDATION_FAILED` everywhere, including overlong UTF-8 forms, bodies in other charsets, and MCP messages of any Content-Type.
- A query string or form body that was not valid UTF-8, had a malformed escape or more than 1000 parameters answered `500`. It now answers `400 VALIDATION_FAILED`; SCIM answers `invalidSyntax`.
- Under many concurrent requests, the server could stop answering for 30 s and then answer `500`: some requests held one database connection while they waited for a second.
- Work after a commit could be lost without a trace: releasing roles that SCIM no longer manages, releasing a Slack system's Socket Mode slot, and recording a runner host's disconnect.
- An answer that was complete when its session could not be saved was cut off. It is now kept whole, with a warning in the log.
- A run cancelled because its user was suspended or deactivated could still push their work. Its git access is now revoked before the cancel reaches the host, and the run, the binding's card and the inbox say why.
- The first prompt of a conversation repeated the conversation's title.

**Web app**

- A write that failed after its change was saved said "Try again in a moment", which could save the change twice. It now says that the change may already be saved.
- Pressing Enter in the Connect card right after typing a token could send nothing.

## [1.0.0-rc.1] - 2026-11-09

The first release candidate of 1.0.0, built from the same code as 1.0.0 to test the release itself: the gate, the signed images and chart, the runner host binaries, the Compose tarball and their signed `SHA256SUMS`. Install 1.0.0, not this candidate. Its fixes since are listed under 1.0.0-rc.2.

[1.0.0]: https://github.com/FLOWTIVO/tinfirm/releases/tag/v1.0.0
[1.0.0-rc.4]: https://github.com/FLOWTIVO/tinfirm/releases/tag/v1.0.0-rc.4
[1.0.0-rc.3]: https://github.com/FLOWTIVO/tinfirm/releases/tag/v1.0.0-rc.3
[1.0.0-rc.2]: https://github.com/FLOWTIVO/tinfirm/releases/tag/v1.0.0-rc.2
[1.0.0-rc.1]: https://github.com/FLOWTIVO/tinfirm/releases/tag/v1.0.0-rc.1
