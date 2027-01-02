# Review drafts

A draft is a change to your setup that something proposed to you and that waits for your word: a new agent, a trigger, a change of one, an MCP server of your own, or an account to connect. The [Setup assistant](setup-assistant.md) drafts, and so does your own [AI client](ai-clients.md), such as Claude Code, when you ask it to. [An agent you import from a file](agents.md#import) is a draft too. **Nothing changes until you apply a draft**, and it is applied as you, with your rights. This page is for every member: where your drafts are, how to read one, and what each button does.

## Where your drafts are

- **Your inbox** has a row under **Needs you** for each AI client, and for each conversation with the Setup assistant, whose drafts wait, such as *Drafted 2 changes* of Claude Code. Agents you imported and have not decided yet have a row too. The row opens the first.
- **The Drafts page** has all of them. **All drafts**, the button with the list at the top of your inbox, goes there, and so does the link your AI client gives you.
- **A conversation with the Setup assistant** lists its own drafts under the thread. Choose one to review it beside the conversation.

![The Drafts page on a computer: at the left the drafts by who made them, with Apply all; beside them the review of a new agent, with why it was drafted, what it is, what it may do and its instructions, and the buttons Discard, Edit first and Apply](../assets/images/user-guide/drafts.png){ width="960" }

The page lists the drafts that wait by who proposed them, with what you imported from files under **Your imports**. All you decided are folded under **Decided** at the end. On a wide screen the open draft stands beside the list; on a phone each has a screen of its own. Only you see your drafts: no Owner or Admin can read, apply or discard them. Tinfirm deletes a draft 30 days after it was proposed; what you applied stays.

## What a draft can be

| Draft | What applying it does |
|---|---|
| **New agent** | Makes the agent, which you then own, as **New agent** under **Agents** does: [Make and share an agent](agents.md) |
| **New trigger** | Writes the trigger, as **New trigger** does: [Write a trigger](triggers.md) |
| **Your own MCP server** | Adds an MCP server that only you use, as **Add** under **Your own MCP servers** on your page **You** does. You then sign in to it there, if it needs an account: [Your accounts](accounts.md) |
| **Connect your account** | Nothing by itself: you connect your account on the system under **Accounts** |
| **Changes an agent** | Changes its name, handle, description, instructions, runtimes, where its turns run, its time limit or whether it may keep memory |
| **Changes the tools of an agent** | Changes its systems and each tool's mode: **Allowed**, **Asks first** or **Two approvers** |
| **Changes the network hosts of an agent** | Changes the hosts its runs may reach |
| **Changes an agent, from a file** | Changes everything the file says otherwise than the agent is now, at once: its settings, instructions, systems and tools, repositories, network hosts and skills. The name and the handle stay |
| **Changes a trigger** | Changes its name, instruction, schedule, events, conditions, scope, team, results or how often it may fire |

## Read a draft

A review says what matters first:

- **Why**, in the words of whoever proposed it. These are an AI's words: read what follows before you believe them. An import has **What to know first** in its place: what Tinfirm left out because your company does not have it, and what the file asks you to do.
- **What it is**: its name, what it does, whom it is shared with and what runs it; for a trigger which agent it starts, its events or its schedule in words, and its team.
- **What it may do**, for an agent: each system with its tools, sorted into **Reads freely**, **Asks you first**, **Asks two approvers** and, in orange, **Writes without asking**; its repositories, and the network hosts it may reach.
- **What a trigger's runs do**: what the agent is told each time and, as the trigger editor shows it, whose accounts its runs act with, who pays, and the next times it fires.
- **What changes**, for a change: each field as it is now, with **−**, and as it would be, with **+**, and the instructions line by line in the same way. **What it may do afterwards** is the whole of what the agent could reach then. What the change lets the agent do that it cannot do now is listed under *It lets … do more than it does now*. The people who use a shared agent keep the version they accepted until they accept the new one: [Change an agent](agents.md#change-an-agent-versions-widening-and-narrowing).
- **The request as it is sent**, folded at the end, holds everything the draft sends.

## Apply, adjust or discard

- **Apply** applies the draft, exactly as if you had filled in the form and saved it. Every rule of that form applies: what you may not do in the editor, you may not do with a draft either, and the review says why. The review then says what you have now and what to do next: connect an account the agent needs, try it in a conversation, or open it. **Next draft** goes on to the next one.
- **Edit first** opens the agent's or trigger's editor filled in with the draft. Correct what you like and save: that applies the draft as you left it. **Back to the draft** leaves the editor without saving anything.
- **Discard**, on a phone the bin, drops the draft. Changed your mind? **Restore** brings it back. A draft that the assistant or your AI client withdrew itself stays withdrawn.
- **Apply all 3**, or **Apply 2 new** when the group holds something else too, applies the new agents, triggers and servers of one group. It first lists them in their order and says which start at once; **Apply 3** then applies them and stops at the first one that is refused. It leaves out an account to connect, anything that needs an account you have not connected yet, and every change of an agent or a trigger that you have already: you read and apply each of those on its own.

A draft never changes once it is proposed. To have it corrected for you, ask for a new one.

### When a draft cannot be applied yet

The review says what it waits for, beside the button:

| It says | What to do |
|---|---|
| *It needs “…” first.* | A trigger can name an agent that another draft makes. **Review it** opens that draft; apply it, then come back |
| *It needs “…”, which was discarded* | **Restore** that draft, or ask for a new one |
| *Tinfirm would refuse it as it stands* | The reason stands above, such as a model to choose or an account to connect. **Edit first** to fix it |
| *Anyone can drive it* | People you do not know could start the trigger, for example with an issue in a public repository. Read who, then tick **I understand**, or choose **Ask before every write** |
| *It changed while you read this* | Someone changed the agent or trigger meanwhile. Nothing was sent: the review shows it as it is now. Read the change again, then apply it |
| *… could not be marked applied* | It was made or changed, and only the draft's record failed. **Mark as applied** records it; nothing is sent twice |

A change of something you may not edit, of something that was deleted, or that would change nothing cannot be applied, and the review says so.

### Connect an account

No draft holds a password, a token or a key, and neither the assistant nor your AI client ever needs one from you. A draft that needs your account on a system is **Connect your account**: **Connect it** opens that system on your **Accounts** page, where you sign in or paste a token as usual. Then **I connected it** checks that your account works and marks the draft applied.

## What is recorded

What you apply is recorded in your company's audit log as your own change, as if you had saved the form. The log also records that a draft was proposed, by which AI client, in which conversation or from which file, and that you applied, discarded or restored it, never what the draft says.
