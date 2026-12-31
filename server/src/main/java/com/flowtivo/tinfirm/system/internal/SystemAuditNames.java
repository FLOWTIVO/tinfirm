package com.flowtivo.tinfirm.system.internal;

import java.util.Map;
import java.util.Set;

import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.audit.AuditTargetNames;

/**
 * The names of {@code system} and {@code repository} targets in a company's audit (CONVENTIONS §8): a company system
 * and a repository (always a company code host's) by their names; a personal MCP server only to its owner, since it is
 * {@code 404} to everyone else, admins included (I6, §15.2). A removed system or repository has none.
 */
@Component
@RequiredArgsConstructor
class SystemAuditNames implements AuditTargetNames {

    private static final String SYSTEM = "system";

    private static final String REPOSITORY = "repository";

    private final JdbcClient jdbc;

    @Override
    public Set<String> targetTypes() {
        return Set.of(SYSTEM, REPOSITORY);
    }

    @Override
    public Map<String, String> names(Reader reader, String targetType, Set<String> targetIds) {
        if (REPOSITORY.equals(targetType)) {
            return AuditTargetNames.query(jdbc, reader, targetIds, "SELECT id, name FROM system_repository"
                    + " WHERE company_id = :companyId AND id IN (:ids)", (rs, row) -> rs.getString("name"));
        }
        return AuditTargetNames.query(jdbc, reader, targetIds, "SELECT id, name, owner_principal_id"
                + " FROM external_system WHERE company_id = :companyId AND id IN (:ids)",
                AuditTargetNames.nameForItsOwner(reader));
    }
}
