package com.flowtivo.tinfirm.governance.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.nullableInstant;
import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Stream;

import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import com.flowtivo.tinfirm.shared.api.model.RunReviewCallRule;
import com.flowtivo.tinfirm.shared.api.model.RunReviewCheckTime;

/** SQL access to {@code run_review_settings} (V123, ADR-0142), under row-level security. */
@Repository
class RunReviewSettingsStore {

    private final JdbcClient jdbc;

    RunReviewSettingsStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * How the company's tool calls are checked.
     *
     * @param rules            the rules that look at a call, each once, in their order
     * @param everyCallModel   the model that looks at every call; null for none
     * @param checkReads       whether it looks at a call that only reads, too
     * @param flaggedCallModel the model that judges what was flagged; null for none
     * @param holdUnanswered   whether a call that a rule flagged waits for a person when no model judged it
     */
    record Checks(RunReviewCheckTime checked, List<RunReviewCallRule> rules, @Nullable String everyCallModel,
            boolean checkReads, @Nullable String flaggedCallModel, boolean holdUnanswered) {

        /** A company that chose nothing: no call is checked. What an admin finds chosen when they turn the checks on. */
        static final Checks NONE = new Checks(RunReviewCheckTime.OFF, List.of(RunReviewCallRule.values()), null, true,
                null, true);

        Checks {
            rules = Stream.of(RunReviewCallRule.values()).filter(List.copyOf(rules)::contains).toList();
        }

        boolean off() {
            return checked == RunReviewCheckTime.OFF;
        }

        /** The model whose verdict counts, which judges a run's requests for access too; empty for none, or when off. */
        Optional<String> judge() {
            return off() ? Optional.empty()
                    : Optional.ofNullable(flaggedCallModel != null ? flaggedCallModel : everyCallModel);
        }

        /** The two models, each once. */
        List<String> models() {
            return Stream.of(everyCallModel, flaggedCallModel).filter(Objects::nonNull).distinct().toList();
        }

        /** As the audit log keeps them. */
        Map<String, @Nullable Object> details() {
            Map<String, @Nullable Object> details = new LinkedHashMap<>();
            details.put("checked", checked.name());
            details.put("rules", rules.stream().map(RunReviewCallRule::name).toList());
            details.put("everyCallModel", everyCallModel);
            details.put("checkReads", checkReads);
            details.put("flaggedCallModel", flaggedCallModel);
            details.put("holdUnanswered", holdUnanswered);
            return details;
        }
    }

    /** The latest check that gave no answer. */
    record Failure(Instant at, String model, String code, String detail) {
    }

    /** @param failure null once its model answered again, or when there was none */
    record SettingsRow(Checks checks, @Nullable Failure failure) {

        static final SettingsRow NONE = new SettingsRow(Checks.NONE, null);
    }

    SettingsRow of(UUID companyId) {
        return jdbc.sql("""
                SELECT checked, rules, every_call_model, check_reads, flagged_call_model, hold_unanswered, failed_at,
                       failed_model, failure_code, failure_detail
                  FROM run_review_settings WHERE company_id = ?""")
            .param(companyId)
            .query((rs, row) -> {
                Instant failedAt = nullableInstant(rs, "failed_at");
                return new SettingsRow(new Checks(RunReviewCheckTime.valueOf(rs.getString("checked")), rules(rs),
                        rs.getString("every_call_model"), rs.getBoolean("check_reads"),
                        rs.getString("flagged_call_model"), rs.getBoolean("hold_unanswered")),
                        failedAt != null ? new Failure(failedAt, rs.getString("failed_model"),
                                rs.getString("failure_code"), rs.getString("failure_detail")) : null);
            })
            .optional()
            .orElse(SettingsRow.NONE);
    }

    private static List<RunReviewCallRule> rules(ResultSet rs) throws SQLException {
        Array array = rs.getArray("rules");
        return Stream.of((String[]) array.getArray()).map(RunReviewCallRule::valueOf).toList();
    }

    /** Changes the settings; what a model of the ones before failed with is forgotten. */
    void put(UUID companyId, Checks checks, Instant at, @Nullable UUID by) {
        jdbc.sql("""
                INSERT INTO run_review_settings (company_id, checked, rules, every_call_model, check_reads,
                                                 flagged_call_model, hold_unanswered, updated_at, updated_by)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (company_id) DO UPDATE
                   SET checked = EXCLUDED.checked, rules = EXCLUDED.rules,
                       every_call_model = EXCLUDED.every_call_model, check_reads = EXCLUDED.check_reads,
                       flagged_call_model = EXCLUDED.flagged_call_model, hold_unanswered = EXCLUDED.hold_unanswered,
                       updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by, failed_at = NULL,
                       failed_model = NULL, failure_code = NULL, failure_detail = NULL""")
            .params(companyId, checks.checked().name(),
                    checks.rules().stream().map(RunReviewCallRule::name).toArray(String[]::new),
                    checks.everyCallModel(), checks.checkReads(), checks.flaggedCallModel(), checks.holdUnanswered(),
                    ts(at), by)
            .update();
    }

    /** The model gave no answer; nothing when admins chose another since. */
    void failed(UUID companyId, Failure failure) {
        jdbc.sql("""
                UPDATE run_review_settings
                   SET failed_at = ?, failed_model = ?, failure_code = ?, failure_detail = ?
                 WHERE company_id = ? AND ? IN (every_call_model, flagged_call_model)""")
            .params(ts(failure.at()), failure.model(), failure.code(), failure.detail(), companyId, failure.model())
            .update();
    }

    /** The model answered: what it failed with is forgotten. */
    void answered(UUID companyId, String model) {
        jdbc.sql("""
                UPDATE run_review_settings
                   SET failed_at = NULL, failed_model = NULL, failure_code = NULL, failure_detail = NULL
                 WHERE company_id = ? AND failed_model = ?""")
            .params(companyId, model)
            .update();
    }
}
