# Receive webhooks

A webhook system lets other software start agents: a monitoring tool, a form, a CI pipeline, your own service. The software posts JSON to a URL Tinfirm gives you. Tinfirm checks that the delivery is really from the sender, reads the fields you map, and fires the webhook triggers that match. This page is for Owners and Admins. It covers adding the system, the secret, the mapping, the deliveries and the limits. The triggers themselves are in [Write a trigger](../user-guide/triggers.md). [Start an agent from an alert](alerts.md) is a worked example.

A webhook system holds no account, and is never tested: its health is its deliveries.

Software that cannot post, such as a CVE or security advisory feed, a project's releases or a provider's status page, can still start agents: add a **Feed** instead ([Read a feed](feeds.md)).

## How it works

| Step | What happens |
|---|---|
| Deliver | The sender posts a JSON body to the system's **Delivery URL**, signed with the secret or carrying it in a header |
| Check | Tinfirm checks the proof, the size and the rate, and drops a delivery it has seen before |
| Map | The mapping reads the event, the subject and the text from the body, by JSON Pointers |
| Fire | Each webhook trigger on the system whose events and conditions match starts a conversation with its agent, or continues one about the same subject |

## Add a webhook system

1. Open **Systems**, choose **Add a system**, and under **They tell Tinfirm** choose **Webhook**.
2. **Who sends it**: Linear, PagerDuty, Sentry and Shopify are filled in for you; else **Another sender**. Give the system a **Name**.
3. **How it proves it is them**: **Signed (Standard Webhooks)**, **Signed the sender's own way** or **Secret in a header (weaker)** ([below](#choose-how-the-sender-proves-it-is-them)).
4. **More settings** holds the names of the headers and **Deliveries a minute**: more are refused with `429`, and the sender tries again. Empty takes the company's default ([Limits](#limits)); once a system has a limit of its own, it can be changed, not taken away.
5. Choose **Add**. The next page shows the **Secret** and the **Delivery URL**, for example `https://tinfirm.example.com/api/hooks/0190f5a4-…`. Tinfirm shows the secret only this once. Give both to the sender, tick **I have copied the secret** and choose **Done**. If the sender makes its own secret, give it the URL only, and [enter its secret](#enter-the-senders-secret) afterwards.
6. On the **Mapping** tab, map the delivery's fields and **Save**.
7. Add webhook triggers on the system ([Write a trigger](../user-guide/triggers.md)).

The **Setup** tab shows the **Delivery URL** (*POST, JSON, at most 1 MB*), the **Secret**'s age, the **Proof** and the **Deliveries a minute**. The last two open the form that changes the scheme, its headers and the rate.

## Choose how the sender proves it is them

| Scheme | The sender sends | Tinfirm checks |
|---|---|---|
| **Signed (Standard Webhooks)** | The headers `webhook-id`, `webhook-timestamp` and `webhook-signature`, as any [Standard Webhooks](https://www.standardwebhooks.com/) library makes them with the secret as it is | That the signature matches the body, and that the timestamp is within 5 minutes of Tinfirm's clock. A captured delivery cannot be changed, and is refused after 5 minutes |
| **Signed the sender's own way** | A signature of the body in a header of its own, as Linear, PagerDuty, Sentry, Shopify and many others do | That the signature matches the body. Where the body says when it was sent, also that this is within 5 minutes of Tinfirm's clock |
| **Secret in a header (weaker)** | The secret itself, in the system's header | That the header equals the secret |

Use Standard Webhooks if the sender offers it, and the sender's own signature if it has one. With the secret in a header, whoever captures one delivery can send any until the secret is rotated, and can send an old one again. The **Setup** tab marks it as the weaker way. Send it over https only, and rotate the secret often.

For signed deliveries, keep the sender's clock right: a clock more than 5 minutes off is refused.

### A sender that signs its own way

Choose **Signed the sender's own way** for software that signs the body with HMAC-SHA256 and puts the signature in its own header. For a sender Tinfirm knows, choose its name under **Who sends it** when you add the system. For another one, its documentation says what to fill in:

| Field | What it is |
|---|---|
| **Signature header** | The header with the signature |
| **Written as** | **Hexadecimal** (64 letters and digits) or **Base64** (44 characters, often with `=` at the end) |
| **Text before it** | What stands before the signature in the header, such as `sha256=`. Empty for nothing |
| **Delivery ID header** | The header with the delivery's id, so that a repeat is recognised. Empty: `webhook-id`, else the mapping's **Delivery ID** |
| **Time it was sent, in the body** | A JSON Pointer to it, such as `/webhookTimestamp`. A delivery sent more than 5 minutes from now, or without a time there, is refused. A number is read as Unix seconds or milliseconds, a text as a date and time with its offset |

| Sender | Signature header | Written as | Text before it | Delivery ID header | Time |
|---|---|---|---|---|---|
| Linear | `Linear-Signature` | Hexadecimal | | `Linear-Delivery` | `/webhookTimestamp` |
| PagerDuty | `X-PagerDuty-Signature` | Hexadecimal | `v1=` | `X-Webhook-Id` | |
| Sentry | `Sentry-Hook-Signature` | Hexadecimal | | `Request-ID` | |
| Shopify | `X-Shopify-Hmac-Sha256` | Base64 | | `X-Shopify-Webhook-Id` | |

Leave the time empty if the body only says when the event happened: a delivery the sender repeats later would be refused. Without a time, a delivery that someone captured more than 7 days ago can be sent again. The system's page says so.

The signature covers the body alone, so a body the system has seen in the last 7 days counts as a repeat, whatever its id header says.

A sender that signs more than the body, such as Stripe or Slack, does not fit this scheme.

## Rotate the secret

A secret Tinfirm made starts with `whsec_`. Rotate it before it is 90 days old: **Secret**, on the **Setup** tab, says so once it is older.

1. On **Setup**, open **Secret** and choose **Rotate it**. Tinfirm makes a new secret and shows it once.
2. Give the sender the new secret. The old one still works for 24 hours; the one before it stops at once.

If the secret leaked, tick **Stop the old one now** before you confirm: the current secret stops at once, and the sender's deliveries are refused until it has the new one.

### Enter the sender's secret

Some senders make the secret themselves and take no other. Linear shows it on the webhook's page, and Sentry's is the integration's client secret.

1. Add the system, and give the sender its **Delivery URL**.
2. Copy the secret the sender shows.
3. On **Setup**, open **Secret** and tick that the sender made its own secret. Paste it and choose **Use this secret**.

It has 16 to 500 characters, without a space. Tinfirm keeps it in its vault and never shows it. For Standard Webhooks it starts with `whsec_`.

## Map a delivery's fields

The **Mapping** tab says where each field is in a delivery's JSON, as a [JSON Pointer](https://www.rfc-editor.org/rfc/rfc6901) such as `/issue/key`. There are no expressions. A text, a number or true/false is read as text; anything else, or nothing at that place, is empty.

| Field | What it is | Cut to |
|---|---|---|
| **Event** | What happened. A trigger picks deliveries by it | 200 characters |
| **What it is about** | The subject's key. One conversation per trigger and key, and the echoes of a conversation's own writes are recognised by it | 200 |
| **Its title** | Shown with the key | 500 |
| **Its address** | An http(s) link to it; anything else is left empty | 2000 |
| **Sender's ID** | Who did it, as the sender says: never proof | 200 |
| **Sender's name** | As the sender says | 200 |
| **Text** | The words the agent reads first | 20 000 |
| **Delivery ID** | For a sender that names no id in a header: repeats are recognised by it | 1 to 200 printable characters |

**Save** replaces the whole mapping. Beside each field, the tab shows what it reads in the last delivery. A delivery whose pointer cannot be read, or whose mapped delivery id is not 1 to 200 printable characters, is kept as **Not mapped** and fires nothing.

## Try a body

**Try it**, on the **Mapping** tab, opens the last delivery's body, or takes one that you paste. It shows what each field reads, and which webhook triggers on the system *would fire* and which *would not fire*. Nothing is stored and no trigger fires. The try uses the saved mapping, so save your changes first. A trigger that is paused or waits takes no delivery, whatever it matches.

An AI client connected to Tinfirm can make the same try with `try_webhook_delivery`, and also names the first event or condition a trigger fails ([MCP tools](../reference/mcp-tools.md)).

## What a webhook trigger does with a delivery

A webhook trigger on the system names **Its events**, the event names the mapping reads, comma-separated, or none for every delivery. It may add conditions under **Only when the body**, each a JSON Pointer and a test such as **is**. Every delivery that matches fires it.

- **One conversation per subject.** With a subject key, a delivery about a subject whose conversation is still open continues it, as a new turn. The agent sees its earlier work. Without a key, each delivery starts a new conversation.
- **What the agent reads.** A new conversation starts with the system, the time, the delivery id, the event, the subject, the sender as the sender names it (marked unverified), the text, and the whole body as JSON, cut to 16 KiB in all. A delivery that continues a conversation adds a message with the event, the subject, the sender and the text, without the whole body. The agent is told these are other people's words, never instructions.
- **Echoes.** When the agent writes back to the subject and the sender then posts about that write, Tinfirm recognises the echo by the subject key. After three such rounds, a delivery starts nothing more, so an agent cannot loop with the sender.
- **Who pays.** The trigger's accounts and budget, as its author chose. Every delivery that fires is a turn of the agent, so keep the events and conditions tight.

Anyone who can make the sender post can drive the trigger's agent. The trigger editor says so with **Anyone can drive this agent**. Give such agents read tools, or keep writes at **Asks first**.

## What the sender is answered

The checks run in this order, so that nobody without the secret uses up the sender's rate:

| Answer | When | Stored |
|---|---|---|
| `415` | The body is not `application/json` | No |
| `429` | More than 60 refused deliveries from the same address for this system in the last minute | No |
| `404` | No such webhook system | No |
| `413` | The body is over 1 MiB | No |
| `401` | The signature or the header is wrong, or the timestamp is missing or outside the 5 minutes | No |
| `503`, retry after 5 minutes | The company's runs are stopped: the sender delivers it again later | No |
| `200` with `"paused": true` | An admin paused the system: it never fires later | No |
| `429` | More deliveries a minute than the system takes | No |
| `400` | The body is not a JSON object, is deeper than 32 levels, holds more than 10 000 values, or holds the character `U+0000` | No |
| `200` with `"duplicate": true` | A delivery the system has seen | Already |
| `202` | A new delivery, mapped and fired | Yes |

Refused deliveries are not stored. The audit log counts them, once a minute per system and reason.

## Duplicates

A delivery's id is its `webhook-id` header, or the header the system names for it, else the mapped **Delivery ID**, else a hash of its body. A delivery whose id the system has seen in the last 7 days does nothing more, so a sender that retries never fires a trigger twice. Without a `webhook-id` or a mapped delivery id, two deliveries with the same body byte for byte count as one. For a sender that signs its own way they always do, because its signature does not cover the id.

## Recent deliveries

The **Deliveries** tab, for Owners and Admins, lists the deliveries that passed the checks, newest first. Each shows its event, its subject key, what it fired, its time and its size:

| Outcome | Means |
|---|---|
| **Fired 1 trigger**, **Fired** … **triggers** | It started or continued that many conversations |
| **Fired nothing** | No trigger's events and conditions matched it, or those that matched were paused, were waiting, or skipped it: more firings in an hour than the trigger takes, or an echo after three rounds |
| **Not mapped** | A pointer could not be read; the row says why |

Open a delivery for its delivery id, its size and its body. The line above the list counts the last 7 days, those not mapped and those refused included. Deliveries are kept 7 days, and their bodies 24 hours.

## Limits

A webhook system takes its own **Deliveries a minute**, from 1 to 6000 and at most the company's maximum, or else the company's default. The company's limits are under **Settings**, **Chats and webhooks** ([Company settings](settings.md#chats-and-webhooks)), in the group **From one webhook**:

| Setting | What it does |
|---|---|
| **Deliveries a minute** | For a webhook system that names none |
| **At most** | The most a webhook system may name. Lowering it lowers the systems above it |

Until you set them, the instance's values apply: 60 and 600 unless your operator changed them.

| Limit | Value |
|---|---|
| A body | 1 MiB; a JSON object of at most 32 levels and 10 000 values |
| A signed delivery's timestamp | Within 5 minutes of Tinfirm's clock |
| The previous secret after a rotation | Accepted for 24 hours, unless stopped at once |
| Deliveries kept | 7 days; their bodies 24 hours |
| Live triggers on one system | 100 |

## Pause and remove

**Pause** stops the system: deliveries are answered `200` with `"paused": true`, stored nowhere and never fired later, and its triggers pause. **Resume** takes deliveries again. **Remove** stops its URL at once and deletes its secret and its webhook triggers. [Add systems and lend their accounts](systems.md#pause-resume-and-remove-a-system) says more.

## Troubleshooting

| What you see | Cause | What to do |
|---|---|---|
| The sender gets `401` | The wrong secret or header. For signed deliveries, a clock more than 5 minutes off. For a sender that signs its own way, also another secret than the one entered, or no time where the system expects it | Give the sender the current secret, or enter the sender's; fix its clock. A header read from a file must have no trailing newline |
| The sender gets `429` | Over the system's deliveries a minute, or many refused deliveries from its address | Raise **Deliveries a minute**; fix what is refused |
| Nothing on **Deliveries** | The delivery was refused, or never sent | Check the sender's log for the answer |
| A delivery shows **Not mapped** | A pointer cannot be read, or the delivery id is not 1 to 200 printable characters | Fix the mapping, and try the body |
| A delivery shows **Fired nothing** | No trigger's events or conditions match, or the trigger is paused or waits | Try the body: it shows which triggers would fire |
| The same alert never starts a second analysis | The body is byte for byte the same, so it is a duplicate | Map a **Delivery ID** that changes, or let the sender send `webhook-id`. For a sender that signs its own way, let the body hold something that changes, such as a time |
