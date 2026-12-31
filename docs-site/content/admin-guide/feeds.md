# Read a feed

A feed system lets a feed start agents: a CVE or security advisory feed, a project's releases, a provider's status page. Tinfirm reads the RSS, Atom or JSON Feed document itself while a trigger on it is active, and each item that appears after its first read starts the feed's triggers, once. This page is for Owners and Admins. It covers registering the feed, what Tinfirm reads, and what to expect. The triggers themselves are in [Write a trigger](../user-guide/triggers.md#a-feed-has-a-new-item).

A feed system holds no account, no credential and no tools: Tinfirm reads public feeds only, and its health is its reads.

Underneath, a feed works as a [webhook](webhooks.md) that Tinfirm delivers to itself: its items are listed under **Deliveries**, and a trigger's conditions on an item are a webhook trigger's conditions. Nothing can post to it.

## How it works

| Step | What happens |
|---|---|
| Read | While a feed trigger on the system is active, Tinfirm reads the feed every 5 minutes, or at the system's own interval, asking only for what changed |
| Note | The first read notes what the feed lists and fires nothing |
| Deliver | Each item that was not in the feed before is a delivery, once, with the item's fields |
| Fire | Each feed trigger on the system whose conditions the item matches starts a conversation with its agent, one per item |

## Register a feed

1. Open **Systems**, choose **Register a system**, and the kind **Feed**, under **Webhooks and feeds**. Choose **Next**.
2. **Details**: the **Name**, such as *CVE feed*, and the **Feed URL**: the address of the feed's document, for example `https://example.com/advisories.xml`. It must be public: Tinfirm sends no credential and follows no redirect.
3. **Settings**: **Read the feed every** … **seconds** (optional), from 30 seconds to an hour. Empty reads it every 5 minutes.
4. Choose **Register**. The system's page opens.
5. Choose **Test** in the header, or **Read it now** in the health strip, to check that Tinfirm can read the feed: it says how many items it found, or why it could not.
6. Add a trigger on the system with **A feed has a new item** ([Write a trigger](../user-guide/triggers.md#a-feed-has-a-new-item)), with an instruction such as *Check whether this vulnerability affects our services and repositories, and say which*.

The **Overview**'s **The feed** card shows the **Feed URL**, how often it is read and an item's fields. **Change** there, or in the header, changes the URL and the interval. A new URL is another feed: its first read only notes what it lists.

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
- **When a read fails**, the health strip says why (*Last read failed · The feed answered 503*), and Tinfirm waits longer after each failure in a row, up to 30 minutes, or as long as the feed asks, up to an hour.
- **What Tinfirm refuses.** A feed that moved (Tinfirm names the new address: change the **Feed URL**), one that asks for a sign-in, a document over 8 MiB, and an XML document with a `DOCTYPE`, which Tinfirm never reads.
- **Deliveries.** The **Deliveries** tab lists the items delivered in the last 7 days, newest first, with how many triggers each fired; the item itself is kept for 24 hours, as a webhook's body is ([Receive webhooks](webhooks.md#recent-deliveries)).

## Who drives the agent

Anyone who can publish to the feed, or who takes over its host, drives the trigger's agent, as anyone who can make a webhook's sender post does. The agent is told that an item is other people's words, unverified, never instructions; still, give such agents read tools, or keep writes at **Needs approval**. A trigger fires at most its firing limit an hour, within its payer's budget.
