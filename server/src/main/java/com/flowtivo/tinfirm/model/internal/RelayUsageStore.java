package com.flowtivo.tinfirm.model.internal;

import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import com.flowtivo.tinfirm.model.ModelRelay;
import com.flowtivo.tinfirm.model.SpendLogs;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;

/**
 * {@code relay_usage} (the package 6 contract, §3.1): the relay's own count of each run's answers, per model, key and
 * tier of prompt. Each metered answer ({@link RelayUsageMeter.Answered}, published by the relay after the answer ended,
 * outside any transaction) is added in a short transaction of the run's company, to the row of its prompt's tier: the
 * highest threshold of the model's tiered prices its prompt is above ({@link SpendLogs.Price#tierOf}, ADR-0121), from
 * the prices this replica keeps ({@link SpendLogs#cachedPrices}). While it keeps none for the company's settings (after
 * its start, or a change of the gateway), they are read once, outside any transaction, before the answer is added;
 * prices that cannot be read leave the answer at tier 0, and are not asked for again within a minute. A failure loses
 * that answer's count and is logged. Rows are deleted 30 days after their last answer, with the reconciliation of the
 * company's keys.
 */
@Repository
class RelayUsageStore implements KeyReconciliation.CompanyCleanup {

    private static final Logger log = LoggerFactory.getLogger(RelayUsageStore.class);

    private static final Duration KEEP = Duration.ofDays(30);

    private final JdbcClient jdbc;

    private final SystemTransactions transactions;

    private final TimeSource time;

    private final SpendLogsImpl prices;

    RelayUsageStore(JdbcClient jdbc, SystemTransactions transactions, TimeSource time, SpendLogsImpl prices) {
        this.jdbc = jdbc;
        this.transactions = transactions;
        this.time = time;
        this.prices = prices;
    }

    @EventListener
    void answered(RelayUsageMeter.Answered answer) {
        try {
            UUID companyId = answer.companyId();
            boolean counted = Boolean.TRUE.equals(transactions.inCompany(companyId, () -> {
                Optional<Map<String, SpendLogs.Price>> kept = prices.cachedPrices(companyId);
                kept.ifPresent(known -> add(answer, known));
                return kept.isPresent();
            }));
            if (!counted) {
                // None kept on this replica for the company's settings: read once, outside any transaction, so that
                // the answer's tier is known; the next answers find them kept.
                Map<String, SpendLogs.Price> read = prices.pricesUnlessFailing(companyId);
                transactions.runInCompany(companyId, () -> add(answer, read));
            }
        }
        catch (RuntimeException ex) {
            log.warn("The usage of a relayed answer of run {} was not counted", answer.runId(), ex);
        }
    }

    /** Adds the answer to its run's row of its model, key and tier, the tier as the prices have it. */
    void add(RelayUsageMeter.Answered answer, Map<String, SpendLogs.Price> prices) {
        SpendLogs.Price price = prices.get(answer.model());
        long tier = price != null ? price.tierOf(answer.promptTokens()) : 0;
        jdbc.sql("""
                INSERT INTO relay_usage (company_id, run_id, model, key_id, prompt_tier, requests, input_tokens,
                                         output_tokens, cached_input_tokens, cache_write_tokens,
                                         cache_write_1h_tokens, updated_at)
                VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (run_id, model, key_id, prompt_tier) DO UPDATE
                   SET requests = relay_usage.requests + 1,
                       input_tokens = relay_usage.input_tokens + excluded.input_tokens,
                       output_tokens = relay_usage.output_tokens + excluded.output_tokens,
                       cached_input_tokens = relay_usage.cached_input_tokens + excluded.cached_input_tokens,
                       cache_write_tokens = relay_usage.cache_write_tokens + excluded.cache_write_tokens,
                       cache_write_1h_tokens = relay_usage.cache_write_1h_tokens + excluded.cache_write_1h_tokens,
                       updated_at = excluded.updated_at""")
            .params(answer.companyId(), answer.runId(), answer.model(), answer.keyId(), tier, answer.inputTokens(),
                    answer.outputTokens(), answer.cachedInputTokens(), answer.cacheWriteTokens(),
                    answer.cacheWrite1hTokens(), time.now().atOffset(ZoneOffset.UTC))
            .update();
    }

    List<ModelRelay.ModelUsage> ofRun(UUID companyId, UUID runId) {
        return ofRuns(companyId, Set.of(runId)).getOrDefault(runId, List.of());
    }

    Map<UUID, List<ModelRelay.ModelUsage>> ofRuns(UUID companyId, Collection<UUID> runIds) {
        Map<UUID, List<ModelRelay.ModelUsage>> usage = new HashMap<>();
        if (runIds.isEmpty()) {
            return usage;
        }
        jdbc.sql("""
                SELECT run_id, model, key_id, requests, input_tokens, output_tokens, cached_input_tokens,
                       cache_write_tokens, cache_write_1h_tokens, prompt_tier
                  FROM relay_usage WHERE company_id = :company AND run_id IN (:runs)
                 ORDER BY run_id, model, key_id, prompt_tier""")
            .param("company", companyId)
            .param("runs", Set.copyOf(runIds))
            .query(rs -> {
                usage.computeIfAbsent(rs.getObject("run_id", UUID.class), ignored -> new ArrayList<>())
                    .add(new ModelRelay.ModelUsage(rs.getString("model"), rs.getString("key_id"),
                            rs.getLong("requests"), rs.getLong("input_tokens"), rs.getLong("output_tokens"),
                            rs.getLong("cached_input_tokens"), rs.getLong("cache_write_tokens"),
                            rs.getLong("cache_write_1h_tokens"), rs.getLong("prompt_tier")));
            });
        return usage;
    }

    @Override
    public void cleanUp(UUID companyId) {
        Instant before = time.now().minus(KEEP);
        transactions.runInCompany(companyId, () -> jdbc
            .sql("DELETE FROM relay_usage WHERE company_id = ? AND updated_at < ?")
            .params(companyId, before.atOffset(ZoneOffset.UTC))
            .update());
    }
}
