package com.flowtivo.tinfirm.agent.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.instant;
import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.agent.AgentCandidates;
import com.flowtivo.tinfirm.agent.AgentContent;
import com.flowtivo.tinfirm.agent.AgentDefinition;

/**
 * What the tests of an agent ran ({@code agent_candidate}, V113; ADR-0138), under row-level security: written once, in
 * the form of a version.
 */
@Component
class CandidateStore {

    private static final String COLUMNS = "id, agent_id, base_version, definition::text AS definition, instructions,"
            + " skills::text AS skills, changed, created_at";

    private final JdbcClient jdbc;

    CandidateStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    record Row(AgentCandidates.Candidate candidate, AgentDefinition definition, AgentContent content) {
    }

    void insert(UUID companyId, AgentStore.AgentRow agent, Row row, @Nullable UUID createdBy) {
        AgentCandidates.Candidate candidate = row.candidate();
        jdbc.sql("""
                INSERT INTO agent_candidate (id, company_id, agent_id, base_version, definition, instructions, skills,
                                             changed, created_by, created_at)
                VALUES (?, ?, ?, ?, CAST(? AS jsonb), ?, CAST(? AS jsonb), CAST(? AS varchar(16)[]), ?, ?)""")
            .params(candidate.id(), companyId, candidate.agentId(), candidate.baseVersion(),
                    AgentJson.version(agent.name(), agent.handle(), agent.runtimes(), row.definition()),
                    row.content().instructions(), AgentJson.skills(row.content().skills()),
                    candidate.changed().stream().map(Enum::name).toArray(String[]::new), createdBy,
                    ts(candidate.createdAt()))
            .update();
    }

    Optional<Row> find(UUID companyId, UUID id) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM agent_candidate WHERE company_id = ? AND id = ?")
            .params(companyId, id)
            .query(CandidateStore::row)
            .optional();
    }

    List<Row> findAll(UUID companyId, List<UUID> ids) {
        return ids.isEmpty() ? List.of()
                : jdbc.sql("SELECT " + COLUMNS + " FROM agent_candidate WHERE company_id = ? AND id = ANY (?)")
                    .params(companyId, ids.toArray(UUID[]::new))
                    .query(CandidateStore::row)
                    .list();
    }

    private static Row row(ResultSet rs, int rowNum) throws SQLException {
        return new Row(new AgentCandidates.Candidate(rs.getObject("id", UUID.class),
                rs.getObject("agent_id", UUID.class), rs.getInt("base_version"),
                Arrays.stream((String[]) rs.getArray("changed").getArray()).map(AgentCandidates.Part::valueOf).toList(),
                instant(rs, "created_at")), AgentJson.definition(rs.getString("definition")),
                new AgentContent(rs.getString("instructions"), AgentJson.skills(rs.getString("skills"))));
    }
}
