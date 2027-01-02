# Service accounts

A service account is an account of the company rather than a person. It acts with the accounts it is lent on systems, in the triggers of whoever may use it, and pays with its own budget. This page is for Owners and Admins, who create and manage service accounts under **Systems**, **Service accounts**.

A service account never signs in to Tinfirm and holds no seat. It is the account a trigger can act as and be paid by, so that work does not depend on any one person.

## When to use one

Use a service account when work should not act as a particular person, or be paid by one:

- A trigger that comments on every new issue in a tracker should comment as a bot user, not as whoever wrote the trigger.
- A trigger that runs for a team should keep working when its author is away, changes role or leaves.
- A team's automation should be paid from a budget of its own, and seen apart in **Spend**.

A person's own account is the right choice for work they start themselves: their own conversations always act with their own accounts first. To let members act with an account of the company in their own conversations, lend the account to their group instead ([Lend an account](systems.md#lend-an-account)). A service account is for triggers.

| | A member's own account | An account lent to a group | A service account |
|---|---|---|---|
| Who acts | The member, as themselves | The group's members, as the account's user | Triggers, as the user of the account it is lent |
| Where | Their own conversations, and their triggers | Their own conversations, when they hold no account of their own | The triggers of whoever may use it |
| Who pays | The member's budget | The member's budget | The service account's budget |

## Create a service account

1. Open **Systems**, **Service accounts**, and choose **New service account**.
2. Enter a **Name**, at most 100 characters and unique in the company, ignoring case, such as *Support robot*. Add what it is **For**, at most 500 characters.
3. Choose **Create**. Its page opens.

A new service account borrows nothing, and only Owners may use it. Then:

1. Lend it an account on each system it acts on, from that system's page.
2. Under **Used by**, **Groups that may use it**, pick the groups whose members may put it on their triggers.
3. Check its budget under **Models and spend**, **Budgets**.

**Change**, behind the three dots, changes the name and the description.

## Lend it accounts

Accounts are lent on each system's page, never on the service account's page ([Lend an account](systems.md#lend-an-account)). On the system's **Accounts** tab, open the account, choose **Lend it**, pick **A service account**, which one, and what **It may** do. **Read and write** lets its triggers use every tool the agent has; **Read-only** refuses every tool that writes and every push.

- **At most one account per system.** Lending a service account a second account on the same system replaces the first. Tinfirm says so before you lend. Its triggers that acted with the old one name the new one at once, their open conversations take it at their next check and say so in the thread, and their authors are told in their inbox, unless they lent it themselves.
- **One account, several borrowers.** An account can be lent to several service accounts and groups at once.
- **Withdraw** (the **×** on the service account's row under **Lent to**) leaves it without an account on that system. Its triggers that act with it there pause until their authors name another account.

Storing a new token for an account, or signing it in again, changes nothing for the service account: its triggers go on.

## Its page

The list shows the service accounts that need you first, then **Active** and **Suspended**, each with the systems it acts in and who uses it. A service account's page shows:

- **Acts with**: per system, the account it borrows, the account's state, what it may do there, since when, and how many of its triggers act with it. A row opens the account on its system's page, where you lend, change and withdraw it. A chat system's bot it borrows is listed too: it is lent under the chat system's **Setup**, and only receives and posts in the chat ([Set up Slack and Microsoft Teams](chat-systems.md)).
- **Budget**: what it spent this period, what it may spend, and when it starts again.
- **Used by**: the groups whose members may pick it for their triggers, and every trigger that acts through it or is paid by its budget.

The three dots hold **Change**, **Suspend** and **Delete**.

## Who may use it

**Groups that may use it**, under **Used by**, names the groups whose members may pick the service account, with the accounts it borrows and its budget, for what they set up, such as triggers. It opens **Who may use it**, where you tick the groups, at most 100.

Owners always may use every service account. Nobody else may without one of its groups, Admins included: an Admin manages a service account but uses it only through a group. This is not lending: to let members act with an account in their own conversations, lend it to their group on the system's page.

When a member is no longer in any of its groups, their triggers that use the service account pause until they, or an admin, name another account.

## Its budget

Each service account has its own key at the company's model gateway, never shared, and a budget that pays for every turn done as it. Until you give it a budget of its own, it has the company's default. Set it under **Models and spend**, **Budgets**, where service accounts are listed with the members ([Model access and budgets](model-access.md)). Its spend shows under **Spend**, apart from any person's.

## Use it on a trigger

A trigger's author chooses its accounts in the trigger editor's section **Acts as and pays** ([Write a trigger](../user-guide/triggers.md#acts-as-and-pays)). **Uses the accounts of** offers the author and every service account they may use, each with what its budget has left. **One by one** lists the account on each system, and **Paid from** names whose budget pays: the author's or a service account's.

The trigger checks its accounts when it is saved, and again before every firing and every use. Nothing in it switches by itself, except when an admin lends the service account another account in place of the one it borrowed.

| What happened | The trigger |
|---|---|
| The account was withdrawn from the service account, or the author may no longer use the service account | Pauses until the author names another account |
| The account must be signed in again, needs a new token or is disabled | Pauses. Once the account works again, its author or an admin resumes it |
| The service account it acts as is suspended | Pauses. Once the service account is resumed, its author or an admin resumes it |
| The service account that only pays for it is suspended | Waits, and goes on by itself once the service account is resumed |
| The author left the company | Pauses until an admin hands it to another author |

A paused trigger never resumes by itself: a person resumes it, and nothing that happened while it was paused fires.

## Suspend and resume

**Suspend** is the service account's kill switch. It asks first: *It acts for nothing and pays nothing until you resume it. Turns running as it or on its budget stop now. Others who are lent the same accounts go on.* Say **Why** if you like; it is kept with it.

While it is suspended, its model key is blocked, and its conversations wait with *… waits for an admin*. The triggers that act as it pause, and those it only pays for wait. Its page says who suspended it, when and why, and [Kill switches](kill-switches.md) lists it. Nothing is undone by time.

**Resume** makes it **Active** again. Its waiting conversations and triggers go on. The triggers that paused stay paused until their authors or an admin resume them ([Use it on a trigger](#use-it-on-a-trigger)).

To stop one account everywhere instead, disable the account on its system's page. To stop everything on a system, pause the system ([The three switches](systems.md#the-three-switches)).

## Delete

**Delete** removes the service account for good. The accounts it borrows are withdrawn from it and stay with their systems, lent to whoever else they are lent to.

Deleting is refused while a live trigger acts through it or is paid by its budget, and while it borrows a chat system's bot. Change or delete those triggers first, and give the chat another bot, or remove it, under the chat system's **Setup**.
