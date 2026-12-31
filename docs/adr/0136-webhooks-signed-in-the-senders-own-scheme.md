# ADR-0136: Webhooks signed in the sender's own scheme

- Status: Accepted
- Date: 2026-12-30
- Decided by: the owner, who asked on 2026-12-30 for the features of a list whose third is this one: a scheme that is the HMAC-SHA256 of the raw body, with a header, an encoding and an optional prefix of the sender's, the delivery's id from a header, protection against a replay from a time where the sender has one, and a way to enter the secret the sender made. They answered the points under "Confirmed by the owner", the first on 2026-12-30 and the others on 2026-12-31
- Edition: the core, in every edition
- Sources: [the package 5 contract](../reviews/2026-10-12-package-5-contract.md) §5.12 (the generic webhook, its two schemes); [CONVENTIONS.md](../CONVENTIONS.md) §15.17; [threat-model.md](../threat-model.md) TB12
- Changes: V110 (`webhook_delivery.body_sha256`); the system module's `WebhookSystems.Scheme.BODY_SIGNATURE` and `WebhookSystems.Signature`; the trigger module's `WebhookVerifier`, `WebhookInbox`, `WebhookReceiver` and `WebhookStore`; the API's `WebhookSignatureSettings` and `WebhookRotateRequest.secret`; the web app's system dialog and webhook page; [CONVENTIONS.md](../CONVENTIONS.md) §15.42

## Context

A webhook system took a delivery in one of two ways: signed as [Standard Webhooks](https://www.standardwebhooks.com/) sign, or with the secret itself in a header. Most software that posts webhooks does neither. It signs the body in a way of its own, and its owner cannot change that. What their documentation says, read on 2026-12-30:

| Sender | Header | Written | The delivery's id | A signed time |
|---|---|---|---|---|
| [Linear](https://linear.app/developers/webhooks) | `Linear-Signature` | Hexadecimal | `Linear-Delivery` | `webhookTimestamp` in the body, in milliseconds |
| [Bitbucket Cloud](https://support.atlassian.com/bitbucket-cloud/docs/manage-webhooks) | `X-Hub-Signature` | `sha256=`, then hexadecimal | None documented there | None |
| [PagerDuty](https://hookdeck.com/webhooks/skills/pagerduty-webhooks.md) | `X-PagerDuty-Signature` | `v1=`, then hexadecimal; several, with commas, while a secret changes | `X-Webhook-Id` | None |
| [Sentry](https://docs.sentry.io/integrations/integration-platform/webhooks/) | `Sentry-Hook-Signature` | Hexadecimal | `Request-ID` | None |
| [Shopify](https://shopify.dev/docs/apps/build/webhooks/verify-deliveries) | `X-Shopify-Hmac-Sha256` | Base64 | `X-Shopify-Webhook-Id` | None |

All of them are the HMAC-SHA256 of the raw body, keyed with the secret's text. They differ in the header, in how the signature is written and in what comes with it. Several of them make the secret themselves, so Tinfirm's own cannot be used.

The threat model named Linear as a sender of this webhook, but it could deliver only through a proxy that signs again.

## Decision

1. **A third scheme, `BODY_SIGNATURE`.** The system's settings name the header of the signature, how it is written (hexadecimal or base64), what stands before it, the header of the delivery's id, and the JSON Pointer of the time the sender sent it. Only the header is needed. Tinfirm compares the HMAC-SHA256 of the raw body, keyed with the secret's text as it is, in constant time and before anything is parsed. A header may list several signatures, of which the first ten are compared.
2. **A body is taken once.** The signature covers the body and nothing else, so the id in the header is the word of whoever sends the delivery: a captured one could be sent again under another id. Tinfirm keeps the SHA-256 of each signed body for as long as it keeps the delivery, 7 days, and a body that came before is a duplicate under any id.
3. **A signed time bounds a replay.** Where the body says when it was sent, a delivery more than 300 seconds from the server's clock is refused, as under Standard Webhooks. So is one without a time at that place. The time is read after the signature is verified and before the delivery counts against the system's rate. A number is Unix seconds, or milliseconds from 10^11 on; text is ISO 8601 with an offset. A time in a header does not count, because no signature covers it.
4. **The sender's secret can be entered.** The rotation takes a secret of 16 to 500 printable characters instead of making one, under every scheme. It is kept in the vault like a generated one, never answered, and the one before it still works for 24 hours unless it is revoked. For Standard Webhooks it must be `whsec_` and at least 16 bytes in base64.
5. **Known senders are filled in.** The form has a button each for Linear, PagerDuty, Sentry and Shopify that fills the fields in. They are plain values of the form: nothing in the server knows a sender by its name.

## Confirmed by the owner

The owner answered these points on 2026-12-30 (the first) and 2026-12-31. A quote in italics is the answer to a question of its own; the points without one were put to them in one list and accepted as built ("Accept them all").

1. **Two events with the same body count as one within 7 days.** Nearly every sender puts an id or a time in the body, so this does not happen. For one that does not, such as `{"event": "deploy"}` sent twice, the second is dropped. The other choice trusts the id in the header, and lets whoever captured one delivery fire the trigger as often as they like. *"Once in 7 days".*
2. **The window is 300 seconds for every sender.** Linear advises one minute. A shorter one would refuse the deliveries of a sender whose clock is off.
3. **SHA-256 only.** Senders that sign with SHA-1 stay with the secret in a header, or with a proxy.

## Consequences

- Linear, PagerDuty, Sentry, Shopify and most others deliver without a proxy between them.
- A sender whose body holds no time is weaker than Standard Webhooks: a delivery captured more than 7 days ago can be sent again. The system's page says so.
- A sender that keeps the first time when it tries again loses the deliveries it repeats more than five minutes later. Linear tries again after one minute, one hour and six hours, and its documentation does not say which time a repeat carries.
- The mapping still reads the event from the body, not from a header such as `Linear-Event`.

## Not decided here

- Signatures over more than the body, such as `{timestamp}.{body}` (Stripe) or `v0:{timestamp}:{body}` (Slack). Each has its own form, and needs a template in the settings.
- Signatures with a public key.
