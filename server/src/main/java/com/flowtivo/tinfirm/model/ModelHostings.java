package com.flowtivo.tinfirm.model;

import java.util.Map;
import java.util.UUID;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.shared.level.ModelHosting;
import com.flowtivo.tinfirm.shared.level.SecurityLevel;
import com.flowtivo.tinfirm.shared.level.Strictest;
import com.flowtivo.tinfirm.shared.web.ApiException;
import com.flowtivo.tinfirm.shared.web.ProblemCode;

/**
 * Where the company's models run, as its admins confirmed it (ADR-0131, decision 2): a model without a confirmed
 * hosting is {@link ModelHosting#CLOUD}, and so is every subscription or provider's key on a personal runner host. Read
 * in the caller's transaction and tenant context.
 */
public interface ModelHostings {

    /** The model's hosting ({@link #match}); {@link ModelHosting#CLOUD} for null, a subscription's run. */
    ModelHosting of(UUID companyId, @Nullable String model);

    /** Every hosting the company's admins confirmed, by its name or prefix ending in {@code *}. */
    Map<String, ModelHosting> confirmed(UUID companyId);

    /** Whether a model may read what a conversation or a system of the level holds. */
    default boolean meets(UUID companyId, @Nullable String model, SecurityLevel level) {
        return level == SecurityLevel.STANDARD || of(companyId, model).satisfies(level);
    }

    /**
     * The hosting of a run paid as {@code choice}: a subscription's, or a choice that no longer pays, is
     * {@link ModelHosting#CLOUD}; a budget's is its model's.
     */
    default ModelHosting ofRun(UUID companyId, @Nullable ModelAccessChoice choice, @Nullable String model) {
        return choice instanceof ModelAccessChoice.Budget ? of(companyId, model) : ModelHosting.CLOUD;
    }

    /**
     * Refuses with {@code 400 MODEL_HOSTING_REQUIRED} ({@link #problem}) a choice and model whose hosting does not
     * satisfy the level: settings, a readiness that would start, a start.
     */
    default void require(UUID companyId, @Nullable ModelAccessChoice choice, @Nullable String model,
            Strictest strictest) {
        if (strictest.level() == SecurityLevel.STANDARD) {
            return;
        }
        ModelHosting hosting = ofRun(companyId, choice, model);
        if (!hosting.satisfies(strictest.level())) {
            throw problem(choice instanceof ModelAccessChoice.Budget ? model : null, hosting, strictest);
        }
    }

    /**
     * {@code 400 MODEL_HOSTING_REQUIRED}, with {@code details.securityLevel}, {@code details.hosting} and
     * {@code details.systemIds}, the systems that set the level.
     */
    static ApiException problem(@Nullable String model, ModelHosting hosting, Strictest strictest) {
        return ApiException.badRequest(ProblemCode.MODEL_HOSTING_REQUIRED,
                refusal(model, hosting, strictest.level()) + ": choose a model an admin confirmed as "
                        + (strictest.level() == SecurityLevel.RESTRICTED ? "self-hosted"
                                : "private cloud or self-hosted"),
                Map.of("details", Map.of("securityLevel", strictest.level().name(), "hosting", hosting.name(),
                        "systemIds", strictest.systemIds().stream().map(UUID::toString).toList())));
    }

    /**
     * The model's hosting among the confirmed ones: the row of its name, else the longest prefix row ({@code ollama/*})
     * whose prefix it has, else {@link ModelHosting#CLOUD}. A model named with a pattern ({@code claude-*}, as a key's
     * models may be) matches its own row only.
     */
    static ModelHosting match(Map<String, ModelHosting> confirmed, @Nullable String model) {
        if (model == null || model.isBlank()) {
            return ModelHosting.CLOUD;
        }
        ModelHosting own = confirmed.get(model);
        if (own != null) {
            return own;
        }
        String matched = matchedBy(confirmed, model);
        return matched != null ? confirmed.get(matched) : ModelHosting.CLOUD;
    }

    /** The prefix row that sets the model's hosting when it has no row of its own; null for none. */
    static @Nullable String matchedBy(Map<String, ModelHosting> confirmed, String model) {
        if (model.endsWith("*") || confirmed.containsKey(model)) {
            return null;
        }
        String best = null;
        for (String name : confirmed.keySet()) {
            if (name.endsWith("*") && model.startsWith(name.substring(0, name.length() - 1))
                    && (best == null || name.length() > best.length())) {
                best = name;
            }
        }
        return best;
    }

    /**
     * A refusal's words, without a final stop: the model (null: a subscription) and its hosting, and what the level
     * needs. "The model claude-sonnet-4-5 counts as Cloud: Restricted data needs a self-hosted model".
     */
    static String refusal(@Nullable String model, ModelHosting hosting, SecurityLevel level) {
        String what = model == null ? "A subscription" : "The model " + model;
        return what + " counts as " + hosting.label() + ": " + level.label() + " data needs " + needs(level);
    }

    /** What a level needs, in words. */
    static String needs(SecurityLevel level) {
        return switch (level) {
            case STANDARD -> "any model";
            case CONFIDENTIAL -> "a model in a private cloud or a self-hosted model";
            case RESTRICTED -> "a self-hosted model";
        };
    }
}
