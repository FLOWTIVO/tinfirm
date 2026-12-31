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
     * @param rules       the rules that look at a call before it runs, each once, in their order
     * @param beforeModel the model that looks at a call before it runs; null for none
     * @param everyCall   whether that model looks at every call, or only at one that a rule flagged
     * @param secondModel the model that looks again at a call that did not pass, before a person is asked; null for none
     * @param afterModel  the model that looks at each call that ran, which nothing waits for; null for none
     */
    record Checks(List<RunReviewCallRule> rules, @Nullable String beforeModel, boolean everyCall,
            @Nullable String secondModel, @Nullable String afterModel) {

        /** A company that chose nothing: no call is checked. */
        static final Checks NONE = new Checks(List.of(), null, false, null, null);

        Checks {
            rules = Stream.of(RunReviewCallRule.values()).filter(List.copyOf(rules)::contains).toList();
            everyCall = everyCall && beforeModel != null;
        }

        /** Whether no call is checked at all. */
        boolean off() {
            return rules.isEmpty() && beforeModel == null && afterModel == null;
        }

        /** The model that judges a run's requests for access, once it is over; empty for none. */
        Optional<String> judge() {
            return Stream.of(afterModel, secondModel, beforeModel).filter(Objects::nonNull).findFirst();
        }

        /** The models, each once. */
        List<String> models() {
            return Stream.of(beforeModel, secondModel, afterModel).filter(Objects::nonNull).distinct().toList();
        }

        /** As the audit log keeps them. */
        Map<String, @Nullable Object> details() {
            Map<String, @Nullable Object> details = new LinkedHashMap<>();
            details.put("rules", rules.stream().map(RunReviewCallRule::name).toList());
            details.put("beforeModel", beforeModel);
            details.put("everyCall", everyCall);
            details.put("secondModel", secondModel);
            details.put("afterModel", afterModel);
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
                SELECT rules, before_model, every_call, second_model, after_model, failed_at, failed_model,
                       failure_code, failure_detail
                  FROM run_review_settings WHERE company_id = ?""")
            .param(companyId)
            .query((rs, row) -> {
                Instant failedAt = nullableInstant(rs, "failed_at");
                return new SettingsRow(new Checks(rules(rs), rs.getString("before_model"),
                        rs.getBoolean("every_call"), rs.getString("second_model"), rs.getString("after_model")),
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
                INSERT INTO run_review_settings (company_id, rules, before_model, every_call, second_model,
                                                 after_model, updated_at, updated_by)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (company_id) DO UPDATE
                   SET rules = EXCLUDED.rules, before_model = EXCLUDED.before_model, every_call = EXCLUDED.every_call,
                       second_model = EXCLUDED.second_model, after_model = EXCLUDED.after_model,
                       updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by, failed_at = NULL,
                       failed_model = NULL, failure_code = NULL, failure_detail = NULL""")
            .params(companyId, checks.rules().stream().map(RunReviewCallRule::name).toArray(String[]::new),
                    checks.beforeModel(), checks.everyCall(), checks.secondModel(), checks.afterModel(), ts(at), by)
            .update();
    }

    /** The model gave no answer; nothing when admins chose another since. */
    void failed(UUID companyId, Failure failure) {
        jdbc.sql("""
                UPDATE run_review_settings
                   SET failed_at = ?, failed_model = ?, failure_code = ?, failure_detail = ?
                 WHERE company_id = ? AND ? IN (before_model, second_model, after_model)""")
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
