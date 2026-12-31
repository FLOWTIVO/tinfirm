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
     * @param rules         the rules that look at a call before it runs, each once, in their order
     * @param decisionModel the decision model that looks at a call before it runs; null for none
     * @param beforeModel   the model that looks at a call before it runs: at what the decision model flags when one is
     *                      chosen, else at the calls itself; null for none
     * @param everyCall     whether the first of the two looks at every call, or only at one that a rule flagged
     * @param afterModel    the model that looks at each call that ran, which nothing waits for; null for none
     */
    record Checks(List<RunReviewCallRule> rules, @Nullable String decisionModel, @Nullable String beforeModel,
            boolean everyCall, @Nullable String afterModel) {

        /** A company that chose nothing: no call is checked. */
        static final Checks NONE = new Checks(List.of(), null, null, false, null);

        Checks {
            rules = Stream.of(RunReviewCallRule.values()).filter(List.copyOf(rules)::contains).toList();
            everyCall = everyCall && (decisionModel != null || beforeModel != null);
        }

        /** The model that looks at a call first, before it runs; null when none does. */
        @Nullable String first() {
            return decisionModel != null ? decisionModel : beforeModel;
        }

        /** The model that looks again at a call the first one did not pass; null when none does. */
        @Nullable String second() {
            return decisionModel != null ? beforeModel : null;
        }

        /** Whether no call is checked at all. */
        boolean off() {
            return rules.isEmpty() && first() == null && afterModel == null;
        }

        /** The model that judges a run's requests for access, once it is over; empty for none. */
        Optional<String> judge() {
            return Stream.of(afterModel, beforeModel, decisionModel).filter(Objects::nonNull).findFirst();
        }

        /** The models, each once. */
        List<String> models() {
            return Stream.of(decisionModel, beforeModel, afterModel).filter(Objects::nonNull).distinct().toList();
        }

        /** As the audit log keeps them. */
        Map<String, @Nullable Object> details() {
            Map<String, @Nullable Object> details = new LinkedHashMap<>();
            details.put("rules", rules.stream().map(RunReviewCallRule::name).toList());
            details.put("decisionModel", decisionModel);
            details.put("beforeModel", beforeModel);
            details.put("everyCall", everyCall);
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
                SELECT rules, decision_model, before_model, every_call, after_model, failed_at, failed_model,
                       failure_code, failure_detail
                  FROM run_review_settings WHERE company_id = ?""")
            .param(companyId)
            .query((rs, row) -> {
                Instant failedAt = nullableInstant(rs, "failed_at");
                return new SettingsRow(new Checks(rules(rs), rs.getString("decision_model"),
                        rs.getString("before_model"), rs.getBoolean("every_call"), rs.getString("after_model")),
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
                INSERT INTO run_review_settings (company_id, rules, decision_model, before_model, every_call,
                                                 after_model, updated_at, updated_by)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (company_id) DO UPDATE
                   SET rules = EXCLUDED.rules, decision_model = EXCLUDED.decision_model,
                       before_model = EXCLUDED.before_model, every_call = EXCLUDED.every_call,
                       after_model = EXCLUDED.after_model,
                       updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by, failed_at = NULL,
                       failed_model = NULL, failure_code = NULL, failure_detail = NULL""")
            .params(companyId, checks.rules().stream().map(RunReviewCallRule::name).toArray(String[]::new),
                    checks.decisionModel(), checks.beforeModel(), checks.everyCall(), checks.afterModel(), ts(at), by)
            .update();
    }

    /** The model gave no answer; nothing when admins chose another since. */
    void failed(UUID companyId, Failure failure) {
        jdbc.sql("""
                UPDATE run_review_settings
                   SET failed_at = ?, failed_model = ?, failure_code = ?, failure_detail = ?
                 WHERE company_id = ? AND ? IN (decision_model, before_model, after_model)""")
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
