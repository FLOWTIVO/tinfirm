package com.flowtivo.tinfirm.governance;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.Duration;
import java.util.Map;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.model.ModelRelay;
import com.flowtivo.tinfirm.runner.RunnerMessages;

/**
 * The relay's count by the prompt's price tier and the cache write's lifetime (ADR-0121, the test report of
 * 1.0.0-rc.3, R20-5), against {@code FakeLiteLlm}'s {@code /model/info} with Haiku 5.5's prices as LiteLLM v1.110.4
 * has them: an answer whose prompt (input, cache reads and cache writes) is above the model's 100K threshold is counted
 * apart from those below it, the 1-hour cache's writes apart within each, and the relay's settlement prices each tier
 * at its own prices, as LiteLLM does. The first answer finds no prices kept on the replica and reads them.
 */
class RelayPriceTiersTest extends SpendBench {

    /** A model the company's keys allow, priced as Haiku 5.5 is. */
    static final String HAIKU = "claude-haiku-4-5";

    @AfterEach
    void unprice() {
        litellm.removePrice(HAIKU);
    }

    /** Haiku 5.5 in LiteLLM v1.110.4's price map: tiered above 100K tokens, a 1M window. */
    static Map<String, Number> haikuPrices() {
        return Map.ofEntries(Map.entry("input_cost_per_token", 1e-07), Map.entry("output_cost_per_token", 5e-07),
                Map.entry("cache_read_input_token_cost", 1e-08), Map.entry("cache_creation_input_token_cost", 1.25e-07),
                Map.entry("cache_creation_input_token_cost_above_1hr", 2e-07),
                Map.entry("input_cost_per_token_above_100k_tokens", 5e-07),
                Map.entry("output_cost_per_token_above_100k_tokens", 2.5e-06),
                Map.entry("cache_read_input_token_cost_above_100k_tokens", 5e-08),
                Map.entry("cache_creation_input_token_cost_above_100k_tokens", 6.25e-07),
                Map.entry("cache_creation_input_token_cost_above_1hr_above_100k_tokens", 1e-06),
                Map.entry("max_input_tokens", 1_000_000L));
    }

    @Test
    void answersAboveTheThresholdAreCountedApartAndSettledAtTheirTiersPrices() {
        Setup setup = setUp();
        litellm.price(HAIKU, haikuPrices());
        Relayed run = running(setup, RunnerMessages.ModelAccessFormat.ANTHROPIC);
        // A prompt of 50,000 tokens, 4,000 of its 9,000 cache writes for an hour.
        answerAnthropicStream(1000, 40_000, 9_000, 4_000, 500);
        post(MESSAGES, run.token(), HAIKU);
        // Two of 150,000 tokens: above 100K, every write for an hour.
        answerAnthropicStream(2000, 140_000, 8_000, 8_000, 1000);
        post(MESSAGES, run.token(), HAIKU);
        post(MESSAGES, run.token(), HAIKU);

        assertThat(transactions.inCompany(setup.companyId(), () -> relay.usageByModel(setup.companyId(),
                run.runId()))).containsExactly(
                        new ModelRelay.ModelUsage(HAIKU, setup.key().token, 1, 1000, 500, 40_000, 9_000, 4_000, 0),
                        new ModelRelay.ModelUsage(HAIKU, setup.key().token, 2, 4000, 2000, 280_000, 16_000, 16_000,
                                100_000));

        // No log after an hour: the relay's count settles the run, each tier at its prices.
        end(setup.companyId(), run.runId());
        due(setup.companyId(), run.runId(), Duration.ofMinutes(61));
        settle();
        Map<String, Object> row = spend(setup.companyId(), run.runId()).getFirst();
        assertThat(row.get("source")).isEqualTo("RELAY");
        assertThat(row.get("requests")).isEqualTo(3L);
        assertThat(row.get("input_tokens")).isEqualTo(5000L);
        assertThat(row.get("cached_input_tokens")).isEqualTo(320_000L);
        assertThat(row.get("cache_write_tokens")).isEqualTo(25_000L);
        // Below: 0.0001 + 0.00025 + 0.0004 + 0.000625 + 0.0008; above, each: 0.001 + 0.0025 + 0.007 + 0.008.
        assertThat((BigDecimal) row.get("cost_usd")).isEqualByComparingTo("0.039175");
    }
}
