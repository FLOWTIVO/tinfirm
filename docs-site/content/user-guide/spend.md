# Your budget and spend

Every turn of an agent calls a model through the company's model gateway, and someone pays for it. This page is for every member: who pays for your turns, how to read your budget, what happens when it runs out, how a subscription of your own can pay instead, and how to see what your turns cost. Owners and Admins set budgets: see [Model access and budgets](../admin-guide/model-access.md).

Your budget is on your page **You**, at the top of **Accounts**. It opens **My spend**, with what your turns cost. Owners and Admins find everyone's under **Models and spend** ([Model access and budgets](../admin-guide/model-access.md#spend)).

## Who pays for a turn

| Work | Paid by |
|---|---|
| A conversation you start: in Tinfirm, from an AI client, an add-in or a chat direct message | Your budget, or a subscription of yours on your own runner host, as your [My settings](my-settings.md) for the agent choose |
| A trigger's conversation | The payer its author chose: the author, or a service account |

A conversation keeps its payer for its whole life: a change of your settings reaches new conversations. Tinfirm never switches to another payer by itself, and nobody else pays when your budget is spent. The company's own key pays for Tinfirm's own model requests, such as tidying agents' memories, never for a turn.

## Your budget

Choose your name in the menu, then **Accounts**. **Your budget** shows what is left, of how much, and when it starts again, with a bar of what is spent. **What your budget pays for** opens the rest:

- the amount per period, and whose it is: **The company's default**, or **Set for you by an admin**;
- what is **Spent** and **Left**, and when it **Starts over**;
- the models your budget **Pays for**: **Every model the gateway serves**, or a list;
- when the gateway last reported your spend. Spend reaches Tinfirm a few minutes after a turn.

Tinfirm keeps a key at the gateway for you, with your budget on it. You never see the key, unless your company's gateway team made it for you ([Your model key](#your-model-key)), and it never reaches a runner host or a sandbox. A note above the numbers says when something holds your budget up:

| Note | Meaning |
|---|---|
| **Model access is not set up yet** | An Admin has not set up the company's model gateway. Until then nothing is paid by a budget, and new conversations are refused unless a subscription of yours pays |
| **Your budget is being set up** | Tinfirm is creating your key at the gateway; it is ready in a moment |
| **Your budget is spent until {day}** | Turns it pays wait until it resets |
| **Your budget is blocked** | Your access to the company is suspended; nothing is paid by your budget until the suspension is lifted |
| **Your budget cannot be used right now** | The gateway refused your key or cannot be reached. Turns it pays wait, and Tinfirm tries again by itself |

Your budget can pay only for a model the gateway serves and your budget allows. Choose the model in your **My settings** for the agent: a budget needs one.

### Your model key

Some companies' gateway teams make each person's key themselves, with its budget and models ([A gateway whose team makes the keys](../admin-guide/model-access.md#a-gateway-whose-team-makes-the-keys)). Then, once a key is entered for you or where you may enter your own, **Instead of your budget** also has **Your model key**: who entered the key, its last four characters and when. Until a key is entered, your turns wait with **You have no key at the company's model gateway yet**.

Where your company lets members enter their own key, paste the key the gateway team gave you and choose **Save**. Tinfirm asks the gateway whether it knows the key before it keeps it, keeps it in the company's vault and never shows it again. **Remove** forgets it, and your turns wait until a key is entered again. A key an admin entered is theirs to change.

### Budget alerts

When your spend crosses a threshold of your budget, your [inbox](inbox.md) says so: *80 % of your budget used*, with what is spent, when it resets and how many turns wait. Admins choose the thresholds, 80 % and 100 % at first. An alert caps nothing; you can dismiss it.

## When your budget runs out

When your budget is spent, the gateway refuses the next model request that it pays:

- A turn that was working fails with **Usage limit reached** (`USAGE_LIMIT`). The line under the thread says when your budget resets, and links to **Your budget**.
- New turns of your conversations wait, shown as **Waiting · Budget spent**: *Waiting for your budget to reset on {day}*. They start by themselves once the budget resets, or as soon as an Admin raises it.
- **New conversation** says *You can start; the first turn waits until your budget resets on {day}.*

The failed turn does not run again by itself: once your budget has reset, or been raised, choose **Retry** in the conversation or in your inbox. Retried before, it waits for the budget like any new turn. Meanwhile, a subscription on a runner host of yours can pay for new conversations.

To get more, ask an Owner or Admin to raise your budget.

## When a budget resets

A budget resets every period, 30 days unless an Admin sets another. The reset follows the calendar: a period of 30 days or one month resets on the 1st of the month, a week on Mondays, a day at midnight. Your **Budget** tab shows the next reset; before your first spend it reads **Resets with its first spend**. At the reset, your spend starts again from zero, and turns that waited for it start.

## Pay with a subscription on your runner host

You can pay for your own conversations with a Claude or ChatGPT subscription, or an Anthropic or OpenAI API key of your own, instead of your budget:

1. Register a runner host of your own and add the subscription on it: [Connect your accounts](accounts.md#your-runner-hosts).
2. Once the host reports it, the subscription shows under **Your subscriptions** on the **Budget** tab, with its host, its runtimes and its state.
3. On the agent's page, open **My settings**, then **Who pays and runtime**, and pick the subscription.

What changes:

- The gateway does not meter a subscription's turns: in Tinfirm they cost nothing, and only their tokens are counted. Your subscription's own limits still apply at its provider.
- Its turns run only on its host. While the host is offline, they wait (**Waiting · Host offline**). While the subscription is busy with as many turns as the host lets it run, more wait (**Waiting · Subscription busy**). A turn that hits the subscription's usage limit fails with **Usage limit reached**, and the subscription shows **Cooling down** until its limit resets.
- It pays only for your own work. A trigger may be paid by its author's subscription only where the company allows it.
- If you remove the host, conversations paid by its subscriptions wait until another host of yours can run them. When a subscription your settings name is gone, **New conversation** asks you to pick another payer in your settings.

## What your turns cost

**My spend** shows what turns cost, over a range of days: what you paid, and the turns of the triggers you wrote or whose team you are in. Open it with **What your turns cost**, in the **Budget** tab of **Accounts**. The total stands first, with a column for each day, and beside it what your budget is and when it resets.

| Role | What you see |
|---|---|
| Member | The turns you paid, and those of your triggers |
| Admin | Everyone's, under **Models and spend**. Other people's personal conversations are summed per person, as *Their personal conversations* |
| Owner | Everyone's, under **Models and spend**; another person's personal conversation by its key, without its title |
| Viewer | Nothing |

How to read it:

- Choose **Agent**, **Trigger**, **Model** or **Time**. Each row shows its **Turns**, **Tokens** and **Cost**, with a bar of its share. Over time, choose **Days**, **Weeks** or **Months**.
- Choose a row to see its own spend by something else. What you look at stands as a chip; choose the chip to see everything again. A conversation of yours opens.
- **Filter** sets the days, **From** and **Until**, both included: this month at first, at most 366 days. It adds a second grouping, **Then by**, and narrows the turns by **Agent**, **Trigger**, **Model** and **Counted from**. Days are in your browser's time zone, and a turn counts on the day it ended.
- **Download** saves the same rows as a CSV file. Each export is recorded in the audit log.

Where a cost comes from, **Counted from** tells: **The gateway's records**, the usual source; **Tinfirm's own count**, when the gateway's logs could not be read, shown apart as *by Tinfirm's count*; or **Subscriptions (reported, not metered)**, which have tokens and no cost, in a row of their own, *On members' subscriptions*.

## What one conversation cost

The **Cost** section beside a conversation shows what it cost so far, with its tokens: input, cache writes, cache reads and output. A turn's spend settles a few minutes after it ends; until then the total is marked `~` and holds Tinfirm's estimate of the turn: the tokens its relay counted, at the gateway's prices. A subscription's tokens are counted at no cost. Each finished turn shows its own cost on its status line, and the **Conversations** list shows what each conversation's settled turns cost.

## From your AI client

An AI client connected to Tinfirm reads the spend you may see with `get_spend`, as **My spend** shows it. See [Work with Tinfirm from your AI client](ai-clients.md).
