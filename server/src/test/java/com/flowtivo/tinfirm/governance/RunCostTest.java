package com.flowtivo.tinfirm.governance;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import java.time.Duration;
import java.util.UUID;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.runner.RunnerMessages;
import com.flowtivo.tinfirm.support.ApiResponse;

import tools.jackson.databind.JsonNode;

/**
 * A run's cost and its model's context window on the Runs API (ADR-0121), against {@code FakeLiteLlm}'s
 * {@code /model/info}: while the run runs and until its spend settles, the server's estimate, the relay's count at the
 * gateway's prices, each tier of prompt at its prices, never the runtime's own figure; once settled, the settled spend;
 * the window the gateway names for the model. An estimate before the replica keeps the gateway's prices has no amount,
 * and has it once a read in the background brought them.
 */
class RunCostTest extends SpendBench {

    @AfterEach
    void unprice() {
        litellm.removePrice(RelayPriceTiersTest.HAIKU);
    }

    private static JsonNode run(Setup setup, UUID runId) {
        ApiResponse response = setup.owner().get(setup.company().path("/runs/" + runId));
        assertThat(response.status()).as("%s", response).isEqualTo(200);
        return response.json();
    }

    @Test
    void aRunShowsTheServersEstimateUntilItSettlesThenItsSpend() {
        Setup setup = setUp();
        litellm.price(RelayPriceTiersTest.HAIKU, RelayPriceTiersTest.haikuPrices());
        Relayed relayed = running(setup, RunnerMessages.ModelAccessFormat.ANTHROPIC);
        // Counting the first answer, the relay read the prices: this replica keeps them from then on.
        answerAnthropicStream(1000, 40_000, 9_000, 4_000, 500);
        post(MESSAGES, relayed.token(), RelayPriceTiersTest.HAIKU);
        answerAnthropicStream(2000, 140_000, 8_000, 8_000, 1000);
        post(MESSAGES, relayed.token(), RelayPriceTiersTest.HAIKU);
        // Whatever the runtime reports of its own figure is not the cost.
        sql(setup.companyId(), "UPDATE run SET input_tokens = 1, output_tokens = 1, cost_usd = 99 WHERE id = ?",
                relayed.runId());

        JsonNode running = run(setup, relayed.runId());
        assertThat(running.get("cost").get("source").asString()).isEqualTo("ESTIMATE");
        assertThat(running.get("cost").get("settled").asBoolean()).isFalse();
        // 0.002175 below the threshold, 0.0185 above it.
        assertThat(running.get("cost").get("costUsd").decimalValue()).isEqualByComparingTo("0.020675");
        assertThat(running.get("usage").get("costUsd").asDouble()).isEqualTo(99.0);
        assertThat(running.get("contextWindow").asLong()).isEqualTo(1_000_000L);

        // No log after an hour: the relay's count settles it, at the same prices.
        end(setup.companyId(), relayed.runId());
        due(setup.companyId(), relayed.runId(), Duration.ofMinutes(61));
        settle();
        JsonNode settled = run(setup, relayed.runId());
        assertThat(settled.get("cost").get("source").asString()).isEqualTo("RELAY");
        assertThat(settled.get("cost").get("settled").asBoolean()).isTrue();
        assertThat(settled.get("cost").get("costUsd").decimalValue()).isEqualByComparingTo("0.020675");
    }

    @Test
    void anEstimateHasItsAmountOnceTheReplicaReadThePricesInTheBackground() {
        Setup setup = setUp();
        litellm.price(RelayPriceTiersTest.HAIKU, RelayPriceTiersTest.haikuPrices());
        Relayed relayed = running(setup, RunnerMessages.ModelAccessFormat.ANTHROPIC);
        // Counted by another replica: this one has read no price of the company's gateway yet.
        sql(setup.companyId(), """
                INSERT INTO relay_usage (company_id, run_id, model, key_id, requests, input_tokens, output_tokens,
                                         cached_input_tokens, cache_write_tokens, cache_write_1h_tokens, updated_at)
                VALUES (?, ?, ?, ?, 1, 1000, 500, 40000, 9000, 4000, now())""", setup.companyId(), relayed.runId(),
                RelayPriceTiersTest.HAIKU, setup.key().token);

        JsonNode first = run(setup, relayed.runId());
        assertThat(first.get("cost").get("source").asString()).isEqualTo("ESTIMATE");
        assertThat(first.get("cost").path("costUsd").isNull() || first.get("cost").path("costUsd").isMissingNode())
            .as("no amount before the prices are kept: %s", first.get("cost"))
            .isTrue();

        await().atMost(Duration.ofSeconds(10)).ignoreExceptions()
            .untilAsserted(() -> assertThat(run(setup, relayed.runId()).get("cost").path("costUsd").decimalValue())
                .isEqualByComparingTo("0.002175"));
    }
}
