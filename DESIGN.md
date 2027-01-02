---
name: Tinfirm
description: A self-hosted platform for AI agents, where every job reads as a thread with the agent doing the work.
colors:
  sage-ground: "#edf1ea"
  sheet: "#ffffff"
  ink: "#1b221c"
  moss-muted-text: "#56635a"
  agent-green: "#1d6a4d"
  agent-green-foreground: "#ffffff"
  human-orange: "#b8430d"
  human-orange-foreground: "#ffffff"
  human-soft: "#fdeadf"
  bubble-me: "#1d6a4d"
  bubble-me-foreground: "#ffffff"
  sage-secondary: "#e3eadf"
  sage-muted: "#f1f4ee"
  sage-accent: "#e8eee4"
  sidebar-accent: "#dfe7da"
  hairline: "#dae2d6"
  field-stroke: "#ccd6c8"
  logo-stem: "#4fae86"
  success: "#1f7a45"
  warning: "#9a5a00"
  destructive: "#b42318"
  night-ground: "#111511"
  night-sheet: "#1a1f1a"
  night-popover: "#1f251f"
  night-ink: "#e5ebe4"
  night-muted-text: "#9aa79b"
  night-agent-green: "#72d3a8"
  night-agent-green-foreground: "#0b1f16"
  night-human-orange: "#ff9f6b"
  night-human-orange-foreground: "#2a1206"
  night-human-soft: "#3a2418"
  night-bubble-me: "#244a3a"
  night-bubble-me-foreground: "#e6f5ec"
  night-hairline: "#29312a"
  night-field-stroke: "#354036"
  night-logo-stem: "#3f8c6b"
  night-success: "#6cc592"
  night-warning: "#f2b24c"
  night-destructive: "#f28b80"
typography:
  headline:
    fontFamily: "'Figtree Variable', ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.025em"
  title:
    fontFamily: "'Figtree Variable', ui-sans-serif, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 700
    lineHeight: 1.5
  body:
    fontFamily: "'Figtree Variable', ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.625
  label:
    fontFamily: "'Figtree Variable', ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.333
  mono:
    fontFamily: "'DM Mono', ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.333
    fontFeature: "normal"
rounded:
  md: "8px"
  lg: "10px"
  bubble: "16px"
  xl: "14px"
  2xl: "18px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  2xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.agent-green}"
    textColor: "{colors.agent-green-foreground}"
    rounded: "{rounded.full}"
    padding: "0 16px"
    height: "36px"
  button-outline:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.full}"
    padding: "0 16px"
    height: "36px"
  button-outline-hover:
    backgroundColor: "{colors.sage-accent}"
  button-ghost-hover:
    backgroundColor: "{colors.sage-accent}"
    textColor: "{colors.ink}"
  button-destructive:
    textColor: "{colors.destructive}"
    rounded: "{rounded.full}"
  input:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: "4px 12px"
    height: "36px"
  card:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.xl}"
    padding: "16px"
  bubble-agent:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.bubble}"
    padding: "9px 14px"
  bubble-me:
    backgroundColor: "{colors.bubble-me}"
    textColor: "{colors.bubble-me-foreground}"
    rounded: "{rounded.bubble}"
    padding: "9px 14px"
  chip-status:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.full}"
    padding: "0 10px"
    height: "24px"
  chip-needs-human:
    backgroundColor: "{colors.human-soft}"
    textColor: "{colors.human-orange}"
    rounded: "{rounded.full}"
    padding: "0 10px"
    height: "24px"
  decision-card-open:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    borderColor: "{colors.human-orange}"
    rounded: "{rounded.xl}"
    padding: "12px 14px"
  composer:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "26px"
    padding: "3px"
  nav-item-active:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: "8px 10px"
---

# Design System: Tinfirm

## Overview

**Creative North Star: "The Thread"**

A conversation is a thread with the agent doing the work ([PLATFORM.md §8.1](docs/PLATFORM.md#81-conversations)). The app sits on a soft sage ground, and every piece of content is a white rounded sheet laid on it: a list, a group of the inbox, the thread of a conversation and the side column beside it, the run's transcript. A thread is one sheet that reads like a calm, flat transcript: people speak in bubbles, yours from the right in green, and each turn is the agent speaking from the left, without a bubble: a name line, its work (folded once the turn is over), its answer as plain text and a thin status line. A decision the agent needs sits in the thread where it was raised, as a card answerable in place, and one line above the message box leads to it while it is out of view. Inside the work the agent's thinking reads in full in quiet italics, and its tool calls and log lines fold into one muted sentence per stretch ("Ran 5 commands, read 2 files"), so the machinery never outshouts what was said. The run page draws the same rows, so a run reads the same everywhere.

Density is moderate and calm: 14px body text, 15px in the thread, 20px gaps between sheets, soft hairlines instead of rules. Colour is scarce and semantic. Deep green is the agent and the primary action; warm orange is reserved for the one thing a human must act on. Everything else is sage-tinted neutral. The system explicitly refuses the category default: a dark zinc sidebar dashboard of dense tables and status badges.

Light is the default theme; dark (`.dark` on `<html>`) is a full parallel palette on a near-black green ground, not an inversion.

**Key Characteristics:**
- Sage ground under white rounded sheets; sheets separate by tone, with only a hairline in the border tone.
- Deep green for the agent and primary actions; orange only for "needs a human".
- Pills everywhere a thing is a status, a phase, a choice or an action; 16px bubbles for speech; 14px sheets for containers; 20px sheets for a conversation and the run's transcript.
- Figtree for all UI text, DM Mono only for code, paths, keys and numbers.
- Lucide line icons, never glyphs or emoji.
- No raster imagery: the only bitmap the app ships is its 180px home-screen icon; avatars are initials on colour tiles. An image a person or an agent added (an attachment, a picture in a document) shows as content, never as decoration.

## Colors

A sage-tinted neutral world with exactly two voices: green for the agent, orange for the human decision.

### Primary
- **Agent Green** (agent-green; dark: night-agent-green): the agent's colour and the primary action. Agent initials tiles, primary buttons, the "Working" state of a conversation and the live "Working" line of its turn (pills at 10% tint, a pulsing dot), the "Live" pill and the current phase chip of a run, the running call's spinner, links in rendered Markdown, the focus ring, the text caret, selection tint (22%) and native `accent-color`.
- **My Bubble** (bubble-me; dark: night-bubble-me): the fill of your own messages. It shares Agent Green in light mode and drops to a deep muted green in dark mode so a long run of your own messages does not glare.

### Secondary
- **Needs-a-Human Orange** (human-orange; dark: night-human-orange): the only warm colour. It marks where the reader must decide or act: an open decision card they may decide (its border and its kind), the "Needs you · Question" state of a conversation that waits on them, the "Needs you" rows and count of the inbox and the sidebar's badge, the "Needs you" strip pinned above the composer, a Connect card or a part of who acts and who pays that the reader acts on, the option a person picked in a question, and a turn that ended blocked.
- **Human Soft** (human-soft; dark: night-human-soft): the tinted ground behind orange text in pills and badges and in a picked option.

### Neutral
- **Sage Ground** (sage-ground; dark: night-ground): the page and sidebar background. Content never sits on it without a sheet.
- **Sheet** (sheet; dark: night-sheet, popover night-popover): cards, the thread, the side column, other people's bubbles, inputs, outline buttons, the active nav item and the picked pill of a choice.
- **Ink** (ink; dark: night-ink): body and heading text.
- **Moss Muted Text** (moss-muted-text; dark: night-muted-text): metadata, labels, timestamps, placeholders of fields and of the message box, its hint, Tinfirm's notes, the sentences of tool call groups and a turn's status line.
- **Faint** (`--faint`: #637067; dark #839086): quieter than muted yet at least 4.5:1 on the ground, cards and muted fills (WCAG AA), for the dots between the parts of a meta line, the icon in a search field, and a budget bar at rest.
- **Code, Diff Add, Diff Del** (`--code` #f1f4ef / dark #131713, `--diff-add` #e3f1e8 / #1c3326, `--diff-del` #fbeceb / #3a1d1b): an opened tool call and its diff lines, a tool call's arguments on a decision card, code in a decision's request.
- **Sage Secondary / Muted / Accent** (sage-secondary, sage-muted, sage-accent, sidebar-accent): tonal steps for neutral pills and tiles (secondary), code and quote grounds, the track of a segmented control, neutral state chips and the typing indicator (muted), and hover fills (accent, and sidebar-accent in the sidebar).
- **Hairline** (hairline; dark: night-hairline): the one border tone for sheets and dividers.
- **Field Stroke** (field-stroke; dark: night-field-stroke): input, textarea and select borders, a dashed slot; also the scrollbar thumb.

### Status
- **Success** (success; dark: night-success): completed turns, succeeded runs, done plan steps, diff additions, a reachable system, online runner hosts, a verified audit chain.
- **Warning** (warning; dark: night-warning): reconnecting streams, lost runs, a turn stopped at its time limit (in its status line), rate limits, a budget near its limit, a context window nearly full, soft configuration warnings.
- **Destructive** (destructive; dark: night-destructive): failed turns and runs, failed calls, diff removals, an unreachable system, and the destructive button (text on a 10% tint, never a solid red fill).

### Named Rules
**The Two Voices Rule.** Green belongs to the agent and to "do it"; orange belongs to "a human must decide". No third accent. States map accordingly: a conversation the agent works on is agent green ("Working"); one that waits on the reader (a question, an approval, a review, an account) is human orange; a completed turn is success green and a failed one destructive; a conversation waiting on a runner, a budget or another person, an idle, new, cancelled or ended one, and a turn stopped at its time limit stay neutral in their state chip.

**The Scarce Orange Rule.** Orange appears only where the reader is waited on. If nothing on the screen needs them, no orange is visible: a decision someone else decides reads "Waiting for …" without orange, a conversation that waits on its person is neutral to the Owner reading it ("Waits for Ana · Question"), and a decided or cancelled decision loses its orange.

## Typography

**Body Font:** Figtree Variable (with ui-sans-serif, system-ui fallback)
**Mono Font:** DM Mono 400/500 (with ui-monospace, SF Mono, Menlo fallback)

**Character:** Figtree is round, friendly and legible at small sizes, which suits a conversational surface; DM Mono is its quiet technical counterpart, used only where the content is literally machine text. Both are bundled with the app, never loaded from a CDN.

### Hierarchy
- **Headline** (700, 1.5rem, 1.25, tracking -0.025em): page titles (`app-page-header`), balanced wrapping. The run page's and the new conversation's titles are 1.25rem below `sm`. A conversation's title is one truncated line of 1rem (1.0625rem from `lg`), with the state under it.
- **Title** (700, 1rem): section headings inside a page ("Needs you", "Stopped", "Notices" in the inbox). Card titles use weight 500. The headings of a conversation's files ("Made by the agent", "Added by you") are semibold 0.8125rem with their count in muted mono; a row of its details has its name in semibold and a muted line under it.
- **Body** (400, 0.875rem, 1.625): Markdown, table cells; 0.9375rem in the thread and its bubbles. Bubbles cap at 85% of the thread's width, the agent's answer at 66ch.
- **Label** (600, 0.75rem): field labels, chip and pill text, the state chip, the labels of a decision's request. Sentence case.
- **Mono** (400, 0.75rem, tabular numbers): conversation and subject keys (SHOP-241-1, SHOP-241), branch names, SHAs, failure classes, token counts, costs, durations and elapsed timers, the targets of tool calls, repository names and network hosts, keyboard hints.

### Named Rules
**The Mono Is Machine Text Rule.** DM Mono is for code, paths, keys and numbers only. Never for headings, labels or decoration.

**The Sentence Case Rule.** Labels and chips are sentence case at 0.75rem semibold. No uppercase tracked micro-labels above headings.

## Layout

An app shell: from `md` a 14rem sage sidebar (no border, same ground as the page), which folds to a 3.75rem rail of icons, and the page beside it; on a phone a bar at the bottom replaces the sidebar (Navigation). No bar stands above a page: its title says where the reader is.

The app has nine places ([ADR-0146](docs/adr/0146-nine-places-in-the-menu.md)), and their pages are made of the same few parts (`web/src/app/shared/place/`):

- **A place's page** (`app-place-page`), at most 1128px wide: a 56px row with the place's name at 1.5rem bold and its actions, an icon or two and one green button; the place's tabs, where it has more than one page; a row of filters, pills with counts; then what scrolls. On a phone what scrolls is one white sheet from edge to edge, or 14px cards on the ground; on a computer the sheets are 14px cards.
- **One open thing** (`app-thing-page`), a white 20px sheet 12px from the window's edges, the whole screen on a phone: a 60px row with the back arrow (a cross beside the list), its name at 1rem bold over one line of its state, and its actions, the rare ones behind three dots; at most four tabs, 44px high on a phone; what scrolls; from `lg` its facts in an 18.5rem column; and where there is one main action, a foot with it, at the thumb. It covers the phone's bar. A panel on a phone also closes with the phone's own way back.
- **Beside each other:** a list stays while one of its things is open, under it, so that the way back leads to the same place; from 90rem it stands beside it in a 22.5rem column (`app-list-and-page`). What opens an item of its own list (the inbox, the drafts) stands beside it from 72rem. The list of the settings needs less room and stands beside its section from 72rem: there one section is always open.
- **A place whose pages are a list on a phone** (Instance): the pages are tabs on a computer; a phone begins with the list of them, each with a line of how it stands, and a page there is one open thing with the way back to the list.

A page that is not yet made of them opens with a page header (the title, a one-line description, and the page's actions at the right from `sm`) under the tabs of its place, pads 16px on a phone and 32px from `md`, is up to 72rem wide (100rem for a run and the trigger editor), stacks its sheets 20px apart and scrolls with the window.

- **Screens.** The conversations list and a conversation are screens, not documents ([ADR-0145](docs/adr/0145-a-conversation-is-a-screen.md)): each is as tall as the window; its head stays, and only its rows or its thread scroll. Every other page scrolls with the window.
- **The conversation page** (`conversations/:conversationId`): one 20px sheet, 12px from the window's edges (the whole screen on a phone): the header, then the thread with the message box at its foot. From `lg` an 18.5rem column beside the thread holds the files, then the details, and scrolls on its own. Below `lg` the thread, the files and the details are three tabs of equal width under the header ("Conversation", "Files" with its count, "Details"), 44px high, the open one underlined in green; each keeps its place. The details are one row per subject, its name and what matters of it in a few words, which unfolds in place: what the conversation is, who acts and who pays (open from the start), who can read it, repositories and network, cost, turns.
- **Beside each other:** the list stays as it is while a conversation is open, under it, so that the way back leads to the same place. From 90rem it stands beside the conversation in a 22.5rem column, and the back arrow becomes a cross.
- **The conversations list**: a title row ("Conversations", "New conversation"), a row of pills (All, Needs you and Working with their counts, Open, Ended, Waiting for a runner) with "Filter" at its end, the picked filters as green-tinted chips that take themselves away, and one 14px sheet of rows (edge to edge on a phone): what needs the reader first under its heading, then the others. "Filter" opens a sheet, from the bottom of a phone and from the side of a wider screen: Agent, Trigger and, for everyone's, Person; the list or its subjects; and for the Owner "Mine" or "Everyone's". A row is the agent's tile, the agent with the subject's key and the time in muted text, the title in semibold, and one line of the state and what was said last. In a wide list the agent, the time and the cost have columns of their own.
- **The inbox**: a place's page whose filters are a segmented row (All, and each group with its count) over one sheet with up to three groups, each under its heading with its count: Needs you, Stopped and Notices. A row is the tile of the agent, or of the kind for what no agent asks; who asks with the conversation's key and the time, in muted text; what it is in semibold, in at most two lines; and one line of its state and the conversation. It opens in the inbox: from 72rem beside the list, which is then 22.5rem wide, with "Later" at the foot to go on to the next; below that in a panel over it. Nothing is decided in the row. Retry, Continue and the cross that dismisses a notice stand at the row's end. What was settled collapses to a muted line of what was done, and beside the list the next item opens.
- **Security**: three tabs of one place. **Findings** are a list beside the open one, under Open, Confirmed and Not a problem; a finding says in one tinted notice how serious it is and what its rule looks for, then the run, what the rule saw and the log's entries as settings rows, and is decided at its foot. **The audit log** reads as sentences: who in muted text, what in semibold, the time and the entry's number in mono at the end; its codes, ids and hashes are in the entry's panel. One line over the list says whether anything was altered. **The kill switches** are one card that stops every agent, then a row for each switch that is on, with Resume at its end.
- **The line over every page** while every agent of the company is stopped: full width, a red 10% tint over the card's white, an octagon, one sentence that says who and why, and Lift for who may. It is the one line that stands over a page.
- **The run page**: a page with a way back to its conversation, under its title how the run stands with its turn, time and cost. One calm column of 40rem: what came of it on a green ground (on human soft when it cannot go on without a person), then three bars (Preparing, Working, Pushing) while it runs, and its steps, a line each, which open in place. The facts (for whom, paid from what, where it ran, branch, cost, tokens, the context as a meter, each repository with its git result) are a column beside it from `lg` and the tab "Details" below. While it runs the page follows the newest step; who scrolled away has "Newest" at the foot. Its main action is at the thumb on a phone: "Cancel the run", or "Try again" with "Ask why".
- **An agent and a skill** open beside their list, with at most three tabs. The index of what there is to set or read is a list of settings (`app-section-index`), each with what it is now: on a phone each opens as a screen of its own, from `lg` beside the index, in an 18.5rem column of the same sheet.
- **The agent editor** (`agents/new`, `agents/:agentId/edit`): one sheet with the same index, the open section beside it, and from `xl` a third column of what changes. Save opens a panel that lists what changes and says who must accept it.
- **Sectioned pages** (the trigger editor): a section index at the left from `lg` (15rem), sticky at the top, beside the open section; below `lg` the index is the phone's first screen, from which each section opens on its own. It puts "Before you save" in an 18.5rem column of its own from `xl`, and below `lg` behind a sticky save bar.

Spacing rhythm is on a 4px base: 8px inside clusters, 12-16px inside sheets, 20px between sheets and card padding on desktop, 24px between the entries of a thread and between the groups of the inbox.

## Elevation & Depth

Depth is tonal first: white sheets on sage ground, with hairlines in the border tone. Shadows are soft, dark-only (black at low alpha), with negative spread, and appear for two reasons: to lift speech or a picked option a hair off its ground, and to float things over content.

### Shadow Vocabulary
- **Bubble lift** (`box-shadow: 0 1px 2px rgb(0 0 0 / 0.06)`): other people's bubbles on the thread's sheet.
- **Button press** (`box-shadow: 0 1px 2px rgb(0 0 0 / 0.08)`): primary buttons only.
- **Active nav** (`box-shadow: 0 1px 3px rgb(0 0 0 / 0.08)`): the active sidebar item, the current row of a section index, the selected pill of a tab row, a segmented control and the inbox's filters: a white sheet on the ground or a muted track.
- **Floating control** (`box-shadow: 0 6px 16px -4px rgb(0 0 0 / 0.2)`): the "Latest" button over the run's transcript, and the round arrow over a conversation's thread, while the reader has scrolled up from its end.
- **Action bar float** (`box-shadow: 0 10px 30px -12px rgb(0 0 0 / 0.25)`): the sticky bars that float at the foot of a page or a dialog: the unsaved-changes bar of a person's settings of an agent and the trigger editor's save bar below `lg`. A conversation's composer sits inside its sheet and floats on nothing.
- **Entry sheet** (`box-shadow: 0 12px 32px -12px rgb(0 0 0 / 0.15)`): the card of the entry pages: sign in, no company yet, the consent page, the chat and Gmail links, a page that does not exist.
- **Menu** (`box-shadow: 0 12px 32px -8px rgb(0 0 0 / 0.18)`): dropdown menus and popovers (the audit log's suggestions, who read a conversation).
- **Dialog** (`box-shadow: 0 24px 48px -12px rgb(0 0 0 / 0.25)`): dialogs and alert dialogs. Sheets (the conversations' filter, the phone's "More") use Tailwind's `shadow-lg`.

### Named Rules
**The Tone Before Shadow Rule.** A sheet on the ground separates by colour and a hairline; it does not get a shadow at rest. Shadow is for speech, for the picked one of a set, and for things floating over other content.

## Shapes

One base radius (0.625rem) scales the whole system through the spartan preset: 8px for inline code, kbd and the 20px agent tile of a name line; 10px for fields, selects, nav items, code blocks, an opened tool call and the 32px tiles of the inbox; 14px for cards, sheets, dialogs, decision cards and the inbox's groups; 18px for the floating action bars; 20px for a conversation and the top of a sheet from the bottom; 26px for a conversation's message box. Everything that is a status, a phase, a chip, a choice or a button is a full pill. Speech bubbles are 16px with one tight 8px "tail" corner at the top, on the speaker's side: top-left for other people, top-right for you. The typing indicator keeps its tail at the bottom left.

Borders are 1px hairlines in the border tone, never dark. Dashed hairlines mean "not there yet": empty states, the steps a run or a setup has not reached (the steps of registering a system or of an erasure), a transcript that retention removed, and the slot that adds something (a skill to add to an agent).

## Logo

The mark is **Ti**, drawn in the same pills as the rest of the system. The T is two sheets: its bar in Agent Green laid over its stem in Logo Stem (logo-stem; dark: night-logo-stem), with a 2-unit cut between them. The i is a Logo Stem pill under a Needs-a-Human Orange dot that sits on the bar's line. Beside the mark, the wordmark "tinfirm" is a lowercase monoline in Ink with round caps, its second i dotted in orange. The two dots say the product in one picture: green does the work, orange is where a person is needed. Drawn on a 64-unit grid: the bar 36×14, the stems 14 wide, gaps of 2 and 4 units. One component draws both: `<app-logo>` (`web/src/app/shared/logo.ts`), sized by its host's height.

- **Where:** the entry pages show the mark above their heading, and the Outlook pane where a sign-in stands alone in it; the sidebar header shows the mark and the wordmark, quiet, linking home; the favicon is the mark.
- **Small sizes:** at 32px and under, the cut disappears and the T and the i are one green, under the orange dot (the favicon).
- **Backgrounds:** never two letters on a dark rounded tile, which reads as a design-tool app icon. The app icon is the mark on a sage square.

### Named Rules
**The Quiet Logo Rule.** Inside the app shell the logo is quiet: the mark's dot turns Agent Green and the wordmark's Ink, so the Scarce Orange Rule still holds. The orange dots appear only on the entry pages and outside the app.

## Components

### Buttons
Soft, round and confident.
- **Shape:** full pill (9999px), semibold 0.875rem.
- **Primary:** agent green fill, white text, 36px tall with 16px side padding (sm 32px, lg 40px, xs 24px; icon buttons are circles of the same heights), with the button-press shadow. Hover drops to 90% opacity of the fill.
- **Hover / Focus:** 3px focus ring in the ring colour at 50%; a 1px press-down on active.
- **Outline:** white sheet with hairline border; hover fills with sage accent.
- **Ghost:** transparent; hover fills with sage accent.
- **Secondary:** sage secondary fill.
- **Destructive:** destructive text on a 10% destructive tint (20% on hover), never a solid red fill.
- **Link:** green text, underline on hover.
- **On a phone** (below `md`): the default size is 44px tall, an icon button a circle of 44px, and the small size 36px.

### Chips
- **Status chip:** a pill 24px tall, 0.75rem semibold, with a hairline border, for a run's status and a system's. A run's status tints it: queued and cancelled stay white, running is green 10% with green text and a live dot (a hollow ring while queued), succeeded, failed and lost keep the white ground with success, destructive or warning text and a border of that tone at 40%. A system reads "Not tested yet" (neutral), "Reachable" (success) or "Unreachable" (destructive, the last error as its title), and "Paused" beside it.
- **State chip** (a conversation's header) and **waiting-on badge** (its row in the lists): who the conversation waits on, as a 24px pill without a border: "Needs you · Question" (or Approval, Review, Account) on human soft with orange text, only for the reader who must act; "Waits for Ana · Question" muted for anyone else, and in the header "Waits for Analysts · Review", orange for a member of the team who decides it; "Working" at green 10% with a pulsing dot; "Waiting · Budget spent" and the other reasons a runner waits, muted; "Turn failed" at destructive 10%; "Stopped · Time limit" muted. The header adds "Cancelled", "Agent paused", "Idle", "New" and "Ended", all muted. In the lists the badge leads with a crossed circle, a pulsing dot, a dot or a clock, and its title says since when.
- **States** (`app-state`): a 6px dot and a word in its colour, in the last line of a row: orange for what needs the reader ("Approval", "Question", "Connect Jira"), red for what failed, muted for the rest.
- **The stream's state** (the run page): nothing while it is live; "Connecting…", "Reconnecting…" (warning) or "Updates stopped" with Try again (destructive) as a line over the steps.
- **Stages** (the run page, while it runs): Preparing, Working and Pushing as three bars with their names, the ones passed and the current one green, the current one lighter. The steps of registering a system and of an erasure are 24px pills in a row: the current one filled green, the ones passed on muted ground with green text and a check, the ones to come with a dashed hairline.
- **Run events** (one renderer, `web/src/app/pages/company/runs/transcript-items.ts`): a turn's work in the thread is drawn as rows, without pills. What the agent said is plain Markdown at 15px, up to 66ch; its thinking reads in full in 14px muted italics; every stretch of tool calls and log lines is one group (Groups, under The Thread), a lone call or log block a group of one; a git step is a 13px muted line with its icon (branch, commit, upload), what happened ("Checked out agent/SHOP-241-1", "Pushed agent/SHOP-241-1 (2 commits)"), the folder and the SHA in mono; the plan is a list-checks line with "2 of 5" and check, circle-dot and circle items (the step in progress in ink and green only while the run is live); a rate limit is a warning line with a clock; an error a destructive line with a circle-x and its failure class in words in front. The run page draws the same events as steps (`run-steps.ts`): an icon, what happened in words, its time at the end, and a second quiet line; reads in a row are one step, and a step opens to its output or its diff. The thread leaves phases, commits and pushes to the turn's status line and shows a plan only while the turn is live.

### Cards / Containers
- **Corner Style:** 14px.
- **Background:** white sheet (dark: night sheet).
- **Shadow Strategy:** none at rest (see Elevation & Depth).
- **Border:** 1px hairline.
- **Internal Padding:** 16px (12px for the small size); page sheets use 20px. Card footers sit on muted at 50% with a top hairline.

### Decision card
A decision ([PLATFORM.md §8.2](docs/PLATFORM.md#82-decisions)) as a 14px sheet with a hairline and 12px 14px padding, answerable where it stands: in its conversation's thread, and in the inbox, where the open item is the card without its frame and title line: what is asked as its heading ("Comment on SHOP-241?"), a box of facts (Tool, System and as whom, Why), what it would write, as it is sent, in a box of its own with the whole call folded under it, and the actions at the foot, the main one last. Its title line names the kind ("Question", "Approval", or "Review" for a trigger's result) in semibold and, in muted text, who wants what ("Business analyst wants to open a change request on acme/shop"). A 12px muted line under it says how long it has waited, or when it was raised once decided. Then the question in Markdown (13px), and for an approval its request in a bordered box: a tool call's What, System, Runs as and its arguments folded; a repository; a network host; a change request; a result's summary and exactly what would be written to the issue; and why, in the agent's words. The options of a question are rows of a full width, each with a round mark, 44px high; in a conversation "My own answer" is the last of them and hands the message box to the card, which then names the question, so that a page has one box to write in; a repository approval picks "Read only" or "Read and write"; elsewhere a free answer; a note; and the actions as small pills, the primary one green: "Send answer"; "Approve" or "Deny"; "Allow for this conversation", "Allow for Business analyst, for good" (only for whoever may edit the agent) or "Deny"; "Approve and write it" or "Send back", which needs a note. A muted hint says what happens next, and a team's approval adds that whoever decides first decides for everyone, in Tinfirm and never through an AI client. Open for a reader who may decide, its border and its kind are orange and a picked option turns human soft with orange text. A reader who may not decide sees "Waiting for …" (the person, or "the team Analysts") without orange. Decided or cancelled, its outcome is a muted pill in the title line ("Answered", "Approved", "Denied", "Allowed for the agent, for good", "Approved, written", "Sent back", "Cancelled") and it shows who decided and what, and an approved call's result.

### Draft review
A change that the Setup assistant or the person's AI client proposed ([CONVENTIONS §15.38](docs/CONVENTIONS.md#1538-drafts-of-peoples-ai-clients-and-the-drafts-page-adr-0132)), read in the order a person decides in, never as the request it is. Its head has the title and, in muted text, its kind and who drafted it ("New agent, drafted by Claude Code"). Then the proposer's reason as its words in a muted box ("Why, in … words"); "What it is", a box of facts; and what it does. An agent's reach is a box with a row for each system, repository and host, its tools by title behind **Reads freely**, **Asks you first**, **Asks two approvers** and, in warning, **Writes without asking**, with "Asks first" in orange at the end of a row that asks. A trigger's times are words, its cron never raw. A change is a box for each field, the lines it has now on red with −, those it would have on green with +, and the instructions as a line diff; then what it widens, and what it may do afterwards. The request as JSON is folded at the end. Long text folds after a few lines, and says how many there are.

The foot has one green button, "Apply", with "Edit first" as an outline before it and "Discard" at the far end, a bin on a phone; above them one line says what holds the button, orange only when the person's own tick does. Decided, the outcome takes the page and the focus: a tick, what the person has now, and the next steps as rows (connect the account it needs, try it in a conversation, open it); its foot has "Next draft" in green, "All drafts" and, after a discard, "Restore". The drafts' list, grouped by who drafted them with "Apply all 3" in the group's heading and what was decided folded at the end, stands beside the review from 72rem; below it the two are screens of their own. "Apply all" asks first in a panel that lists what is applied, in order, and what starts at once. In a conversation the drafts are a hairline list whose rows open the same review in a sheet from the right.

In the thread of the Setup assistant, a draft that waits alone is a card with a soft orange hairline: "Draft · nothing is changed yet", the tile, title and kind, up to four facts, and "See all of it" beside a green "Apply". Where the card cannot say all that matters (a write that does not ask, a network host, a trigger anyone may drive, a change of what is there), one line says so and "Review it" stands in place of both. Several are a line each.

### Entry page
What a person meets outside the app (`app-entry-page`): the mark, one question or statement as the heading, and one card of 25rem with the answer, its buttons 46px tall and as wide as the card. The likeliest answer is the green button; the one that refuses is an outline beside it. A warning that bears on the answer stands directly over the buttons, never under them. The version and the theme are quiet, under the card of the sign-in. An address that is no page looks the same.

### The pane in Outlook
320px wide and as tall as Outlook makes it: a 48px head with the mark and a menu, the email it is about as a muted line, then what scrolls, and the message box at the foot. The actions are one list, a line each with its icon, the commonest first. An answer reads as in a thread; a drafted reply is in a box of its own, with "Use as reply" in green.

### Inputs / Fields
- **Style:** white sheet, 1px field-stroke border, 10px radius, 36px tall (44px on a phone; a small select 32px), 0.875rem text from `md` (1rem below, to avoid mobile zoom).
- **Focus:** border shifts to the ring colour plus a 3px ring at 50%.
- **Field** (`field.ts`): the name over the control in 0.8125rem semibold, one muted line of help under it, and what is wrong in destructive behind an icon, once the reader left the field or sent the form. A value to take away stands in a muted field with a button that copies it.
- **Error / Disabled:** destructive border with a 3px destructive ring at 20% (40% dark); disabled at 50% opacity on an input-tinted ground.

### Rows and settings
The parts of a list and of a page's facts (`web/src/app/shared/place/rows.ts`, ADR-0146).
- **Row:** a tile (36px, 10px radius: an agent's initials on green, a person's in a soft circle, the icon of any other thing on sage), a muted 0.8125rem line of who or what kind with the time at its end, the name in 0.9375rem semibold, at most two lines of it, and one line that starts with the state. In a list of 42rem and wider the kind goes under the name, and the state and the time have columns. The whole row is the link; what acts without opening it stands after it.
- **State:** a few semibold words behind a 7px dot, both in the state's colour: orange only where the reader must act, green while it works, success, destructive, warning or muted.
- **Group:** a 40px heading in 0.8125rem semibold with its count, over its rows.
- **Setting:** a line at least 56px tall with the setting's name, its value under it in muted text, and an arrow where it opens what changes it, or the switch itself.
- **Switch** (`switch-row.ts`): a setting that the whole line turns. It saves at once; what it takes away or takes on is asked first. Under the name is one line of what it does, led by its state where it has one.
- **Number** (`number-row.ts`): a setting with a small field at its end, its unit after it. Once it changed, its field's border is green and the line under the name says what it was; what is wrong with it stands under both.
- **Save foot** (`save-foot.ts`): fields never save by themselves. While one changed, the foot of the page says what is not saved yet, with Discard and Save; on a phone only the two buttons. Nothing stands there otherwise. Leaving the page with a change asks first.
- **Opened in place** (`unfold-row.ts`): a setting that is only read, or read rarely, folds: its name and one line of what is inside, and the rest under it once opened.
- **Copy** (`field.ts`): an address, an id or a new key in a field that is read only, with its button to copy it. A secret shown once stands in a panel that says so and closes with "I have copied it".
- **Notice:** a tinted 14px box with an icon, for what must be read first: orange only for what the reader must act on.
- **Measure** (`measure.ts`): a row that compares an amount: the name, the amount at its end in semibold with its limit in muted text ("$38.20 of $50"), and a 5px bar of its share of the largest, or of how much of the limit is used. The bar is Faint; near a limit warning, past it destructive. A wide list gives the bar, the figures and the amount columns. An amount over time is a row of columns in the same neutral tone (`columns.ts`), the highest named.
- **Choice** (`choice.ts`): one of a few ways that each need a line of explanation, as 14px cards with a radio, the picked one with a green border; a line to tick, 50px tall, for picking several out of a list. A short choice without explanations is a segmented control.
- **What a step does** (`points.ts`): before something is taken away or changes what a person may do, its panel says so in short lines, each led by the icon of what it touches, and its button names the step ("Remove Dave", "Make Dave an admin").
- **Panel:** what opens over a page: on a phone a sheet from the bottom with 20px corners, at most 92% of the screen, on a computer a dialog, 27.5, 32.5 or 45rem wide. Its title and its buttons stay, and what is between them scrolls.
- **Fold** (`app-fold`): a setting that opens in its place, with an arrow that turns: for what fits under one line. What needs a screen is a link.
- **Choice pill** (`app-choice-pill`): one of a few values of a row, as a pill that shows the value alone and opens the browser's own list: what a tool may do, a person's role.
- **Find** (`app-find`) and **share with** (`app-share-with`): a search field over the rows that match; what is picked stands above it, each with a cross.
- **File drop** (`app-file-drop`): a dashed 14px box that takes a dropped file or opens the browser's choice, and then names the file with a cross.
- **Rare actions** stand behind three dots: a menu, on a phone a sheet of 48px rows. What takes something away is last, red, after a line.

### Navigation
- **Sidebar:** same sage ground as the page, no border. Its header holds the logo with the button that folds it, and the company with the menu of the reader's others; its foot is the reader's name, which leads to their own pages. Items are 10px-radius rows, 36px tall, 0.875rem, Lucide 16px icons, in groups: Work (Inbox, Conversations, Agents, Triggers) for every member, Company (Systems, Models and spend, People, Security, Settings) for OWNER and ADMIN, and Tinfirm (Instance) for an instance admin (`web/src/app/core/places.ts`). Hover fills with sidebar accent; the place of the page shown becomes a white sheet with the active-nav shadow, semibold text and a green icon. Group labels are 0.75rem semibold muted sentence case. The Inbox carries a human-soft badge with the number that needs the reader (99+ at most). Folded, it is a rail of 40px icons with their names as tooltips, the company's letter at the top, the reader's initials at the foot, and an orange dot for the badge.
- **The tabs of a place** (`app-place-tabs`): words under the place's title, 0.875rem semibold, muted, the open one in ink and underlined in green; 40px tall and 22px apart on a hairline, on a phone 44px on a white strip, sharing its width. They are links; one may carry a human-soft count of what needs the reader on its page. The tabs of one open thing look the same and are a tab list.
- **Tab rows** (a system's page): 36-40px pills on the ground (44px on a phone); the selected one a white sheet with a hairline and the active-nav shadow, the others muted, filled with accent on hover.
- **Section index** (the agent and trigger editors): from `lg` a sticky column of 14px rows, each an icon, the section's name in semibold and a muted line of how it stands; the current row a white sheet with the active-nav shadow and a green icon. Below `lg` the same items are pills in a row that scrolls sideways. Arrow keys, Home and End move along the index where it is a tab list.
- **Segmented control** (`app-segmented`): a choice of a few values as pills on a muted track, the picked one a white pill with the active-nav shadow; each pill is a radio of one group, so the arrow keys move between them. It stretches to the full width on a phone, or scrolls sideways where its pills keep their width. A pill may carry a count.
- **On a phone** (below `md`) a 64px bar at the bottom of the screen replaces the sidebar: Inbox with its badge, Conversations, a round green button for a new conversation, Agents, and More, each a 22px icon over its name, the current one in green. "More" opens a sheet from the bottom: a card that installs Tinfirm where the browser can, the reader's name over "Accounts, notifications, profile", every other place by group, each with its icon and a line of what is in it, and the company, which opens the reader's others in a sheet of its own. While the page is of one of those places, More is the green one. A page opened from a list covers the bar.

### The Thread (signature component)
A conversation's thread holds the people's messages, the agent's turns, the decisions they raised and Tinfirm's notes ([PLATFORM.md §8.1](docs/PLATFORM.md#81-conversations)). It fills the conversation page's main column (Layout), at most 52rem wide, its entries 24px apart at 15px, inside 16px padding (24px from `sm`).

- **Header** (one row, across the page): a ghost back arrow to the list, the title on one line, and under it one muted 13px line: the state with a dot (orange only when the reader must act, green with a live dot while the agent works; not shown when nothing waits), the agent, whose it is when not the reader's ("for Ana"), and from `md` the subject's key in mono. A menu holds Rename, for its person; "Save as a test case", for whoever edits the agent; and for its person and the Owner "Cancel turn" while a turn is queued or runs, "Retry" after a failed or cancelled turn ("Continue" after one stopped at its time limit, which goes on from where it stopped), and "End conversation", which asks first ("End this conversation?", "Keep it open"). What the conversation is stands at the top of its details: the agent's tile and name as a link, its key and branch in mono, the subject as an outline mono pill that opens the issue, the chat that holds it, and "AI client" when its person started it from one.
- **People:**
  - **Your messages:** bubble-me fill, right-aligned, up to 85% wide, 16px radius with the 8px tail top-right; Markdown inside follows the fill. No name line.
  - **Another person's:** a 12px name · time line, then a white bubble with a hairline and the bubble lift, tail top-left.
  - **A comment from the issue** (a trigger's conversation on a tracker): its author's round initials tile, a 12px line with their name, "commented on Jira SHOP-241", the time and a link "on the issue", and a white bubble with a hairline; a webhook's delivery reads "{system} sent about SHOP-241" beside a webhook icon.
  - **Under a message**, a 12px muted note says what became of it: "Waits for the next turn" (a clock), "Sending to Business analyst…", "Business analyst took it while working", "Answers the open questions", or "Not answered: its turn was cancelled".
- **The agent speaking** (a finished turn), in this order, 10px apart:
  - **Name line** (13px muted): a 20px agent-green initials tile at 8px radius, the agent's name in semibold ink, then the time. Which turn it was, why it ran and where are in the status line.
  - **Work**, folded into one row above what the agent said: a chevron, "Worked for **6m 12s**" (the duration in mono ink) and ", 14 steps" in muted. Failed and lost turns start open; the reader can open or fold any finished turn, remembered for the visit. Its events are read only when it is first opened. Folded, what the agent said along the way still shows under the row in the newest turn, and in one without an answer, in plain Markdown at 15px like the answer; an earlier turn keeps it in its work. Open work sits behind a 1px hairline on the left (6px margin, 18px padding), 12px between entries, drawn by the run events renderer (Chips): the checkout, groups, thinking and what it said, and errors the failure does not already say; the agent's last message is left out when it is the answer below.
  - **Groups:** every stretch of tool calls and log lines between two other entries is one 13px muted sentence: the kinds in order of first use ("Ran 5 commands, read 2 files, searched 1, edited 1"), then "· 1 log line" and "· 1 failed" in destructive. While a call runs, a green spinner leads and "· now" and its target follow in mono ink; closed after a failure, the failed call's target follows in destructive. Groups are closed by default, even live. Open, a group lists one row per call indented 22px: a 64px verb (Ran, Read, Searched, Edited, Fetched, Used), the target in mono with an ellipsis, and a note on the right (`+1 −1`, running, stopped, failed). Log lines sit between calls with their level as the verb (the 50 newest, earlier ones on demand). An opened call is one code block (code ground, 10px radius, mono 12px/1.65): the places it touched, its input, its output and its diff, split by hairlines.
  - **What it took while it worked:** the person's messages the turn took after a step (steering, [ADR-0060](docs/adr/0060-steering-a-running-turn.md)), as their bubbles, under its work.
  - **Answer:** what the agent said in the turn, in plain Markdown at 15px, up to 66ch; without a message, a succeeded turn's summary. An earlier turn's answer longer than 18rem is cut under a fade, with "Show all of this answer", so that the thread stays short to scroll. What the turn made stands under it as chips: an icon, the name in mono and what it is, each opening the file or the change request. A turn that ended on its questions has no answer: each question's decision card stands in its place ([ADR-0036](docs/adr/0036-questions-end-a-run-quietly.md)).
  - **Failure** (a turn that ended without a message): "Turn failed" or "Turn lost" in destructive semibold with a circle-x, or "Turn stopped" in warning with a timer for one stopped at its time limit, and the failure class in mono; then the class in words and the cause in ink.
  - **Decision cards** the turn raised, answerable in place.
  - **Status line** (12px muted), with the work of a turn that simply completed and under any other: "Completed" in success with a circle-check, "Blocked" in orange with an octagon, "Failed" in destructive with the failure class, "Stopped at its time limit" in warning, "Lost: the runner stopped reporting" in warning, or "Cancelled"; "Turn 2, a new message, on my-macbook"; "Pushed 2 commits to `agent/SHOP-241-1`" or "No changes"; the change requests as links (`acme/shop#12`, `group/project!7`); the SHA and the cost in mono, the tokens as its title (a settled cost as it is, the server's estimate marked "~" with its label in the title, "subscription" for a turn on a subscription; never the runtime's own figure); View run.
- **The turn running now** closes the thread's turns: the agent's name line, then one 13px line that never wraps, so that it moves nothing under it: "Working" in green semibold with a live dot, the elapsed time in mono, the latest step ("Read src/app.ts"), or the phase before any; three typing dots before the first event. Under it, "Show work", "View run" and which turn it is. "Show work" unfolds its work so far in place, fading in; folded, what the agent has said so far stands in its place. Queued, it says why it waits behind a clock, in the conversation's words where they help ("Waiting for your budget to reset on …" with "Your budget", "Business analyst is paused; its turns wait." with "Open the agent", "Connect the account"), else the server's queue reason. It is the only live stream on the page; when it ends the thread reads the conversation again.
- **Decision cards in place:** a decision raised outside a finished turn (by the turn running now) sits where it was raised, as its card.
- **Tinfirm's notes:** muted 13px Markdown, left-aligned beside an info icon, with the time under it; links read by their words. A note about a result's review that is still open folds to one line with "Show".
- **What the state means**, under the turns, as a 14px card: a failed turn ("The last turn failed: Usage limit reached." on a 5% destructive tint, its class in mono, the cause, the link that fixes it such as "Your budget" or "My settings", and Retry); a turn stopped at its time limit (white, "Continue"); a cancelled turn (Retry, and how many messages it left unanswered); a paused agent; an ended conversation (a lock, read only, its outputs and files kept). Running, queued and waiting on the reader say themselves: the live turn and the cards.
- **Connect cards** (`app-binding-card`), at the end of the thread: what holds the conversation for an account on a system, with what the reader can do (sign in, paste a token, pick a grant); orange only where the reader acts.
- **The composer** of an open conversation stands under the thread, which scrolls without it (Composer). The Owner reading someone else's conversation gets a neutral banner in its place instead: whose it is, that only they write, decide and connect accounts in it, and that the read is recorded.
- **What waits out of view** (`app-pinned-cards`): while none of the reader's open cards is in view, one line floats over the thread's end, above the message box: "Needs you" in orange ("3 need you" for more), the oldest card's words on one line, and its action ("Answer"), which scrolls to the card. A card stands on the page once, where it was raised.
- **Scrolling** (`core/scroll-anchor.ts`): nothing but the reader moves the thread while they read. It opens at what waits for the reader, else at the newest answer. At its end (within 24px) it follows as the turn grows, with instant jumps; it lets go when the reader scrolls up or unfolds something. Away from the end, a round arrow at the lower right leads back to it.
- **Motion:** a live turn's new entries fade in over 160ms with a 4px rise; spinners turn once a second; the typing dots bounce. Reduced motion turns them off.

### Composer
One row at the foot of an open conversation: a white pill (26px radius) with a hairline, a round button that adds a file (for its person), the textarea and a 44px round green send button with an up arrow. The textarea ("Message Business analyst…", 16px, so that a phone does not zoom in) grows with its content, to 15rem or 40% of the screen. Under it a muted 12px line says what becomes of the message, only while that matters: "Business analyst is at work: it takes your message after its current step, or in the next turn.", "Business analyst gets this as a message; its open questions stay open." or "Business analyst gets this as the answer to its open questions and goes on." While questions are open, a box says that the message answers them ("This answers the open question"). When a card handed the box over ("My own answer"), a line above it names the question, with a cross that takes it back. ⌘ or Ctrl with Enter sends. On a trigger's issue it takes only answers, which are posted on the issue too; for a conversation a chat holds, a note says where to write instead. Focus-within adds the ring.

There is no composer outside a conversation. A member starts one with "New conversation" on the conversations page or "Talk to" on an agent, on the new conversation page: the agent as one row at the top, with what it works with or what it lacks under its name, then one large message box with what the message is about and the repositories as chips in its foot, then one line that says who acts and who pays, and Start, at the thumb on a phone. Each of them opens what changes it: a sheet on a phone, a dialog on a computer. Only what holds the start stands between the agent and the message: an account to connect, in orange, or why nobody can pay.

## Do's and Don'ts

### Do:
- **Do** put content on white sheets (14px radius, 1px hairline) over the sage ground; a conversation is one 20px sheet.
- **Do** use agent green for the agent, the primary action and the live state, and nothing decorative.
- **Do** reserve orange for "needs a human", and only for the reader who must act: an open decision they decide, a conversation waiting on them, a Connect card they act on.
- **Do** make statuses, phases, chips, choices and buttons full pills.
- **Do** give speech 16px bubbles with an 8px tail corner at the top, on the speaker's side.
- **Do** take the words of a run's events from the one model (`transcript-model.ts`, `run-step-words.ts`), so a turn in its thread and the run page say the same.
- **Do** set code, paths, conversation and subject keys, SHAs, counts, costs and timers in DM Mono with tabular numbers.
- **Do** use Lucide line icons at 16px (12-14px inside small pills).
- **Do** give every control that acts a 44px target on a phone.
- **Do** honour `prefers-reduced-motion`: the global rule collapses animations and hides the live ping.

### Don't:
- **Don't** fall into the category default: a dark zinc sidebar dashboard of dense tables and status badges.
- **Don't** introduce a third accent or use orange for decoration, branding or "you" chrome.
- **Don't** draw dark or high-contrast borders around sheets; the hairline tone is the only border colour.
- **Don't** fill destructive buttons with solid red; use the 10% tint.
- **Don't** set UI labels or headings in DM Mono, and don't add uppercase tracked eyebrow labels above headings.
- **Don't** use raw Tailwind palette colours or hard-coded hex in components; every colour comes from a token in `web/src/styles.css`.
- **Don't** give sheets a shadow at rest.
