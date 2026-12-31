package com.flowtivo.tinfirm.governance.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.nullableInstant;
import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** SQL access to {@code run_review_settings} (V123, ADR-0142), under row-level security. */
@Repository
class RunReviewSettingsStore {

    private final JdbcClient jdbc;

    RunReviewSettingsStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * @param model         the model that checks unusual calls; null for none
     * @param failedAt      when the latest check gave no answer; null when it gave one, or there was none
     * @param failureCode   why, as a code; null with {@code failedAt}
     * @param failureDetail why, in words; null with {@code failedAt}
     */
    record SettingsRow(@Nullable String model, @Nullable Instant failedAt, @Nullable String failureCode,
            @Nullable String failureDetail) {
    }

    Optional<SettingsRow> find(UUID companyId) {
        return jdbc.sql("""
                SELECT check_model, failed_at, failure_code, failure_detail FROM run_review_settings
                 WHERE company_id = ?""")
            .param(companyId)
            .query((rs, row) -> new SettingsRow(rs.getString("check_model"), nullableInstant(rs, "failed_at"),
                    rs.getString("failure_code"), rs.getString("failure_detail")))
            .optional();
    }

    /** The model that checks unusual calls; empty for none. */
    Optional<String> model(UUID companyId) {
        return find(companyId).map(SettingsRow::model);
    }

    /** Chooses the model, or none; what the one before failed with is forgotten. */
    void choose(UUID companyId, @Nullable String model, Instant at, @Nullable UUID by) {
        jdbc.sql("""
                INSERT INTO run_review_settings (company_id, check_model, updated_at, updated_by)
                VALUES (?, ?, ?, ?)
                ON CONFLICT (company_id) DO UPDATE
                   SET check_model = EXCLUDED.check_model, updated_at = EXCLUDED.updated_at,
                       updated_by = EXCLUDED.updated_by, failed_at = NULL, failure_code = NULL,
                       failure_detail = NULL""")
            .params(companyId, model, ts(at), by)
            .update();
    }

    /** A check with the model gave no answer; nothing when admins chose another since. */
    void failed(UUID companyId, String model, Instant at, String code, String detail) {
        jdbc.sql("""
                UPDATE run_review_settings SET failed_at = ?, failure_code = ?, failure_detail = ?
                 WHERE company_id = ? AND check_model = ?""")
            .params(ts(at), code, detail, companyId, model)
            .update();
    }

    /** A check answered: what an earlier one failed with is forgotten. Writes nothing when none did. */
    void answered(UUID companyId) {
        jdbc.sql("""
                UPDATE run_review_settings SET failed_at = NULL, failure_code = NULL, failure_detail = NULL
                 WHERE company_id = ? AND failed_at IS NOT NULL""")
            .params(companyId)
            .update();
    }
}
