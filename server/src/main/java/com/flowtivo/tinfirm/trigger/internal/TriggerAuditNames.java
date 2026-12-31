package com.flowtivo.tinfirm.trigger.internal;

import java.util.Map;
import java.util.Set;

import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.audit.AuditTargetNames;

/**
 * The names of {@code trigger} targets in a company's audit (CONVENTIONS §8): a live trigger by its name, which OWNER
 * and ADMIN, the audit's readers, see on every trigger (§15.15). A deleted trigger is {@code 404} and has none.
 */
@Component
@RequiredArgsConstructor
class TriggerAuditNames implements AuditTargetNames {

    private final JdbcClient jdbc;

    @Override
    public Set<String> targetTypes() {
        return Set.of("trigger");
    }

    @Override
    public Map<String, String> names(Reader reader, String targetType, Set<String> targetIds) {
        return AuditTargetNames.query(jdbc, reader, targetIds, "SELECT id, name FROM trigger"
                + " WHERE company_id = :companyId AND id IN (:ids) AND deleted_at IS NULL",
                (rs, row) -> rs.getString("name"));
    }
}
