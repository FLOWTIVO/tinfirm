# Let agents notify people

Agents can tell the people they work for that something is done, or needs them, by email, on their browsers and phones, and in Telegram. This page is for Owners and Admins: how to switch the channels on, what each needs, and what leaves Tinfirm. What a member does is in [Get notified outside Tinfirm](../user-guide/notifications.md).

## How it works

Three people each hold a switch, and a message goes out only when all three are on:

| Who | Switch | At first |
|---|---|---|
| Whoever edits the agent | **It may notify the people it works for**, in the agent's editor under **Who it is** | Off, for every agent |
| An Owner or Admin | Each channel, under **Settings**, **Notifications** | Off |
| Each member | Their own channels, under **Notifications** in the account menu | Email on, the others off |

An agent that may notify has the tool `notify`. It gives a message and never an address: Tinfirm sends it to the person of the agent's conversation, or in a trigger's conversation to the trigger's author or team, up to 50 people. Those people can read the conversation already, so nothing an agent reads, such as a hostile issue, can make it send your data to somebody else.

Every message is in its people's inbox, whatever channels are on. You can let agents notify without switching any channel on.

## Switch the channels on

Open **Settings**, **Notifications**. Each channel says how many members it reaches, and why its last message failed, if one did in the last 7 days.

### Email

Email needs a mail server, which whoever runs your Tinfirm sets once for all companies: [Connect a mail server](../operator-guide/mail-server.md). Until then the switch is off and says so.

Switch **Email** on. From then on every member gets their agents' messages at the address of their account, until they switch it off. The emails come from the address the page names, as plain text.

### Browser and phone push

Switch **Browser and phone push** on. It needs no account and no server of yours. Tinfirm makes a key pair for your company, with which its members' browsers recognize its messages. Each member then switches it on in each browser they want.

The browser's maker carries the messages: Google for Chrome, Edge and other browsers on Android, Microsoft for Edge on Windows, Mozilla for Firefox, Apple for Safari. Each message is encrypted for the one browser, so they see that something was sent, when and how much, but not what.

Switching it off stops the messages at once and keeps the members' browsers, so switching it on again needs nothing from them.

### Telegram

Telegram needs a bot of your company's own:

1. In Telegram, open a chat with [@BotFather](https://t.me/BotFather), send `/newbot`, and give the bot a name and a username, such as *Acme Tinfirm* and `acme_tinfirm_bot`.
2. Copy the token BotFather answers with, such as `123456789:AA…`.
3. In Tinfirm, under **Settings**, **Notifications**, paste it beside **Telegram** and choose **Connect**. Tinfirm checks it with Telegram and keeps it in the vault, where nobody reads it back.
4. Tell your members: each connects their own Telegram account from their **Notifications** page.

Make the bot for Tinfirm alone. A bot that already sends its messages to another program (a webhook) is refused, because Tinfirm could not read who connects to it. Telegram can read what its bots send: if your company does not want that, leave it off.

**Replace token** takes a new token of the same bot, after you revoked the old one at BotFather, and keeps every member connected. A token of another bot disconnects them, and each has to start the new one. **Disconnect** deletes the token and every member's connection.

## What leaves Tinfirm

| | Outside Tinfirm | In the inbox |
|---|---|---|
| A conversation of the level **Standard** | The agent's name, its title and message, and a link | The same |
| One of the level **Confidential** or **Restricted** | That the agent has a message, the level and a link | The message |
| A trigger in shadow mode | Nothing | The message |

Tinfirm checks each message for secrets first, as every file: one that holds a value of the vault, or something that looks like a credential, notifies nobody, and the agent is told to leave it out.

A message that reached a mailbox, a chat or a phone stays there. Erasing a person or a conversation in Tinfirm deletes the message in Tinfirm only.

## Limits

- 10 messages an hour in one conversation.
- 50 a day for one member outside Tinfirm; the rest stay in their inbox.
- While you have [stopped the company's runs](kill-switches.md), nothing is sent. Messages of the last 24 hours go out once you lift the stop.
- A message that cannot be delivered is tried again for 24 hours.

## In the audit log

`notification.sent` names the agent, the run, the people and the channels, never the message. `notification_settings.changed` records each change of the channels, and `notification_channel.connected` and `notification_channel.disconnected` a member's Telegram, without the account.

## When messages do not arrive

| What you see | What to do |
|---|---|
| **This Tinfirm has no mail server** | Whoever runs Tinfirm sets one: [Connect a mail server](../operator-guide/mail-server.md) |
| *The mail server refused Tinfirm's sign-in* | The operator corrects the user name or password |
| *The mail server could not be reached* | The operator checks the host, the port and the network rules |
| Email is on but a member gets none | Ask them to look in the spam folder and to choose **Send a test**. The sender's domain needs SPF and DKIM for your mail server |
| *Telegram does not know this bot's token* | The token was revoked at BotFather: choose **Replace token** |
| A member's **This browser** cannot be switched on | They allow notifications for Tinfirm in the browser's settings; on an iPhone, Tinfirm must be on the Home Screen |
| No agent notifies anybody | The page says how many agents may. Allow it in an agent's editor, and tell the agent when to do it |
