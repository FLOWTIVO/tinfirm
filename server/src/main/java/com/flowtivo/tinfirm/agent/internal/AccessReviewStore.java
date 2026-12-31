package com.flowtivo.tinfirm.agent.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * SQL access to {@code agent_access_usage}, {@code access_review_settings} and the review columns of {@code agent}
 * (V098, ADR-0128), under row-level security.
 */
@Repository
class AccessReviewStore {

    static final String TOOL = "TOOL";

    static final String REPOSITORY = "REPOSITORY";

    /** The interval of a company that set none. */
    static final int DEFAULT_INTERVAL_DAYS = 90;

    private static final String REACHES = """
            (EXISTS (SELECT 1 FROM agent_system s WHERE s.agent_id = a.id)
             OR EXISTS (SELECT 1 FROM agent_host h WHERE h.agent_id = a.id))""";

    private final JdbcClient jdbc;

    AccessReviewStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    // ---- usage -----------------------------------------------------------------------------------------------------

    /** {@code uses} more uses of the item on the day of {@code last} (UTC), the latest of them. */
    void count(UUID companyId, UUID agentId, String kind, UUID systemId, String item, int uses, Instant last) {
        jdbc.sql("""
                INSERT INTO agent_access_usage (company_id, agent_id, kind, system_id, item, used_on, uses, last_used_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (agent_id, kind, system_id, item, used_on) DO UPDATE
                   SET uses = agent_access_usage.uses + EXCLUDED.uses,
                       last_used_at = GREATEST(agent_access_usage.last_used_at, EXCLUDED.last_used_at)""")
            .params(companyId, agentId, kind, systemId, item, LocalDate.ofInstant(last, ZoneOffset.UTC), uses,
                    ts(last))
            .update();
    }

    /**
     * An item's usage.
     *
     * @param recent   its uses on the days from {@code since} on
     * @param lastUsed its latest use over every row kept
     */
    record Usage(String kind, UUID systemId, String item, long recent, Instant lastUsed) {
    }

    /** Whether the agent used the item on the day or later, by the table's key. */
    boolean usedSince(UUID companyId, UUID agentId, String kind, UUID systemId, String item, LocalDate since) {
        return jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM agent_access_usage
                                WHERE agent_id = ? AND kind = ? AND system_id = ? AND item = ? AND used_on >= ?
                                  AND company_id = ?)""")
            .params(agentId, kind, systemId, item, since, companyId)
            .query(Boolean.class)
            .single();
    }

    /** The usage of everything the agent ever used, read by the table's key. */
    List<Usage> usage(UUID companyId, UUID agentId, LocalDate since) {
        return jdbc.sql("""
                SELECT kind, system_id, item, COALESCE(sum(uses) FILTER (WHERE used_on >= ?), 0) AS recent,
                       max(last_used_at) AS last_used
                  FROM agent_access_usage
                 WHERE agent_id = ? AND company_id = ?
                 GROUP BY kind, system_id, item""")
            .params(since, agentId, companyId)
            .query((rs, row) -> new Usage(rs.getString("kind"), rs.getObject("system_id", UUID.class),
                    rs.getString("item"), rs.getLong("recent"), rs.getTimestamp("last_used").toInstant()))
            .list();
    }

    // ---- the review ------------------------------------------------------------------------------------------------

    /**
     * The review's state on an agent's row.
     *
     * @param from       since when the current interval runs
     * @param reviewedAt the last review; null for none
     */
    record Review(Instant from, @Nullable Instant reviewedAt, @Nullable UUID reviewedBy) {
    }

    Optional<Review> review(UUID companyId, UUID agentId) {
        return jdbc.sql("""
                SELECT access_review_from, access_reviewed_at, access_reviewed_by FROM agent
                 WHERE company_id = ? AND id = ? AND deleted_at IS NULL""")
            .params(companyId, agentId)
            .query((rs, row) -> new Review(rs.getTimestamp(1).toInstant(), instant(rs.getTimestamp(2)),
                    rs.getObject(3, UUID.class)))
            .optional();
    }

    void reviewed(UUID companyId, UUID agentId, Instant at, UUID by) {
        jdbc.sql("""
                UPDATE agent SET access_review_from = ?, access_reviewed_at = ?, access_reviewed_by = ?
                 WHERE company_id = ? AND id = ?""")
            .params(ts(at), ts(at), by, companyId, agentId)
            .update();
    }

    /** A live agent that reaches something and whose interval started at {@code from}, before the limit. */
    record DueRow(UUID agentId, String name, @Nullable UUID ownerPrincipalId, Instant from,
            @Nullable Instant reviewedAt) {
    }

    /**
     * The reviews whose interval started at or before {@code startedBy}, the oldest first.
     *
     * @param ownerPrincipalId this owner's alone; null for every agent's
     */
    List<DueRow> due(UUID companyId, Instant startedBy, @Nullable UUID ownerPrincipalId, int limit) {
        return jdbc.sql("""
                SELECT a.id, a.name, a.owner_principal_id, a.access_review_from, a.access_reviewed_at
                  FROM agent a
                 WHERE a.company_id = :companyId AND a.deleted_at IS NULL AND a.access_review_from <= :startedBy
                   AND (:all OR a.owner_principal_id = :owner)
                   AND """ + REACHES + """
                 ORDER BY a.access_review_from, a.id
                 LIMIT :limit""")
            .param("companyId", companyId)
            .param("startedBy", ts(startedBy))
            .param("all", ownerPrincipalId == null)
            .param("owner", ownerPrincipalId, java.sql.Types.OTHER)
            .param("limit", limit)
            .query((rs, row) -> new DueRow(rs.getObject(1, UUID.class), rs.getString(2), rs.getObject(3, UUID.class),
                    rs.getTimestamp(4).toInstant(), instant(rs.getTimestamp(5))))
            .list();
    }

    /** The owners of the reviews that are due, each once. */
    List<UUID> dueOwners(UUID companyId, Instant startedBy) {
        return jdbc.sql("""
                SELECT DISTINCT a.owner_principal_id FROM agent a
                 WHERE a.company_id = ? AND a.deleted_at IS NULL AND a.access_review_from <= ?
                   AND a.owner_principal_id IS NOT NULL
                   AND """ + REACHES)
            .params(companyId, ts(startedBy))
            .query(UUID.class)
            .list();
    }

    /** The due reviews of the agents without an owner and of these owners' agents, the oldest first. */
    List<DueRow> dueOfOwnersOrNone(UUID companyId, Instant startedBy, List<UUID> ownerPrincipalIds, int limit) {
        return jdbc.sql("""
                SELECT a.id, a.name, a.owner_principal_id, a.access_review_from, a.access_reviewed_at
                  FROM agent a
                 WHERE a.company_id = :companyId AND a.deleted_at IS NULL AND a.access_review_from <= :startedBy
                   AND (a.owner_principal_id IS NULL OR a.owner_principal_id = ANY (:owners))
                   AND """ + REACHES + """
                 ORDER BY a.access_review_from, a.id
                 LIMIT :limit""")
            .param("companyId", companyId)
            .param("startedBy", ts(startedBy))
            .param("owners", ownerPrincipalIds.toArray(UUID[]::new))
            .param("limit", limit)
            .query((rs, row) -> new DueRow(rs.getObject(1, UUID.class), rs.getString(2), rs.getObject(3, UUID.class),
                    rs.getTimestamp(4).toInstant(), instant(rs.getTimestamp(5))))
            .list();
    }

    /** How many reviews are due in the company. */
    int countDue(UUID companyId, Instant startedBy) {
        return jdbc.sql("""
                SELECT count(*) FROM agent a
                 WHERE a.company_id = ? AND a.deleted_at IS NULL AND a.access_review_from <= ?
                   AND """ + REACHES)
            .params(companyId, ts(startedBy))
            .query(Integer.class)
            .single();
    }

    // ---- settings --------------------------------------------------------------------------------------------------

    /** The company's interval between reviews, in days. */
    int intervalDays(UUID companyId) {
        return jdbc.sql("SELECT interval_days FROM access_review_settings WHERE company_id = ?")
            .param(companyId)
            .query(Integer.class)
            .optional()
            .orElse(DEFAULT_INTERVAL_DAYS);
    }

    void setIntervalDays(UUID companyId, int days, Instant at, @Nullable UUID by) {
        jdbc.sql("""
                INSERT INTO access_review_settings (company_id, interval_days, updated_at, updated_by)
                VALUES (?, ?, ?, ?)
                ON CONFLICT (company_id) DO UPDATE
                   SET interval_days = EXCLUDED.interval_days, updated_at = EXCLUDED.updated_at,
                       updated_by = EXCLUDED.updated_by""")
            .params(companyId, days, ts(at), by)
            .update();
    }

    private static @Nullable Instant instant(@Nullable Timestamp timestamp) {
        return timestamp != null ? timestamp.toInstant() : null;
    }
}
