# Model access and budgets

This page is for a company's Owners and Admins. Every turn of an agent calls a model through the company's model gateway, and someone pays for it. **Models and spend** in the menu has three tabs:

- **Spend**: what the agents' turns cost, by person, agent, trigger, model or day.
- **Budgets**: what everyone may spend, the alerts, and each member's, each service account's and the [company key's](#the-company-key) own budget.
- **Models**: the model gateway, and each of its models: whether it has a price, and where it runs, which says whether it may read Confidential and Restricted systems ([Keep sensitive data on your own models](security-levels.md)).

The operator installs the gateway, adds its providers and models, and connects the company's other services to it: [Run the model gateway](../operator-guide/model-gateway.md).

## Who pays for a turn

| Work | Paid by |
|---|---|
| A conversation | The person who started it: their budget, or a Claude or ChatGPT subscription on their own personal runner host, as **Who pays** in their **My settings** of the agent says |
| A trigger's conversation | The trigger's payer, which its editor names: its author or a service account, from their budget. The author's subscription only where the company allows it, under **Settings**, **What members may use**, **Triggers on a subscription**. |
| Tinfirm's own requests: tidying agents' memories, checking tool calls | The [company key](#the-company-key) |

Each member and each service account has one key at the gateway, with a **budget**: an amount in USD per period, and the models it may call. Tinfirm makes the keys, or, at a [gateway whose team makes the keys](#a-gateway-whose-team-makes-the-keys), you enter them; Tinfirm keeps them in its vault, and never switches a conversation's payer. A subscription is not metered: it shows on **Spend** with its tokens and no cost. Members see their own budget under **Accounts**, **Budget**: [Your budget and spend](../user-guide/spend.md).

## Set up the gateway

A new company can pay for nothing until its gateway passes a test. Until then **Models** says **No model gateway yet**, and every new conversation on a budget is refused: members see **An admin must set up model access first**.

1. Open **Models and spend**, **Models**.
2. Choose where the keys come from:
    - **The LiteLLM of this deployment**: nothing to enter. When the deployment comes with none, you cannot choose it.
    - **Your own LiteLLM**: a LiteLLM your company already runs. Enter its **Admin address**, where Tinfirm reaches LiteLLM's admin API, and a **Master or admin key**. The key is kept in the company's vault and never shown again, and a new address needs the key again.
    - **Keys from your gateway**: [below](#a-gateway-whose-team-makes-the-keys).
3. Choose **Save and test**. The test reaches LiteLLM's admin API, makes sure the company exists there, and lists the models the gateway serves. When it passes, the gateway is **Ready** and every member and service account gets a key. When it fails, the page gives LiteLLM's reason; fix it with the operator, then choose **Test again**.
4. Check what everyone may spend, on [Budgets](#default-budget): $50 per 30 days at first.

From then on **Model gateway** stands first on **Models**, with its state. Its page tests the gateway, changes it, and shows the **Relay address** through which runner hosts reach the models; they never see a key.

A change of the gateway, its address or its key needs a new test, which **Save and test** makes: until it passes, nothing is paid by a budget. A change of the gateway or its address also deletes every key of the company at the former gateway; the new gateway's test makes them again, with the same budgets and models.

The operator decides which addresses your own LiteLLM may have: by default an `https` address on the internet, not inside your network. Ask them when the test refuses the address.

### The models

**Models** lists what the gateway serves, in two groups: **Need you**, which an admin should decide about, and **In use**. Each row says where the model runs and whether it has a price. Choose a row to open the model:

- **Where it runs**: **Cloud**, **Private cloud** or **Self-hosted**. Nobody's answer counts as cloud, and the gateway's own words are there to help you: [Keep sensitive data on your own models](security-levels.md).
- **Use it without a price**, for a model the gateway has no price for.

**Add a model** says the same of a model the gateway does not list, or of every model that starts with a name: end it with `*`, such as `ollama/*`.

### Models without a price

A budget is an amount in USD, and the gateway counts what each answer costs. For a model it has no price for, it counts nothing, so no budget could limit it. Tinfirm therefore refuses such a model on every budget: the turn fails with **The model has no price**.

Such a model stands under **Need you** with **No price, so agents can't use it**, and wherever people choose a model it is marked **no price, so no budget pays for it**. Ask the operator to [give it a price](../operator-guide/model-gateway.md#prices-and-provider-keys): 0 is a price, for a model you host yourself. The page follows within two minutes. A subscription may use any model.

If you cannot wait for a price, open the model, turn on **Use it without a price** and choose **Save**. A model that the gateway serves only through a wildcard, such as `openrouter/*`, is not in the list: choose **Add a model** and enter its whole name.

Agents can then use that model, and **no budget limits it**: the provider bills what they use, and **Spend** shows no cost for it. The model pickers then say **no price, so no budget limits it**, and the model's panel says who allowed it and when. Every other model without a price stays refused, a new one too. Once an allowed model has a price, budgets limit it again. Each change counts from the next request and is in the [audit log](audit-log.md) as `model_without_price.changed`.

At a [gateway whose team makes the keys](#a-gateway-whose-team-makes-the-keys), Tinfirm does not see the prices, and the gateway's own budgets decide.

## A gateway whose team makes the keys

Some companies run their own model gateway and do not give Tinfirm its admin API. Its team makes a key for each member and service account, with the budget and models it allows, and the gateway enforces them. Tinfirm makes, rotates and deletes no key there: you enter the keys the team made.

1. On **Models**, **Model gateway**, choose **Keys from your gateway**.
2. Enter the **Address of the models**, where the relay sends the model requests, each with the key of whoever pays.
3. Under **Gateway**, choose **LiteLLM** or **Another gateway**. Tinfirm reads a spent budget in the gateway's own words: LiteLLM's, or another gateway's `402`, or a `429` that speaks of a budget, a quota, a spend limit, credit or billing and not of a rate limit.
4. Turn on **Members may paste their own key** when members may enter the key the gateway team gave them themselves, under **Accounts**, **Budget**. Admins always may. A member replaces or removes only a key they entered; one an admin entered is the admin's to change.
5. Choose **Save and test**. The test asks the gateway for its model list with a key no gateway issues: a refusal of that key shows the gateway answers. When it passes, turns may start for whoever has a key entered.
6. Enter each key: on **Budgets**, choose a row, paste the key into **Key of** the name and choose **Save the key**. Tinfirm asks the gateway whether it knows the key before it keeps it: **The gateway refused this key** means it does not. A key is one payer's: a key already entered for another member, service account or the company is refused. The key is kept in the company's vault and never shown again, only its last four characters. The [company key](#the-company-key) is entered the same way, on its row.

Until a payer has a key, their turns wait with **You have no key at the company's model gateway yet**, and go on once one is entered. Budgets and models are set at the gateway, not here, and the gateway team rotates the keys. When a member or service account is suspended or leaves, Tinfirm stops using their key and records **model_key.revoke_requested** in the audit log: ask the gateway team to revoke it there. Spend is what the relay counted from each turn's answers.

A change of the address, or a change to another kind of gateway, forgets every key entered and records **model_key.revoke_requested** for each; a change of the product or of **Members may paste their own key** keeps them.

## Default budget

**Everyone gets**, first on **Budgets**, is the budget and the models of every member and service account without their own. Choose it to change it; the change reaches their keys at once, and the panel says which keys that are.

| Field | What it sets |
|---|---|
| **Amount** | What each key may spend in a period: from $0 to $1,000,000, in dollars and cents |
| **Every** | How often every key's budget resets: a number from 1 to 9999 and **hours**, **days**, **weeks** or **months**. 30 days at first. |
| **Models** | **Every model**, or **Only these**, picked from what the gateway serves. A model it no longer serves stays listed, marked **Not served by the gateway now**. |

The period is the company's, for every key, also those with a budget of their own. LiteLLM sets each key's reset from the period and the calendar: 30 days and 1 month reset on the 1st of the month, 7 days on Mondays, 1 day at midnight, hours on the hour, and other numbers of days from midnight of the day the key was made. A new period restarts every key's period. Each budget shows when it resets next.

Limit the models with care. A runtime asks for models on its own, such as Claude Code's small model for background work: when a key does not allow a model a turn asks for, the turn fails. Ask the operator which models the agents need.

### Alerts

**Alerts at**, beside it, tells people in their inbox as budgets are spent. Alerts apply to every budget, a key's own or the default, and cap nothing.

| Field | What it does |
|---|---|
| **Tell a person when they have spent** | One to three percentages of a budget, 80 and 100 at first. A member is told of their own budget, the Owners and Admins of a service account's, and of everyone's once it is spent. Each percentage is told once per period. |
| **Tell admins when the company passes** | An amount of the company's spend in a calendar month (UTC). The Owners and Admins are told once that month when the spend passes it. Leave it empty for no alert. The line under it shows the month's spend so far. |

## Members' budgets

**Budgets** lists every member, every service account and the **Company key**, with what each spent of its budget in the current period. Those near or past the limit come first, then those with their own budget, then those on the default. **Near or spent** and **Own budget** narrow the list; the search finds a name or a member's email.

The bar of what is spent is neutral, amber from 80 %, and red once the budget is used up. Beside or under it stands when the budget resets, or what is wrong with the key:

| Note | Meaning |
|---|---|
| **resets** and a day | The key works |
| **Spent** | LiteLLM refuses the key until the reset |
| **Blocked while suspended** | The member or service account is suspended: [Kill switches](kill-switches.md) |
| **Key error** and a reason | LiteLLM refused the key or did not answer. Tinfirm tries again every 5 minutes. |
| **No key yet**, **No key until the gateway passes its test** | The key is not made yet |

The spend is what LiteLLM said at its last reading, every few minutes and after each turn.

### Change one budget

1. Choose the row. **Budget of** the name shows what is spent and when it resets.
2. Choose **The default**, or **Their own** (a member) or **Its own** (a service account) and an **Amount** per period.
3. Under **Models**, choose **The default**, or **Only these** and the models.
4. Choose **Save**. The key in LiteLLM follows at once. A raised budget frees a spent key.

A member's own subscription pays for their own work and shows no budget here.

## The company key

The company has one more key, nobody's. It pays for Tinfirm's own model requests, never for a turn: the tidying of agents' memories, whose model is chosen in **Settings**, **Memory** ([Company settings](settings.md#memory)), and the [checks of tool calls](findings.md#check-tool-calls), whose models are chosen under **Findings** (Pro and Enterprise). Tinfirm makes it once the gateway passed its test. Set its budget and models on its row of **Budgets**, **Company key**, like a member's. Tinfirm replaces it like the other keys; it is never blocked and raises no budget alert.

## When a budget is spent

1. LiteLLM refuses the key's next model request. The turn that made it fails with **Usage limit reached**.
2. The payer's next turns wait, each with **Budget spent**: **The budget that pays for this conversation is spent; the turn goes on once it resets.**, and the time of the reset. A new conversation can start, and its first turn waits.
3. The alert at 100 % tells the member, or the Owners and Admins for a service account.
4. The turns go on by themselves at the reset, or as soon as you raise the budget on **Budgets**: their own, or the default.

## Keys for the company's own services

The bundled gateway also serves the company's own services, such as a script or an internal application, each with a LiteLLM key of its own. The operator makes those keys in LiteLLM. Their spend is in LiteLLM under each key, not on this page. Tinfirm replaces each member's and service account's key by itself, every 30 days unless the operator chose otherwise, with no gap for running turns. If you suspect that a key leaked, ask the operator to rotate it at once: [Rotate secrets and keys](../operator-guide/model-gateway.md#rotate-secrets-and-keys).

## Spend

**Spend** shows what the agents' turns cost in this company. The total of the days you look at stands first, this month at first, with a column for each day.

1. Choose **Person**, **Agent**, **Trigger**, **Model** or **Time**. Each row shows its **Turns**, **Tokens** and **Cost**, with a bar of its share. With **Time**, choose **Days**, **Weeks** or **Months**.
2. Choose a row to see its own spend by something else: a person's by agent, for example. What you look at stands as a chip; choose the chip to see everything again.
3. **Filter** sets the rest: **From** and **Until**, both days included, 366 days at most; a second grouping, **Then by**; and only some turns, by **Who paid**, **Who acted**, **Agent**, **Trigger**, **Model** or **Counted from**. Days are in your browser's time zone, and a turn counts on the day it ended.

**Who paid** is the budget that paid; **Who acted** is whose accounts the agent used, which can differ for a trigger.

| Counted from | What it is |
|---|---|
| **The gateway's records** | LiteLLM's record of each request: the cost the budgets count |
| **Tinfirm's own count** | Where the gateway kept no record, Tinfirm's own count of the turn's tokens, priced at the gateway's prices |
| **Subscriptions (reported, not metered)** | The tokens a subscription's runner reported, with no cost. They have a row of their own, **On members' subscriptions** |

What you see depends on your role. An Admin sees every turn, with other people's personal conversations summed in one row per person, **Their personal conversations**. An Owner sees each of them by its key, without its title; opening one is a read of that conversation, recorded and shown to its owner. Turns of triggers' conversations show with their titles. **Download** saves the rows as shown, as a CSV file, and is recorded in the audit log.
