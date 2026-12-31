package com.flowtivo.tinfirm.mcp.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.instant;
import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/** {@code ai_app_policy} (V121; ADR-0131, decision 8), under row-level security: one row per company that changed it. */
@Component
class AiAppPolicyStore {

    /** Which AI apps are shown conversations above {@code STANDARD}. */
    enum Shown {
        /** None: what a company without a row has. */
        NONE,
        /** The chosen ones only. */
        CHOSEN,
        /** Every app, one that connects later included, but the chosen ones. */
        ALL_BUT_CHOSEN
    }

    /**
     * @param restrictedToo whether those apps see {@code RESTRICTED} conversations as well as {@code CONFIDENTIAL} ones
     * @param clientIds     the chosen apps
     * @param version       0 until the company set it, then one more with every change
     */
    record Policy(Shown shown, boolean restrictedToo, List<String> clientIds, int version, @Nullable Instant updatedAt,
            @Nullable UUID updatedBy) {

        static final Policy DEFAULT = new Policy(Shown.NONE, false, List.of(), 0, null, null);

        /** Whether it says the same as another, whoever set it. */
        boolean same(Policy other) {
            return shown == other.shown && restrictedToo == other.restrictedToo && clientIds.equals(other.clientIds);
        }
    }

    private final JdbcClient jdbc;

    AiAppPolicyStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    Policy of(UUID companyId) {
        return find(companyId, "").orElse(Policy.DEFAULT);
    }

    /** The policy, its row locked for a change. */
    Policy lock(UUID companyId) {
        return find(companyId, " FOR UPDATE").orElse(Policy.DEFAULT);
    }

    private Optional<Policy> find(UUID companyId, String suffix) {
        return jdbc.sql("SELECT shown, restricted_too, client_ids, version, updated_at, updated_by FROM ai_app_policy"
                + " WHERE company_id = ?" + suffix)
            .param(companyId)
            .query((rs, n) -> new Policy(Shown.valueOf(rs.getString("shown")), rs.getBoolean("restricted_too"),
                    strings(rs, "client_ids"), rs.getInt("version"), instant(rs, "updated_at"), rs.getObject("updated_by", UUID.class)))
            .optional();
    }

    /** Writes the policy over the version before its own; false when another change came between. */
    boolean put(UUID companyId, Policy policy) {
        return jdbc.sql("""
                INSERT INTO ai_app_policy (company_id, shown, restricted_too, client_ids, version, updated_at, updated_by)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (company_id)
                DO UPDATE SET shown = EXCLUDED.shown, restricted_too = EXCLUDED.restricted_too,
                              client_ids = EXCLUDED.client_ids, version = EXCLUDED.version,
                              updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by
                WHERE ai_app_policy.version = EXCLUDED.version - 1""")
            .params(companyId, policy.shown().name(), policy.restrictedToo(),
                    policy.clientIds().toArray(String[]::new), policy.version(), ts(policy.updatedAt()),
                    policy.updatedBy())
            .update() > 0;
    }

    private static List<String> strings(ResultSet rs, String column) throws SQLException {
        Array array = rs.getArray(column);
        return List.of((String[]) array.getArray());
    }
}
