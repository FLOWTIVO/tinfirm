package com.flowtivo.tinfirm.model.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.util.Map;
import java.util.stream.Collectors;

import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.model.ModelRelay;
import com.flowtivo.tinfirm.model.SpendLogs;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The model prices the server reads from LiteLLM's {@code /model/info} (ADR-0121), as v1.110.4 serves them and its
 * cost calculator applies them: flat prices, a write to the 1-hour cache, the tiers above any threshold
 * ({@code _above_100k_tokens}, {@code _above_128_tokens}) with each price a tier does not name taken from the one below
 * it, several thresholds of one model, the service tiers' and batches' prices left out, xAI's inclusive thresholds,
 * and {@code max_input_tokens}. And which models have a price at all (ADR-0135), from its answers for models of every
 * kind: {@code null} is none, 0 is one, and a name has one when every deployment of it does.
 */
class LiteLlmPricesTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    /** Haiku 5.5 as LiteLLM v1.110.4's price map has it: tiered above 100K tokens. */
    private static final String HAIKU = """
            {"model_name": "claude-haiku-5-5",
             "litellm_params": {"model": "anthropic/claude-haiku-5-5"},
             "model_info": {"input_cost_per_token": 1e-07, "output_cost_per_token": 5e-07,
                            "cache_read_input_token_cost": 1e-08, "cache_creation_input_token_cost": 1.25e-07,
                            "cache_creation_input_token_cost_above_1hr": 2e-07,
                            "input_cost_per_token_above_100k_tokens": 5e-07,
                            "output_cost_per_token_above_100k_tokens": 2.5e-06,
                            "cache_read_input_token_cost_above_100k_tokens": 5e-08,
                            "cache_creation_input_token_cost_above_100k_tokens": 6.25e-07,
                            "cache_creation_input_token_cost_above_1hr_above_100k_tokens": 1e-06,
                            "input_cost_per_token_above_100k_tokens_batches": 2.5e-07,
                            "output_cost_per_token_above_100k_tokens_batches": 1.25e-06,
                            "input_cost_per_token_batches": 5e-08,
                            "max_input_tokens": 1000000, "max_output_tokens": 128000,
                            "litellm_provider": "anthropic"}}""";

    private static Map<String, SpendLogs.Price> read(String... models) {
        return LiteLlm.prices(JSON.readTree("{\"data\": [" + String.join(",", models) + "]}"));
    }

    private static BigDecimal usd(String value) {
        return new BigDecimal(value);
    }

    private static Map<String, Boolean> priced(String... models) {
        return listed(models).entrySet().stream()
            .collect(Collectors.toMap(Map.Entry::getKey, model -> model.getValue().priced()));
    }

    private static Map<String, GatewayAdapter.Listing> listed(String... models) {
        return LiteLlm.listed(JSON.readTree("{\"data\": [" + String.join(",", models) + "]}"));
    }

    private static String model(String name, String info) {
        return "{\"model_name\": \"" + name + "\", \"litellm_params\": {\"model\": \"openai/acme-7b\"}, \"model_info\": "
                + info + "}";
    }

    @Test
    void aModelHasAPriceWhenLiteLlmShowsOneOfAnyKindAndZeroIsOne() {
        String none = "{\"input_cost_per_token\": null, \"output_cost_per_token\": null, "
                + "\"input_cost_per_second\": null, \"tiered_pricing\": null}";
        assertThat(priced(HAIKU,
                model("unknown", none),
                model("bare", "{}"),
                model("free", "{\"input_cost_per_token\": 0.0, \"output_cost_per_token\": 0.0}"),
                model("input-only", "{\"input_cost_per_token\": 1e-06, \"output_cost_per_token\": 0}"),
                model("per-second", "{\"input_cost_per_token\": null, \"input_cost_per_second\": 0.001}"),
                model("table", "{\"input_cost_per_token\": null, \"tiered_pricing\": [{\"range\": [0, 256000], "
                        + "\"input_cost_per_token\": 5e-08, \"output_cost_per_token\": 4e-07}]}"),
                model("empty-table", "{\"tiered_pricing\": []}"),
                model("table-without", "{\"tiered_pricing\": [{\"range\": [0, 256000]}]}")))
            .containsExactlyInAnyOrderEntriesOf(Map.of("claude-haiku-5-5", true, "unknown", false, "bare", false,
                    "free", true, "input-only", true, "per-second", true, "table", true, "empty-table", false,
                    "table-without", false));
    }

    @Test
    void aNameHasAPriceWhenEveryDeploymentOfItHasOne() {
        // LiteLLM spreads the requests over both, and counts no spend for the second's.
        String priced = model("mixed", "{\"input_cost_per_token\": 1e-06, \"output_cost_per_token\": 2e-06}");
        String unpriced = model("mixed", "{\"input_cost_per_token\": null, \"output_cost_per_token\": null}");
        assertThat(priced(priced, unpriced)).containsEntry("mixed", false);
        assertThat(priced(unpriced, priced)).containsEntry("mixed", false);
        assertThat(priced(priced, priced)).containsEntry("mixed", true);
        // Prices only in the deployment's own parameters count too.
        assertThat(priced("{\"model_name\": \"own\", \"litellm_params\": {\"model\": \"openai/acme-7b\", "
                + "\"input_cost_per_token\": 1e-06}, \"model_info\": {}}")).containsEntry("own", true);
        assertThat(LiteLlm.listed(JSON.readTree("{}"))).isEmpty();
    }

    /** ADR-0142: which names are asked questions instead of a chat, and how much they read. */
    @Test
    void aDecisionModelIsOneThatEveryDeploymentOfItsNameIs() {
        String price = "\"input_cost_per_token\": 4.2e-08, \"output_cost_per_token\": 0.0";
        String jev = model("jev", "{\"mode\": \"evaluation\", \"max_input_tokens\": 65536, " + price + "}");
        String own = model("own", "{\"mode\": \"decisions\"}");
        String chat = model("jev", "{\"mode\": \"chat\", \"max_input_tokens\": 32768, " + price + "}");

        assertThat(listed(jev, own, HAIKU)).isEqualTo(Map.of(
                "jev", new GatewayAdapter.Listing(true, true, 65_536L),
                "own", new GatewayAdapter.Listing(false, true, null),
                "claude-haiku-5-5", new GatewayAdapter.Listing(true, false, 1_000_000L)));
        // LiteLLM would send some requests of either kind to the deployment that does not answer it.
        assertThat(listed(jev, chat)).containsEntry("jev", new GatewayAdapter.Listing(true, false, 32_768L));
        assertThat(listed(own, own, model("own", "{\"mode\": \"decisions\", \"max_input_tokens\": 8192}")))
            .containsEntry("own", new GatewayAdapter.Listing(false, true, 8_192L));
    }

    @Test
    void aTieredModelsPricesAboveItsThresholdAndItsContextWindow() {
        SpendLogs.Price haiku = read(HAIKU).get("claude-haiku-5-5");

        assertThat(haiku.maxInputTokens()).isEqualTo(1_000_000L);
        assertThat(haiku.inclusiveThresholds()).isFalse();
        assertThat(haiku.base().input()).isEqualByComparingTo("1e-07");
        assertThat(haiku.base().cacheWrite1h()).isEqualByComparingTo("2e-07");
        // One tier: the batches' prices price requests the relay never sends.
        assertThat(haiku.tiers()).hasSize(1);
        SpendLogs.Tier above = haiku.tiers().getFirst();
        assertThat(above.threshold()).isEqualTo(100_000L);
        assertThat(above.rates().input()).isEqualByComparingTo("5e-07");
        assertThat(above.rates().output()).isEqualByComparingTo("2.5e-06");
        assertThat(above.rates().cacheRead()).isEqualByComparingTo("5e-08");
        assertThat(above.rates().cacheWrite()).isEqualByComparingTo("6.25e-07");
        assertThat(above.rates().cacheWrite1h()).isEqualByComparingTo("1e-06");
    }

    @Test
    void aPromptAboveTheThresholdIsPricedAtItsTierEveryTokenOfIt() {
        SpendLogs.Price haiku = read(HAIKU).get("claude-haiku-5-5");

        // A prompt of exactly the threshold is not above it; one token more is.
        assertThat(haiku.tierOf(100_000)).isZero();
        assertThat(haiku.tierOf(100_001)).isEqualTo(100_000L);
        assertThat(haiku.tierOf(0)).isZero();

        // Below: 1000 in, 500 out, 40,000 read, 9,000 written of which 4,000 for an hour.
        ModelRelay.ModelUsage below = new ModelRelay.ModelUsage("claude-haiku-5-5", "key", 1, 1000, 500, 40_000,
                9_000, 4_000, 0);
        assertThat(haiku.cost(below)).isEqualByComparingTo(usd("0.0001").add(usd("0.00025")).add(usd("0.0004"))
            .add(usd("0.000625")).add(usd("0.0008")));
        // Above: every token at the tier's prices, the hour's writes at the tier's price of them.
        ModelRelay.ModelUsage above = new ModelRelay.ModelUsage("claude-haiku-5-5", "key", 1, 2000, 1000, 140_000,
                8_000, 8_000, 100_000);
        assertThat(haiku.cost(above)).isEqualByComparingTo("0.0185");
        // The flat reading the server had before tiers priced it at a sixth.
        assertThat(haiku.cost(2000, 1000, 140_000, 8_000)).isEqualByComparingTo("0.0031");
    }

    @Test
    void severalThresholdsEachPriceWhatTheyNameAndTakeTheRestFromBelow() {
        Map<String, SpendLogs.Price> prices = read("""
                {"model_name": "qwen-flash", "litellm_params": {"model": "openai/qwen3.7-flash"},
                 "model_info": {"input_cost_per_token": 1e-07, "output_cost_per_token": 4e-07,
                                "input_cost_per_token_above_32k_tokens": 2e-07,
                                "output_cost_per_token_above_32k_tokens": 8e-07,
                                "input_cost_per_token_above_256k_tokens": 5e-07,
                                "cache_read_input_token_cost_above_256k_tokens": 1e-07,
                                "input_cost_per_token_above_128_tokens": 3e-07,
                                "output_cost_per_token_above_272k_tokens_priority": 9e-06}}""");
        SpendLogs.Price qwen = prices.get("qwen-flash");

        assertThat(qwen.tiers()).extracting(SpendLogs.Tier::threshold).containsExactly(128L, 32_000L, 256_000L);
        assertThat(qwen.maxInputTokens()).isNull();
        assertThat(qwen.tierOf(100)).isZero();
        assertThat(qwen.tierOf(129)).isEqualTo(128L);
        assertThat(qwen.tierOf(300_000)).isEqualTo(256_000L);
        // The highest tier names no output price: the 32K tier's holds; no cache price at all: the input's.
        SpendLogs.Rates top = qwen.rates(256_000);
        assertThat(top.input()).isEqualByComparingTo("5e-07");
        assertThat(top.output()).isEqualByComparingTo("8e-07");
        assertThat(top.cacheRead()).isEqualByComparingTo("1e-07");
        assertThat(top.cacheWrite()).isNull();
        assertThat(top.cost(1, 0, 0, 10, 0)).isEqualByComparingTo("5.5e-06");
        // A tier the prices no longer name falls to the one below it.
        assertThat(qwen.rates(200_000).input()).isEqualByComparingTo("2e-07");
        // By the provider's name too, and without its prefix.
        assertThat(prices).containsKeys("openai/qwen3.7-flash", "qwen3.7-flash");
    }

    @Test
    void xaisPromptOfExactlyTheThresholdIsAboveIt() {
        SpendLogs.Price grok = read("""
                {"model_name": "grok", "litellm_params": {"model": "xai/grok-5"},
                 "model_info": {"input_cost_per_token": 2e-06, "output_cost_per_token": 1e-05,
                                "input_cost_per_token_above_128k_tokens": 4e-06,
                                "output_cost_per_token_above_128k_tokens": 2e-05}}""").get("grok");

        assertThat(grok.inclusiveThresholds()).isTrue();
        assertThat(grok.tierOf(128_000)).isEqualTo(128_000L);
        assertThat(grok.tierOf(127_999)).isZero();
    }

    @Test
    void aFlatModelAndOneWithoutPrices() {
        Map<String, SpendLogs.Price> prices = read("""
                {"model_name": "claude-sonnet-4-5", "litellm_params": {"model": "anthropic/claude-sonnet-4-5"},
                 "model_info": {"input_cost_per_token": 3e-06, "output_cost_per_token": 1.5e-05,
                                "cache_read_input_token_cost": 3e-07, "max_input_tokens": 200000}}""", """
                {"model_name": "self-hosted", "litellm_params": {"model": "openai/llama"},
                 "model_info": {"max_input_tokens": 128000}}""");

        SpendLogs.Price sonnet = prices.get("claude-sonnet-4-5");
        assertThat(sonnet.tiers()).isEmpty();
        assertThat(sonnet.tierOf(500_000)).isZero();
        assertThat(sonnet.maxInputTokens()).isEqualTo(200_000L);
        // No price of a cache write: the input's, an hour's too.
        assertThat(sonnet.base().cost(0, 0, 0, 10, 4)).isEqualByComparingTo("3e-05");
        assertThat(prices).doesNotContainKey("self-hosted");
    }

    /** Measured against LiteLLM v1.110.4: a name nothing serves gets the same 404 as one a wildcard serves. */
    @Test
    void aNameIsServedWhenTheGatewayListsItOrAWildcardOfItCoversIt() {
        JsonNode listed = JSON.readTree("""
                {"data": [{"id": "claude-x"}, {"id": "openai/*"}, {"id": "bedrock/acme-*-x"}]}""");
        assertThat(LiteLlm.serves(listed, "claude-x")).isTrue();
        assertThat(LiteLlm.serves(listed, "openai/gpt-new")).isTrue();
        assertThat(LiteLlm.serves(listed, "bedrock/acme-7b-x")).isTrue();
        // LiteLLM also looks for a name without a provider under the provider it takes it for.
        assertThat(LiteLlm.serves(listed, "gpt-new")).isTrue();
        assertThat(LiteLlm.serves(listed, "mistral/large")).isFalse();
        assertThat(LiteLlm.serves(listed, "bedrock/acme-7b")).isFalse();
        assertThat(LiteLlm.serves(JSON.readTree("{\"data\": [{\"id\": \"*\"}]}"), "mistral/large")).isTrue();
        // An answer that lists nothing readable says nothing, and lets no model without a price through.
        assertThat(LiteLlm.serves(JSON.readTree("{}"), "mistral/large")).isTrue();
    }
}
