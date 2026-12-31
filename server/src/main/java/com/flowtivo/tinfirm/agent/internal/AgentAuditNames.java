package com.flowtivo.tinfirm.agent.internal;

import java.util.Map;
import java.util.Set;

import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.audit.AuditTargetNames;

/**
 * The names of {@code agent} targets in a company's audit (CONVENTIONS §8): a live agent by its name, which OWNER and
 * ADMIN, the audit's readers, see on every agent (§15.5). A deleted agent is {@code 404} to everyone and has none; its
 * name at its deletion stays in its {@code agent.deleted} event's details.
 */
@Component
@RequiredArgsConstructor
class AgentAuditNames implements AuditTargetNames {

    private final JdbcClient jdbc;

    @Override
    public Set<String> targetTypes() {
        return Set.of("agent");
    }

    @Override
    public Map<String, String> names(Reader reader, String targetType, Set<String> targetIds) {
        return AuditTargetNames.query(jdbc, reader, targetIds, "SELECT id, name FROM agent"
                + " WHERE company_id = :companyId AND id IN (:ids) AND deleted_at IS NULL",
                (rs, row) -> rs.getString("name"));
    }
}
