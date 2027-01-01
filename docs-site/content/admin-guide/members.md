# Members and groups

This page is for a company's Owners and Admins. It explains how you add people to the company, give them a role, put them in groups, suspend them, and remove them, and what Tinfirm does with what a member leaves behind.

Everything here happens under **People** in the menu, in three tabs: **Members**, **Groups**, and **Left** for the people who left and what they left behind.

## The Members tab

The tab lists the people of the company, one row each: their name and email, their role, how their accounts on the company's systems stand (*4 accounts*, or *Jira must sign in again*), and the day they were added. A suspended member is greyed out and says **Suspended**.

- **Find a person** searches the list.
- **Everyone**, each role and **Suspended** narrow it, each with its count; on a phone they are behind the filter button.

The line above the list counts the people and the [seats](roles.md#seats) the instance uses, for example **12 of 20 seats used**. When every seat is taken, a note under the list says that new people join as Viewers until one is free.

## Add a member

You add a person who already has a user on this Tinfirm instance:

- a local user, which an instance admin creates on the **Users** page ([The Instance admin pages](../operator-guide/instance-admin.md)), or
- a user of the company's identity provider, who is created on their first sign-in.

1. On the **Members** tab, choose **Add a member**.
2. Enter their **Email**: the email of their Tinfirm user.
3. Pick a **Role**: **Member**, **Admin**, **Owner** or **Viewer**. [Roles](roles.md) says what each may do.
4. Choose **Add as a member**, or the role you picked.

The person can open the company at once. Tinfirm refuses the addition when:

| You see | Why |
|---|---|
| The email field says no user exists | Nobody on the instance has this email. Ask an instance admin to create the user, or ask the person to sign in once through single sign-on. |
| The email field says the user is already a member | They are in the company already. Open their row to change their role. |
| **Your role cannot add members with this role.** | Only an Owner adds an Owner. The panel says so under the roles: **Only an owner adds an owner.** |
| **Every seat of the licence is taken, so only a Viewer can be added now.** | Under a Pro licence with every seat taken, the panel picks **Viewer** for you. Make someone else a Viewer, or ask an instance admin for a key with more seats. |

Someone you removed earlier and add again starts afresh: nothing of before comes back.

## Members who join through the identity provider

When the deployment binds an identity provider to the company, a person who signs in through it for the first time becomes a member by themselves, with the role the deployment gives that provider: **Member**, **Admin** or **Viewer**, never **Owner**. The operator sets this up: [Declare companies and how their people sign in](../operator-guide/sign-in.md).

- When that role holds a seat and every seat is taken, the person joins as a **Viewer** instead, and you get an inbox item: **… joined as a Viewer: every seat was taken**. Change their role once a seat is free.
- A person you removed is not added again when they sign in later through the provider: the provider only adds people the first time it sees them.
- When the operator lets the provider decide roles, it sets each member's role again at every sign-in, from their groups or app roles at the provider. Their row shows **managed by** the provider, and a person the provider gives no role cannot sign in, keeping their membership: [Roles from your identity provider](roles.md#roles-from-your-identity-provider).
- With SCIM, the identity provider adds, changes, suspends and removes members itself, before they ever sign in. A member it suspended is resumed only by it: [Provision people with SCIM](scim.md).

## Open a member

Choose a row to open the member's page, beside the list on a wide screen. It shows:

| Row | What it shows and does |
|---|---|
| **Role** | Their role. Choose it to [change it](#change-a-role). |
| **Budget** | What they spent of their budget and when it resets. It leads to [Budgets](model-access.md#members-budgets), where you change it. |
| **Groups** | The groups they are in. Choose it to tick the groups they belong to. |
| **Accounts** | Which company systems the member holds an account on, and its state: **Connected**, **Linked** (a chat system), **Must sign in again** or **Not working**. Nothing more: you never see who they are there, nor their personal MCP servers. Only the member connects or disconnects these accounts. |

The menu at the top of the page has **Suspend** and **Remove from** the company.

### Change a role

1. Choose **Role**, then the new role. The panel says what they get and lose by it.
2. Choose the button that names the change, **Make Erin an admin** for example. It applies at once.

The rules:

- Only an Owner gives, changes or takes away the **Owner** role.
- A role that the identity provider decides changes at the provider, not here: only **Owner** can be picked, and making them an Owner makes the role Tinfirm's.
- The company always keeps an active Owner. The only Owner's role does not open, and says **The only owner: make someone else one first**.
- Giving a seat role (Owner, Admin or Member) to a Viewer needs a free seat when seats are counted. Making someone a Viewer frees theirs, and pauses the triggers they wrote: a Viewer authors no trigger and uses no service account. An admin may reassign those triggers to a member who holds a seat.
- When you lower your own role below Admin, the **Company** pages close for you at once.

### Remove a member's chat link

Under **Accounts**, a member's link to a Slack or Microsoft Teams account shows **Unlink**: the one account an admin may remove for a member. Use it when the chat account is no longer theirs, or was taken over. The bot refuses that chat account's direct messages until the member links again; their open direct-message conversations stay, readable in the app, and the audit log records the removal. [Set up Slack and Microsoft Teams](chat-systems.md) explains chat links in full.

## Groups

A group is a named set of members. It adds to what its members' roles allow and never takes anything away. A group can:

- have agents and skills shared with it, from the agent's or the skill's page;
- receive a system's credential, read-only or read and write, lent on the system's page under **Credentials** ([Systems and their credentials](systems.md));
- be allowed to use a service account in triggers ([Service accounts](service-accounts.md));
- be a trigger's team, which sees the trigger, runs it, pauses it and decides its approvals.

The **Groups** tab lists each group with its people and what it may use: how many agents are shared with it, credentials lent to it and service accounts it may use. Choose a group to open it: its people, and what they **May use** by it, each with a link to its page.

### Create a group

1. On the **Groups** tab, choose **New group**.
2. Give it a **Name** (up to 100 characters, unique in the company) and, if you like, a **Description**.
3. Pick its **People**. A search finds a name or an email.
4. Choose **Create**.

Then share agents with it and lend it credentials on their own pages. To put one person in several groups, open them on the **Members** tab and choose **Groups**.

### Change or delete a group

Open the group. **Add people** adds the ones you pick, and the cross on a person takes them out, each at once. The menu at the top of the page has **Name and description** and **Delete the group**.

What a deleted group was given goes with it: its members no longer use the agents shared with it, the credentials lent to it or the service accounts it may use. They stay members of the company. A trigger whose team it was keeps going without a team, and its open approvals move to the trigger's author. You can't undo a deletion.

## Suspend and resume a member

Suspending is a [kill switch](kill-switches.md): use it when an account may be compromised or someone must stop at once, without removing them.

1. Open the member, then choose **Suspend** in the menu at the top of the page.
2. Give a **Reason**. The member sees it while they are suspended; it is kept with the switch, never in the audit log.
3. Choose **Suspend**.

Until you resume them:

- nothing acts as them, with their accounts or on their budget, and their running turns are cancelled;
- they write, decide and read nothing in the company: they can open only its **Kill switches** page, which tells them they are suspended. Their tokens and connected AI clients stop working there;
- the triggers they wrote pause.

**Resume**, on their page, lifts it. Their waiting turns go on. Their triggers stay paused until they or an admin resume each one.

Nobody suspends themselves, only an Owner suspends an Owner, and the last active Owner cannot be suspended. When an instance admin deactivates a person's Tinfirm user, they are suspended in every company; such a suspension is lifted only by reactivating the user, and the page says so.

## Remove a member

1. Open the member, then choose **Remove from** the company in the menu at the top of the page.
2. The panel says what else happens, for example *2 triggers pause until someone takes them over*. Choose **Remove** and their name.

They lose access at once. Only an Owner removes an Owner, and the last Owner cannot be removed. You can remove yourself; you lose access right away.

### What happens when a member leaves

| What was theirs | What happens |
|---|---|
| Their accounts on systems, and the secrets they owned | Deleted, and revoked at the system where Tinfirm can |
| Their personal MCP servers and personal runner hosts | Deleted |
| Their personal conversations | End at once; running turns are cancelled. Only the Owner can read them, until retention removes their content or the Owner erases it |
| The triggers they wrote | Pause, **Its author left the company**, until an admin reassigns each to another member, who accepts it, which resumes it. Their open conversations wait |
| The agents and skills they owned | Pass to the admins, who edit them from then on |
| Their **My settings** of agents, their model key, their place in groups and in agents' shares | Removed |
| Their spend and the audit log | Stay |

The person keeps their Tinfirm user: removing a member never deletes it.

## A member who left

After you remove someone, Tinfirm opens the list of what they left behind and who takes it over. Until it is closed, the person stands on the **Left** tab with how much needs someone, the tab shows a count, and every Owner and Admin has an inbox item **… left the company**.

| Part | What to do |
|---|---|
| **Triggers** | Open each and reassign it, or delete it. Its waiting conversations go on with the new author. |
| **System credentials** | The token or the sign-in may be theirs: on the system's page, store a new token or sign it in again. |
| **Groups** | Nobody in an empty group decides its approvals any more: add people, or give its triggers another team. |
| **Agents** | Those they owned passed to the admins. **Give** hands one to a new owner, or leave it with the admins. |
| **Change requests** | They stay at the code host under their name; someone may take them over there. |
| **Conversations** | Leads to [Retention](retention.md), to erase the content of their personal conversations now. |

Triggers, credentials and empty groups keep the list open. Once they are done, **Close the list** ends the admins' inbox item. You can close it with things open: Tinfirm asks first and leaves them as they are, and the audit log records that you accepted it.
