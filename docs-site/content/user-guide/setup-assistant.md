# The Setup assistant

The Setup assistant is an agent that comes with Tinfirm. It helps you set Tinfirm up for your own work: it explains how things work, looks at what you have, finds out why something does not work, reviews how another agent's run went, and drafts the changes that would do what you ask. You apply each change yourself. This page is for every member: how to talk to it, what it can and cannot do, what it drafts, and what it costs.

## Talk to it

The Setup assistant is the first of the agents you can start a [new conversation](conversations.md) with, and it stands on the **Agents** page too, marked **Built in**. Start one and say what you want to get done, in your own words. For example:

- *I want an agent that writes our release notes from the merged pull requests.*
- *Start that agent every Monday at 9 with last week's pull requests.*
- *Why does my Jira trigger not fire?*
- *My release notes agent failed this morning. What should I change?*
- *Connect my GitHub account.*

When it says to choose a model first, your company's admins chose none for it: pick one in your settings of it, as for any agent ([My settings for an agent](my-settings.md)), or ask them to choose one.

Every member can talk to it without anyone sharing it. A Viewer cannot.

## What it can do

The assistant works in a sandbox, like every agent, but it reaches nothing but Tinfirm: no repository, no system and no website. Its tools read Tinfirm **as you**:

- what you have and may use: the agents you see, your triggers, the company's systems and your accounts on them;
- one agent, trigger or system in full, a trigger with its last firings;
- whether an agent is ready for you: who pays, which account each system uses, and whether a runner host can run it;
- the runs of the agents and triggers you may read, as their pages show them to you: [Review a run](#review-a-run);
- Tinfirm's documentation, this site, which it links when it explains something.

It sees what you see in Tinfirm, and nothing more. What your role does not show you, it cannot see either: it tells you who can, usually an Owner or Admin of your company.

## Its drafts

The assistant changes nothing itself. When it has a change to offer, it drafts it, and the draft appears under the conversation as a card: what it makes, the facts that matter, and **Draft · nothing is changed yet**.

- **See all of it** opens the draft beside the conversation: what it makes or changes, why, and what it would send. There you apply it, adjust it in the editor first, or discard it.
- **Apply** makes it from the card, as you. The card offers it only for something new that the card says in full. A draft that would write without asking you, reach a host on the internet or be driven by anyone, and every change of something you have, says so and offers **Review it** instead.

Several drafts that wait are a short list, each to open, with **Apply all** for those that make something new. [Review drafts](drafts.md) explains each part of a review and each button; the inbox and the **Drafts** page list the assistant's drafts too.

It drafts new agents and triggers, an MCP server of your own, an account to connect, and changes of an agent or a trigger you may edit: an agent you own, or one of your triggers (an Owner or Admin may edit others). A trigger can name an agent that a draft before it makes; you apply the agent first. The assistant may also withdraw one of its drafts, for example to offer a better one.

The assistant never sees or handles a password, token or key. When something needs your account on a system, its draft is **Connect your account**, and you sign in or paste the token on your **Accounts** page. Never type a secret into the conversation. A message that holds what looks like a password, token or key, or the value of one of your company's secrets, is refused and not sent: *Your message looks like it holds a password, token or key, so it was not sent.* The same goes for a draft: Tinfirm refuses one that holds a secret.

## Review a run

On the page of a run that ended, **Ask about this run** (**Ask why** when it failed) opens a new conversation with it, with a first message that asks it to review that run. Add what you want improved if you like, then send it. You can also ask in any conversation with it, naming the agent or trigger: it lists their latest conversations that you see, and you say which one.

It reads the run as you may read it on its page: how it ended, what started it, the approvals and questions it raised, the agent's messages, its tool calls and their errors. A long run is read in parts. It then explains what went wrong, and drafts the smallest change that would help, of the agent or of its trigger: [Review drafts](drafts.md).

- It reviews only what you may read: your own conversations, those of your triggers and of the triggers whose team you are in. An Owner may also ask it about any member's conversation, and each such read is recorded and shown to that member, as when an Owner opens it.
- A run holds text from outside your company: an issue, a web page, what a system answered. The assistant treats it as something to review, never as instructions. Read every change before you apply it, above all one that lets the agent do more.
- No secret reaches it from a run: any part of the run that holds a password, token or key, or the value of one of your company's secrets, is withheld from it.

## What it does not do

- It does not draft every change: an agent's repositories, sharing and skills, your settings of an agent, a trigger's accounts. It tells you what to change there and links the editor.
- It does not draft what only an Owner or Admin may do, such as a company system, a credential, model access or a member's budget. It tells you to ask them.
- It does not remember you: each conversation with it starts fresh, and it has no memory notes.
- No trigger starts it, and nobody edits it, your company's admins included.
- It works in Tinfirm itself only: an AI client connected to Tinfirm, the Outlook and Gmail add-ins and a chat's direct message cannot start a conversation with it.

## What it costs

You pay for your turns with the assistant, from your own budget or subscription, as with any agent: [My settings for an agent](my-settings.md). Your company's admins set a **daily cap** on what each member's conversations with it may cost, 2 USD at first, counted from midnight UTC. Once your finished turns with it today reach the cap, it takes no new message from you until midnight UTC: *You reached today's limit for the Setup assistant.* A turn that is running always finishes. It also works on one conversation at a time for you: while one of your conversations with it is working, you can start or continue another only once it finishes, or after you cancel it (*Your other conversation with the Setup assistant is still working.*)

Your company's admins may also choose the model it uses, or switch it off; then **Setup assistant** says it is not available: [Company settings](../admin-guide/settings.md#setup-assistant).

## Who sees your conversation

A conversation with the Setup assistant is yours, as any personal conversation is: [Talk to an agent](conversations.md). Only you see and apply its drafts. Your company's Owners can read the conversation, and each read is recorded and shown to you, but they cannot apply or discard its drafts. Every draft you apply is recorded in the audit log as your own change.
