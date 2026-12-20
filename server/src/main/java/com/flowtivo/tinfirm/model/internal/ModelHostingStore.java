package com.flowtivo.tinfirm.model.internal;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import com.flowtivo.tinfirm.shared.level.ModelHosting;

/** SQL access to {@code model_hosting} (V104, ADR-0131), under row-level security. */
@Repository
class ModelHostingStore {

    /** A hosting an admin confirmed for a model name, or a prefix ending in {@code *}. */
    record HostingRow(String model, ModelHosting hosting, Instant updatedAt, @Nullable UUID updatedBy) {
    }

    private final JdbcClient jdbc;

    ModelHostingStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** Every row of the company, by name. */
    List<HostingRow> all(UUID companyId) {
        return jdbc.sql("""
                SELECT model, hosting, updated_at, updated_by FROM model_hosting
                 WHERE company_id = ? ORDER BY model""")
            .param(companyId)
            .query((rs, n) -> new HostingRow(rs.getString("model"), ModelHosting.valueOf(rs.getString("hosting")),
                    rs.getObject("updated_at", OffsetDateTime.class).toInstant(),
                    rs.getObject("updated_by", UUID.class)))
            .list();
    }

    /** The row of the name, locked for its change. */
    Optional<HostingRow> lock(UUID companyId, String model) {
        return jdbc.sql("""
                SELECT model, hosting, updated_at, updated_by FROM model_hosting
                 WHERE company_id = ? AND model = ? FOR UPDATE""")
            .params(companyId, model)
            .query((rs, n) -> new HostingRow(rs.getString("model"), ModelHosting.valueOf(rs.getString("hosting")),
                    rs.getObject("updated_at", OffsetDateTime.class).toInstant(),
                    rs.getObject("updated_by", UUID.class)))
            .optional();
    }

    /** Sets the name's hosting, inserting its row or replacing it. */
    void put(UUID companyId, String model, ModelHosting hosting, Instant now, @Nullable UUID userId) {
        jdbc.sql("""
                INSERT INTO model_hosting (company_id, model, hosting, updated_at, updated_by)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT (company_id, model)
                DO UPDATE SET hosting = EXCLUDED.hosting, updated_at = EXCLUDED.updated_at,
                              updated_by = EXCLUDED.updated_by""")
            .params(companyId, model, hosting.name(), OffsetDateTime.ofInstant(now, ZoneOffset.UTC), userId)
            .update();
    }

    /** Forgets the name's hosting; false when it had none. */
    boolean delete(UUID companyId, String model) {
        return jdbc.sql("DELETE FROM model_hosting WHERE company_id = ? AND model = ?")
            .params(companyId, model)
            .update() > 0;
    }
}
