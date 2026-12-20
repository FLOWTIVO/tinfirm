package com.flowtivo.tinfirm.shared.level;

import org.jspecify.annotations.Nullable;

/**
 * Where a model runs (ADR-0131), as an admin confirmed it; a model nobody confirmed, and every subscription or
 * provider's key on a personal runner host, is {@link #CLOUD}. Ordered from the least to the most trusted.
 */
public enum ModelHosting {

    /** A vendor's model service under the vendor's terms (Anthropic, OpenAI, Google…). */
    CLOUD,
    /** A model service in a cloud account the company controls (Amazon Bedrock, Azure OpenAI, Google Vertex AI). */
    PRIVATE_CLOUD,
    /** On machines the company runs (vLLM, Ollama, an OpenAI-compatible server of its own). */
    SELF_HOSTED;

    /** Whether a model of this hosting may read what a system of the level answers. */
    public boolean satisfies(SecurityLevel level) {
        return compareTo(level.requiredHosting()) >= 0;
    }

    /** The weaker of the two. */
    public ModelHosting min(ModelHosting other) {
        return compareTo(other) <= 0 ? this : other;
    }

    /** The hosting stored as {@code text}; {@link #CLOUD} for null. */
    public static ModelHosting of(@Nullable String text) {
        return text == null ? CLOUD : valueOf(text);
    }

    /** The hosting in the API's words. */
    public com.flowtivo.tinfirm.shared.api.model.ModelHosting api() {
        return com.flowtivo.tinfirm.shared.api.model.ModelHosting.fromValue(name());
    }

    /** The hosting in the web app's and the docs' words: Cloud, Private cloud, Self-hosted. */
    public String label() {
        return switch (this) {
            case CLOUD -> "Cloud";
            case PRIVATE_CLOUD -> "Private cloud";
            case SELF_HOSTED -> "Self-hosted";
        };
    }
}
