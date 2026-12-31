# ADR-0133: Agents notify the people they work for, by email, push and chat

- Status: Accepted
- Date: 2026-12-29
- Decided by: the owner asked on 2026-12-29 to "add option for agents to notify users via email or some instant message like signal or telegram", and to "analyze what other options we also have not only those 3". Twelve channels were compared (below), and email, push and Telegram built first. Told that Slack and Teams direct messages would be the easiest next, the owner answered "Yes add slack and teams" on the same day, so they are in this record too. They answered the points under "Confirmed by the owner" on 2026-12-31
- Edition: the core, in every edition, as ADR-0127 and ADR-0129
- Sources: [ADR-0058](0058-authority-from-the-audience.md) (whom a conversation belongs to); [ADR-0014](0014-task-attachments-and-upload-scan.md) (the vault's scan); [ADR-0011](0011-envelope-encrypted-vault.md) (internal secrets); [ADR-0126](0126-shadow-mode-for-a-trigger.md) (nothing leaves a shadow conversation); [ADR-0131](0131-security-levels-and-model-hosting.md) (what leaves Tinfirm above `STANDARD`); the [threat model](../threat-model.md) TB9, TB22; [CONVENTIONS](../CONVENTIONS.md) §10, §14.4, §15.7, §15.11, §15.39; RFC 8030, 8291 and 8292 (Web Push), RFC 3834 (automatic mail), the Telegram Bot API
- Changes: V106 (`agent.notifications_allowed` and six tables); the new module `notification`; the tool `notify`; the inbox's `NOTIFICATION` notices; the API's `/notifications/settings` and `/me/notifications`; the permission `MANAGE_NOTIFICATIONS`; the variables `TINFIRM_MAIL_*`; the system module's `TelegramCalls` and `PushCalls`; the chat module's `MemberMessages`; the web app's pages and its push worker; the agent editor's switch; CONVENTIONS §4, §6, §7, §8, §10, §15.16, §15.39; the threat model (TB22, 9.17, R73); the chart's and Compose's mail settings; the docs site

## Context

An agent speaks to its person in two places: the conversation, and Tinfirm's inbox when something waits for them. Both need the person to open Tinfirm. A person who starts a long task, or whose trigger watches something overnight, looks again and again, or finds out in the morning. The one way out of Tinfirm is a chat system (§15.16), and it served only conversations that began in the chat.

Twelve channels were compared:

| Channel | For | Against |
|---|---|---|
| Email | Every member has an address; no account to connect; every company runs or rents a mail server | Slow to be read; an operator must name a mail server |
| Web Push (browser and phone) | No third account, no operator's setup, end-to-end encrypted, free | Each browser must allow it; an iPhone only for a web app on its Home Screen |
| Telegram | An official bot API, free, immediate, no phone number shown to the bot | Not end-to-end encrypted; a company needs a bot of its own |
| Signal | End-to-end encrypted | No official API for bots: a gateway (`signal-cli`) with a phone number of its own, which breaks when it is not updated for some months |
| WhatsApp | Widely used | A business account, templates approved in advance, a price for each message |
| Slack, Microsoft Teams (direct message) | The company's own place; Tinfirm's chat systems exist | Only for companies that connected one, and people who linked their account there |
| Discord | An official bot API | Rarely a company's tool |
| SMS | Reaches any phone | A price for each message, a provider, no encryption, short |
| ntfy, Gotify | Self-hosted, simple | One more service to run and an app to install |
| Matrix | Open, self-hosted | Few companies run it |
| Outgoing webhook | Reaches anything | The company builds the other half |
| Calendar event | Shows on every device | Not what a calendar is for |

Two questions matter more than the channel. **Whom** may an agent write to? An agent reads what people outside the company write (an issue, a page, a mail), so a tool that takes an address is a way out for everything it read: one hidden sentence is enough. And **who** decides that a message leaves Tinfirm: the agent, its editor, the company or the person?

## Decision

1. **One tool, `notify`, and no address.** An agent says what (`message`, at most 2000 characters, and an optional `title`), never where or to whom. It reaches the people its conversation belongs to and nobody else: a personal conversation's person; a trigger's author, or with `to: team` the trigger's team, at most 50 members. Those people can read the conversation anyway, so a notification tells nobody anything new.
2. **Three switches, each its owner's.** The agent's editor allows the tool (`notificationsAllowed`, off for every agent until then); the company's Owners and Admins switch each channel on; each member connects and switches off their own. An agent that may not notify does not see the tool.
3. **The inbox always, the channels besides.** Each notification is a notice in the inbox of everyone it is for, for 30 days, whatever channels are on. So the tool is useful with none, a person can read what they missed, and nothing depends on a service outside Tinfirm.
4. **Email, push, Slack, Teams and Telegram.** Email reaches everybody and is the operator's to set up (SMTP, once for the deployment); push needs no setup and no third party's account; Slack and Teams are where a company that uses them already looks, and Tinfirm has their bots; Telegram is the messenger with an official, free bot API. They differ in what they need, so that any company can use at least one.
   - *Email* goes over the operator's own SMTP server (`TINFIRM_MAIL_*`), as plain text, marked as automatic. A company switches it on; a member has it until they switch it off, since the address is their account's.
   - *Push* is the standard Web Push: the company gets a key pair of its own when it switches push on, each member allows it in each browser they want, and each message is encrypted for that browser, so that the browser's push service passes on what it cannot read. Tinfirm sends only to the push services of the known browsers, whatever address a client registers.
   - *Slack and Teams* use the Tinfirm bot of the company's chat system (§15.16) and the chat user each member linked themselves: nothing new to set up or to connect, no new token and no new permission of the app. The message goes to the member's direct messages with the bot, as plain text under the agent's name, with a button to the conversation. A company switches each on; a member who linked their chat user has it until they switch it off, as with email. The bot writes only to people the platform calls members of the workspace, never to a guest or another organisation's user.
   - *Telegram* uses a bot the company makes itself, whose token the vault keeps. A member connects by opening the bot from a link with a code that works once, for 15 minutes; Tinfirm reads the bot's messages only while such a link waits.
5. **What leaves Tinfirm is limited.** A conversation above `STANDARD` sends only that its agent has a message, with a link: its text stays in Tinfirm (ADR-0131), decided when the message is sent. Each text passes the vault's scan first, and a credential in it notifies nobody (ADR-0014). A shadow conversation notifies in the inbox only (ADR-0126). An agent may call 10 times an hour in one conversation, and past 50 a day a member's further ones stay in their inbox.
6. **Delivery is a queue, not the tool's wait.** The tool records the notification and one delivery for each person and channel in its transaction and answers at once; a worker sends them, tries again for a day while a service does not answer, checks before each try that the person, the company and the channel still take it, and gives up on a refusal. A company whose runs are stopped sends nothing until the stop is lifted.
7. **Members see and test their own.** A page of one's own, **Notifications**, shows each channel, connects and disconnects it and sends a test. The company's settings page shows how many members each channel reaches, which agents may notify, and why the last delivery failed.
8. **It is recorded.** `notification.sent` names the agent, the run, the people and the channels, never the text; the settings' and the Telegram connections' changes are audited too.

## Confirmed by the owner

The owner answered these points on 2026-12-31. A quote in italics is the answer to a question of its own; the points without one were put to them in one list and accepted as built ("Accept them all").

1. **The set of channels**: email, push, Slack, Teams and Telegram.
2. **Off until an editor allows it**, for every agent, the existing ones included. Allowing it needs no acceptance from the agent's users: the tool only reaches them.
3. **The limits**: 10 an hour in a conversation, 50 a day out of Tinfirm for a member, a team of 50, 30 days in the inbox, a day of tries. *"Yes, with these limits".*
4. **Email, Slack and Teams are on for members** once the company switches them on, Slack and Teams for those who linked their chat user; push and Telegram need each member's own step. *"Yes, on for everyone".*
5. **No content above `STANDARD`** on any channel, email over the company's own server included. A company that trusts its mail server might want it there. *"Yes, only a link".*

## Consequences

- "Tell me when it is done" works for every agent whose editor allows it, also when the person closed Tinfirm.
- The operator of a deployment without a mail server loses nothing: push and Telegram work without one.
- The server makes new outbound connections: SMTP to the operator's server, `api.telegram.org` and the browsers' push services; Slack's and Microsoft's hosts it called already. A deployment that limits its egress must allow what it uses; the chart does it for the mail server from its values.
- A message on a phone's lock screen or in a mailbox is outside Tinfirm's reach: erasing a person or purging a conversation deletes the notification in Tinfirm, not the mail or the chat's message (R73).
- A chat user a member linked is kept while the link lasts, also past 90 days without a message: the bot must know where their direct messages are, on Teams above all, where a bot can only write into a chat it knows.
- Teams answers `403` for one person who removed or blocked the app. The connector's client took that for a refused password, which stopped the bot for the whole company; it is one failed message now.
- A new channel is one class (`Channel`) with its settings: the tool, the inbox, the queue and the checks stay as they are.

## Not decided here

- Notifying people when something *waits* for them (a question, an approval) or when a run ends or fails: the same channels would carry it, with a choice of each member about which.
- Quiet hours, a digest, a choice of channels per agent.
- Answering from the channel: a reply to a mail or to the Telegram bot is not read. In Slack the bot answers a reply in a notification's thread with the way to the conversation, and starts nothing; passing it on to the conversation as its person's message would be the next step, since the chat user is known there. In Teams, whose personal chat has no threads, a message after a notification is what any message to the bot is.
- Notifications into a channel of Slack or Teams, where more people read than the conversation has: `notify` names nobody and no place. A trigger that answers in a channel does that (§15.17).
- Signal through a company's own gateway, an outgoing webhook.

## Alternatives considered

- **An MCP server for each channel**, which a company can register today. It works for an agent whose company does it, but the tool takes an address, each company builds it anew, and members cannot switch it off for themselves.
- **A tool that takes an address or a channel's name.** More flexible, and a way out for whatever the agent read.
- **Signal in the first set**, as the owner named it. Without an official API it needs a service the operator runs and updates every few months, or messages stop. It fits later as a channel of its own beside such a gateway.
- **One bot of Flowtivo's for all installations.** Every installation's notifications would pass through one token that no customer controls; a self-hosted product must not need its vendor's service.
- **A webhook for the bot's messages** in place of asking for them. It needs a public address, which an installation behind a VPN does not have; the asking runs only while a member connects.
- **Notifying without a tool, at the end of each run.** Most ends need nobody; the agent knows which does, and the person can tell it.
