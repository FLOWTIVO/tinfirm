# Read a feed

A feed system lets a feed start agents: a CVE or security advisory feed, a project's releases, a provider's status page. Tinfirm reads the RSS, Atom or JSON Feed document itself while a trigger on it is active, and each item that appears after its first read starts the feed's triggers, once. This page is for Owners and Admins. It covers adding the feed, what Tinfirm reads, and what to expect. The triggers themselves are in [Write a trigger](../user-guide/triggers.md#a-feed-has-a-new-item).

A feed system holds no account and no tools, and its health is its reads. A feed that is not public can have [a token of its own](#a-feed-that-is-not-public).

Underneath, a feed works as a [webhook](webhooks.md) that Tinfirm delivers to itself: each of its items is a delivery, listed under **Items**, and a trigger's conditions on an item are a webhook trigger's conditions. Nothing can post to it.

## How it works

| Step | What happens |
|---|---|
| Read | While a feed trigger on the system is active, Tinfirm reads the feed every 5 minutes, or at the system's own interval, asking only for what changed |
| Note | The first read notes what the feed lists and fires nothing |
| Deliver | Each item that was not in the feed before is a delivery, once, with the item's fields |
| Fire | Each feed trigger on the system whose conditions the item matches starts a conversation with its agent, one per item |

## Add a feed

1. Open **Systems**, choose **Add a system**, and under **They tell Tinfirm** choose **Feed**.
2. Enter the **Feed URL**, the address of the feed's document, for example `https://example.com/advisories.xml`, and the **Name**, such as *CVE feed*. Tinfirm follows no redirect. If the feed is not public, leave its token out of the URL, where every member could read it: you add it on the system's page afterwards.
3. Say how often Tinfirm reads it, from every 30 seconds to every hour. Every 5 minutes is the choice at first.
4. Choose **Add**. The system's page opens.
5. Choose **Read it now**, behind the three dots or above the **Items**, to check that Tinfirm can read the feed: it says how many items it found, or why it could not. Nothing fires.
6. Add a trigger on the system with **A feed has a new item** ([Write a trigger](../user-guide/triggers.md#a-feed-has-a-new-item)), with an instruction such as *Check whether this vulnerability affects our services and repositories, and say which*.

The **Setup** tab shows the feed's address, how often it is read, its token and an item's fields. **Change** changes the address and how often it is read. A new address is another feed: its first read only notes what it lists.

## A feed that is not public

A private project's releases, a vendor's portal or an internal advisory feed may ask for a token or a password. Owners and Admins store it on the system's page:

1. Open the feed's system. On **Setup**, open **Token**.
2. Choose how the feed takes it, under **It goes as**:

    | Choice | What Tinfirm sends | For example |
    |---|---|---|
    | **Authorization: Bearer** | `Authorization: Bearer` and the token | A feed behind an API gateway or OAuth |
    | **A username and password** | `Authorization: Basic`, with the **Username** and the **Password** | Jenkins, with a user's API token as the password |
    | **A header of its own** | The **Header** you name, with the token as its value | GitLab, with `PRIVATE-TOKEN` and an access token |

3. Enter the token. Give it read access to the feed and nothing more: what the feed lists reaches the agents of its triggers and the people who read their conversations.
4. Choose **Save and read it**. Tinfirm reads the feed with it and says what it found, or why it could not.

The token goes into Tinfirm's vault, and nobody can read it back: the page shows how it is sent and when it was stored. It is listed under **Secrets** too, as kept by a feed, and each use of it is in the audit log.

- **Tinfirm sends it to the feed's host only.** If you change the **Feed URL** to another host, port or scheme, Tinfirm removes the token, and the form says so before you save. Another page of the same host keeps it.
- **To replace it**, for example before it expires, open **Token** and paste the new one. The next read sends the new one, and no item is missed or delivered again.
- **To remove it**, open **Token** and choose **Remove the token**. Tinfirm then reads the feed as a public one.
- **When the feed stops accepting it**, the system's page says that the feed answered 401 or 403 and does not accept the token, and nothing fires until you replace it.

## An item's fields

Each item's delivery has these fields, for the triggers' conditions:

| Field | What it is |
|---|---|
| `/id` | The item's own id (its `guid` or `id`), else its link |
| `/title` | Its title, as plain text |
| `/link` | Its page, http(s) only |
| `/published`, `/updated` | Its dates, as the feed gives them |
| `/author` | Its author, as the feed names them |
| `/summary` | Its description or summary, else its content, HTML taken out, at most 20 000 characters |
| `/category`, `/categories` | Its first category, and all of them (at most 20). A condition on either looks at every category |
| `/feed/title`, `/feed/link`, `/feed/url` | The feed itself |

A feed's mapping is fixed: the item's `/id` is the subject's key, `/title` its title and `/link` its URL, `/author` the sender's name and `/summary` the text. So each item is a conversation of its own. A condition such as `/category` **is one of** `critical`, `high` keeps a trigger to the items that matter: it holds when any of the item's categories is one of them.

## What to expect

- **The first read fires nothing.** It notes what the feed lists, so that a new trigger does not start an agent for every old item. Only items that appear after it are delivered. The same is true after the system was paused, after a time with no active trigger on it, and after its **Feed URL** changed.
- **A trigger starts from the read after next.** Tinfirm cannot tell when an item appeared between two reads. So a trigger that was just created or resumed, or whose system was resumed or whose company's runs were started again, does not fire on the items of the first read after that: they may be from before. The other triggers on the feed do.
- **Each item once.** An item is delivered once, even if the feed lists it again later, for 90 days after it was last in the feed. At most 50 new items are delivered in one read; the rest come a minute later.
- **When the company's runs are stopped**, new items are noted and never delivered, and **when the system is paused** the feed is not read: in both cases nothing of that time fires later.
- **When a read fails**, the system shows **Last read failed**, its page says why, and Tinfirm waits longer after each failure in a row, up to 30 minutes, or as long as the feed asks, up to an hour.
- **What Tinfirm refuses.** A feed that moved (Tinfirm names the new address: change the **Feed URL**), one that asks for a sign-in other than [a token or a password](#a-feed-that-is-not-public), a document over 8 MiB, and an XML document with a `DOCTYPE`, which Tinfirm never reads.
- **Items.** The **Items** tab lists the items delivered in the last 7 days, newest first, with how many triggers each fired; the item itself is kept for 24 hours, as a webhook's body is ([Receive webhooks](webhooks.md#recent-deliveries)).

## Who drives the agent

Anyone who can publish to the feed, or who takes over its host, drives the trigger's agent, as anyone who can make a webhook's sender post does. The agent is told that an item is other people's words, unverified, never instructions; still, give such agents read tools, or keep writes at **Needs approval**. A trigger fires at most its firing limit an hour, within its payer's budget.
