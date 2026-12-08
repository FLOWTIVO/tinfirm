package com.flowtivo.tinfirm.trigger.internal;

import java.util.List;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import com.flowtivo.tinfirm.agent.AgentTriggers;

/**
 * The agent module's {@link AgentTriggers} (ADR-0122): the live triggers that use an agent, for its access review.
 * Under row-level security, in the caller's tenant context.
 */
@Component
class AgentTriggersPort implements AgentTriggers {

    private final JdbcClient jdbc;

    AgentTriggersPort(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    @Transactional(readOnly = true)
    public List<Use> using(UUID companyId, UUID agentId) {
        return jdbc.sql("""
                SELECT id, name, status, author_principal_id, team_group_id FROM trigger
                 WHERE agent_id = ? AND company_id = ? AND deleted_at IS NULL
                 ORDER BY name, id""")
            .params(agentId, companyId)
            .query((rs, row) -> new Use(rs.getObject("id", UUID.class), rs.getString("name"),
                    "PAUSED".equals(rs.getString("status")), rs.getObject("author_principal_id", UUID.class),
                    rs.getObject("team_group_id", UUID.class)))
            .list();
    }
}
