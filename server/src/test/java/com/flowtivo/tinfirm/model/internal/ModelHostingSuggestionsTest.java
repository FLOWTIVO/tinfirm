package com.flowtivo.tinfirm.model.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.model.ModelHostings;
import com.flowtivo.tinfirm.shared.level.ModelHosting;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Tinfirm's suggestion of where a model runs (ADR-0131, decision 2) as a table: LiteLLM's {@code /model/info} read
 * into deployments, each deployment's suggestion by its provider and the host of its endpoint, the weakest over a
 * name's deployments, and the confirmed hostings matched by name and by prefix.
 */
class ModelHostingSuggestionsTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private static GatewayAdapter.Deployment deployment(String provider, String host) {
        return new GatewayAdapter.Deployment("m", provider, host, null);
    }

    @Test
    void modelInfoIsReadIntoDeployments() {
        JsonNode answer = JSON.readTree("""
                {"data": [
                  {"model_name": "llama", "litellm_params": {"model": "hosted_vllm/meta-llama/Llama-3.3-70B",
                   "api_base": "http://10.0.4.2:8000/v1", "api_key": "sk-****"}, "model_info": {}},
                  {"model_name": "claude", "litellm_params": {"model": "anthropic/claude-sonnet-4-5"}},
                  {"model_name": "gpt", "litellm_params": {"model": "gpt-5.4", "custom_llm_provider": "Azure",
                   "api_base": "https://Contoso.openai.azure.com"}},
                  {"model_name": "own", "litellm_params": {"model": "x"},
                   "model_info": {"litellm_provider": "ollama", "tinfirm_hosting": "self-hosted"}},
                  {"litellm_params": {"model": "anthropic/nameless"}},
                  {"model_name": "v6", "litellm_params": {"model": "openai/m", "api_base": "http://[fd00::5]:80/v1"}}
                ]}""");
        assertThat(LiteLlm.deployments(answer)).containsExactly(
                new GatewayAdapter.Deployment("llama", "hosted_vllm", "10.0.4.2", null),
                new GatewayAdapter.Deployment("claude", "anthropic", null, null),
                new GatewayAdapter.Deployment("gpt", "azure", "contoso.openai.azure.com", null),
                new GatewayAdapter.Deployment("own", "ollama", null, "self-hosted"),
                new GatewayAdapter.Deployment("v6", "openai", "fd00::5", null));
        assertThat(LiteLlm.deployments(JSON.readTree("{}"))).isEmpty();
        assertThat(LiteLlm.host("not a url")).isNull();
    }

    @Test
    void aDeploymentSuggestsByItsProviderAndItsEndpoint() {
        assertThat(ModelHostingSuggestions.of(deployment("hosted_vllm", "10.0.4.2")))
            .isEqualTo(ModelHosting.SELF_HOSTED);
        assertThat(ModelHostingSuggestions.of(deployment("ollama", null))).isEqualTo(ModelHosting.SELF_HOSTED);
        assertThat(ModelHostingSuggestions.of(deployment("bedrock", null))).isEqualTo(ModelHosting.PRIVATE_CLOUD);
        assertThat(ModelHostingSuggestions.of(deployment("azure", "contoso.openai.azure.com")))
            .isEqualTo(ModelHosting.PRIVATE_CLOUD);
        assertThat(ModelHostingSuggestions.of(deployment("vertex_ai", null))).isEqualTo(ModelHosting.PRIVATE_CLOUD);
        assertThat(ModelHostingSuggestions.of(deployment("anthropic", null))).isEqualTo(ModelHosting.CLOUD);
        assertThat(ModelHostingSuggestions.of(deployment("gemini", null))).isEqualTo(ModelHosting.CLOUD);
        // A vendor's provider at a private address may be a proxy in front of the vendor: no word.
        assertThat(ModelHostingSuggestions.of(deployment("anthropic", "10.0.0.9"))).isNull();
        // A compatible provider: its endpoint says it.
        assertThat(ModelHostingSuggestions.of(deployment("openai", null))).isEqualTo(ModelHosting.CLOUD);
        assertThat(ModelHostingSuggestions.of(deployment("openai", "api.openai.com"))).isEqualTo(ModelHosting.CLOUD);
        assertThat(ModelHostingSuggestions.of(deployment("openai", "vllm.svc.cluster.local")))
            .isEqualTo(ModelHosting.SELF_HOSTED);
        assertThat(ModelHostingSuggestions.of(deployment("openai", "llm"))).isEqualTo(ModelHosting.SELF_HOSTED);
        assertThat(ModelHostingSuggestions.of(deployment("openai", "192.168.1.20"))).isEqualTo(ModelHosting.SELF_HOSTED);
        assertThat(ModelHostingSuggestions.of(deployment("openai", "fd00::5"))).isEqualTo(ModelHosting.SELF_HOSTED);
        assertThat(ModelHostingSuggestions.of(deployment("openai", "llm.example.com"))).isNull();
        assertThat(ModelHostingSuggestions.of(deployment("openai", "8.8.8.8"))).isNull();
        assertThat(ModelHostingSuggestions.of(deployment(null, null))).isNull();
        // What the gateway's operator declares wins; a word it does not know says nothing.
        assertThat(ModelHostingSuggestions.of(new GatewayAdapter.Deployment("m", "anthropic", null, "private-cloud")))
            .isEqualTo(ModelHosting.PRIVATE_CLOUD);
        assertThat(ModelHostingSuggestions.of(new GatewayAdapter.Deployment("m", "ollama", null, "on-prem")))
            .isNull();
    }

    @Test
    void aNameSuggestsTheWeakestOfItsDeploymentsAndNothingWhenOneSaysNothing() {
        assertThat(ModelHostingSuggestions.suggest(List.of())).isNull();
        ModelHostingSuggestions.Suggestion suggestion = ModelHostingSuggestions.suggest(List.of(
                deployment("hosted_vllm", "10.0.4.2"), deployment("bedrock", null)));
        assertThat(suggestion.hosting()).isEqualTo(ModelHosting.PRIVATE_CLOUD);
        assertThat(suggestion.from()).containsExactly("hosted_vllm at 10.0.4.2: Self-hosted",
                "bedrock: Private cloud");
        // A fallback to a vendor's API makes the name Cloud.
        assertThat(ModelHostingSuggestions.suggest(List.of(deployment("ollama", null), deployment("anthropic", null)))
            .hosting()).isEqualTo(ModelHosting.CLOUD);
        assertThat(ModelHostingSuggestions.suggest(List.of(deployment("ollama", null),
                deployment("openai", "llm.example.com")))).isNull();
    }

    @Test
    void aConfirmedHostingMatchesItsNameElseTheLongestPrefixElseCloud() {
        Map<String, ModelHosting> confirmed = Map.of("ollama/*", ModelHosting.SELF_HOSTED, "ollama/remote-*",
                ModelHosting.CLOUD, "azure-gpt", ModelHosting.PRIVATE_CLOUD);
        assertThat(ModelHostings.match(confirmed, "ollama/llama3")).isEqualTo(ModelHosting.SELF_HOSTED);
        assertThat(ModelHostings.matchedBy(confirmed, "ollama/llama3")).isEqualTo("ollama/*");
        assertThat(ModelHostings.match(confirmed, "ollama/remote-x")).isEqualTo(ModelHosting.CLOUD);
        assertThat(ModelHostings.match(confirmed, "azure-gpt")).isEqualTo(ModelHosting.PRIVATE_CLOUD);
        assertThat(ModelHostings.matchedBy(confirmed, "azure-gpt")).isNull();
        assertThat(ModelHostings.match(confirmed, "claude-sonnet-4-5")).isEqualTo(ModelHosting.CLOUD);
        assertThat(ModelHostings.match(confirmed, null)).isEqualTo(ModelHosting.CLOUD);
        // A pattern (a key's models may name one) matches its own row only.
        assertThat(ModelHostings.match(confirmed, "ollama/l*")).isEqualTo(ModelHosting.CLOUD);
        assertThat(ModelHostingService.validName("ollama/*")).isTrue();
        assertThat(ModelHostingService.validName("*")).isFalse();
        assertThat(ModelHostingService.validName("a*b")).isFalse();
        assertThat(ModelHostingService.validName("two words")).isFalse();
        assertThat(ModelHostingService.validName("two\u00a0words")).isFalse();
        assertThat(ModelHostingService.validName("m".repeat(200))).isTrue();
        assertThat(ModelHostingService.validName("m".repeat(199) + "*")).isTrue();
        assertThat(ModelHostingService.validName("m".repeat(201))).isFalse();
    }
}
