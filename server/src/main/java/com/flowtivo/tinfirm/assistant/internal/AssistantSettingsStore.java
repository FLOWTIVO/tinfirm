package com.flowtivo.tinfirm.assistant.internal;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** SQL access to {@code assistant_settings} (V097), under row-level security. */
@Repository
class AssistantSettingsStore {

    /** A company's settings; without a row, the defaults: on, no model, 2 USD a day. */
    record Row(boolean enabled, @Nullable String model, BigDecimal dailyCapUsd) {

        static final Row DEFAULTS = new Row(true, null, new BigDecimal("2.00"));
    }

    private final JdbcClient jdbc;

    AssistantSettingsStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * Holds the member's admissions to the Setup assistant until the transaction ends, on every replica: a
     * transaction-scoped advisory lock on the principal, so that two of their messages, starts or retries never both
     * find no other turn active. Taken after the conversation's own lock, if any; nothing waits on it but another
     * admission of the same member.
     */
    void lockMember(UUID principalId) {
        jdbc.sql("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))")
            .param("assistant_turn:" + principalId)
            .query((rs, row) -> 1)
            .list();
    }

    Row find(UUID companyId) {
        Optional<Row> row = jdbc.sql("""
                SELECT enabled, model, daily_cap_usd FROM assistant_settings WHERE company_id = ?""")
            .param(companyId)
            .query((rs, n) -> new Row(rs.getBoolean("enabled"), rs.getString("model"),
                    rs.getBigDecimal("daily_cap_usd")))
            .optional();
        return row.orElse(Row.DEFAULTS);
    }

    void save(UUID companyId, Row row, Instant at, @Nullable UUID by) {
        jdbc.sql("""
                INSERT INTO assistant_settings (company_id, enabled, model, daily_cap_usd, updated_at, updated_by)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT (company_id) DO UPDATE
                   SET enabled = EXCLUDED.enabled, model = EXCLUDED.model, daily_cap_usd = EXCLUDED.daily_cap_usd,
                       updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by""")
            .params(companyId, row.enabled(), row.model(), row.dailyCapUsd(), at.atOffset(ZoneOffset.UTC), by)
            .update();
    }
}
