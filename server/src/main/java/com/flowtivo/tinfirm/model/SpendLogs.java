package com.flowtivo.tinfirm.model;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.Collection;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;

/**
 * LiteLLM's records of what was spent (the package 6 contract, §2.2, §5.1), read with the company's admin key,
 * outside any transaction (CONVENTIONS §10): its spend logs of a key, and its model prices. Each call that reads
 * LiteLLM refuses to start inside a transaction; {@link #cachedPrices} reads nothing but the copy kept.
 */
public interface SpendLogs {

    /**
     * The spend logs of the keys over the span, as LiteLLM's {@code /spend/logs} answers them, without their
     * prompts: the caller keeps those whose request tags hold its run.
     *
     * @param keyIds LiteLLM's ids of the keys (their SHA-256)
     * @throws Unavailable when the company's gateway has not passed its test, or LiteLLM cannot be read
     */
    List<Entry> of(UUID companyId, Collection<String> keyIds, Instant from, Instant to);

    /**
     * The gateway's model prices per token, by every name a model is known by (its name in the gateway and its
     * provider's); read from LiteLLM's {@code /model/info} at most once an hour per company. Empty when they cannot be
     * read.
     */
    Map<String, Price> prices(UUID companyId);

    /**
     * The prices {@link #prices} keeps for the company, without calling the gateway, for work that may not wait on it
     * (a request's view, in its transaction): the copy read under the company's settings as they are now, even past
     * its hour, which starts a read in the background. Empty while no copy of those settings is kept on this replica
     * (none was read yet, or the gateway changed since): a read starts in the background, at most once a minute per
     * company, and a later call finds its prices. An empty map for a company whose gateway Tinfirm reads no prices of
     * (it has not passed its test, or its keys its team provides). Runs in the caller's tenant context and
     * transaction, which it needs for the settings.
     */
    Optional<Map<String, Price>> cachedPrices(UUID companyId);

    /**
     * Whether the company's gateway keeps spend logs Tinfirm reads: false for one whose keys its team provides
     * (ADR-0094), whose runs are settled from the relay's own count at once.
     */
    boolean recorded(UUID companyId);

    /**
     * One request LiteLLM logged.
     *
     * @param model             the model as the request named it (LiteLLM's model group), else as LiteLLM logged it
     * @param inputTokens       the input neither read from nor written to the provider's cache
     * @param tags              the request's tags ({@code run:…}, {@code conversation:…}, {@code agent:…})
     */
    record Entry(String requestId, String keyId, String model, List<String> tags, @Nullable Instant startTime,
            BigDecimal spendUsd, long inputTokens, long outputTokens, long cachedInputTokens, long cacheWriteTokens) {

        public Entry {
            tags = List.copyOf(tags);
        }
    }

    /**
     * A model's prices in USD per token as the gateway names them, and its context window. LiteLLM prices every token
     * of an answer whose prompt (its input, cache reads and cache writes together) is above a threshold of the model's
     * tiered prices ({@code input_cost_per_token_above_200k_tokens} and the like) at that tier's prices: the highest
     * threshold the prompt is above ({@link #tierOf}). A price a tier does not name is the one below it.
     *
     * @param base                the prices of a prompt above no threshold
     * @param tiers               the prices above each threshold, lowest threshold first
     * @param inclusiveThresholds whether a prompt of exactly a threshold is above it, as LiteLLM has it for xAI
     * @param maxInputTokens      the model's context window, the gateway's {@code max_input_tokens}; null when it names
     *                            none
     */
    record Price(Rates base, List<Tier> tiers, boolean inclusiveThresholds, @Nullable Long maxInputTokens) {

        public Price {
            tiers = tiers.stream().sorted(Comparator.comparingLong(Tier::threshold)).toList();
        }

        /** Flat prices: no tier, no price of the 1-hour cache, no context window. */
        public Price(BigDecimal input, BigDecimal output, @Nullable BigDecimal cacheRead,
                @Nullable BigDecimal cacheWrite) {
            this(new Rates(input, output, cacheRead, cacheWrite, null), List.of(), false, null);
        }

        /** The tier of a prompt of this many tokens: the highest threshold it is above; 0 when it is above none. */
        public long tierOf(long promptTokens) {
            long tier = 0;
            for (Tier above : tiers) {
                if (promptTokens > above.threshold() || inclusiveThresholds && promptTokens == above.threshold()) {
                    tier = above.threshold();
                }
            }
            return tier;
        }

        /**
         * The prices of a tier ({@link #tierOf}): those of the highest threshold at most the tier (a threshold the
         * gateway's prices dropped since the answers were counted falls to the one below it); the base's below every
         * threshold.
         */
        public Rates rates(long tier) {
            Rates rates = base;
            for (Tier above : tiers) {
                if (above.threshold() <= tier) {
                    rates = above.rates();
                }
            }
            return rates;
        }

        /** What answers above no threshold cost, none written to the 1-hour cache. */
        public BigDecimal cost(long inputTokens, long outputTokens, long cachedInputTokens, long cacheWriteTokens) {
            return base.cost(inputTokens, outputTokens, cachedInputTokens, cacheWriteTokens, 0);
        }

        /** What the relay's count of a run's answers on this model cost, at the prices of the answers' tier. */
        public BigDecimal cost(ModelRelay.ModelUsage usage) {
            return rates(usage.promptTier()).cost(usage.inputTokens(), usage.outputTokens(),
                    usage.cachedInputTokens(), usage.cacheWriteTokens(), usage.cacheWrite1hTokens());
        }
    }

    /**
     * Prices in USD per token, as LiteLLM applies them: a missing price of the cache's reads or writes is the input's,
     * a missing price of the 1-hour cache's writes the cache writes'.
     *
     * @param cacheWrite1h the price of a cache write kept an hour (Anthropic's {@code ttl: "1h"}, LiteLLM's
     *                     {@code cache_creation_input_token_cost_above_1hr})
     */
    record Rates(BigDecimal input, BigDecimal output, @Nullable BigDecimal cacheRead, @Nullable BigDecimal cacheWrite,
            @Nullable BigDecimal cacheWrite1h) {

        /**
         * What the tokens cost; {@code cacheWrite1hTokens} are the part of {@code cacheWriteTokens} written to the
         * 1-hour cache.
         */
        public BigDecimal cost(long inputTokens, long outputTokens, long cachedInputTokens, long cacheWriteTokens,
                long cacheWrite1hTokens) {
            BigDecimal write = cacheWrite != null ? cacheWrite : input;
            BigDecimal write1h = cacheWrite1h != null ? cacheWrite1h : write;
            long oneHour = Math.min(Math.max(0, cacheWrite1hTokens), cacheWriteTokens);
            return input.multiply(BigDecimal.valueOf(inputTokens))
                .add(output.multiply(BigDecimal.valueOf(outputTokens)))
                .add((cacheRead != null ? cacheRead : input).multiply(BigDecimal.valueOf(cachedInputTokens)))
                .add(write.multiply(BigDecimal.valueOf(cacheWriteTokens - oneHour)))
                .add(write1h.multiply(BigDecimal.valueOf(oneHour)));
        }
    }

    /** The prices of a prompt above {@code threshold} tokens. */
    record Tier(long threshold, Rates rates) {
    }

    /** LiteLLM's records cannot be read now: no gateway that passed its test, or LiteLLM failed. */
    final class Unavailable extends RuntimeException {

        private static final long serialVersionUID = 1L;

        public Unavailable(String reason) {
            super(reason);
        }
    }
}
