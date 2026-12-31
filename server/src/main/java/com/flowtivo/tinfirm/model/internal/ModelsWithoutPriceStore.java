package com.flowtivo.tinfirm.model.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.instant;
import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * {@code model_without_price} (V122; ADR-0135, decision 8), under row-level security: the models an admin allowed
 * although the gateway has no price for them.
 */
@Component
class ModelsWithoutPriceStore {

    record Allowed(String model, Instant allowedAt, @Nullable UUID allowedBy) {
    }

    private final JdbcClient jdbc;

    ModelsWithoutPriceStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** Every allowed model of the company, by name. */
    List<Allowed> all(UUID companyId) {
        return jdbc.sql("""
                SELECT model, allowed_at, allowed_by FROM model_without_price
                 WHERE company_id = ? ORDER BY model""")
            .param(companyId)
            .query((rs, n) -> new Allowed(rs.getString("model"), instant(rs, "allowed_at"),
                    rs.getObject("allowed_by", UUID.class)))
            .list();
    }

    boolean contains(UUID companyId, String model) {
        return jdbc.sql("SELECT EXISTS (SELECT 1 FROM model_without_price WHERE company_id = ? AND model = ?)")
            .params(companyId, model)
            .query(Boolean.class)
            .single();
    }

    /** Allows the model; false when it was allowed already. */
    boolean add(UUID companyId, String model, Instant now, @Nullable UUID userId) {
        return jdbc.sql("""
                INSERT INTO model_without_price (company_id, model, allowed_at, allowed_by) VALUES (?, ?, ?, ?)
                ON CONFLICT (company_id, model) DO NOTHING""")
            .params(companyId, model, ts(now), userId)
            .update() > 0;
    }

    /** Refuses the model again; false when it was not allowed. */
    boolean remove(UUID companyId, String model) {
        return jdbc.sql("DELETE FROM model_without_price WHERE company_id = ? AND model = ?")
            .params(companyId, model)
            .update() > 0;
    }
}
