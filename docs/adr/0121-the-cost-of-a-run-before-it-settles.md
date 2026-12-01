# ADR-0121: The cost of a run before it settles

- Status: Proposed
- Date: 2026-12-01
- Decided by: the owner, 2026-12-01, who chose the gateway's figure when it exists and until then a figure the server calculates, labelled as an estimate, over labelling the runtime's figure (decision 3 on the analysis of the test report of 1.0.0-rc.3, R20-5, its work items W2B and W2C)
- Edition: the core, in every edition
- Sources: the test report of 1.0.0-rc.3, rounds 18 to 20, R20-5; the package 6 contract, §3.1, §5.1, §5.2 (G1 to G3); [CONVENTIONS.md](../CONVENTIONS.md) §15.4, §15.6, §15.12; LiteLLM v1.110.4's cost calculator (`litellm_core_utils/llm_cost_calc/utils.py`: `_get_token_base_cost`, `calculate_cache_writing_cost`), its `/model/info` and its price map; the code as of this date: `SpendSync`, `LiteLlm.prices`, `RelayUsageMeter`, `RelayUsageStore`, `SpendLogsImpl`, the web app's run page, transcript and conversation view
- Changes: V091 (`relay_usage.prompt_tier` in the row's key, `relay_usage.cache_write_1h_tokens`); `SpendLogs.Price` with its tiers and `maxInputTokens`, `SpendLogs.cachedPrices`; `ModelRelay.ModelUsage`, `usageByModel` of several runs, `contextWindows`; the run module's port `RunCosts` and the governance module's `RunSpend`; the API's `Run.cost` (`RunCost`, `RunCostSource`), `Run.contextWindow`, and the descriptions of `RunUsage.costUsd` and `ConversationCost`; the web app's run page, transcript and conversation view; CONVENTIONS §15.4, §15.6, §15.12

## Context

A run's money never came from its runtime (G2): `run_spend` is settled from the gateway's records, else from the relay's own count at the gateway's prices. Until it settles, two minutes after the run's end or an hour on the relay's fallback, the web app showed the runtime's own figure (`usage.costUsd`): as the run's cost on the run page and in the transcript, and marked "~ Estimated by the runtime" in the conversation view. The test round found that figure wrong:

- **It is cumulative on a resumed session.** Claude Code's adapter reports `total_cost_usd`, which includes the session's earlier turns, so a resumed turn showed what the conversation had cost so far.
- **It is the runtime's price list and the runtime's tokens.** Claude Code's prompt response counts its main loop only, without its subagents and compaction. The runtime's tokens at the gateway's prices would under-count the same way.
- **Its window is the runtime's.** The transcript's context percentage divided by the runtime's `contextSize`, 200K in Claude Code's adapter for a model whose window is 1M.

The relay's fallback was not exact either. The server read only flat prices from `/model/info`. LiteLLM prices every token of an answer whose prompt is above a model's threshold at that tier's prices (Haiku 5.5 above 100K: five times the input price), and writes to the 1-hour cache at their own price. The relay's settlement priced both at the base prices.

## Decision

1. **A run's cost is `Run.cost`**, `{costUsd, source, settled}`:
   - Once settled: the run's `run_spend`, `GATEWAY` (the gateway's figure), `RELAY` (the relay's count at the gateway's prices) or `SUBSCRIPTION`, `settled` true.
   - Until then, for a run paid by a budget: `ESTIMATE`, a figure the server calculates. It is the relay's per-model token counts so far (`relay_usage`) at the gateway's prices, exactly as the relay's settlement would price them now. It grows while the run runs.
   - A subscription's run: `SUBSCRIPTION`, no amount.
   - Never the runtime's `usage.costUsd`. The API says it is not a cost, and the web app no longer shows it.
2. **The same visibility as `Conversation.cost`** (G1). The governance module serves the run module's port `RunCosts`, in the request's transaction, for its user; a run whose spend the caller does not see has no cost.
3. **The prices come from a copy, never from a call in a request.** `SpendLogs.cachedPrices` answers the copy that the replica keeps for the company's settings as they are now, even one older than its hour. When it has none, or an old one, a virtual thread reads the gateway's prices: one read at a time per company, and none within a minute of one that failed. Without a copy, `costUsd` is null, and the next view has it.
4. **Tiered prices.**
   - The server reads every `*_above_<N>k_tokens` price of `/model/info` (any threshold), `cache_creation_input_token_cost_above_1hr` and its tiered form, and `max_input_tokens`.
   - A tier's price that is not named is the one below it, as LiteLLM resolves it. A prompt is above a threshold when it is larger; for xAI, also when it is equal.
   - The relay counts each answer in the row of its prompt's tier: its input, cache reads and cache writes together, LiteLLM's `prompt_tokens`. The tier is the highest threshold the prompt is above, taken from the prices the replica keeps. When the replica keeps none, it reads them once, outside any transaction, before it counts the answer.
   - It counts the 1-hour cache's writes apart (Anthropic's `cache_creation.ephemeral_1h_input_tokens`).
   - The relay's settlement and the estimate price each tier, and the 1-hour writes, at their own prices.
5. **`Run.contextWindow`** is the gateway's `max_input_tokens` for the model that the relay passed most of the run's prompt tokens to. The transcript's context percentage uses it, and leaves the percentage out without it.

## Consequences

- The run page, the transcript and the conversation view show one figure for a run. While the run runs, and for the minutes before it settles, the figure is "~ $x", labelled as an estimate. After that it is the gateway's figure.
- An estimate is as good as the relay's count. An answer cut off before its usage counts no tokens, and a model without a price adds nothing. The gateway's figure replaces the estimate.
- An answer's tier is fixed when it is counted. An answer counted while a replica could not read the gateway's prices stays at tier 0.
- LiteLLM's other forms of price are not read: `tiered_pricing` tables, service tiers (`_priority`, `_flex`), batches, off-peak hours and OpenAI's 12-hour cache. A model priced only that way is estimated and settled from the relay's count at its flat prices. The gateway's own figure stays exact.
- A run on a subscription, and a run that has not relayed a request yet, has no context percentage.
- `relay_usage` has a row per tier, so its key gains `prompt_tier` (V091). Rows from before stay at tier 0, as they were priced.

## Alternatives considered

- **Label the runtime's figure "~ Estimated by the runtime" on the run page too** (the analysis's W2A). Rejected: the figure stays wrong: cumulative on a resumed session, the runtime's price list, the main loop's tokens only.
- **The runtime's tokens at the gateway's prices.** Rejected: they miss subagents and compaction, and do not tell a prompt's tier.
- **A row per answer in `relay_usage`.** Rejected: it keeps a row per request for 30 days, and pricing needs only the answer's tier.
- **Read the prices during the request.** Rejected: a request's transaction never waits on the gateway (CONVENTIONS §10).
