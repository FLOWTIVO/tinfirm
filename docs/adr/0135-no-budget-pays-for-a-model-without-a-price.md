# ADR-0135: No budget pays for a model without a price

- Status: Accepted
- Date: 2026-12-30
- Decided by: the owner, who asked on 2026-12-30 for the features of a list whose second is this one: refuse a request when a budget in USD pays and the model has no price, naming the model, take an explicit price of 0 as a price, and show admins the models without one under **Model access**. Asked by card the same day whether to refuse at once, warn first, or refuse with a switch, they chose the switch; asked on 2026-12-31 whether one switch should allow every such model, they chose "Allow model by model" (decision 8), and that requests pass while the prices cannot be read. They answered the points under "Confirmed by the owner" on 2026-12-31
- Edition: the core, in every edition
- Sources: [ADR-0059](0059-litellm-budgets-and-the-model-proxy.md) (one key per principal with a budget in LiteLLM, the relay); [ADR-0065](0065-company-model-key.md) (the company's own key); [ADR-0094](0094-more-than-one-model-gateway.md) (a `PROVIDED` gateway); [ADR-0121](0121-the-cost-of-a-run-before-it-settles.md) (LiteLLM's prices read from `/model/info`); [ADR-0131](0131-security-levels-and-model-hosting.md) (the relay refuses a model by its name); [CONVENTIONS.md](../CONVENTIONS.md) §15.4
- Changes: V109 (`run_model_token.model_without_price`, the run failure class `MODEL_PRICE_MISSING`), V122 (the table `model_without_price`, in place of V109's `model_settings.allow_without_price`); the model module's `ModelPricing`, `GatewayAdapter.priced` and their use in `ModelRelayService`, `PlatformModelService` and `ModelSettingsService`; `ModelRelay.modelWithoutPrice`; `RunCompletion`; `ModelsWithoutPriceService`; the API's `GatewayModelList.withoutPrice` and `withoutPriceAllowed`, and `GET` and `PUT /model-settings/models-without-price`; the web app's **Model access** and every model picker; [CONVENTIONS.md](../CONVENTIONS.md) §15.41

## Context

A budget in Tinfirm is the `max_budget` of the payer's key in LiteLLM (ADR-0059), in USD. LiteLLM adds the cost of each answer to the key's spend, and refuses the key once the spend reaches the budget. It takes the cost from its price list, or from prices the operator gives a deployment.

What the pinned LiteLLM, 1.110.4, does with a model it has no price for was measured on 2026-12-30, with a stub as the provider:

| Asked for | LiteLLM's answer | Counted |
|---|---|---|
| A model of the list, or one with a price in its `litellm_params` or `model_info` | `200`, with `x-litellm-response-cost` | The cost |
| A model whose price is 0 | `200`, with `x-litellm-response-cost: 0.0` | 0, on purpose |
| A model it has no price for | `200`, without `x-litellm-response-cost` | Nothing: its code logs "Cost tracking failed" and adds no spend |
| A name with two deployments, one without a price | `200`, with the cost only when the priced one answered | Some of the requests |
| A name that only a wildcard (`openai/*`) serves, newer than the price list | `200`, without `x-litellm-response-cost` | Nothing |

So no budget limits such a model: a key with a budget of 1 USD may use it without end, and the provider bills the company. Two everyday cases lead there. A provider brings out a model, the gateway serves it through a wildcard at once, and its price reaches LiteLLM's list days later. And a self-hosted model has no price in any list.

LiteLLM says which models have none. `GET /model/info` lists every name with the prices of each deployment, null where it knows none and 0 where the price is 0. For a name that only a wildcard serves, `POST /cost/estimate` answers a cost, or `404` "This model isn't mapped yet". A name that nothing serves gets the same `404`; `GET /v1/models?return_wildcard_routes=true` lists the wildcards, and tells the two apart.

## Decision

**A request that a budget pays for is refused when the company's gateway has no price for its model. A price of 0 is a price. An admin can allow a model without a price by its name, and then no budget limits it.**

1. **Refused at the relay, before it is forwarded.** Every model request a budget pays for passes the relay (ADR-0108), which reads the model of each. One without a price is refused `400` in the runtime's own error format, and the refusal names the model and says what to do. The run notes it (`run_model_token.model_without_price`), and a run that then fails ends as `MODEL_PRICE_MISSING`, whatever its runtime made of the error. A count of tokens costs nothing and passes. A subscription does not pass the relay, and is not affected.
2. **The company's own key too.** It has a budget as the others do (ADR-0065). Tidying agents' memories with a model without a price does not call the model: it waits, as with a spent budget, and the memories are still cleared of duplicates.
3. **Every deployment of a name needs a price.** LiteLLM spreads a name's requests over its deployments. If one lacks a price, part of the use is not counted.
4. **Any kind of price counts**: per token, per second, per character or tiered, from LiteLLM's list, the deployment's `litellm_params` or its `model_info`.
5. **Refused only on a plain answer.** The relay refuses a model when the gateway says that it has no price. It does not refuse when the prices cannot be read, when the gateway does not know the name (its own refusal says so better), and at a gateway whose keys its team makes, which shows Tinfirm no prices and keeps its own budgets (ADR-0094).
6. **A new price counts within a minute.** Each server replica keeps a listed price for an hour, and asks again about a missing one after a minute.
7. **Shown before a turn fails.** **Model access** lists the served models without a price and says how to add one. The model picker of an agent's settings, of a trigger, of the memory settings and of the Setup assistant marks them "no price, so no budget pays for it".
8. **An admin can allow one by its name.** The section **Models without a price** of **Model access** lists the served models without a price, each with a switch, off at first. An admin (`MANAGE_MODEL_ACCESS`) allows the models the company means: the relay and the company's own key then pass them, and no budget limits them. The page says so of each, with who allowed it and when, and the pickers mark it "no price, so no budget limits it". Every other model without a price stays refused, so a new one never passes unnoticed. A name that only a wildcard of the gateway serves is typed. The choice counts from the next request, and every change is in the audit with the model's name. A model that gets a price later is limited by the budgets again, and the page says that too.

## Confirmed by the owner

The owner answered these points on 2026-12-31. A quote in italics is the answer to a question of its own; the points without one were put to them in one list and accepted as built ("Accept them all").

1. **Requests pass while the prices cannot be read.** A gateway that serves models but not `/model/info` keeps working, and the budget still limits every model that has a price. The other choice stops every turn on a budget when the gateway's admin API fails for a moment. *"Keep agents working".*
2. **Settings may still name such a model.** It is marked in the picker, not removed or refused there, since an operator can add the price at any time, and a subscription may pay for the same settings.
3. **A model's name, not one switch for the company.** The author had built one switch for every such model, with which a new model without a price would have passed unnoticed (V109; never released). *"Allow model by model".*

## Consequences

- A budget limits what it pays for, except the models an admin allowed by name. A company that uses an unpriced model today sees its turns fail after the update, until someone adds the price or an admin allows the model; the upgrade notes say so. A new model behind a wildcard waits until LiteLLM's price list has it or the operator gives it a price.
- A runtime's small background model needs a price too: when it has none, those requests are refused and the turn may fail, naming that model.
- Tinfirm reads `/model/info` once an hour per company and replica, once a minute while a requested model has no price, and asks `/cost/estimate` once a minute at most for each name that only a wildcard serves and that a run asks for, and for at most 200 such names per read of the list. A name beyond them is refused until the list is read again, within a minute. The first request after an hour waits for the read.
- The price itself is not checked. An operator who gives a paid model the price 0 has a budget that does not count it (threat model R75).

## Not decided here

- A default price for models that have none.
- A warning when a deployment's price is far from what the provider bills.
- The budgets of a gateway whose keys its team makes: its team's.

## Alternatives considered

- **Refusing in LiteLLM.** 1.110.4 has no setting that refuses a model without a price. A custom hook in the gateway would not reach a company's own LiteLLM, which Tinfirm does not configure.
- **Tinfirm's own price list.** A second list to keep current, which could differ from what LiteLLM counts against the budget.
- **One switch that allows every model without a price.** Built first, and replaced by decision 8: it does not say which models the company means, and takes each new one too.
- **Counting tokens instead**, with a limit on them for unpriced models. A second kind of budget, for a case that a price of any size solves.
- **`403` for the refusal**, as for a model the key does not allow. The runner host reads Claude Code's `authentication_failed` as a login that expired. A price that is missing is a wrong request, not a wrong key.
