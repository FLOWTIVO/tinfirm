package com.flowtivo.tinfirm.model.internal;

import java.net.InetAddress;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.shared.level.ModelHosting;
import com.flowtivo.tinfirm.shared.net.AddressGuard;

/**
 * Tinfirm's suggestion of where a model runs, from the gateway's deployments of its name (ADR-0131, decision 2). Never
 * applied by itself: an alias may route to several deployments, a router may fall back to another model, and a public
 * address may be the company's own, so an admin confirms. Pure: it resolves no name and calls nothing.
 */
final class ModelHostingSuggestions {

    /** Providers that serve a model the company runs itself. */
    static final Set<String> SELF_HOSTED = Set.of("ollama", "ollama_chat", "hosted_vllm", "vllm", "lm_studio",
            "llamafile", "xinference", "triton", "nvidia_nim_selfhosted", "local");

    /** Providers that serve a model in a cloud account the company controls, under its contract and region. */
    static final Set<String> PRIVATE_CLOUD = Set.of("bedrock", "bedrock_converse", "azure", "azure_ai", "azure_text",
            "vertex_ai", "vertex_ai_beta", "sagemaker", "sagemaker_chat");

    /**
     * Providers that speak a generic, OpenAI-compatible protocol to any endpoint: where the endpoint is says where the
     * model runs (their own host, a private address), and another public host says nothing.
     */
    static final Set<String> COMPATIBLE = Set.of("openai", "openai_like", "custom_openai", "text-completion-openai",
            "openai_compatible", "huggingface");

    /** The hosts of the vendors' own APIs that a compatible provider may name. */
    private static final Set<String> VENDOR_HOSTS = Set.of("api.openai.com");

    /** A suggestion and what it rests on, one line per deployment. */
    record Suggestion(ModelHosting hosting, List<String> from) {

        Suggestion {
            from = List.copyOf(from);
        }
    }

    private ModelHostingSuggestions() {
    }

    /**
     * The weakest hosting over the name's deployments, with a line for each; null without a deployment, or when one of
     * them suggests nothing.
     */
    static @Nullable Suggestion suggest(List<GatewayAdapter.Deployment> deployments) {
        if (deployments.isEmpty()) {
            return null;
        }
        ModelHosting weakest = null;
        List<String> from = new ArrayList<>();
        for (GatewayAdapter.Deployment deployment : deployments) {
            ModelHosting hosting = of(deployment);
            from.add(describe(deployment, hosting));
            if (hosting == null) {
                return null;
            }
            weakest = weakest == null ? hosting : weakest.min(hosting);
        }
        return new Suggestion(weakest, from);
    }

    /** One deployment's suggestion; null when it says nothing. */
    static @Nullable ModelHosting of(GatewayAdapter.Deployment deployment) {
        String declared = deployment.declaredHosting();
        if (declared != null) {
            try {
                return ModelHosting.valueOf(declared.strip().toUpperCase(Locale.ROOT).replace('-', '_'));
            }
            catch (IllegalArgumentException ex) {
                return null;
            }
        }
        String provider = deployment.provider();
        String host = deployment.apiHost();
        if (provider != null && SELF_HOSTED.contains(provider)) {
            return ModelHosting.SELF_HOSTED;
        }
        if (provider != null && PRIVATE_CLOUD.contains(provider)) {
            return ModelHosting.PRIVATE_CLOUD;
        }
        if (provider == null || COMPATIBLE.contains(provider)) {
            if (host == null || VENDOR_HOSTS.contains(host)) {
                // OpenAI's own API, or HuggingFace's hosted inference.
                return provider == null ? null : ModelHosting.CLOUD;
            }
            return internal(host) ? ModelHosting.SELF_HOSTED : null;
        }
        // A vendor's own provider. Its endpoint on a private address may be a proxy in front of the vendor: no word.
        return host != null && internal(host) ? null : ModelHosting.CLOUD;
    }

    /**
     * Whether the host is the company's own by its form alone, without resolving it: an IP literal of a private,
     * loopback or link-local range or of the shared address space (as the outbound guard reads them), {@code localhost},
     * a name of one label (a container's or a service's), or a name under {@code .local}, {@code .internal},
     * {@code .lan}, {@code .home.arpa}, {@code .svc} or {@code .cluster.local}.
     */
    static boolean internal(String host) {
        String name = host.toLowerCase(Locale.ROOT);
        if (name.equals("localhost") || name.endsWith(".localhost")) {
            return true;
        }
        if (looksLikeAddress(name)) {
            try {
                InetAddress address = InetAddress.ofLiteral(name);
                return AddressGuard.problem(address, AddressGuard.Reach.PUBLIC) != null;
            }
            catch (IllegalArgumentException ex) {
                return false;
            }
        }
        if (name.indexOf('.') < 0) {
            return true;
        }
        for (String suffix : List.of(".local", ".internal", ".lan", ".home.arpa", ".svc", ".cluster.local")) {
            if (name.endsWith(suffix)) {
                return true;
            }
        }
        return false;
    }

    private static boolean looksLikeAddress(String host) {
        return host.indexOf(':') >= 0 || host.chars().allMatch(c -> c == '.' || c >= '0' && c <= '9');
    }

    /** What one deployment shows and suggests, in one line: "hosted_vllm at 10.0.4.2: Self-hosted". */
    static String line(GatewayAdapter.Deployment deployment) {
        return describe(deployment, of(deployment));
    }

    private static String describe(GatewayAdapter.Deployment deployment, @Nullable ModelHosting hosting) {
        StringBuilder line = new StringBuilder();
        if (deployment.declaredHosting() != null) {
            line.append("declared by the gateway as ").append(deployment.declaredHosting());
        }
        else {
            line.append(deployment.provider() != null ? deployment.provider() : "an unknown provider");
            if (deployment.apiHost() != null) {
                line.append(" at ").append(deployment.apiHost());
            }
        }
        line.append(": ").append(hosting != null ? hosting.label() : "no suggestion");
        return line.toString();
    }
}
