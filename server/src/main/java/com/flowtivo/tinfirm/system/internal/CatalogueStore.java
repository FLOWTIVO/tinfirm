package com.flowtivo.tinfirm.system.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import com.flowtivo.tinfirm.system.ChangedTools;
import com.flowtivo.tinfirm.system.RepositoryInfo;
import com.flowtivo.tinfirm.system.ToolEffect;
import com.flowtivo.tinfirm.system.internal.http.Json;

import tools.jackson.databind.JsonNode;

/**
 * SQL access to {@code system_repository} and {@code system_tool} (V001, V124), under row-level security: a code host's
 * repositories and an MCP server's catalogue (the package 1 contract, §3.4 and §3.5).
 */
@Repository
class CatalogueStore {

    private static final String REPOSITORY_COLUMNS = "id, company_id, system_id, url, name, default_branch";

    private static final String TOOL_COLUMNS = "name, title, description, input_schema, effect, hint_read_only,"
            + " hint_destructive, confirmed_at, confirmation_lost_at, enabled";

    private final JdbcClient jdbc;

    CatalogueStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    // ---- Repositories ----------------------------------------------------------------------------------------------

    void insertRepository(RepositoryInfo repository, Instant at, @Nullable UUID createdBy) {
        jdbc.sql("""
                INSERT INTO system_repository (id, company_id, system_id, url, name, default_branch, created_at,
                                               created_by)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)""")
            .params(repository.id(), repository.companyId(), repository.systemId(), repository.url(),
                    repository.name(), repository.defaultBranch(), ts(at), createdBy)
            .update();
    }

    boolean repositoryExists(UUID companyId, UUID systemId, String url) {
        return jdbc.sql("SELECT count(*) FROM system_repository WHERE company_id = ? AND system_id = ? AND url = ?")
            .params(companyId, systemId, url)
            .query(Long.class)
            .single() > 0;
    }

    /** The repositories of the system ordered by (name, id), after the given position. */
    List<RepositoryInfo> repositoryPage(UUID companyId, UUID systemId, @Nullable String afterName,
            @Nullable UUID afterId, int limit) {
        List<Object> params = new ArrayList<>(List.of(companyId, systemId));
        StringBuilder sql = new StringBuilder("SELECT " + REPOSITORY_COLUMNS
                + " FROM system_repository WHERE company_id = ? AND system_id = ?");
        if (afterName != null && afterId != null) {
            sql.append(" AND (name, id) > (?, ?)");
            params.add(afterName);
            params.add(afterId);
        }
        sql.append(" ORDER BY name, id LIMIT ?");
        params.add(limit);
        return jdbc.sql(sql.toString()).params(params).query(CatalogueStore::repository).list();
    }

    List<RepositoryInfo> repositories(UUID companyId, UUID systemId) {
        return jdbc.sql("SELECT " + REPOSITORY_COLUMNS
                + " FROM system_repository WHERE company_id = ? AND system_id = ? ORDER BY name, id")
            .params(companyId, systemId)
            .query(CatalogueStore::repository)
            .list();
    }

    Optional<RepositoryInfo> findRepository(UUID companyId, UUID systemId, UUID id) {
        return jdbc.sql("SELECT " + REPOSITORY_COLUMNS
                + " FROM system_repository WHERE company_id = ? AND system_id = ? AND id = ?")
            .params(companyId, systemId, id)
            .query(CatalogueStore::repository)
            .optional();
    }

    /** A repository of any system of the company. */
    Optional<RepositoryInfo> findRepository(UUID companyId, UUID id) {
        return jdbc.sql("SELECT " + REPOSITORY_COLUMNS + " FROM system_repository WHERE company_id = ? AND id = ?")
            .params(companyId, id)
            .query(CatalogueStore::repository)
            .optional();
    }

    void deleteRepository(UUID companyId, UUID id) {
        jdbc.sql("DELETE FROM system_repository WHERE company_id = ? AND id = ?").params(companyId, id).update();
    }

    private static RepositoryInfo repository(ResultSet rs, int row) throws SQLException {
        return new RepositoryInfo(rs.getObject("id", UUID.class), rs.getObject("company_id", UUID.class),
                rs.getObject("system_id", UUID.class), rs.getString("url"), rs.getString("name"),
                rs.getString("default_branch"));
    }

    // ---- Tools -----------------------------------------------------------------------------------------------------

    /**
     * An MCP tool as stored.
     *
     * @param effect             the confirmed effect, {@code UNKNOWN} until an admin confirms one
     * @param confirmed          whether an admin confirmed the effect
     * @param confirmationLostAt since when the tool waits to be confirmed again, as it changed on the server; null for
     *                           a confirmed tool, and for one never confirmed
     */
    record ToolRow(String name, @Nullable String title, @Nullable String description, JsonNode inputSchema,
            ToolEffect effect, @Nullable Boolean hintReadOnly, @Nullable Boolean hintDestructive, boolean confirmed,
            @Nullable Instant confirmationLostAt, boolean enabled) {

        /** A tool as its server lists it, which confirms nothing. */
        static ToolRow listed(String name, @Nullable String title, @Nullable String description,
                JsonNode inputSchema, @Nullable Boolean hintReadOnly, @Nullable Boolean hintDestructive) {
            return new ToolRow(name, title, description, inputSchema, ToolEffect.UNKNOWN, hintReadOnly,
                    hintDestructive, false, null, true);
        }
    }

    List<ToolRow> tools(UUID companyId, UUID systemId) {
        return jdbc.sql("SELECT " + TOOL_COLUMNS
                + " FROM system_tool WHERE company_id = ? AND system_id = ? ORDER BY name")
            .params(companyId, systemId)
            .query(CatalogueStore::tool)
            .list();
    }

    /** How many tools of each system have no confirmed effect, by system; none for a system without any. */
    Map<UUID, Integer> toConfirm(UUID companyId, Set<UUID> systemIds) {
        Map<UUID, Integer> counts = new HashMap<>();
        jdbc.sql("SELECT system_id, count(*) AS tools FROM system_tool WHERE company_id = :companyId"
                + " AND system_id IN (:ids) AND confirmed_at IS NULL GROUP BY system_id")
            .param("companyId", companyId)
            .param("ids", systemIds)
            .query((rs, row) -> counts.put(rs.getObject("system_id", UUID.class), rs.getInt("tools")))
            .list();
        return counts;
    }

    /**
     * The MCP servers with offered tools that lost their confirmation, each with those tools, the first to lose it
     * first: the company's when {@code companys}, and the member's own.
     *
     * @param ownerPrincipalId the member whose personal servers count; null for nobody's
     * @param names            how many tools of a server are named
     */
    List<ChangedTools> changed(UUID companyId, boolean companys, @Nullable UUID ownerPrincipalId, int names,
            int limit) {
        return jdbc.sql("""
                SELECT s.id, s.name, s.owner_principal_id IS NOT NULL AS personal,
                       min(t.confirmation_lost_at) AS since, count(*) AS tools,
                       (array_agg(t.name ORDER BY t.confirmation_lost_at, t.name))[1:?] AS names
                  FROM system_tool t
                  JOIN external_system s ON s.id = t.system_id AND s.company_id = t.company_id
                 WHERE t.company_id = ? AND t.confirmation_lost_at IS NOT NULL AND t.enabled
                   AND ((? AND s.owner_principal_id IS NULL) OR s.owner_principal_id = ?::uuid)
                 GROUP BY s.id
                 ORDER BY since, s.id
                 LIMIT ?""")
            .params(names, companyId, companys, ownerPrincipalId, limit)
            .query((rs, row) -> new ChangedTools(rs.getObject("id", UUID.class), rs.getString("name"),
                    rs.getBoolean("personal"), rs.getObject("since", OffsetDateTime.class).toInstant(),
                    rs.getInt("tools"), List.of((String[]) rs.getArray("names").getArray())))
            .list();
    }

    Optional<ToolRow> findTool(UUID companyId, UUID systemId, String name) {
        return jdbc.sql("SELECT " + TOOL_COLUMNS
                + " FROM system_tool WHERE company_id = ? AND system_id = ? AND name = ?")
            .params(companyId, systemId, name)
            .query(CatalogueStore::tool)
            .optional();
    }

    Optional<ToolRow> lockTool(UUID companyId, UUID systemId, String name) {
        return jdbc.sql("SELECT " + TOOL_COLUMNS
                + " FROM system_tool WHERE company_id = ? AND system_id = ? AND name = ? FOR UPDATE")
            .params(companyId, systemId, name)
            .query(CatalogueStore::tool)
            .optional();
    }

    void insertTool(UUID companyId, UUID systemId, ToolRow tool, Instant at) {
        jdbc.sql("""
                INSERT INTO system_tool (company_id, system_id, name, title, description, input_schema, effect,
                                         hint_read_only, hint_destructive, enabled, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?::jsonb, 'UNKNOWN', ?, ?, true, ?, ?)""")
            .params(companyId, systemId, tool.name(), tool.title(), tool.description(), Json.write(tool.inputSchema()),
                    tool.hintReadOnly(), tool.hintDestructive(), ts(at), ts(at))
            .update();
    }

    /**
     * Stores what the server lists now for a known tool; {@code unconfirm} drops the confirmed effect (its
     * description, schema or hints changed), and keeps since when.
     */
    void updateTool(UUID companyId, UUID systemId, ToolRow tool, boolean unconfirm, Instant at) {
        jdbc.sql("""
                UPDATE system_tool SET title = ?, description = ?, input_schema = ?::jsonb, hint_read_only = ?,
                                       hint_destructive = ?, updated_at = ?,
                                       effect = CASE WHEN ? THEN 'UNKNOWN' ELSE effect END,
                                       confirmed_by = CASE WHEN ? THEN NULL ELSE confirmed_by END,
                                       confirmed_at = CASE WHEN ? THEN NULL ELSE confirmed_at END,
                                       confirmation_lost_at = CASE WHEN ? THEN ? ELSE confirmation_lost_at END
                 WHERE company_id = ? AND system_id = ? AND name = ?""")
            .params(tool.title(), tool.description(), Json.write(tool.inputSchema()), tool.hintReadOnly(),
                    tool.hintDestructive(), ts(at), unconfirm, unconfirm, unconfirm, unconfirm, ts(at),
                    companyId, systemId, tool.name())
            .update();
    }

    void deleteTool(UUID companyId, UUID systemId, String name) {
        jdbc.sql("DELETE FROM system_tool WHERE company_id = ? AND system_id = ? AND name = ?")
            .params(companyId, systemId, name)
            .update();
    }

    void confirmTool(UUID companyId, UUID systemId, String name, ToolEffect effect, @Nullable UUID by, Instant at) {
        jdbc.sql("""
                UPDATE system_tool SET effect = ?, confirmed_by = ?, confirmed_at = ?, confirmation_lost_at = NULL,
                                       updated_at = ?
                 WHERE company_id = ? AND system_id = ? AND name = ?""")
            .params(effect.name(), by, ts(at), ts(at), companyId, systemId, name)
            .update();
    }

    void switchTool(UUID companyId, UUID systemId, String name, boolean enabled, Instant at) {
        jdbc.sql("UPDATE system_tool SET enabled = ?, updated_at = ? WHERE company_id = ? AND system_id = ? AND name = ?")
            .params(enabled, ts(at), companyId, systemId, name)
            .update();
    }

    private static ToolRow tool(ResultSet rs, int row) throws SQLException {
        JsonNode schema = Json.parse(rs.getString("input_schema"));
        OffsetDateTime lost = rs.getObject("confirmation_lost_at", OffsetDateTime.class);
        return new ToolRow(rs.getString("name"), rs.getString("title"), rs.getString("description"),
                schema != null ? schema : Json.tree(Map.of("type", "object")),
                ToolEffect.valueOf(rs.getString("effect")), (Boolean) rs.getObject("hint_read_only"),
                (Boolean) rs.getObject("hint_destructive"), rs.getObject("confirmed_at", OffsetDateTime.class) != null,
                lost != null ? lost.toInstant() : null, rs.getBoolean("enabled"));
    }
}
