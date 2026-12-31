package com.flowtivo.tinfirm.model;

import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.runner.RunnerMessages;
import com.flowtivo.tinfirm.shared.level.SecurityLevel;

/**
 * The server's model relay for runs paid by a budget (the package 2 contract, §6.1, M7): the runner host's model
 * proxy sends a run's model requests to {@code {TINFIRM_PUBLIC_URL}/api/runner/v1/model/…} with the run's one-run
 * token, and the relay forwards them to the company's LiteLLM with the paying principal's key, which never leaves the
 * server. Every method runs in the caller's tenant context and transaction.
 */
public interface ModelRelay {

    /**
     * What a run the relay serves is: what its token is bound to (the run, its epoch and host), what its requests
     * are tagged with in LiteLLM ({@code run:}, {@code conversation:}, {@code agent:}), and the security level each
     * request's model must meet (ADR-0131).
     */
    record RelayedRun(UUID companyId, UUID runId, long epoch, UUID runnerHostId, UUID payingPrincipalId,
            @Nullable UUID conversationId, @Nullable UUID agentId, SecurityLevel securityLevel) {

        /** A run of the level {@code STANDARD}. */
        public RelayedRun(UUID companyId, UUID runId, long epoch, UUID runnerHostId, UUID payingPrincipalId,
                @Nullable UUID conversationId, @Nullable UUID agentId) {
            this(companyId, runId, epoch, runnerHostId, payingPrincipalId, conversationId, agentId,
                    SecurityLevel.STANDARD);
        }
    }

    /** What the relay passed for a run, over all its tokens: requests, and the bytes of their bodies each way. */
    record RelayUsage(long requests, long requestBytes, long responseBytes) {
    }

    /**
     * What the relay saw of a run's answers on one model with one key and of one tier of prompt (the package 6
     * contract, §3.1): each answer's {@code usage} as its format reports it, summed. {@code inputTokens} counts the
     * input that was neither read from nor written to the provider's cache.
     *
     * @param keyId              LiteLLM's id of the key the requests went with (its SHA-256); a rotation may fall
     *                           within a run
     * @param cacheWrite1hTokens of {@code cacheWriteTokens}, those written to the 1-hour cache, which costs more
     * @param promptTier         the tier of the answers' prompts as the gateway's prices had it when they were counted
     *                           ({@link SpendLogs.Price#tierOf}): the highest threshold of the model's tiered prices
     *                           their prompts were above, 0 for none. Answers of another tier are counted apart, since
     *                           LiteLLM prices every token of an answer at its tier's prices
     */
    record ModelUsage(String model, String keyId, long requests, long inputTokens, long outputTokens,
            long cachedInputTokens, long cacheWriteTokens, long cacheWrite1hTokens, long promptTier) {

        /** Answers above no threshold, none written to the 1-hour cache. */
        public ModelUsage(String model, String keyId, long requests, long inputTokens, long outputTokens,
                long cachedInputTokens, long cacheWriteTokens) {
            this(model, keyId, requests, inputTokens, outputTokens, cachedInputTokens, cacheWriteTokens, 0, 0);
        }
    }

    /**
     * A new one-run token for the run's assignment to its host, as the {@code modelAccess} of {@code run.assign}: the
     * relay's root for the format as {@code baseUrl} ({@code …/model/anthropic} or {@code …/model/openai/v1}) and the
     * token as {@code apiKey}. The run's tokens of the assignment's epoch and of earlier ones are revoked (a
     * reassignment), never a later epoch's: an assignment that went stale while it was prepared (its run went back to
     * the queue and was assigned again) may open its token after the later assignment opened its own, and must not
     * revoke the token the run uses. Only the token's hash is kept; the token is shown here once.
     *
     * @param format {@code ANTHROPIC} or {@code OPENAI}, the relay's two formats
     * @throws IllegalArgumentException for another format
     */
    RunnerMessages.ModelAccess open(RelayedRun run, RunnerMessages.ModelAccessFormat format);

    /** Revokes every token of the run (it ended); the relay refuses them from then on. */
    void revoke(UUID companyId, UUID runId);

    /**
     * Revokes the run's tokens of this epoch only: those {@link #open} gave an assignment that turned out stale before
     * it was recorded. The tokens of the run's other assignments are left alone: a later one's, which the run may be
     * using, and an earlier one's of a run lost by lease expiry, which may come back with it.
     */
    void revoke(UUID companyId, UUID runId, long epoch);

    /** What the relay passed for the run; zero for a run it never served. */
    RelayUsage usage(UUID companyId, UUID runId);

    /**
     * How many requests of the run the relay admitted whose answers have not ended (the package 6 contract, §5.1):
     * what {@link #usage} and {@link #usageByModel} do not count yet. A run may end while an answer still streams,
     * so its settlement waits for them (CONVENTIONS §15.12); a replica that went away mid-answer, or an end the relay
     * failed to count, leaves one under way for good, which the relay's hour outwaits.
     */
    long answersUnderWay(UUID companyId, UUID runId);

    /**
     * The relay's own count of the run's answers, per model, key and tier of prompt (the package 6 contract, §5.1):
     * what settles a run's spend when LiteLLM's spend logs do not. Empty for a run it never served; rows are kept 30
     * days.
     */
    List<ModelUsage> usageByModel(UUID companyId, UUID runId);

    /** {@link #usageByModel} of several runs of the company at once; a run the relay never served is absent. */
    Map<UUID, List<ModelUsage>> usageByModel(UUID companyId, Collection<UUID> runIds);

    /**
     * The context window of each run's model, as the gateway names it ({@code max_input_tokens}, ADR-0121): of the
     * model the relay passed most of the run's prompt tokens to, a runtime's main model beside its small one. From the
     * prices this replica keeps ({@link SpendLogs#cachedPrices}), never a call to the gateway. A run the relay passed
     * nothing of, or whose model the gateway names no window for, is absent. In the caller's tenant context and
     * transaction.
     */
    Map<UUID, Long> contextWindows(UUID companyId, Collection<UUID> runIds);

    /**
     * The model the gateway last answered it does not serve, for a request of the run's execution of this epoch:
     * LiteLLM's "Invalid model name". The runner sees only the runtime's error and classes it {@code PROTOCOL_ERROR};
     * the run's end says what it was. An earlier epoch's answer does not count: a reassignment reads the settings, and
     * so the model, again.
     */
    Optional<String> modelNotServed(UUID companyId, UUID runId, long epoch);

    /**
     * The model the relay last refused because its hosting does not meet the run's security level (ADR-0131), for a
     * request of the run's execution of this epoch. The runner sees only the runtime's error; the run's end says what
     * it was.
     */
    default Optional<String> modelHostingRefused(UUID companyId, UUID runId, long epoch) {
        return Optional.empty();
    }

    /**
     * The model the relay last refused because the company's gateway has no price for it (ADR-0135), for a request of
     * the run's execution of this epoch. The runner sees only the runtime's error; the run's end says what it was.
     */
    default Optional<String> modelWithoutPrice(UUID companyId, UUID runId, long epoch) {
        return Optional.empty();
    }

    /**
     * Raises the security level of the run's tokens that are not revoked to {@code level} when it is lower (ADR-0131):
     * content of that level reached the run other than through its turn's plan (the Setup assistant's review of a
     * run), and its next request's model must meet it. In the caller's transaction.
     */
    default void raiseSecurityLevel(UUID companyId, UUID runId, SecurityLevel level) {
        throw new UnsupportedOperationException("raiseSecurityLevel");
    }
}
