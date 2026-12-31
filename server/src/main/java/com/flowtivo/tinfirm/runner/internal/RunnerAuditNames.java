package com.flowtivo.tinfirm.runner.internal;

import java.util.Map;
import java.util.Set;

import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.audit.AuditTargetNames;

/**
 * The names of {@code runner_host} targets in a company's audit (CONVENTIONS §8): a company host by its name; a
 * personal host only to its owner, since it is {@code 404} to everyone else, OWNER and ADMIN included (§15.4). A
 * removed host has none.
 */
@Component
@RequiredArgsConstructor
class RunnerAuditNames implements AuditTargetNames {

    private final JdbcClient jdbc;

    @Override
    public Set<String> targetTypes() {
        return Set.of("runner_host");
    }

    @Override
    public Map<String, String> names(Reader reader, String targetType, Set<String> targetIds) {
        return AuditTargetNames.query(jdbc, reader, targetIds, "SELECT id, name, owner_principal_id FROM runner_host"
                + " WHERE company_id = :companyId AND id IN (:ids)", AuditTargetNames.nameForItsOwner(reader));
    }
}
