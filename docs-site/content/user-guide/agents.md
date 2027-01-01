# Make and share an agent

An agent is a role you define once and others use: its instructions, the systems and tools it may call, the repositories it works in, and the skills it reads. This page is for every member who makes an agent, changes one, or wants to know what an agent they use may do and why.

An agent holds no credentials. When you talk to it, it acts with your accounts and is paid from your budget; when a trigger starts it, it acts with the accounts the trigger's author chose. The agent only sets the most it may ever do.

## The Agents page

**Agents** in the menu lists the agents you see. Switch between **I can use** (yours and those shared with you or your groups) and **All I see** (for Owners and Admins, every agent of the company). **Find an agent** looks in their names, handles and descriptions.

Agents that wait for you come first, under **Needs you**: those with a **New version to accept**, because their current version may do more than the one you accepted, or changes the instructions or skills of an agent that can act ([below](#change-an-agent-versions-widening-and-narrowing)). The others follow under **Everything else**.

Each row shows the agent's name and what it does, and on a wide screen its runtimes and owner. A row also says when its agent is special:

| The row says | Means |
|---|---|
| **Paused** | Its turns wait until someone resumes it ([below](#pause-resume-or-delete-an-agent)). |
| *Not shared with you* | You see it, and may not talk to it. |
| *1 skill update*, *2 skill updates* | Shown to its editors: the library has newer versions of skills it has. |

**Talk to** on a row starts a conversation with the agent. Choose the row to open the agent: on a computer it opens beside the list. A Viewer reads the agents but does not talk to them, create or edit them.

## Make an agent

On **Agents**, choose **New agent**, and then how to start:

| Start | What happens |
|---|---|
| **Describe it** | The [Setup assistant](setup-assistant.md) drafts the agent from what you tell it. You check the draft and apply it. |
| **Start from a template** | Agents that ship with Tinfirm: one that triages issues, one that writes the code for an issue, one that reviews change requests, and more. The form is filled in with the one you choose, on your company's own systems. Each asks before it writes. What your company does not have is left out, and the form names it with what is left to do, such as adding a repository. |
| **Import a file** | Reads an agent [from a file](#keep-an-agent-as-a-file). |
| **Start empty** | The form, with nothing filled in. |

**Duplicate**, in the menu under the three dots of an agent's page, fills the form in with an agent you see, named *Copy of …*. The copy is yours, and private until you share it.

The form has six sections: **Name and description**, **Instructions**, **Skills**, **What it may use**, **Whom you share it with** and **How it runs**. The list of them says what each holds now. Open any of them, in any order: on a phone a section is a screen of its own, and on a computer it opens beside the list. Only a name and a runtime are required: the rest can wait for a later version.

Choose **Create agent**. Nothing is saved before that. It is version 1, private to you until you share it. Any member can make an agent, and owns the agents they make.

### Name and description

| Field | What it takes |
|---|---|
| **Name** | Up to 100 characters, unique in the company. |
| **Handle** | How people mention it, for example `@business-analyst` in a chat. 1 to 50 lower-case letters, digits and hyphens, not starting or ending with a hyphen. Empty: made from the name. Unique in the company. |
| **Description** (optional) | What it does, in a line or two: up to 1000 characters. People read it when they pick an agent. |

### Instructions

The instructions are the first part of every prompt the agent gets, in Markdown, up to 100,000 characters. Say what the role is, how it works and what a good result looks like. When the agent can act (below), a change of them waits until each person who uses it accepts it; otherwise everyone gets the new instructions at their next turn, and each conversation says so.

A person can add instructions of their own after yours in [My settings](my-settings.md); a trigger adds its own instruction.

### Skills

Skills are know-how from the company's library, each at one version. The agent reads one when a task fits. [Skills](skills.md#give-an-agent-a-skill) says how to add one and move it to another version.

### What it may use

What the agent may call besides its own workspace. With nothing here, it works only in its workspace.

**Systems.** Choose **Add a system** and pick one of the company's systems, by its name or its kind: issue trackers (Jira Data Center, Jira Cloud, Linear), code hosts (GitHub, GitLab, Bitbucket Cloud, Bitbucket Data Center, Git), MCP servers, and chat (Slack, whose one tool reads a channel's messages). Your own MCP servers are not offered here: each person adds theirs in their own settings.

Adding a system lists every tool it serves and has switched on. Open the system to see them. Each tool shows its effect and its mode:

- The effect is **Reads**, **Writes** or **Unconfirmed: counts as a write**. Tinfirm knows the effects of its own tools for Jira, Linear, GitHub, GitLab, Bitbucket and Slack; an MCP server's tools are confirmed by an admin, and until then each counts as a write.
- The mode is **Allowed** (the call runs without asking), **Asks first** (each call waits for an approval) or **Two approvers** ([below](#two-approvers)). Reads start as **Allowed**, writes and unconfirmed tools as **Asks first**. Choose the mode to change it, or to **Remove** the tool.
- **It also offers** lists the system's tools the agent does not have, to add back. A tool the agent does not have is not available to it at all.
- A tool its system no longer serves reads **No longer offered: its system does not serve it**. Remove it.

A tool you allowed while it read, and which now writes or is unconfirmed, asks again until you pick **Allowed** once more. So a change at an MCP server never lets a write run unasked.

On GitHub, GitLab and Bitbucket, **Open a pull request** and **Open a merge request** are not called by the agent. After a turn that pushed commits, Tinfirm opens the change request itself, under that tool's mode: at once when it is **Allowed**, after an approval when it **Asks first**. Without the tool, the branch stays pushed and the conversation says why.

An agent has at most 100 systems and 200 tools per system.

**Repositories.** A code host on the agent lists the repositories an admin added on the system's page, under **Repositories it works in**. Tick the ones the agent works in, each **Read-only** (cloned, never pushed) or **Read and write** (it may push a branch and open a change request). At most 100. A code host with no tools serves the agent its repositories only.

**Network hosts.** What else its runs may reach, such as a package registry, with a reason of up to 500 characters: choose **Add a host**. Write the host's name only, without `https://` or a path: `registry.npmjs.org`, `registry.npmjs.org:8443`, or `*.example.com`, where the wildcard stands for the first label only. IP addresses, and wildcards over shared domains such as `*.github.io`, are refused. Its systems need no entry. At most 100 hosts. When a run needs a host the agent does not list, it asks ([below](#the-tools-every-run-has)).

### Two approvers

For a tool where one mistake is expensive, such as a payment, a production deploy, a message to every customer or a deletion, choose **Two approvers**. Each call of that tool then runs only after two different people approved it, and neither of them is the person who started the conversation:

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

### Whom you share it with

Tick groups, and find people by name or email: you can share it with a person who is in none of the groups, or in no group at all. Each person who uses the agent acts with their own accounts and pays with their own budget. Nobody else may use it until you share it.

- At most 50 groups and 100 people.
- Sharing makes no new version and widens nothing.
- A deleted group is taken from every agent shared with it, and a member who leaves from every agent shared with them.
- Taking an agent from someone pauses the triggers they wrote with it ([Write a trigger](triggers.md#when-a-trigger-pauses-or-waits-by-itself)).

### How it runs

| Field | What it takes |
|---|---|
| **Runtimes its instructions work on** | **Claude Code**, **Codex**, **pi** and **OpenCode**. One is the **Default** (**Make default** changes it); each person may pick another of them in their settings. A new agent starts on the runtime that suits how your company pays for models, and says why: **Claude Code** when the company's gateway serves a Claude model, **Codex** when it serves OpenAI's models only, **pi** when it serves other providers' models; without a gateway, the runtime of your own subscription, else **Claude Code**. |
| **Time limit of a turn, in minutes** | How long one turn may run before the runner host stops it, from 5 to 1440. Empty: the installation's default, which the field shows (usually 60). A stopped turn keeps its work: retry it and the agent goes on from where it stopped. |
| **Isolation** | Where its turns run. **Automatic**, the default, sends them to the strongest level of isolation your company's runner hosts report, and names that level. Your own runner host takes your turns too when it reports that level or a stronger one; a turn never waits for it. **Only hosts that report** a level keeps them on the company's hosts of that level, and on your own host when it reports it or a stronger one. The choice appears only where the company's hosts report more than one level, or one is chosen. A turn never moves to a weaker host by itself: it waits for a host of its level. Choosing a level warns first: open conversations whose session is on a host of another level start a new session of the runtime on their next turn, keeping the conversation and its workspace. |
| **Memory** | *People and triggers may turn it on*, on by default. Each person who turns memory on gets notes of their own; a trigger's notes wait for its team's review. Turning it off keeps the notes, unread and unwritten. See [Agent memory](memory.md). |
| **Notifications** | *It may notify the person of the conversation, or a trigger's author or team, and nobody else*, off by default. On, the agent can say that something is done or needs them: in their inbox, and by email, push, Slack, Teams or Telegram as they chose. Nobody has to accept the change. Tell the agent in its instructions when to do it. See [Get notified outside Tinfirm](notifications.md). |

## How a tool call is allowed

Every call an agent makes to a system's tool passes three layers. Each layer can only narrow what the one before allows.

| Layer | Who sets it | What it does |
|---|---|---|
| 1. The tool's effect | Tinfirm, or an admin for an MCP server | Every tool is a read or a write. A tool whose effect nobody confirmed counts as a write. |
| 2. The mode on the agent | Whoever edits the agent | **Allowed**, **Asks first** or **Two approvers**. A tool the agent does not list cannot be called. |
| 3. Settings, account and lending | The person, or a trigger's author; the system; an admin | Settings switch a system or a tool off, or make a tool ask first, never the reverse. The account the conversation acts with can do only what the system lets it do. A credential lent read-only refuses every write tool. |

Besides these, a system an admin paused refuses every call.

A call of an **Allowed** tool can wait too: where the company [checks tool calls](../admin-guide/findings.md#check-tool-calls) before they run, a suspicious one needs approval.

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

Open an agent from **Agents**. **Talk to** starts a conversation with it, and **Edit** opens the editor, for whoever may edit it. The page has three tabs.

**About** says what it is:

- **When you use it**: whose accounts it works with on its systems, who pays and where its turns run, for you.
- **Instructions** and **Skills**, each with its first words; open one to read it. Each skill has a download of the version the agent reads.
- **Test cases**, for whoever may edit it: what they run a change on before saving it ([below](#try-a-change-on-test-cases)).
- **Shared with**: the groups and people who may use it.
- **Version N**, with when it was saved and who owns the agent (or that the company's admins do, once its owner left), which version you use when you have not accepted the latest, its runtimes and how its turns run.

**Access** lists what it can reach: its systems with their tools and repositories, and its network hosts, each with what the agent may do. Whoever may edit the agent also sees how much it used each of them ([below](#review-what-an-agent-can-reach)).

**My settings** is your own narrowing of it ([My settings for an agent](my-settings.md)), on an agent you may use.

The menu under the three dots has **Duplicate**, **Export as a file** and, for whoever may edit it, **Import a change…** ([below](#keep-an-agent-as-a-file)), **Pause…** and **Delete agent…** ([below](#pause-resume-or-delete-an-agent)).

If it is not shared with you, **You cannot use this agent** says whom to ask.

Two notices concern where its turns run. **Outside input runs in a container** appears when it has a trigger on a tracker, a chat channel or a webhook, so that people outside the company can start its runs, and those runs go to container hosts: an escape from a container reaches the runner host and its credentials. Choose a stronger level for it, or ask an admin for a runner host that reports vm-jail or machine. **No runner host of its level** appears when the level chosen for it is reported by no runner host any more: new conversations with it are refused until one does, or its editor chooses another level.

## Change an agent: versions, widening and narrowing

**Edit** on the agent's page opens the editor, in the same sections as [a new agent](#make-an-agent). A section you changed says so in the list. **What changes** lists everything you changed: in a column beside the form on a wide screen, and in the panel that **Save** opens, which also says whether people must accept it. Nothing is saved until you choose **Save** there; only the sections you changed are sent. **Discard** drops your changes, after it asked. Every change of what the agent is makes a new version, whose number the button names: **Save version 5**.

A version **widens** the one before when it:

- adds a system, or adds a tool;
- raises a tool from **Asks first** to **Allowed**, or allows a tool for writes that was allowed only while it read;
- turns **Two approvers** off on a tool;
- adds a repository, or raises one from read-only to read and write;
- adds a network host that no host before covers;
- changes the instructions, adds a skill or moves one to another version, when the agent **can act** after the change: it has a tool **Allowed** for writes, a repository with read and write access, or a network host.

Removing or lowering anything widens nothing, a removed skill included, and nor do changes to the name, handle, description, runtimes, time limit, memory switch or isolation. A change of the instructions or skills of an agent that cannot act reaches everyone at their next turn: each conversation then says *The agent's instructions changed on 2026-10-27 by Jane Doe.* (or its skills), and the change is in the audit log.

- **Narrowing reaches everyone at once**, from each conversation's next turn.
- **A widening reaches each person only once they accept it.** Until then, their turns use the current version without what it adds. Before you save, the editor says so: *It may do more than before. People keep version 4 until they accept this one.*
- People who use the agent find it under **Needs you** in the list, and its page says *Version N may do more*. **Look at version N** shows what it adds, with **Accept version N**: *What it no longer has applies already; only this waits.* A change of the instructions shows as the lines removed and added; a skill as the version it moves to and the one it was. Until they accept, their turns keep the instructions and skills of the version they accepted.
- You accept your own change, when you had accepted the version before it. Approving a repository or a host **for good** also makes a new version, which the person who approved it accepts the same way.
- A trigger's runs keep the version its author accepted for the trigger, until the author accepts the new one on the trigger's page ([Write a trigger](triggers.md#a-new-version-of-its-agent)).

## Try a change on test cases

A changed instruction shows what it does on the next real conversation, which may be a colleague's. Test cases show it before you save: how past conversations began, run again on your change, beside what the agent did then. Whoever may edit the agent uses them.

### Save a case

Open a conversation with the agent that shows something it should handle, and choose **Save as a test case** in its menu, once its first turn has ended. Give it a name you will recognise. The case is what started the conversation: your first message, or what a trigger's event asked.

The dialog says what this shows to others: everyone who may edit the agent reads what started the conversation and what its first turn answered and wrote. You can save your own conversations, and a trigger's conversations you see. Nobody can save yours for you, an Owner included.

**New test case**, on the agent's **Test cases**, makes one from a request you type. Do not type a password, a token or a key into it. An agent has at most 50 cases.

A case keeps no copy of the conversation. When the conversation's content goes, by the company's [retention](../admin-guide/retention.md) or an erasure, the case goes with it.

### Run them on your change

1. Choose **Edit** on the agent's page and make the change. Do not save it.
2. Choose **Try it first** in the panel that **Save** opens, or **Try on test cases** under **What changes** on a wide screen. The page says what the tests run on, such as *Runs your unsaved change of the instructions.*
3. Pick the cases, or **Pick all**, and choose **Run 3**.

Each case is one turn. It uses your accounts, your settings' runtime and model, and your budget or subscription, so it costs what a conversation of yours would. Your own instructions, tool choices and memory for this agent are left out, because the test is of the agent. A change of the name, the runtimes, the time limit or the sharing is not part of a test.

**A test writes nothing outside Tinfirm.** A comment, a status, a push: each is listed as it would have been sent, as in [shadow mode](triggers.md#shadow-mode-let-an-agent-work-without-acting). It does read, live, so an issue that changed since then reads as it is now. Files sent with the first message are not part of a test.

To run the agent as it is saved, open **Test cases** on its page.

### Compare and judge

Open a case to see what started it and its two results: what the agent answered, wrote and made **Before**, and in **This test**. They stand side by side on a wide screen; on a phone you switch between them. Before is the conversation's first turn, or for a case you wrote your previous test of it. What an old turn wrote is known for a few days only; after that the page says so.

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
| `name`, `handle`, `description` | As in **Name and description** |
| `runtimes` | One or more of `CLAUDE_CODE`, `CODEX`, `PI`, `OPENCODE` |
| `turnTimeLimitMinutes` | `default`, or 5 to 1440 |
| `memoryAllowed`, `notificationsAllowed` | `true` or `false` |
| `isolation` | Where its turns run: `AUTOMATIC`, which leaves it to Tinfirm, `CONTAINER`, `VM_JAIL` or `MACHINE` |
| `systems` | Each with its `handle`, `kind` and `name`, and `tools`: `ALLOW`, `ASK` (asks first) or `ASK_TWO` (two approvers) for each tool. A tool that is not there is one the agent does not have |
| `repositories` | Each with its `system`, `name` and `access`: `READ` or `WRITE` |
| `hosts` | Each `host`, with a `reason` if you like |
| `skills` | Each `name`, with its `version` |
| `nextSteps` | Sentences for whoever imports the file, such as *Add a trigger for new issues.* An export never writes them |

### Import

- **A new agent:** choose **New agent** on **Agents**, then **Import a file**.
- **A change of an agent you may edit:** choose **Import a change…** in the menu of the agent's page.

Choose the file, or drop it there, or paste its text. Then choose **Check it**.

**An import changes nothing.** It makes a [draft](drafts.md), which opens at once. You see what the agent may do, or for a change what is different from the agent as it is now and what it widens. Then apply it, edit it first, or discard it. Read it as you would read a stranger's code: a file can ask for a tool that writes without asking, and its instructions tell the agent what to do.

Tinfirm looks for what the file names in your company. A system is found by its handle or its name. If neither is there and your company has only one of its kind, such as one Jira, that one is used. **What to know first**, at the top of the draft, says that, and it names everything that was left out: a system you do not have, a tool it does not offer, a repository, a skill. An MCP server or another git host is never guessed.

For a change:

- A setting that the file does not mention stays as it is, and so do the instructions when the file ends after its settings. A list that is there replaces the whole list.
- The agent keeps its name and handle.
- Everything is applied together or not at all.
- People who use the agent keep the version they accepted when the change widens it, as for [any other change](#change-an-agent-versions-widening-and-narrowing).

A file with a setting that Tinfirm does not know, or with something that looks like a password or token in it, is refused, and the message says where.

## Review what an agent can reach

An agent tends to collect access: a system added in case, a repository or a host approved for good. Everything it can reach is something a prompt-injected agent can use, so remove what it does not need. The tab **Access** on the agent's page shows whoever may edit the agent what it used.

Its first line sums the tools up, such as *2 of 5 tools not used in 90 days*. Open a system: each tool, repository and network host is a row, the unused tools first:

| The row says | Means |
|---|---|
| *42 times, last used 3 days ago* | How often the agent called the tool in the last 90 days, and when it last did |
| *not used in 90 days, last used …* | The tool was called before, not in the last 90 days: a yearly report's tool looks like this, and is still needed |
| *never used* | No call of the tool on record |
| *3 pushes, its reads are not recorded* | A repository: the runs that pushed to it. Tinfirm records pushes, not reads: a repository that is never pushed to may still be read every night |
| *its use is not recorded* | Nothing is known: a repository the agent can only read, or a network host, since Tinfirm does not see which hosts a sandbox reached |

The numbers come from the audit log, which records every tool call and every push. A call counts even when the system refused it. Because only tool calls are recorded in full, only tools are counted as unused; judge a repository or a host by what you know of the agent's work.

**Remove** on an unused row, or the bin on any other, takes it off the agent, and **Remove all of {system}** takes the system with its tools and its repositories. A system whose last tool you removed stays on the agent until you remove it too. Each asks first and names the triggers that use the agent, so that you do not break one: those you see by name, the others as a number, which an Owner or Admin can look up. A removal is a narrowing: it reaches everyone and every trigger at their next turn, nobody has to accept it, and it makes a new version. Adding the item back later is a widening that each person accepts again. To make a tool ask first or a repository read-only instead, use **Edit**.

**A review is due every 90 days**, unless your admins chose another interval, counted from the last review, or from when the agent first got something to reach. The agent's owner then gets *Review what {agent} can reach* in their [inbox](inbox.md#notices), and the tab says **Review due since …**. Look at the rows, remove what the agent does not need, and choose **Mark as reviewed**: it records who reviewed which version and when, in the audit log too, and the next review is due an interval later. If the agent changed while you were looking, for example because someone approved a new host for good, Tinfirm does not record the review: it shows the rows as they are now, and you mark those. An agent whose owner cannot act (they left, are suspended, or became a Viewer) goes to the Owners and Admins. An agent that reaches nothing needs no review.

## Pause, resume or delete an agent

Whoever may edit an agent can pause it, for example when it misbehaves. **Pause…** in the menu of its page asks **Pause {agent}?**; tick **Also stop the turns running now** to cancel its running turns too, then choose **Pause agent**.

- A paused agent's conversations start no turn and run no approved call. Its queued turns wait. People see **{agent} is paused; its turns wait.**
- Approving its approvals is refused while it is paused; answers and denials are taken.
- Its triggers fire nothing. Nothing that happened meanwhile is caught up after the resume.
- Owners and Admins see it on **Kill switches**. **Resume** on the agent's page undoes it. Pausing and resuming make no version.

**Delete agent…**, in the same menu, ends its conversations (their history stays), deletes everyone's settings of it and its triggers, and frees its name and handle. It is refused while one of its turns is queued or running: wait for it, or cancel it. You can't undo a delete.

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
