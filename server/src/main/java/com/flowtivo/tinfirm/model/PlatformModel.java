package com.flowtivo.tinfirm.model;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.jspecify.annotations.Nullable;

/**
 * Tinfirm's own model requests (ADR-0065): paid by the company's own LiteLLM key, whose budget and models OWNER and
 * ADMIN set in Model access, never by a person's or a trigger's payer. Each use names its model, which its own setting
 * chooses among those the key allows (a memory's compaction: the company's memory settings, ADR-0063). Called outside
 * any transaction: it reads Tinfirm's rows in short transactions of its own and makes one request to the company's
 * LiteLLM.
 */
public interface PlatformModel {

    /**
     * One request on the company's own key: a system and a user message to the model, at most {@code maxTokens} out,
     * tagged with {@code purpose} in LiteLLM ({@code tinfirm-task:{purpose}}).
     */
    Completion complete(UUID companyId, String purpose, String model, String system, String user, int maxTokens);

    /** {@link #complete}, which waits for the model's answer for {@code within} at most: {@code FAILED} past it. */
    Completion complete(UUID companyId, String purpose, String model, String system, String user, int maxTokens,
            Duration within);

    /**
     * One request to a decision model ({@link Traits#decides}) on the company's own key: questions about one text that
     * are answered yes or no, tagged and paid as {@link #complete}.
     *
     * @param within how long it waits for the answer at most: {@code FAILED} past it
     */
    Decision decide(UUID companyId, String purpose, String model, String text, List<Question> questions,
            Duration within);

    /**
     * What the company's gateway says of a model, as it said within the last hour; for a model that does not decide,
     * within the last ten minutes. Outside any transaction.
     */
    Traits traits(UUID companyId, String model);

    /**
     * Whether the company's own key allows the model: its own models, else the company's default ones; none allows
     * every model the gateway serves. Read in the caller's transaction.
     */
    boolean allows(UUID companyId, String model);

    /** What a request answered. */
    sealed interface Completion {

        /** The model's text and what it counted. */
        record Answer(String text, String model, long inputTokens, long outputTokens) implements Completion {
        }

        /**
         * No answer: {@code GATEWAY_NOT_CONFIGURED}, {@code KEY_ERROR} (the key is not created yet, or LiteLLM refuses
         * it), {@code BUDGET_SPENT}, {@code MODEL_NOT_ALLOWED} (the key does not allow the model),
         * {@code MODEL_PRICE_MISSING} (the model has no price, so the key's budget could not limit it, ADR-0135),
         * {@code FAILED} (LiteLLM refused or did not answer, with its redacted reason).
         */
        record Unavailable(String reason, String detail) implements Completion, Decision {
        }
    }

    /** What a decision model answered, or {@link Completion.Unavailable} why it did not. */
    sealed interface Decision permits Decision.Answers, Completion.Unavailable {

        /**
         * How sure the model is of a yes, from 0 to 1, by the question's name. A question it refused, or whose answer is
         * not a probability, is missing.
         */
        record Answers(Map<String, Double> yes) implements Decision {
        }
    }

    /** A question a decision model answers with how sure it is of a yes; {@code name} is unique in its request. */
    record Question(String name, String text) {
    }

    /**
     * What the gateway says of a model.
     *
     * @param decides   whether it is a decision model, which answers questions ({@link #decide}) and writes no text;
     *                  false for one the gateway says nothing of
     * @param maxTokens how many tokens it reads at most; null when the gateway does not say
     */
    record Traits(boolean decides, @Nullable Long maxTokens) {
    }
}
