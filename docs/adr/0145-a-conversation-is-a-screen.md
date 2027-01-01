# ADR-0145: A conversation is a screen of its own, and the app installs on a phone

- Status: Accepted
- Date: 2027-01-01
- Decided by: the owner. On 2027-01-01 they asked for a frontend that is easier to find one's way in: "On mobile the scroll is sometimes broken and lot of information not accessible without long scrolls. Start with conversation list view and conversation detail", and to install the app on a phone. They asked for designs first, and chose "Build it as drawn", with the last question or answer on each row of the list.
- Changes: `ConversationSummary.lastLine` (`LastLines`, no migration); the web app's shell (`PhoneNav` in place of the drawer), its conversations list and conversation page (`Conversations` is now the page's parent), `ThreadScroll`, `OwnAnswer` and `InstallApp`; the web manifest's maskable icon and `index.html`'s viewport; [DESIGN.md](../../DESIGN.md) (Layout, Navigation, The Thread, Composer); the [user guide](../../docs-site/content/user-guide/conversations.md); CONVENTIONS §15.7

## Context

The conversations list and the conversation page are the two pages people use every day. Both were long documents that the browser's window scrolled, and on a phone that failed in four ways:

- **The list forgot its place.** Going back from a conversation built the list anew, at its top.
- **A conversation opened at its first message.** The newest answer was a long scroll away, and the files, the cost and the repositories were in a sheet behind "Details", in one long column again.
- **The page moved by itself.** While an agent wrote, a reader within 160 px of the end was pulled back to it, and the message box and the pinned card above it changed their height as the reader scrolled.
- **Every other page was two taps away**, in a drawer behind a small button at the top.

A row of the list said which agent, which state, how many turns and what it cost, but not what was said, so people opened conversations only to see whether they mattered.

The app had a manifest and icons since ADR-0133, for notifications on an iPhone. Nothing in it said that it can be installed.

## Decision

1. **The list and a conversation are screens, not documents.** Their heads and the message box stay, and only the rows or the thread scroll. The other pages scroll with the window, as before.
2. **The list stays while a conversation is open.** The conversation is a child route of the list. Under 1440 px it covers the list, and the way back shows the same rows at the same place. From 1440 px the two stand side by side.
3. **A conversation has three parts: the conversation, its files and its details.** On a phone each is a tab that keeps its place. From 1024 px the files and the details are one column beside the thread. The details are one row per subject, which unfolds: a phone shows all of them at once.
4. **Nothing but the reader moves the thread while they read.** It opens at what waits for the reader, else at the newest answer. It follows its end only while the reader is at the end (within 24 px), and lets go when they scroll up or unfold something. A button leads back to the end. What waits for the reader out of view is one line above the message box, over the thread and not in its flow, so that the thread keeps its height.
5. **A page has one box to write in.** A question's own answer is an option of its card. The option hands the message box to the card, and what is written there answers that question.
6. **On a phone a bar at the bottom replaces the sidebar**: Inbox, Conversations, a new conversation, Agents, and More, a sheet with every other page, the company and the account. An open conversation covers the bar, and its back arrow leads to the list.
7. **A row of the list says what was said last** (`ConversationSummary.lastLine`): the oldest open question or approval, else the newest answer or message, as one line of plain text of at most 160 characters. The server writes it from what it stores, with no model and no new column. It is null where the list must not show content: in another person's conversation, which an Owner opens to read, on record, and after retention or an erasure removed it. The tools for AI clients do not carry it.
8. **The app offers to be installed**, in More on a phone. Where the browser can install it, one button does. On an iPhone or iPad the card says which two taps do. It shows only where the app can be installed and is not yet. There is no offline copy: everything in Tinfirm is live, and a cached page would show a state that is no longer true. The worker for notifications stays the only one.

## Consequences

- A reader sees what an agent asks or answered without opening anything, and answers from the newest entry.
- The list takes one more query for the messages and one for the decisions of its rows, both bound to the page's rows.
- An Owner who lists everyone's conversations sees their titles, as before, and nothing else of what was said.
- A browser without `beforeinstallprompt` that is no Safari on an iPhone or iPad (Firefox on a phone, say) gets no card; its own menu may still install the app.
- Installing needs the server on HTTPS, as every production install has.
- The strip behind an Android phone's gesture bar follows the phone's light or dark setting, not the theme picked in Tinfirm. Chrome paints it with the manifest's `theme_color`, one colour for both themes, which a page cannot change; so the manifest has none.

## Alternatives

- **A native app**, or one in a shell such as Capacitor: two stores, a release of its own, and the same pages inside. What the owner asked for, an icon on the phone and a full screen, the browser gives.
- **Keeping the window's scroll and restoring its position**: the list would have to read all of its pages again before it can scroll back, and the browser's own bars would still move the message box.
- **A summary of each conversation written by a model**: a cost for each turn and one more text to keep from people who may not read it.
