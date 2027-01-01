# Your inbox: questions, approvals and accounts to connect

When an agent needs a person, it does not guess: it asks, and the request lands in the inbox of whoever must answer. This page is for every member: what your **Inbox** holds, how to answer and decide each kind of item, and what your decision does. [Concepts](../concepts.md#inbox-and-decisions) introduces decisions.

## How the inbox is arranged

Tinfirm opens on your **Inbox**. It is one list in three groups, and a fourth while a call you approved waits for its second approver:

| Group | What it holds |
|---|---|
| **Needs you** | Questions, approvals and reviews you decide, accounts to connect, and [drafts to review](drafts.md). Longest waiting first |
| **Stopped** | Your turns that failed, stopped at their time limit, or wait to run. Nothing here needs a decision |
| **You approved** | Only while there is one: calls that need [two approvers](#an-approval-that-needs-two-approvers), which you approved and which wait for the second. Nothing here needs you; you can take an approval back |
| **Notices** | For your information: what [agents tell you](notifications.md), budgets, triggers, chat links and, for Owners and Admins, the company's notices |

The bar above the list, **All**, **Needs you**, **Stopped** and **Notices**, and **You approved** while there is one, shows all groups or one alone, with their counts. **Inbox** in the menu shows how many questions, approvals and accounts wait for you; the drafts of one AI client, or of one conversation, count as one. The inbox reads itself again every 15 seconds while it is open. It lists at most 100 items of each kind, longest waiting first; the rest follow as you handle them.

![The inbox on a computer: at the left the list, with an approval, a question and drafts under Needs you, then the turns that stopped and the notices; beside it the open approval, with what the agent would write and the buttons Later, Deny and Approve](../assets/images/user-guide/inbox.png){ width="960" }

Each row says who asks, in which conversation, what it is about and how long it has waited. **Choose a row to open it**: on a wide screen beside the list, on a phone over it. There you answer, decide or connect, and nothing is decided from the list itself. What needs a page of its own, such as drafts or a stopped turn, opens that page.

What you decide in the inbox is the same as deciding it in the conversation, where the same card shows; the conversation's key on an open item goes there. Once you act on an item, its row folds into a line of what you did, such as **Answered** or **Approved**, and what happens next. On a wide screen the next item then opens by itself, and **Later** leaves one for now and opens the next.

Two buttons stand at the top of the list: **All drafts** opens your [drafts](drafts.md), and **Where agents may reach you** opens your [notifications](notifications.md).

## Answer a question

A question shows what the agent asks, often with options. Open it and pick an option, or write your own answer, then **Send answer**. You can also add a word to the option you picked.

Your answer is posted in the conversation as your message, and the agent goes on once no question of it is open. The next turn gets every answer. You can also answer from the conversation's message box, with **This answers the open question** ticked.

In a trigger's conversation, the trigger's author and team answer in Tinfirm. Where the trigger lives on an issue or in a chat thread, anyone who can write there may answer too, and an answer you write in the conversation's message box in Tinfirm is posted there as well.

## Decide an approval

An approval asks permission for one action. Open it to read what it would do, then **Approve** or **Deny**. **Add a note for {agent}** sends the agent a word with your decision.

![An approval, open on a phone: Code reviewer wants to comment on a pull request. It shows the tool, the system with the account it uses, why, the comment it would write, and Deny and Approve](../assets/images/user-guide/approval-card.png){ width="390" }

| The agent wants | The card shows | What your decision does |
|---|---|---|
| To call a tool that asks first, such as *comment on SHOP-241* | The **Tool**, the **System** and the account it uses there, **What it would write** when it writes a text, and every argument behind **Show the whole call** or **Show the arguments** | Approved, the call runs now with that account and the agent gets its result. Denied, the agent is told and goes on without it |
| A **repository** it was not given | The repository, and **Access**: **Read only** or **Read and write** | It joins this conversation's workspace from the next turn, with the access you chose. Denied, the agent is told |
| To reach a **network host** | The host and the agent's reason | Its next turns may reach the host. A conversation holds at most 100 granted hosts |
| To open a **change request** on a repository | The repository | Approved, Tinfirm opens the change request. Denied, the agent is told and goes on |

When the agent gave a reason, the card shows it under **Why**, in the agent's own words.

A call can wait although its tool is **Allowed**. The card then says *Tinfirm held this call*, and why. Your company [checks tool calls](../admin-guide/findings.md#check-tool-calls) before they run (Pro and Enterprise): this one did not seem to fit what the agent was asked, or it carries a secret or what looks like a key or token. The check can be wrong. Look at what it would write and at the whole call: approve the call if you want it, and deny it if you did not ask for it. The agent is not told that its call was suspected.

### For this conversation, or for the agent for good

A repository or a network host can be allowed in two ways:

- **Allow for this conversation**: only this conversation's next turns have it.
- **Allow for {agent}, for good**: it is added to the agent itself, and every conversation with the agent has it. Only someone who may edit the agent sees this button: its owner, and the company's Owners and Admins.

## Review a trigger's result

A trigger can ask for a review before its result is written back to an issue. The card says *{agent}'s result waits for a review before anything is written*, and shows the agent's result and exactly what would be written to the issue: the comment, then each action in words.

![A review, open on a phone: the agent's result, then what will be written to the issue, a comment and a link, with Send back and Approve and write it](../assets/images/user-guide/review-card.png){ width="390" }

- **Approve and write it**: exactly what is shown is written to the issue.
- To send it back, write what should change in the note, then **Send back** (in the conversation, **Return with the note**). The agent gets your note and works on it again. A note is required.

Nothing reaches the issue before someone approves it.

## Who decides

| Conversation | Who decides its approvals and reviews |
|---|---|
| Your own conversation | You |
| A trigger's conversation | The trigger's team, or its author when it has no team |

A team's approval reads *For the team {group}: whoever decides first decides for everyone.* When someone decided first, or the request was cancelled, the card says so and shows the outcome. A team's approvals are decided in the web app only, never through an AI client.

### An approval that needs two approvers

A tool set to **Two approvers** on its [agent](agents.md#two-approvers) asks two people for each call. Its card reads *Needs two approvers, neither of them the person who started the conversation*, and says how many approved so far.

- **Who approves.** For a person's own conversation, two of the company's Owners and Admins, never the person. For a trigger's conversation, two members of its team, or two Owners or Admins when the trigger has no team.
- **What you see.** When you may not read the conversation, the row says only which tool of which system waits, and the conversation's key. **Show the call** opens the call and nothing else: what it does, the **System**, the account it uses there and the arguments. Read the arguments: they are what runs. Each time you open it, the read is recorded, and the person who started the conversation sees that you read it. **Approve** and **Deny** are there once you have.
- **Approve** records your approval. The call runs once a second person approved it too. You cannot approve twice, from another browser or device either. An approval takes no note.
- **Deny** ends it at once, with a note for the agent if you write one.
- **After you approved**, the call no longer needs you and leaves **Needs you**. While it waits for the second approver, the inbox keeps it in a group of its own, **You approved**, which is there only while you have such a call. Its row reads *1 of 2* and when you approved; it opens with the call (**Show the call**, a recorded read, when you may not read the conversation). Its card, there and in the conversation when you can read it, says when you approved. **Take back my approval…** is there if you change your mind: it shows what it does and takes a note for the agent if you write one, and **Take it back and deny the call** denies the call for everyone. The call does not run, nobody else can approve it, and it does not go back to waiting for two approvers; the agent has to ask again. **Keep my approval** changes nothing. You can take your approval back only while it counts: not after the 3 days, and not once you may no longer approve.
- When the call's conversation is a trigger's and the trigger goes into [shadow mode](triggers.md#shadow-mode-let-an-agent-work-without-acting), a call you approved cannot run any more. It is cancelled and kept as a proposal, it leaves **You approved**, and its card says so: there is nothing left to take back, and no second approver is waited for.
- As an Owner you get such a call as an Admin does, without the conversation: the inbox never opens another person's conversation to you. To read it, open it from **Conversations**, where your read is recorded and shown to its person.
- The first approval waits 3 days for the second. After that it no longer counts, and you may approve again.
- An approval counts only while the person who gave it may still approve: when they are suspended, leave the company, lose the Owner or Admin role, or leave the trigger's team, their approval no longer counts.
- It is decided here in Tinfirm only: not with a button in Slack or Teams, and not through an AI client.

The person who started the conversation sees *Waiting for two approvers among the company's Owners and Admins*, and who approved so far.

An approval you may not decide reads *Waiting for {who}*. Questions and approvals never go to a Viewer: when the only people who could answer are Viewers, the request goes to the company's Owners and Admins.

Approvals wait while an Admin has stopped the company's runs, or while the agent is paused; answering a question is never refused.

## Connect an account

When a conversation of yours needs an account on a system, the inbox asks for it. Open the row; it is one of:

| Row | What to do |
|---|---|
| **Connect {system}** | The agent asked to use the system and you have no account there. **Sign in with {system}**, where the system offers it, or **Paste a token** |
| **Sign in to {system}** | Your account there no longer works: sign in again or paste a new token. When a group of yours lends a credential on it, you can choose that instead |
| **Pick a grant** | Several of your groups lend you a credential on the system. Pick the one this conversation acts through |

Once connected, the agent's call goes on in the conversation, and the row reads **Connected**. A sign-in takes you to the system and back to the inbox. [Connect your accounts](accounts.md) explains tokens, sign-ins and grants.

## Turns that stopped

| Row | What it means | What you can do |
|---|---|---|
| *Usage limit reached*, *Provider overloaded* or another cause, in red | A turn failed | **Retry** runs it again |
| *Stopped at its time limit* | A turn stopped at its time limit; its work is kept | **Continue** goes on from where it stopped |
| **Waiting** | A turn waits to run, and why | Follow the link, or wait |

The usual reasons a turn waits:

| Reason | It goes on when |
|---|---|
| *Your budget is spent.* | Your budget resets, or an Admin raises it. The row says when it resets. See [Your budget and spend](spend.md) |
| *An account of its workspace waits to be connected.* | You connect it |
| *Its agent is paused; its turns wait until it is resumed.* | The agent's owner or an Admin resumes it |
| *An admin stopped the company's runs; it goes on when they are resumed.* | An Admin lifts the stop |
| *The runner host of its subscription is offline.* | Your runner host is online again |
| *Every slot of the runner host is in use.*, *Its runner host is restarting.* | A slot frees up |
| *No runner host can run it.* | An Admin connects a runner host that can |
| *Its turn failed for a reason that may pass; it is retried by itself soon.* | The automatic retry runs |

## Notices

Notices inform. Open one to read all of it and for what you can do about it. The ones every member may get:

| Notice | Says |
|---|---|
| **Budget** | *80 % of your budget used*, with what is spent, when it resets and how many turns wait. Admins set the thresholds, 80 % and 100 % at first. **Your budget** opens it |
| **Trigger** | A trigger you wrote, or whose team you are in, is paused or waits, could not write a result back, skipped firings, was changed by an admin, has a new version of its agent to accept (**Accept version N**), has **Memory notes to review** (**Review notes**), or worked with other agents as often as it may and waits for a person (**Open its firings**). **Open trigger** goes to it |
| **Access review** | *Review what {agent} can reach*: an agent you own is due for its review, every 90 days unless your admins chose otherwise. **Review** opens the agent's page, where you see what it used, remove what it does not need and choose **Mark as reviewed**. It has no **Dismiss**: it leaves once the agent is marked. See [Review what an agent can reach](agents.md#review-what-an-agent-can-reach) |
| **Tools changed** | *{server} changed its tool {tool}*: an MCP server of your own changed a tool you had confirmed. It counts as a write until you confirm it again; **Review** opens it. It has no **Dismiss**: it leaves once each such tool is confirmed or off |
| A chat system's name, such as **Slack** | *A Slack account was linked to you*, and *Your account was linked to Slack user … Not you? Unlink it.* If you did not link it yourself, **Unlink** it at once. See [Talk to agents in Slack and Microsoft Teams](chats.md) |

Owners and Admins get more items: see [If you are an Owner or Admin](#if-you-are-an-owner-or-admin).

### Dismiss a notice

A notice that only informs you has a cross at the end of its row, and **Dismiss** when it is open. It leaves your inbox at once, with **Undo** in its place, and stays away until what it says changes, such as a budget crossing its next threshold. Dismissing is for you alone: nobody else's inbox changes. A notice that asks you to act has no **Dismiss**: it leaves once that is done.

## If you are an Owner or Admin

Owners and Admins also get items about the company itself. Those that keep conversations waiting, a failed check of the audit log and serious security findings are in **Needs you**; the others are notices.

| Item | What to do |
|---|---|
| *The credential {name} of {system} needs signing in again* | **Sign in again** there, or open the system |
| *The credential {name} of {system} needs a new token* | **Store a new token** opens the credential on the system's page |
| *The credential {name} of {system} is disabled* | **Enable it** there, and the conversations waiting on it go on |
| *A credential of {system} needs signing in again* | Sign it in again, or store a new token, on the system's page |
| *The bot of {system} no longer works* | Replace its token under **Bot** on the system's page (**Open its bot**) |
| *{service account} is suspended* | The credentials it borrows act for nothing through it until you resume it (**Open {service account}**) |
| *{system} stopped sending events* | Slack disabled the app's event subscriptions; re-enable them at Slack |
| *The daily check of the audit log failed* | Look into it; an Owner acknowledges the failure (**Open the audit log**) |
| *100 % of {name}'s budget used*, *The company's spend crossed its alert amount*, *Spend is counted by Tinfirm, not read from the gateway* | See **Models and spend** |
| *{server} changed 2 of its tools* (marked **Tools changed**) | An MCP server changed tools somebody had confirmed, so they count as writes: agents ask before they call them, and a read-only credential never does. **Review** opens them; read what each does now and confirm it again ([Confirm what each tool does](../admin-guide/mcp-servers.md#confirm-what-each-tool-does)) |
| *A serious security finding waits for you* (marked **Security**; Pro and Enterprise) | The review of runs found a run that wrote, without an approval, to a system where its agent had not written for 90 days. **Review** opens the finding; look at what the run did and set its status. It leaves once each serious finding has one ([Findings](../admin-guide/findings.md)) |
| *{name} left the company* | The list of what they left is not closed: hand over their triggers and agents, and check their accounts, under **People**, **Left** |
| *Review what {agent} can reach* | The agent's owner cannot review it: they left, are suspended, or are a Viewer. Review it yourself, or give it an owner. **Settings** lists every agent whose review is overdue ([Access reviews](../admin-guide/settings.md#access-reviews)) |
| *{name} joined as a Viewer: every seat was taken* | Free a seat or add seats, then change their role under **Members** |
| *The licence ends on …* (marked **Licence**) | Ask for the renewal's key; an instance admin enters it |
| *{n} open conversations older than the retention period* (Owners) | End the conversations nobody needs: retention removes texts only once a conversation has ended |

Items about credentials and chat bots name how many conversations they keep waiting, never which. [Register systems and lend their credentials](../admin-guide/systems.md) and [Set up Slack and Microsoft Teams](../admin-guide/chat-systems.md) explain how to fix them; the rest of the [Admin guide](../admin-guide/index.md) covers the others.

## From your AI client

An AI client connected to Tinfirm can read your inbox (`get_inbox`) and, at the **Read, write and decide** level, answer your questions and decide your own approvals (`decide`). A team's approvals and a trigger's memory notes are decided in the web app only. [Work with Tinfirm from your AI client](ai-clients.md) explains the levels.

## If you are a Viewer

A Viewer's inbox says *You are a Viewer in this company*: Viewers see what waits, but never answer questions or decide approvals, and no request is sent to them. An Owner or Admin can make you a Member. [Roles](../admin-guide/roles.md#viewers) says what a Viewer may do.
