# Get notified outside Tinfirm

An agent that finished a long task, or found something in the night, can tell you so on your phone, in your mailbox or in your company's chat. This page is for every member: which channels there are, how to switch each on and off, and what arrives. An Owner or Admin first chooses [the company's channels](../admin-guide/notifications.md).

## When an agent notifies you

Ask for it: *Tell me when it is done*, or in a trigger's instruction *Notify me only if a release fails*. An agent notifies you when you asked to be told, or when something needs you before you would look.

- **Only your own conversations.** An agent notifies the person it works for. In a trigger's conversation that is the trigger's author, or its whole team when the trigger's instruction says so. It cannot write to anyone else, whatever it reads or is asked.
- **Only agents that may.** Whoever edits the agent allows it, with **It may notify the people it works for** ([Make and share an agent](agents.md#who-it-is)). An agent without it answers in the conversation only.
- **Always in your inbox too.** Every message is a notice in your [inbox](inbox.md), for 30 days, whatever you switch on or off here.

## Choose your channels

Choose your name at the foot of the menu (on a phone, at the top of **More**), then the tab **Notifications**. The page is about the company you are in; each company has its own.

| Channel | What it needs | Who can read the messages |
|---|---|---|
| **Inbox** | Nothing; it is always on | You |
| **Email** | Nothing: it goes to your account's address and is on until you switch it off | You, and whoever runs the mail servers on the way |
| **This browser**, on a phone **This phone** | Your permission in each browser | You: the message is encrypted for your browser |
| **Slack** or **Teams** | Your chat account, linked once; on until you switch it off | You, Slack or Microsoft, and whoever may export your company's chat |
| **Telegram** | Your Telegram account, connected once | You, and Telegram |

A channel your company has not switched on is not in the list; the foot of the page says which ones. **Send a test** sends you a message at once on every channel that is on, and says on which it did not go.

### Email

Each email names the agent, says what it wrote, and links to the conversation. Do not answer it: nobody reads the answers, so reply in the conversation. Switch **Email** off to stop them all.

### This browser, on a computer or a phone

1. Open **Notifications** in the browser you want the messages on.
2. Switch **This browser** on, or **This phone** on a phone, and allow notifications when the browser asks.
3. Choose **Send a test**.

Messages then show on that device, also while Tinfirm is closed, as long as the browser may run. Choose one to open its conversation. Each browser has a switch of its own. **Your other browsers** lists the rest, and **Remove** stops one of them. You can have ten.

On an **iPhone or iPad**, Safari takes notifications only for a web app on the Home Screen: open Tinfirm in Safari, choose **Share**, then **Add to Home Screen**, open Tinfirm from there, and switch **This phone** on. It needs iOS 16.4 or newer.

If the browser says that notifications are blocked, allow them for Tinfirm's address in the browser's own site settings, then switch **This browser** on again. On a computer, the system's settings can hold a browser's notifications back too.

**Signing out ends it** on that browser, so that the next person at a shared computer does not get your messages. A session that only ran out does not.

### Slack and Microsoft Teams

These are direct messages from the same Tinfirm bot you [talk to agents](chats.md) with, so they need nothing new once your chat account is linked:

1. If the page says **Not linked**, send the Tinfirm bot any direct message in Slack. It answers with a link; open it and confirm. Teams works the same, and may link you by itself. With more than one workspace linked, the messages go to the one where you last wrote to the bot.
2. Back on **Notifications**, choose **Send a test**.

**Open in Tinfirm** in a message takes you to its conversation. Answer there: the agent does not read what you reply under the message in Slack, and the bot tells you so. In Teams, a message you write to the bot is a new request to an agent, as always.

Switch **Slack** or **Teams** off to stop these messages; you can still talk to agents there. If you remove or block the Tinfirm app in Teams, nothing arrives until you add it again.

### Telegram

1. Choose **Connect** beside **Telegram**. It opens with a link to your company's bot. The link works once, for 15 minutes; keep it to yourself, since whoever opens it gets your messages.
2. Choose **Open Telegram**, then **Start** in the chat with the bot.
3. The bot answers with your company's and your name, and the page shows your Telegram account by itself.

**Disconnect** ends it at once. If you block the bot in Telegram, the page says so, and **Connect again** starts over. The bot reads nothing you write to it but the code of your link: talk to agents in Tinfirm or in [Slack and Teams](chats.md).

## What you may not get

- **Confidential data.** When a conversation read a system of the level **Confidential** or **Restricted** ([Keep sensitive data on your own models](../admin-guide/security-levels.md)), the message outside Tinfirm says only that the agent has something for you, with a link. Your inbox has the text.
- **Too many.** An agent can notify at most 10 times an hour in one conversation. After 50 messages in a day, the rest stay in your inbox.
- **Shadow mode.** A trigger in [shadow mode](triggers.md#shadow-mode-let-an-agent-work-without-acting) sends nothing outside Tinfirm: its agent's messages are in the inbox only.
- **Old news.** A message that could not be delivered is tried again for 24 hours, then given up. It is in your inbox all the time.

A question or an approval an agent waits for does not notify you by itself: it is in your inbox. Ask the agent to notify you when it needs something.

## When you leave a company

Your connections and the messages in Tinfirm are deleted when you leave the company. Emails and chat messages you already got stay where they are.
