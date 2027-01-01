# ADR-0146: The menu has nine places, and a place has tabs

- Status: Accepted
- Date: 2027-01-01
- Decided by: the owner. On 2027-01-01 they wrote: "The UI is too complicated and hard to navigate. On mobile the scroll is sometimes broken and lot of information not accessible without long scrolls". After the conversation pages (ADR-0145) they asked for the same for the rest of the app, drawn first on one canvas with every screen, and chose "Build it as drawn": every page gets the new look, in one pull request per area.
- Changes: `core/places.ts` in place of `shell/navigation.ts`; the web app's shell, its company switcher and the phone's "More"; `shared/place/`, the parts the pages are made of; the profile page, which takes what the account menu held; the pages outside the app (`pages/entry-page.ts`); the Outlook pane; the sizes of buttons, fields and selects on a phone; [DESIGN.md](../../DESIGN.md) (Layout, Navigation); the [user guide](../../docs-site/content/user-guide/index.md). No address of a page changes here, and nothing in the API

## Context

The menu had grown with the product: a member saw seven items, an admin seventeen, an instance admin 22. Three of them were about who an agent acts as, three about what went wrong, and two about what it all costs. On a phone they were a grid of 14 words, without a hint of what is behind each. The account menu hid four more things behind the person's name, and one page, Spend, had no link for a member at all.

The pages themselves were documents of every shape: some with tabs, some with an index of sections, some with a column at the side. Each was as long as its content, so a phone had to scroll past everything to reach the last thing, and a list forgot its place when one of its things was opened.

## Decision

1. **The menu names nine places.** Work: Inbox, Conversations, Agents, Triggers. Company, for Owners and Admins: Systems, Models and spend, People, Security, Settings. Under the reader's own name: their accounts, notifications and profile. For who runs the server: Instance.
2. **A place with more than one page shows them as tabs under its title**: Agents, Skills and Templates; Systems, Service accounts and Runner hosts; Spend, Budgets and Models; Members, Groups and who left; Findings, the Audit log and Kill switches. A reader sees the tabs they may open, and no tabs where that is one page. The drafts belong to the Inbox.
3. **One table says it all** (`core/places.ts`): the sidebar, the phone's bar, "More", the tabs and the company switcher read it. A page's address says which place it is of.
4. **The sidebar folds to its icons** and keeps the inbox's mark. The bar with the breadcrumb at the top of every page is gone: the title says where one is.
5. **On a phone "More" says what is in each place** on a line under its name, and the companies are a sheet of their own.
6. **There is no account menu.** The reader's name leads to their own pages. The theme, logging out and the version are on the profile.
7. **The Setup assistant is not a place.** It is where one would want it: the first choice of a new agent, a new trigger and a new system, and the first agent of a new conversation. Its address stays.
8. **Every page is made of the same few parts** (`shared/place/`): a list of rows that say who, what and how it stands; one open thing with a way back, its state, at most four tabs and its main action at the thumb; a line for each setting, with its value, that opens what changes it; and what opens over a page, a sheet on a phone and a dialog on a computer. A list stays while one of its things is open, beside it from 1440 px, as the conversations do since ADR-0145.
9. **What acts is 44 px tall on a phone**, by the parts themselves and not by each page.
10. **What the Setup assistant drafts can be applied from the thread** (changes ADR-0127, decision 5, and ADR-0132): a card says what one waiting draft makes and offers Apply, but only where the card says all that matters. A change of something, a write that does not ask, a network host and a trigger anyone may drive are read in the review first.
11. **The Outlook pane lists what an agent can do with an email** (changes ADR-0074, decision 8): beside the reply, the summary, the triage and the investigation it can list what the person must do, and make an issue of the email with the tools, and under the approvals, of the agent.

## Consequences

- A member has four places and their own name to learn, an admin nine.
- The addresses of before keep working. Where a later pull request splits or merges a page, the old address redirects to it.
- The pages move one area at a time. A page that is not yet rebuilt stands under the tabs of its place as it was.
- A member's own spend is still a page without a link until their accounts are rebuilt, which lead to it from the budget.

## Alternatives

- **The same pages in folding groups**: as many names to read, and one more tap.
- **A search over everything in place of a menu**: fast for who knows the name of what they want, and no help in learning what there is. It can still come on top.
- **Tabs in the phone's bar for the company's setup**: the bar is for what people do every day, and a phone has room for five.
