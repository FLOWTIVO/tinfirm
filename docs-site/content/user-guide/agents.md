# Make and share an agent

An agent is a role you define once and others use: its instructions, the systems and tools it may call, the repositories it works in, and the skills it reads. This page is for every member who makes an agent, changes one, or wants to know what an agent they use may do and why.

An agent holds no credentials. When you talk to it, it acts with your accounts and is paid from your budget; when a trigger starts it, it acts with the accounts the trigger's author chose. The agent only sets the most it may ever do.

## The Agents page

**Agents**, in the sidebar's **Work** section, lists the agents you see. Switch between **I can use** (yours and those shared with you or your groups) and **All I see** (for Owners and Admins, every agent of the company).

Each row shows the agent's name, `@handle`, description, runtimes, version and owner, and these chips when they apply:

| Chip | Means |
|---|---|
| **Paused** | Its turns wait until someone resumes it ([below](#pause-resume-or-delete-an-agent)). |
| **New version to review** | Its current version may do more than the one you accepted, or changes the instructions or skills of an agent that can act ([below](#change-an-agent-versions-widening-and-narrowing)). |
| **1 skill update**, **2 skill updates** | Shown to its editors: the library has newer versions of skills it pins. |

**Talk to** starts a conversation with it, **My settings** opens your own narrowing of it ([My settings for an agent](my-settings.md)), and **Edit** opens the editor, for whoever may edit it. A Viewer reads the agents but does not talk to them, create or edit them.

## Make an agent

1. On **Agents**, choose **New agent**.
2. Fill in the sections. The editor shows one at a time: **Who it is**, **Instructions**, **Skills**, **What it may use** and **Whom you share it with**. Any tab opens any section; **Back** and **Next** step through them. Only a name and a runtime are required: the rest can wait for a later version.
3. Choose **Create agent**. It is saved as version 1, private to you until you share it.

Any member can make an agent, and owns the agents they make.

You need not start from an empty form:

- **Templates**, on **Agents**, has agents that ship with Tinfirm: one that triages issues, one that writes the code for an issue, one that reviews change requests, and more. Choose one and the form is filled in with it, on your company's own systems. Each asks before it writes. What your company does not have is left out, and the form names it with what is left to do, such as adding a repository.
- **Duplicate**, in an agent's menu, fills the form in with an agent you see, named *Copy of …*. The copy is yours, and private until you share it.
- **Import**, on **Agents**, reads an agent [from a file](#keep-an-agent-as-a-file).

With the first two, nothing is saved until you choose **Create agent**.

### Who it is

| Field | What it takes |
|---|---|
| **Name** | Up to 100 characters, unique in the company. |
| **Handle** | How people mention it, for example `@business-analyst` in a chat. 1 to 50 lower-case letters, digits and hyphens, not starting or ending with a hyphen. Empty: made from the name. Unique in the company. |
| **Description** (optional) | What it does, in a line or two: up to 1000 characters. People read it when they pick an agent. |
| **Runtimes** | The runtimes its instructions work on: **Claude Code**, **Codex**, **pi** and **OpenCode**. One is the **Default** (**Make default** changes it); each person may pick another of them in their settings. A new agent starts on the runtime that suits how your company pays for models, and says why: **Claude Code** when the company's gateway serves a Claude model, **Codex** when it serves OpenAI's models only, **pi** when it serves other providers' models; without a gateway, the runtime of your own subscription, else **Claude Code**. |
| **Time limit of a turn** | Minutes one turn may run before the runner host stops it, from 5 to 1440. Empty: the installation's default, which the field shows (usually 60). A stopped turn keeps its work: retry it and the agent goes on from where it stopped. |
| **Memory** | **People and triggers may turn its memory on**, on by default. Each person who turns memory on gets notes of their own; a trigger's notes wait for its team's review. Turning it off keeps the notes, unread and unwritten. See [Agent memory](memory.md). |
| **Notifications** | **It may notify the people it works for**, off by default. On, the agent can tell the person of its conversation, or its trigger's author or team, that something is done or needs them: in their inbox, and by email, push, Slack, Teams or Telegram as they chose. It reaches nobody else, so nobody has to accept the change. Tell the agent in its instructions when to do it. See [Get notified outside Tinfirm](notifications.md). |
| **Isolation** | Where its turns run. **Automatic**, the default, sends them to the strongest level of isolation your company's runner hosts report, and names that level. Your own runner host takes your turns too when it reports that level or a stronger one; a turn never waits for it. **Only hosts that report** a level keeps them on the company's hosts of that level, and on your own host when it reports it or a stronger one. The choice appears only where the company's hosts report more than one level, or one is chosen. A turn never moves to a weaker host by itself: it waits for a host of its level. Choosing a level warns first: open conversations whose session is on a host of another level start a new session of the runtime on their next turn, keeping the conversation and its workspace. |

### Instructions

The instructions are the first part of every prompt the agent gets, in Markdown, up to 100,000 characters. Say what the role is, how it works and what a good result looks like. When the agent can act (below), a change of them waits until each person who uses it accepts it; otherwise everyone gets the new instructions at their next turn, and each conversation says so.

A person can add instructions of their own after yours in [My settings](my-settings.md); a trigger adds its own instruction.

### Skills

Skills are know-how from the company's library, each pinned to a version. The agent reads one when a task fits. [Skills](skills.md#give-an-agent-a-skill) says how to add one and move its pin.

### What it may use

What the agent may call besides its own workspace. With nothing here, it works only in its workspace.

**Systems and tools.** Choose **Add a system** and pick one of the company's systems: **Issue trackers** (Jira Data Center, Jira Cloud, Linear), **Code hosts** (GitHub, GitLab, Bitbucket Cloud, Bitbucket Data Center, Git), **MCP servers**, and **Chat** (Slack, whose one tool reads a channel's messages). Your own MCP servers are not offered here: each person adds theirs in their own settings.

Adding a system lists every tool it serves and has switched on. Each tool row shows its effect and its mode:

- The effect is **Reads**, **Writes** or **Unconfirmed: counts as a write**. Tinfirm knows the effects of its own tools for Jira, Linear, GitHub, GitLab, Bitbucket and Slack; an MCP server's tools are confirmed by an admin, and until then each counts as a write.
- The mode is **Allowed** (the call runs without asking) or **Needs approval** (each call waits for an approval). Reads start as **Allowed**, writes and unconfirmed tools as **Needs approval**. Change any of them, or remove a tool.
- **It also serves:** lists the system's tools the agent does not list, to add back. A tool the agent does not list is not available to it at all.
- A tool its system no longer serves reads **No longer offered: its system does not serve it**. Remove it.

A tool you allowed while it read, and which now writes or is unconfirmed, needs approval again until you pick **Allowed** once more. So a change at an MCP server never lets a write run unasked.

### Two approvers

For a tool where one mistake is expensive, such as a payment, a production deploy, a message to every customer or a deletion, tick **Two approvers** beside **Needs approval**. Each call of that tool then runs only after two different people approved it, and neither of them is the person who started the conversation:

| Conversation | Who the two approvers are |
|---|---|
| A person's own conversation | Two of the company's Owners and Admins, never the person themselves |
| A trigger's conversation | Two members of the trigger's team; for a trigger without a team, two Owners or Admins |

- They approve in Tinfirm, in the [inbox](inbox.md#an-approval-that-needs-two-approvers): never with a button in Slack or Teams, and never through an AI client.
- An approver who may not read the conversation sees the call only: the tool, its system, the account it runs as and its arguments. Each read of it is recorded and shown to the person who started the conversation.
- One denial ends it. The first approval waits 3 days for the second, then it no longer counts.
- An approval covers that one call. The next call of the tool needs two approvals again.
- A company needs at least two Owners or Admins besides the person for a personal conversation's call to be approved. The editor warns when the company has fewer than three.
- Whoever may edit the agent can turn **Two approvers** off, and then approves their own next call alone. The audit log records the change.

Turning **Two approvers** on narrows the agent and applies to everyone at once. Turning it off widens the agent: everyone who uses it keeps two approvers until they accept the new version ([below](#change-an-agent-versions-widening-and-narrowing)). **Open a pull request** and **Open a merge request** take one approver.

On GitHub, GitLab and Bitbucket, **Open a pull request** and **Open a merge request** are not called by the agent. After a turn that pushed commits, Tinfirm opens the change request itself, under that tool's mode: at once when it is **Allowed**, after an approval when it **Needs approval**. Without the tool, the branch stays pushed and the conversation says why.

An agent lists at most 100 systems and 200 tools per system.

**Repositories.** A code host on the agent lists the repositories an admin added on the system's page. Tick the ones the agent works in, each **Read-only** (cloned, never pushed) or **Read and write** (it may push a branch and open a change request). At most 100. A code host with no tools serves the agent its repositories only.

**Network hosts.** What else its runs may reach, such as a package registry, with a reason of up to 500 characters. Write the host's name only, without `https://` or a path: `registry.npmjs.org`, `registry.npmjs.org:8443`, or `*.example.com`, where the wildcard stands for the first label only. IP addresses, and wildcards over shared domains such as `*.github.io`, are refused. Its systems need no entry. At most 100 hosts. When a run needs a host the agent does not list, it asks ([below](#the-tools-every-run-has)).

### Whom you share it with

Tick **Groups**, and find **People** by name or email: someone in none of the groups, or in no group at all, may use it on their own. Each person who uses the agent acts with their own accounts and pays with their own budget. Nobody else may use it until you share it.

- At most 50 groups and 100 people.
- Sharing makes no new version and widens nothing.
- A deleted group is taken from every agent shared with it, and a member who leaves from every agent shared with them.
- Taking an agent from someone pauses the triggers they wrote with it ([Write a trigger](triggers.md#when-a-trigger-pauses-or-waits-by-itself)).

## How a tool call is allowed

Every call an agent makes to a system's tool passes three layers. Each layer can only narrow what the one before allows.

| Layer | Who sets it | What it does |
|---|---|---|
| 1. The tool's effect | Tinfirm, or an admin for an MCP server | Every tool is a read or a write. A tool whose effect nobody confirmed counts as a write. |
| 2. The mode on the agent | Whoever edits the agent | **Allowed** or **Needs approval**. A tool the agent does not list cannot be called. |
| 3. Settings, account and lending | The person, or a trigger's author; the system; an admin | Settings switch a system or a tool off, or make a tool ask first, never the reverse. The account the conversation acts with can do only what the system lets it do. A credential lent read-only refuses every write tool. |

Besides these, a system an admin paused refuses every call.

A call of an **Allowed** tool can wait too: where the company [checks unusual calls](../admin-guide/findings.md#check-unusual-calls-before-they-run), an AI model reads the first ones of a tool that writes, and a suspicious one needs approval.

When a call needs approval, the agent is told that it waits and ends its turn. The approval goes to your **Inbox** and the conversation: in your own conversation you decide it; in a trigger's conversation, the trigger's team does, or its author when it has no team. **Approve** runs the call with the conversation's account, after the checks pass again; **Deny** runs nothing. [Your inbox](inbox.md) says more.

When a call is refused, the agent is told why, for example that a tool *is not one of {agent}'s tools* or *is switched off in {person}'s settings*, and says so in its summary when its work needed the tool.

## The tools every run has

Besides the systems' tools, Tinfirm gives every run a few tools of its own. They are not set per agent.

| Tool | What the agent does with it |
|---|---|
| `ask` | Asks a question, with up to 10 options to pick from. The conversation waits for the answer. |
| `request_access` | Asks for a repository of a code host the agent lists, with a reason. Whoever decides the conversation's approvals chooses **Allow for this conversation**, **Allow for {agent}, for good** (only someone who may edit the agent sees it) or **Deny**, and picks **Read only** or **Read and write**. Tools cannot be requested: they belong to the agent. |
| `request_network_access` | Asks for a network host, with the same three choices. Offered only on runner hosts that guard outbound traffic; elsewhere, add the host to the agent. |
| `save_artifact` | Saves a file or a link the conversation keeps, rather than committing a file only to share it. |
| `list_repositories` | Lists the repositories the run may ask for. |
| `finish` | Reports how the turn ended: the outcome, a summary, next steps and open questions. |
| `remember`, `forget`, `recall` | Keep and read memory notes, listed only while memory is on for the conversation ([Agent memory](memory.md)). |
| `notify` | Tells the person of the conversation, or the trigger's author or team, that something is done or needs them; listed only while the agent may notify ([Get notified outside Tinfirm](notifications.md)). |

## The agent's page

Open an agent from **Agents**. The page shows:

- Its version, with **(you use N)** when you have not accepted the latest, its runtimes, and its owner (or **owned by the company's admins** once its owner left).
- **When you use it**: who you act as on each of its systems (**Acts as**), who pays (**Pays**) and where its turns run (**Runs on**), for you.
- **What it may use**: **Systems and tools**, each tool with its effect and **Allowed** or **Needs your approval**; **Repositories** with their access; **Network hosts**.
- **Instructions**, and **Skills** at the versions it pins, each with a download of the version it reads.
- **Shared with**: the groups and people who may use it.
- **Access review**, for whoever may edit it: how much it used each thing it can reach ([below](#review-what-an-agent-can-reach)).

**Test cases**, beside **Edit**, opens what whoever edits it runs a change on before saving it ([below](#try-a-change-on-test-cases)).

The menu beside the buttons has **Duplicate**, **Export as a file** and, for whoever may edit it, **Import a change…** ([below](#keep-an-agent-as-a-file)).

If it is not shared with you, **You cannot use this agent** says whom to ask.

Two notices concern where its turns run. **Outside input runs in a container** appears when it has a trigger on a tracker, a chat channel or a webhook, so that people outside the company can start its runs, and those runs go to container hosts: an escape from a container reaches the runner host and its credentials. Choose a stronger level for it, or ask an admin for a runner host that reports vm-jail or machine. **No runner host of its level** appears when the level chosen for it is reported by no runner host any more: new conversations with it are refused until one does, or its editor chooses another level.

## Change an agent: versions, widening and narrowing

**Edit** on the agent's page opens the editor. **Save** sends only the sections you changed. Every change of what the agent is makes a new version.

A version **widens** the one before when it:

- adds a system, or adds a tool;
- raises a tool from **Needs approval** to **Allowed**, or allows a tool for writes that was allowed only while it read;
- turns **Two approvers** off on a tool;
- adds a repository, or raises one from read-only to read and write;
- adds a network host that no host before covers;
- changes the instructions, adds a skill or moves a skill's pin, when the agent **can act** after the change: it has a tool **Allowed** for writes, a repository with read and write access, or a network host.

Removing or lowering anything widens nothing, a removed skill included, and nor do changes to the name, handle, description, runtimes, time limit, memory switch or isolation. A change of the instructions or skills of an agent that cannot act reaches everyone at their next turn: each conversation then says *The agent's instructions changed on 2026-10-27 by Jane Doe.* (or its skills), and the change is in the audit log.

- **Narrowing reaches everyone at once**, from each conversation's next turn.
- **A widening reaches each person only once they accept it.** Until then, their turns use the current version without what it adds. Before you save, the editor names what widens: **This change widens {agent}**, and people who use it keep their version until they accept the change.
- People who use the agent see **{agent} has a new version to accept** on its page and in **My settings**, with what it adds and **Accept version N**: *What it no longer has applies already; only this waits.* A change of the instructions shows as the lines removed and added; a skill as the version it moves to and the one it was. Until they accept, their turns keep the instructions and skills of the version they accepted.
- You accept your own change, when you had accepted the version before it. Approving a repository or a host **for good** also makes a new version, which the person who approved it accepts the same way.
- A trigger's runs keep the version its author accepted for the trigger, until the author accepts the new one on the trigger's page ([Write a trigger](triggers.md#a-new-version-of-its-agent)).

## Try a change on test cases

A changed instruction shows what it does on the next real conversation, which may be a colleague's. Test cases show it before you save: how past conversations began, run again on your change, beside what the agent did then. Whoever may edit the agent uses them.

### Save a case

Open a conversation with the agent that shows something it should handle, and choose **Save as a test case** in its menu, once its first turn has ended. Give it a name you will recognise. The case is what started the conversation: your first message, or what a trigger's event asked.

The dialog says what this shows to others: **everyone who may edit the agent reads what started the conversation and what its first turn answered and wrote**. You can save your own conversations, and a trigger's conversations you see. Nobody can save yours for you, an Owner included.

**Write a test case** on the **Test cases** page makes one from a request you type. Do not type a password, a token or a key into it. An agent has at most 50 cases.

A case keeps no copy of the conversation. When the conversation's content goes, by the company's [retention](../admin-guide/retention.md) or an erasure, the case goes with it.

### Run them on your change

1. Choose **Edit** on the agent's page and make the change. Do not save it.
2. Choose **Try on test cases**. The line under the buttons says what the tests run on, such as *Runs on your unsaved change of the instructions, over version 4.*
3. Tick the cases, or **Pick all**, and choose **Run 3 cases**.

Each case is one turn. It uses your accounts, your settings' runtime and model, and your budget or subscription, so it costs what a conversation of yours would. Your own instructions, tool choices and memory for this agent are left out, because the test is of the agent. A change of the name, the runtimes, the time limit or the sharing is not part of a test.

**A test writes nothing outside Tinfirm.** A comment, a status, a push: each is listed as it would have been sent, as in [shadow mode](triggers.md#shadow-mode-let-an-agent-work-without-acting). It does read, live, so an issue that changed since then reads as it is now. Files sent with the first message are not part of a test.

To run the agent as it is saved, use the **Test cases** page.

### Compare and judge

**Compare** opens the two results side by side: what the agent answered, wrote and made **Before**, and in **This test**. Before is the conversation's first turn, or for a case you wrote your previous test of it. What an old turn wrote is known for a few days only; after that the page says so.

Tinfirm does not judge. You do: **Better**, **Same** or **Worse**. Everyone who edits the agent sees the mark, who ran the test and on which change. Only you see the result, because it holds what your accounts could read.

A test that asks you something **Waits for you**: **Answer it** opens its conversation. A test takes answers and no other message, ends with its turn, and is not in the **Conversations** list.

When you are satisfied, **Save**.

## Keep an agent as a file

An agent can be a file: to keep it in a git repository and review its changes there, or to take it to another company or installation.

### Export

Open the agent's menu and choose **Export as a file**. Whoever sees the agent can. You get one Markdown file, such as `triager.agent.md`: its settings at the top, its instructions below.

```markdown
---
tinfirm: agent/v1
name: Issue triager
handle: triager
description: Reads a new issue, finds duplicates and comments a short assessment.
runtimes: [CLAUDE_CODE]
turnTimeLimitMinutes: default
memoryAllowed: true
notificationsAllowed: false
isolation: AUTOMATIC
systems:
  - handle: jira
    kind: JIRA_CLOUD
    name: Jira
    tools:
      get: ALLOW
      search: ALLOW
      comment: ASK
repositories:
  - system: github
    name: acme/shop
    access: READ
hosts: []
skills:
  - name: how-we-triage
    version: 3
---

You triage issues. …
```

The file names things as your company does. It holds no password, token or account, and it does not say who owns the agent, whom it is shared with or which triggers start it. Its test cases stay behind too, because they come from people's conversations.

| Setting | What it takes |
|---|---|
| `tinfirm` | `agent/v1`, always |
| `name`, `handle`, `description` | As in **Who it is** |
| `runtimes` | One or more of `CLAUDE_CODE`, `CODEX`, `PI`, `OPENCODE` |
| `turnTimeLimitMinutes` | `default`, or 5 to 1440 |
| `memoryAllowed`, `notificationsAllowed` | `true` or `false` |
| `isolation` | Where its turns run: `AUTOMATIC`, which leaves it to Tinfirm, `CONTAINER`, `VM_JAIL` or `MACHINE` |
| `systems` | Each with its `handle`, `kind` and `name`, and `tools`: `ALLOW`, `ASK` (needs your approval) or `ASK_TWO` (two approvers) for each tool. A tool that is not there is one the agent does not have |
| `repositories` | Each with its `system`, `name` and `access`: `READ` or `WRITE` |
| `hosts` | Each `host`, with a `reason` if you like |
| `skills` | Each `name`, with its `version` |
| `nextSteps` | Sentences for whoever imports the file, such as *Add a trigger for new issues.* An export never writes them |

### Import

- **A new agent:** choose **Import** on **Agents**, then the file, or paste its text.
- **A change of an agent you may edit:** choose **Import a change…** in the agent's menu.

**An import changes nothing.** It makes a [draft](drafts.md), which opens at once. You see what the agent may do, or for a change what is different from the agent as it is now and what it widens. Then apply it, edit it first, or discard it. Read it as you would read a stranger's code: a file can ask for a tool that writes without asking, and its instructions tell the agent what to do.

Tinfirm looks for what the file names in your company. A system is found by its handle or its name. If neither is there and your company has only one of its kind, such as one Jira, that one is used. **What to know first**, at the top of the draft, says that, and it names everything that was left out: a system you do not have, a tool it does not offer, a repository, a skill. An MCP server or another git host is never guessed.

For a change:

- A setting that the file does not mention stays as it is, and so do the instructions when the file ends after its settings. A list that is there replaces the whole list.
- The agent keeps its name and handle.
- Everything is applied together or not at all.
- People who use the agent keep the version they accepted when the change widens it, as for [any other change](#change-an-agent-versions-widening-and-narrowing).

A file with a setting that Tinfirm does not know, or with something that looks like a password or token in it, is refused, and the message says where.

## Review what an agent can reach

An agent tends to collect access: a system added in case, a repository or a host approved for good. Everything it can reach is something a prompt-injected agent can use, so remove what it does not need. **Access review** on the agent's page shows whoever may edit the agent what it used.

Each system, tool, repository and network host is a row, the unused tools first:

| The row says | Means |
|---|---|
| **42 calls** | How often the agent called the tool in the last 90 days. **Last used** says when it last did, however long ago |
| **Not used in 90 days** | The tool was called before, not in the last 90 days. **Last used** says when: a yearly report's tool looks like this, and is still needed |
| **Never used** | No call of the tool on record |
| **3 pushes**, **No push in 90 days**, **Never pushed to** | A repository: the runs that pushed to it, and **Last push**. Tinfirm records pushes, not reads, so the row adds **Reads are not recorded**: a repository that is never pushed to may still be read every night |
| **Usage not recorded** | Nothing is known: a repository the agent can only read, or a network host, since Tinfirm does not see which hosts a sandbox reached |

A system has a row of its own, **Whole system**, with the calls of its tools together. Removing it removes its tools and its repositories. A system whose last tool you removed stays on the agent until you remove it too.

The numbers come from the audit log, which records every tool call and every push. A call counts even when the system refused it. Because only tool calls are recorded in full, only tools are counted in **2 of 5 tools unused**; judge a repository or a host by what you know of the agent's work.

**Remove** takes one row off the agent. It asks first and names the triggers that use the agent, so that you do not break one: those you see by name, the others as a number, which an Owner or Admin can look up. A removal is a narrowing: it reaches everyone and every trigger at their next turn, nobody has to accept it, and it makes a new version. Adding the item back later is a widening that each person accepts again. To lower a tool to **Needs approval** or a repository to read-only instead, use **Edit**.

**A review is due every 90 days**, unless your admins chose another interval, counted from the last review, or from when the agent first got something to reach. The agent's owner then gets *Review what {agent} can reach* in their [inbox](inbox.md#notices), and the panel says **A review is due since …**. Look at the rows, remove what the agent does not need, and choose **Mark as reviewed**: it records who reviewed which version and when, in the audit log too, and the next review is due an interval later. If the agent changed while you were looking, for example because someone approved a new host for good, Tinfirm does not record the review: it shows the rows as they are now, and you mark those. An agent whose owner cannot act (they left, are suspended, or became a Viewer) goes to the Owners and Admins. An agent that reaches nothing needs no review.

## Pause, resume or delete an agent

Whoever may edit an agent can pause it, for example when it misbehaves. **Pause** on its page asks **Pause {agent}?**; tick **Also stop the turns running now** to cancel its running turns too, then choose **Pause agent**.

- A paused agent's conversations start no turn and run no approved call. Its queued turns wait. People see **{agent} is paused; its turns wait.**
- Approving its approvals is refused while it is paused; answers and denials are taken.
- Its triggers fire nothing. Nothing that happened meanwhile is caught up after the resume.
- Owners and Admins see it on **Kill switches**. **Resume** on the agent's page undoes it. Pausing and resuming make no version.

**Delete** ends its conversations (their history stays), deletes everyone's settings of it and its triggers, and frees its name and handle. It is refused while one of its turns is queued or running: wait for it, or cancel it. You can't undo a delete.

## Who sees and edits an agent

| Who | Sees it | Uses it | Edits, shares, pauses, deletes it |
|---|---|---|---|
| Its owner | Yes | Yes | Yes |
| A member it is shared with, directly or through a group | Yes | Yes | No |
| The company's Owners and Admins | Yes | Only as its owner or through a share | Yes |
| Anyone else | No | No | No |

When an owner leaves the company, their agents pass to the company's admins, and the people they are shared with go on using them. Admins can give such an agent a new owner when they handle the departure ([Members and groups](../admin-guide/members.md)). A Viewer may see an agent shared with their group, but never uses it.

## When something goes wrong

| What you see | Why | What to do |
|---|---|---|
| The agent says a tool *is not one of {agent}'s tools* | The agent does not list it, or you have not accepted the version that adds it | Ask whoever edits the agent to add it, or accept the new version on its page |
| A tool that ran unasked now asks each time | It now writes, or its effect is unconfirmed | Whoever edits the agent picks **Allowed** again, if it should run unasked |
| A write is refused though the agent allows it | The conversation acts through a credential lent read-only | Connect your own account on **Accounts**, or ask an admin for read and write access |
| The agent never asks for a network host | Its runner host does not guard outbound traffic, so the request tool is missing | Add the host under **Network hosts** |
| **Allow for {agent}, for good** is missing | You may not edit the agent | Allow it for this conversation, or ask its owner |
