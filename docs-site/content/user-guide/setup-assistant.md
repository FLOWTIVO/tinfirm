# The Setup assistant

The Setup assistant is an agent that comes with Tinfirm. It helps you set Tinfirm up for your own work: it explains how things work, looks at what you have, finds out why something does not work, and drafts the changes that would do what you ask. You apply each change yourself, with one click. This page is for every member: how to talk to it, what it can and cannot do, how to apply its drafts, and what it costs.

## Talk to it

Open **Setup assistant** in the sidebar's **Work** section. It starts a new conversation with it, as any agent's: say what you want to get done, in your own words. For example:

- *I want an agent that writes our release notes from the merged pull requests.*
- *Start that agent every Monday at 9 with last week's pull requests.*
- *Why does my Jira trigger not fire?*
- *Connect my GitHub account.*

When it says to choose a model first, your company's admins chose none for it: pick one in your settings of it, as for any agent ([My settings for an agent](my-settings.md)), or ask them to choose one.

You find it under **Agents** too, marked **Built in**, and **Talk to** starts a conversation with it there. Every member can talk to it without anyone sharing it. A Viewer cannot.

## What it can do

The assistant works in a sandbox, like every agent, but it reaches nothing but Tinfirm: no repository, no system and no website. Its tools read Tinfirm **as you**:

- what you have and may use: the agents you see, your triggers, the company's systems and your accounts on them;
- one agent, trigger or system in full, a trigger with its last firings;
- whether an agent is ready for you: who pays, which account each system uses, and whether a runner host can run it;
- Tinfirm's documentation, this site, which it links when it explains something.

It sees what you see in Tinfirm, and nothing more. What your role does not show you, it cannot see either: it tells you who can, usually an Owner or Admin of your company.

## Drafts

The assistant changes nothing itself. When it has a change to offer, it drafts it, and the draft appears in the conversation as a card under **Drafts to review**. A draft is one of these:

| Draft | What applying it does |
|---|---|
| **New agent** | Makes the agent, which you then own, as **New agent** under **Agents** does: [Make and share an agent](agents.md) |
| **New trigger** | Writes the trigger, as **New trigger** does: [Write a trigger](triggers.md) |
| **Your own MCP server** | Registers an MCP server that only you use, as **Add your MCP server** under **Accounts** does: [Your accounts](accounts.md). You then connect your account on it there, if it needs one |
| **Connect your account** | Nothing by itself: you connect your account on the system under **Accounts** |

Each card shows what the draft makes, the assistant's note on why, and the fields it sets: an agent's name, runtimes, systems and repositories, a trigger's schedule and instruction. **The whole request** shows everything it would send.

- **Apply** sends the request as you, exactly as if you had filled in the form and saved it. Every rule of that form applies: what you may not do in the editor, you may not do with a draft either, and the card says why. Once applied, **Open what it made** goes to the new agent or trigger.
- **Discard** drops the draft. The assistant may also withdraw one of its drafts, for example to offer a better one. A draft never changes once it is offered: a corrected draft is a new one.
- **Apply all** applies the agents, triggers and servers that wait, in order, and stops at the first one that is refused. It leaves out an account to connect, and anything that needs an account you have not connected yet: apply those on their own cards once you have.

A trigger can name an agent that a draft before it makes. That trigger waits until you apply the agent's draft (*Apply “…” first*), then uses the agent it made.

A trigger that would also fire on the events that are open now, such as issues that already match, asks you on its card first: **Apply, open events included** applies it with them. The assistant cannot agree to that for you.

### Connect an account

The assistant never sees or handles a password, token or key. A draft that needs your account on a system is **Connect your account**: **Connect on Accounts** opens that system on your **Accounts** page, where you sign in or paste a token as usual ([Your accounts](accounts.md)). Then **I connected it** on the card checks that your account works and marks the draft applied.

Never type a secret into the conversation. A message that holds what looks like a password, token or key, or the value of one of your company's secrets, is refused and not sent: *Your message looks like it holds a password, token or key, so it was not sent.* The same goes for a draft: Tinfirm refuses one that holds a secret.

## What it does not do

- It does not change what exists: it drafts new agents, triggers, servers and account connections. To change an agent or a trigger, it tells you what to change and links the editor.
- It does not draft what only an Owner or Admin may do, such as a company system, a credential, model access or a member's budget. It tells you to ask them.
- It does not remember you: each conversation with it starts fresh, and it has no memory notes.
- No trigger starts it, and nobody edits it, your company's admins included.
- It works in Tinfirm itself only: an AI client connected to Tinfirm, the Outlook and Gmail add-ins and a chat's direct message cannot start a conversation with it.

## What it costs

You pay for your turns with the assistant, from your own budget or subscription, as with any agent: [My settings for an agent](my-settings.md). Your company's admins set a **daily cap** on what each member's conversations with it may cost, 2 USD at first, counted from midnight UTC. Once your finished turns with it today reach the cap, it takes no new message from you until midnight UTC: *You reached today's limit for the Setup assistant.* A turn that is running always finishes. It also works on one conversation at a time for you: while one of your conversations with it is working, you can start or continue another only once it finishes, or after you cancel it (*Your other conversation with the Setup assistant is still working.*)

Your company's admins may also choose the model it uses, or switch it off; then **Setup assistant** says it is not available: [Company settings](../admin-guide/settings.md#setup-assistant).

## Who sees your conversation

A conversation with the Setup assistant is yours, as any personal conversation is: [Talk to an agent](conversations.md). Only you see and apply its drafts. Your company's Owners can read the conversation, and each read is recorded and shown to you, but they cannot apply or discard its drafts. Every draft you apply is recorded in the audit log as your own change.
