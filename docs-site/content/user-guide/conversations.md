# Talk to an agent

A conversation is one agent at work for you, in a thread in Tinfirm. This page is for every member: how to start one, follow the agent while it works, steer it, give it files, answer what it asks, and stop, retry or end it. [Concepts](../concepts.md#conversations-and-runs) explains the words.

## Start a conversation

1. Choose the plus button over the **Conversations** list, **New** in the bar at the bottom on a phone, or **Talk to** on an agent's page.
2. The agent you talked to last is chosen. To pick another, choose it at the top: the list holds the agents you may use, your own and those shared with you or your groups, with the [Setup assistant](setup-assistant.md) first. Under the agent's name stands what it works with, such as *Uses your GitHub and Jira*.
3. Write your first message (below) and choose **Start**, or press ++ctrl+enter++ (++cmd+enter++ on a Mac).

The conversation opens as soon as it starts. If no agent is shared with you yet, the page says **No agent is shared with you yet** and offers **Make one with the assistant** or **Make one yourself**: see [Make and share an agent](agents.md).

### Before you start: who acts and who pays

Under your message, one line says who acts and who pays before anything goes, such as *Acts as you, from your budget. $11.80 left.* Choose it to see the whole of **Who acts and who pays**, and who can read the conversation. An agent holds no credentials: it acts as you.

| Part | What it says |
|---|---|
| **Acts as** | One line per system the agent uses, with the account a conversation would use there: *your own account*, *via Analysts, read-only* (an account lent to your group), *you choose among your groups' grants when it is first needed*, *connect when first needed*, *no account needed*, or what holds it up, such as *your account needs signing in again* or *waits until an admin signs the lent account in again* |
| **Pays** | Your budget and what is left of it, for example *Your budget: $38.20 of $50 left, resets 1 Nov*, or a subscription of yours on your own runner host, as your **My settings** for the agent choose |
| **Runs on** | *A company host*, *Your personal host only*, or *No runner host can run it now* with the reason |

The line under the agent's name changes when something is missing:

| Under the agent | Meaning |
|---|---|
| **Uses your …** | The first turn can run at once |
| **Needs your … account** | It uses a system on which you have no working account yet: [below](#connect-now-or-when-the-agent-first-needs-it) |
| **Its first turn waits** | You can start, and the first turn waits: until your budget resets, until the runner host of your subscription is online, until a runner host can take it, or until a paused agent is resumed. The page says which |
| **Can't start yet** | Nobody can pay for the conversation as your settings stand, and **Start** is off. The page says why: the company's model gateway is not set up, your model access is switched off, the subscription your settings pay with is gone, your settings name no model or one your budget may not use, or no runner host may ever run it. Most of these are fixed in [My settings](my-settings.md); the others need an Admin |

When a new version of the agent may do more than the one you accepted, a card lists what it adds and offers to accept it. Until you do, your conversations use the version you accepted. [Make and share an agent](agents.md) says more.

### Connect now, or when the agent first needs it

When the agent uses a system on which you have no account yet, or yours needs signing in again, a card over your message says so, such as **It uses Zendesk with your account**, with **Sign in with {system}** (where the system offers it) and **Paste a token**. It is optional: a conversation that needs the system asks you then, with a Connect card in the thread. [Connect your accounts](accounts.md) explains both ways.

### About an issue

Choose **Issue** under your message to say what the conversation is about: an issue or a change request on one of the company's Jira, Linear, GitHub, GitLab or Bitbucket systems. Paste its link, which fills in the key and the system, or type the key people know it by (`SHOP-241`, `acme/shop#57`) and pick its system. A **Title** is optional. **Remove** takes it off again. The agent gets it as a reference and reads the issue with its own tools; Tinfirm copies nothing. Conversations about the same subject are grouped (see [Conversations about an issue](#conversations-about-an-issue)). Naming an issue here writes nothing to it.

### Repositories

When the agent works with code, a button under your message names its repositories, or how many they are. They are the workspace of the conversation's turns. Choose it to see each one and its access: *It may push to its own branch* or *It may only read*. The default repositories of your **My settings** are ticked, else all of the agent's. Untick those the work does not need; at most 20 may stay ticked. With none ticked, the agent asks you if it needs one. A repository of a system your settings switch off is not offered.

## Write the first message

Your message is Markdown, up to 100,000 characters. Its first line that is not blank becomes the conversation's title, without a heading's `#`: the page shows the title as you type. You can rename the conversation later with **Rename** in its menu, up to 200 characters.

**Start** sends the message once. If the network fails, choose **Start** again: the conversation is still started only once.

While an Admin has stopped every agent, no conversation starts; messages you write in open conversations are kept, and their turns wait. See [Kill switches](../admin-guide/kill-switches.md).

The first message takes no files. Add them once the conversation is open ([below](#add-files)). An AI client, the Outlook add-in and the Gmail add-on can hand files to a new conversation from its start.

## Follow a running turn

Each time the agent works, it runs a **turn** on a runner host, in a sandbox of its own. The turn running now sits at the end of the thread:

- While it waits for a runner host, a line says why, with a link to what fixes it: **Your budget**, **Connect the account**, **Open the agent**, **Your runner hosts**.
- While it works, the line reads **Working**, then how long and its latest step, such as *Read src/app.ts*. What the agent says so far shows under it.
- **Show work** unfolds every step in place: tool calls, thoughts, the plan, git. **View run** opens the run's own page.

A finished turn stays in the thread as the agent speaking: its work in one line (*Worked for 6m 12s, 14 steps*), its answer, and what it made, each to open from there. Choose the line of work to see every step, and under them the turn's status: the outcome, which turn it was and why it ran, what it pushed (*Pushed 2 commits to* its branch, or *No changes*), the change requests it opened, its commit and its cost. A turn that did not simply complete shows its status at once. A long answer of an earlier turn is cut; **Show all of this answer** unfolds it. A cost marked `~` is Tinfirm's estimate, the tokens its relay counted at the gateway's prices, until the gateway's record settles, a few minutes after the turn; *subscription* means it cost nothing. The runtime's own figure is never shown as a cost. The reasons a turn runs: *first message*, *a new message*, *after a decision*, *after an account was connected*, *run again*.

| Outcome | Meaning |
|---|---|
| **Completed** | The agent finished its work |
| **Blocked** | The agent finished, but could not do what was asked; it says why |
| **Failed** | The turn failed; the line under the thread says why, with **Retry** |
| **Stopped at its time limit** | See [The time limit of a turn](#the-time-limit-of-a-turn) |
| **Lost: the runner stopped reporting** | The runner host stopped reporting the turn |
| **Cancelled**, **Cancelled before it started** | Someone cancelled it |

### The conversation's page

A conversation opens at what waits for you, or at the newest answer. Scroll up for what came before; the arrow at the lower right leads back to the end. The page follows the agent's answer while you are at the end, and stands still while you read elsewhere.

The header shows the title, the state and the agent. The state reads as in [the list](#the-conversations-list), with **Needs you** before what it asks, or **Cancelled**, **Agent paused** or **Ended**. When nothing waits and you write next, there is none.

The conversation's files and details stand beside the thread. On a phone they are the tabs **Files** and **Details**.

- **Files**: what the agent made and what you added ([below](#add-files)).
- **Details** starts with the agent, the conversation's key and branch, the subject, and the badge **AI client** when you started it from an AI client. Under it, choose a line to unfold it:
    - **Who acts and who pays**, as before you started;
    - **Who can read this** ([below](#who-can-read-your-conversation));
    - **Repositories and network**: each repository, read-only and why, and *added on request* for one an approval added; the network hosts the next turn may reach, and those granted in this conversation;
    - **Cost**: what the conversation cost so far, with its tokens;
    - **Turns**: each turn, its time and status, linking to its run.

A conversation that lives in a chat, such as a direct message to the Tinfirm bot, takes its messages there: in Tinfirm, a note says where to write, and its cards stay answerable. See [Talk to agents in Slack and Microsoft Teams](chats.md).

### The run page

**View run** opens a turn on its own page. Its header says how the turn stands, which turn it is, how long it took and what it cost.

- **What came of it** stands first once it ended: the agent's own words, the change requests it opened, and what it left for you or asks. A turn that failed says why, and whether anything was pushed.
- **Its steps** follow as they happen: **Preparing**, **Working** and **Pushing**, then what the agent said, read, ran and changed. Reads in a row are one line. Choose a step to see its output or the change it made. While it works, **Newest** leads back to the latest step after you scrolled away.
- **Details**, beside the steps or a tab of its own on a smaller screen, say who it worked for and from what it was paid, the runner host and the level of isolation it reports (**Isolation**), whether it resumed its earlier session, its branch, its cost (Tinfirm's estimate, marked `~`, until the gateway's figure settles), its tokens, and each repository with what git did.

While the turn is queued or running, **Cancel** stops it; a failed one offers **Try again**, or **Continue** after it stopped at its time limit. Once it ended, **Ask about this run** (**Ask why** after a failure) asks the [Setup assistant](setup-assistant.md#review-a-run) to review it and draft what to change.

**Where a turn ran.** When a turn runs elsewhere than the level of isolation the agent's turns go to, the conversation says so. It says once that the conversation stays on the weaker runner host that holds its session, while that host can take its turns. When a turn starts a new session of the runtime on another level, because the agent's level is chosen or the session's host could not take it, the conversation says so each time; the conversation and its workspace are kept.

## Write while a turn runs

You don't have to wait for a turn to end. A message you send while the agent works goes to the running turn: the agent takes it after its current step, before it calls the model again. The message box says so: *… is at work: it takes your message after its current step, or in the next turn.*

In the thread, your message first reads **Sending to {agent}…**, then **{agent} took it while working**, under that turn. Steering works with the Claude Code, Codex and pi runtimes, on a runner host recent enough to take it. When the runtime or the host cannot take it (OpenCode cannot), or the turn ends first, the message reads **Waits for the next turn**, and the next turn takes it.

A message that answers the agent's open questions always waits for the next turn.

## Add files

Choose the paper clip beside the message box, or **Add a file** under **Files**. Every later turn reads the conversation's files, read-only, under `/attachments`. Only the conversation's person adds and deletes files, and only while it is open.

| Limit | By default |
|---|---|
| One file | 25 MB |
| Files in a conversation | 50 |
| All files of a conversation | 250 MB |

The operator may set other limits. Two files of a conversation cannot have the same name.

Tinfirm scans every file for credentials before it stores it, and tells you what it found, never the value:

| The scan finds | What happens |
|---|---|
| The value of one of the company's secrets | The file is refused. Remove the secret from it, or ask an Admin to rotate the secret |
| Something that looks like a credential, such as an API key format | The file is refused. If you are an Owner or Admin, you may store it anyway: tick *I checked the file…*, then **Add it anyway** |
| Content it cannot scan completely | The file is refused |

**Preview** shows a file in place, **Download** saves it, and the bin deletes it after you confirm: later turns no longer see it. A document the agent saved as an output stays while its output does. A file the company's retention removed keeps its name, size and date, and says so.

## What a turn produces

**Made by the agent**, in **Files**, lists what the conversation produced, each linked to the turn that made it. What a turn made stands under its answer too.

- **Change requests.** After a turn that pushed to a repository, Tinfirm opens a pull request or merge request: at once, or after your approval, as the agent's tools say. Each shows its state at the code host: **Open**, **Draft**, **Merged**, **Closed**.
- **Documents.** Files the agent writes to its output folder, or saves with its `save_artifact` tool, become documents of the conversation. They are scanned like your files. Preview or download them.
- **Links.** A link the agent saves with `save_artifact`, such as a page it created in another system.

A personal conversation publishes nothing by itself: about an issue, it writes there only through the agent's tools, each under its approval rules.

## Questions and approvals

When the agent needs you, it stops and asks, in the thread and in your [inbox](inbox.md):

- A **question**, often with options. Pick one and **Send answer**, or choose **My own answer** and write it in the message box. You can also write a message with **This answers the open question** ticked. The agent goes on once no question is open.
- An **approval**: a tool call that asks first, a repository or a network host it wants, or a change request to open. **Approve** or **Deny**, with a note if you like.

While such a card is out of view, a line above the message box says what waits, and its button takes you to the card. [Your inbox](inbox.md) describes each kind and what your decision does.

## Accounts for the conversation's life

A conversation uses one account per system for its whole life. At the first use of a system, it takes your own account when it works; else an account lent to one of your groups, which it names (*GitHub: via Analysts, read-only*); with several, you choose. Tinfirm checks the account at every use and never switches to another by itself: connecting your own account later changes new conversations, not this one.

When an account is missing or broken, the agent's call waits and a **Connect** card appears in the thread:

| Card | What you do |
|---|---|
| **Connect {system} to continue** | **Sign in with {system}** or **Paste a token**; the call goes on |
| **Sign in to {system} again** | Your account stopped working: sign in again or paste a new token |
| **Act on {system} through:** | Pick the grant to act through, or **Connect my own instead** |
| **Your {system} account needs signing in again** | **Sign in again**, or use the grant of your group |
| **{system} waits for an admin** | Nothing: an Admin must fix the lent account, and was told |
| **{system} is switched off** | Personal MCP servers are switched off in the company |
| **{system} can no longer be used here** | The grant was withdrawn, you left its group, or the account now signs in as someone else. Start a new conversation |

[Connect your accounts](accounts.md) explains accounts and grants.

## Cancel, Retry and Continue

The menu beside the title holds **Cancel turn**, **Retry** and **End conversation**, as they apply.

- **Cancel turn** stops the turn that is queued or running, and cancels its open questions and approvals. The conversation stays open. Messages that waited for the turn stay unanswered, and the thread says so.
- **Retry** runs a failed or cancelled turn's request again, resuming the agent's session. It is also on the line under the thread and in your inbox. When a turn failed because of your settings (no model, a model no longer allowed), the line links to **My settings**; fix them first.
- When an agent no longer runs the conversation's runtime, the turn cannot run again: the line offers **Start a new conversation with {agent}**.

### Automatic retries

Some failures pass by themselves: the model's provider or gateway is overloaded or unavailable, or the runner host restarted. Turn on **Automatic retries** in your [My settings](my-settings.md) for the agent, and such a turn is retried up to three times in a row, 1, 2 and 4 minutes after each failure, paid as the turn was. Meanwhile the conversation shows **Waiting · Retrying soon**, and the thread says when it retries. Cancel the turn to stop the retries.

One failure is retried without the setting: when the runner host restarted before the agent started on the turn. Nothing was done and nothing was spent, so Tinfirm starts the turn again by itself, at most three times in a row and after the same waits, and the thread says so. This holds for a turn paid from a budget. For a turn on your own subscription Tinfirm cannot tell that the agent did nothing, so such a turn is retried only with the setting on.

### The time limit of a turn

A turn may run for a limited time: 60 minutes unless the operator or the agent sets another, from 5 minutes to 24 hours. At the limit, the runner host stops the turn and keeps its work. The conversation shows **Stopped · Time limit**, and **Continue** goes on from where it stopped. You can also write what to do next instead.

## End a conversation

Choose **End conversation** in the menu and confirm. An ended conversation takes nothing more: no message, no turn. A turn that runs finishes and its result is kept; open questions and approvals are cancelled. Its outputs and files stay, and you can read it. Ending cannot be undone.

A conversation also ends by itself when its agent is deleted, when you leave the company, or when a system it lives in goes; the list says why.

## The Conversations list

**Conversations** lists your conversations. What needs you comes first, under **Needs you**; then **Everything else**, newest activity first. Each row shows the agent, the subject, when something last happened and the title, then what it waits on and what was said last: the agent's open question, its newest answer, or your message. A small bolt marks a conversation that a trigger started. On a wide screen each row shows the settled cost too; the rest is in the conversation's **Details**.

When you go back from a conversation, the list is where you left it. On a wide screen it stays beside the open conversation.

| State | Meaning |
|---|---|
| **Question**, **Approval**, **Review** or **Account**, in orange | It needs you: answer, decide or connect |
| **Working** | The agent works now |
| **Waiting · …** | A turn waits to run, and why: *Queued*, *Budget spent*, *Account needed*, *Agent paused*, *Host offline*, *Host busy*, *No runner host*, *Nobody can pay*, *Retrying soon* |
| **Turn failed**, **Stopped · Time limit** | The last turn failed or stopped; open it to retry or continue. An earlier run of a trigger, whose next run has started, keeps saying so, and takes no retry |
| **Ended** | It takes nothing more; the row says why when neither you nor the next run of its trigger ended it |

The pills above the list show **All**, those that need you, **Working**, **Open**, **Ended** or **Waiting for a runner**. **Filter** narrows them by **Agent**, and by **Trigger** when triggers' conversations are among them. Each filter you picked shows above the list; choose it to take it away. The filters stay in the page's address, so you can bookmark a view.

The conversations of a trigger you wrote, or whose team you are in, are listed here too. On a trigger's page, the link *{n} open conversations* beside **Firings** opens this list filtered by that trigger. [Write a trigger](triggers.md) explains triggers' conversations.

## Conversations about an issue

Choose **Filter**, then **By issue**, to see every issue and change request your conversations are about, with how many there are and how many are open. **Show conversations** lists them. Conversations are independent: several can work on one issue at once, each with its own branch and workspace.

## A shadow conversation

A conversation that a trigger in shadow mode started is marked **Shadow** in the list, on its page, and on its rows in your inbox. It wrote nothing outside Tinfirm. Its page shows **Shadow mode: proposals**: on the left what the agent and its trigger would have written, in time order, each exactly as it would have been sent and with the account it would have run as; on the right what Tinfirm saw people do on the same issue or change request while the conversation was open. On a phone the two lists follow each other.

Whoever can read the conversation reads its proposals. The trigger's author and its team mark each one **Matches what we did** or **Does not match**. A proposal is part of the conversation: it is deleted when the conversation's content is, by the company's retention or an erasure. What people did lists a comment with its author, as the conversation shows it; a status change, a label or a close is listed without a name.

A question the agent asks in a shadow conversation was not posted on the issue, so answer it here: a comment on the issue does not answer it. [Shadow mode](triggers.md#shadow-mode-let-an-agent-work-without-acting) says how to turn it on and off.

## A test of an agent

A conversation marked **Test** repeats how an earlier one began, to try a change of the agent ([Try a change on test cases](agents.md#try-a-change-on-test-cases)). Its page says which test case it runs and on what, shows what started it, and lists what it would have written: nothing was. It runs one turn and takes only answers to the agent's questions. **Compare with the old result** opens the two side by side.

To make a test case of a conversation, choose **Save as a test case** in its menu. You see it when you may edit the agent.

## Who can read your conversation

Your conversations are yours. Other members, Admins included, do not see them. The company's Owners can read any conversation in full, for support and audit. Each read is recorded in the audit log, and you are shown it.

In your conversation's **Details**, the line **Who can read this** says *The Owner can; nobody has*, or how often it was read. Unfold it for the list: *The company's Owner can read this conversation in full. Each read is recorded in the audit log and listed here.* Then, for each Owner who read it, what they read and how often, such as *Olga Owner read the conversation, its transcripts and a file's content, 3 times*, with when they last and first read it. When the agent asked two people to approve a call, an Owner or Admin who opened that call is listed too, as having read *a call it asks two people to approve*: they see that call and nothing else of the conversation. *Nobody but you has read it* until someone does. Reading the list yourself is not a read.

An Owner who opens your conversation sees *{you}'s conversation. Only {you} writes, decides and connects accounts here. Your read is recorded.* An Owner may cancel, retry or end it, but never writes in it, answers or approves for you. On **Conversations**, an Owner can choose **Everyone's** under **Filter**. A banner says that each conversation opened is recorded, and the rows do not show what was said. [The audit log](../admin-guide/audit-log.md#when-an-owner-reads-a-personal-conversation) describes the Owner's side.

A conversation you start from an AI client, a chat direct message or an add-in is personal in the same way.
