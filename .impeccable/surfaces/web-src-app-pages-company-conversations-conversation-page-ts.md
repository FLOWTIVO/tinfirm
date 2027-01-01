---
version: 1
slug: "web-src-app-pages-company-conversations-conversation-page-ts"
primary_target: "web/src/app/pages/company/conversations/conversation-page.ts"
related_targets: ["web/src/app/pages/company/conversations/conversation-header.ts","web/src/app/pages/company/conversations/message-list.ts","web/src/app/pages/company/conversations/conversation-turn.ts","web/src/app/pages/company/conversations/live-turn.ts","web/src/app/pages/company/conversations/composer.ts","web/src/app/pages/company/conversations/conversation-side.ts","web/src/app/pages/company/runs/transcript-items.ts","web/src/app/shell/shell.html","web/src/styles.css"]
---

## Direction contract

THESIS: A conversation is a thread with the agent doing the work. The page refuses the category default: a dark zinc sidebar dashboard of tables and status badges in the shadcn style.

OWN-WORLD: Sage ground (#edf1ea, dark #111511) under white rounded sheets (#ffffff, dark #1a1f1a). Deep green (#1d6a4d, dark #72d3a8) marks the agent and primary actions. Warm orange (#b8430d, dark #ff9f6b) marks only "needs a human", and only for the reader who must act. Pill chips, 16px bubble radii, 14px cards, a 20px sheet for the conversation, no hard borders on the canvas. Figtree for all UI text; DM Mono only for code, paths, keys and numbers. Lucide icons.

STORY: The visitor sees what the agent is doing and whether it waits on them, reads what was said and done, answers its questions and approvals in place, and writes in the same thread to steer it, even while a turn runs.

FIRST VIEWPORT: The page is a screen: only the thread scrolls (ADR-0145). One header row: a back arrow, the title on one line, under it the state ("Working" green, "Needs you · Question" orange) and the agent, and the menu (Rename, Cancel turn, Retry or Continue, End conversation). Below lg three tabs: Conversation, Files, Details. The thread opens at what waits for the reader, else at the newest answer: people's messages as bubbles, yours green on the right; each turn as the agent speaking from the left without a bubble (a name line, its work folded into "Worked for 6m 12s, 14 steps", its answer as plain Markdown, what it made as chips, its decision cards in place); the live turn's "Working" line. The message box is one row at the foot, with one "Needs you" line over the thread's end while the reader's open cards are out of view. Right column 18.5rem from lg: files, then the details as rows that unfold. From 90rem the list stands at the left.

FORM: Direction "Thread". Signature interaction: steering the agent by writing in the thread; a message sent while a turn runs reaches the agent after its current step, or in the next turn (ADR-0060).
