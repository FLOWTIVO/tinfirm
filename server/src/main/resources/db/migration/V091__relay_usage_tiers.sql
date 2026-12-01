-- The relay's count of a run's answers, apart by the prompt's price tier and the cache write's lifetime (ADR-0121, the
-- test report of 1.0.0-rc.3, R20-5).
--
--   relay_usage.prompt_tier            the tier of the answers' prompts as the gateway's prices had it when they were
--                                      counted: the highest threshold of the model's tiered prices (LiteLLM's
--                                      *_above_<N>k_tokens: 100k, 200k, 272k...) that their prompts, input, cache
--                                      reads and cache writes together, were above; 0 for none, and for a model
--                                      without tiers. LiteLLM prices every token of such an answer at its tier's
--                                      prices, so a run's answers of one model and key are counted apart per tier: the
--                                      row's key gains the column.
--   relay_usage.cache_write_1h_tokens  of cache_write_tokens, those written to the 1-hour cache (Anthropic's
--                                      cache_creation.ephemeral_1h_input_tokens), which cost more than the 5-minute
--                                      cache's.
--
-- Rows from before stay tier 0 without a 1-hour write, as they were priced. The table's grants to ${app_role} and its
-- row-level security cover the new columns.

ALTER TABLE relay_usage
    ADD COLUMN prompt_tier           bigint NOT NULL DEFAULT 0,
    ADD COLUMN cache_write_1h_tokens bigint NOT NULL DEFAULT 0;

ALTER TABLE relay_usage DROP CONSTRAINT relay_usage_pkey;
ALTER TABLE relay_usage ADD CONSTRAINT relay_usage_pkey PRIMARY KEY (run_id, model, key_id, prompt_tier);

ALTER TABLE relay_usage ADD CONSTRAINT relay_usage_tiers_ck
    CHECK (prompt_tier >= 0 AND cache_write_1h_tokens BETWEEN 0 AND cache_write_tokens);
