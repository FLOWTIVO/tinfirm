package com.flowtivo.tinfirm.assistant.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** SQL access to {@code setup_draft} (V102, V103, V105, V114), under row-level security. */
@Repository
class DraftStore {

    /**
     * The kinds of a draft, each with the operation the app applies it by: four that create (ADR-0127), four that
     * change the agent or trigger the draft's target names (ADR-0130), and a change of an agent from its file
     * (ADR-0139), which only an import drafts.
     */
    enum Kind {
        AGENT("createAgent"), TRIGGER("createTrigger"), PERSONAL_SERVER("createSystem"),
        CONNECT_ACCOUNT("connectAccount"), AGENT_CHANGE("updateAgent"), AGENT_SYSTEMS("replaceAgentSystems"),
        AGENT_HOSTS("replaceAgentHosts"), TRIGGER_CHANGE("updateTrigger"),
        AGENT_DEFINITION("replaceAgentDefinition");

        private final String operation;

        Kind(String operation) {
            this.operation = operation;
        }

        String operation() {
            return operation;
        }

        /** Whether it changes an agent that exists, its target. */
        boolean changesAgent() {
            return this == AGENT_CHANGE || this == AGENT_SYSTEMS || this == AGENT_HOSTS || this == AGENT_DEFINITION;
        }

        /** Whether it changes what exists, named by its target, rather than creating. */
        boolean changes() {
            return changesAgent() || this == TRIGGER_CHANGE;
        }
    }

    enum State {
        PROPOSED, APPLIED, DISCARDED
    }

    /**
     * A draft as stored; {@code body} is JSON text. {@code targetId} is what a change changes, {@code targetVersion} the
     * agent's version it was drafted against; both null for a draft that creates. The Setup assistant's has its
     * conversation, run and request; an AI client's (ADR-0132) has {@code clientName} in their place, and an import's
     * (ADR-0139) {@code fileName}.
     */
    record Row(UUID id, UUID companyId, @Nullable UUID conversationId, UUID principalId, @Nullable UUID runId,
            @Nullable UUID requestId, Kind kind, String title, @Nullable String note, String body,
            List<UUID> dependsOn, State state, @Nullable UUID objectId, Instant createdAt,
            @Nullable Instant decidedAt, @Nullable UUID decidedBy, @Nullable UUID targetId,
            @Nullable Integer targetVersion, @Nullable String clientName, @Nullable String fileName) {

        Row {
            dependsOn = List.copyOf(dependsOn);
        }

        /** Whether an AI client of the person's proposed it, not the Setup assistant. */
        boolean ofClient() {
            return clientName != null;
        }

        /** Whether the person imported it from a file. */
        boolean imported() {
            return fileName != null;
        }
    }

    private static final String COLUMNS = "id, company_id, conversation_id, principal_id, run_id, request_id, kind, "
            + "title, note, body::text AS body, depends_on, state, object_id, created_at, decided_at, decided_by, "
            + "target_id, target_version, client_name, file_name";

    /** At most this many drafts a conversation holds while proposed, and lists of those decided. */
    static final int MAX_PER_CONVERSATION = 100;

    /** At most this many drafts of a person's AI clients and imports wait at a time, and a person's list holds of those decided. */
    static final int MAX_PER_PERSON = 100;

    private final JdbcClient jdbc;

    DraftStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** Stores the draft; false when its run and request proposed one before (V102's unique key). */
    boolean insert(Row row) {
        return jdbc.sql("""
                INSERT INTO setup_draft (id, company_id, conversation_id, principal_id, run_id, request_id, kind,
                                         operation, title, note, body, depends_on, state, created_at, target_id,
                                         target_version, client_name, file_name)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS jsonb), CAST(? AS uuid[]), 'PROPOSED', ?, ?, ?, ?, ?)
                ON CONFLICT (run_id, request_id) DO NOTHING""")
            .params(row.id(), row.companyId(), row.conversationId(), row.principalId(), row.runId(), row.requestId(),
                    row.kind().name(), row.kind().operation(), row.title(), row.note(), row.body(),
                    row.dependsOn().stream().map(UUID::toString).toArray(String[]::new), ts(row.createdAt()),
                    row.targetId(), row.targetVersion(), row.clientName(), row.fileName())
            .update() == 1;
    }

    Optional<Row> find(UUID companyId, UUID id) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM setup_draft WHERE company_id = ? AND id = ?")
            .params(companyId, id)
            .query(DraftStore::row)
            .optional();
    }

    /** The draft, locked until the transaction ends. */
    Optional<Row> lock(UUID companyId, UUID id) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM setup_draft WHERE company_id = ? AND id = ? FOR UPDATE")
            .params(companyId, id)
            .query(DraftStore::row)
            .optional();
    }

    /** The draft a run's request proposed. */
    Optional<Row> ofRequest(UUID runId, UUID requestId) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM setup_draft WHERE run_id = ? AND request_id = ?")
            .params(runId, requestId)
            .query(DraftStore::row)
            .optional();
    }

    /**
     * The conversation's drafts, oldest first: every proposed one (the assistant proposes no more than
     * {@value #MAX_PER_CONVERSATION}), every draft a proposed one depends on, and the newest
     * {@value #MAX_PER_CONVERSATION} applied or discarded, so that a long conversation's history never hides a draft
     * that waits for the person, nor what it needs to be applied.
     */
    List<Row> ofConversation(UUID companyId, UUID conversationId) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM (SELECT *, row_number() OVER (PARTITION BY state = 'PROPOSED' "
                + """
                ORDER BY created_at DESC, id DESC) AS newest
                  FROM setup_draft WHERE company_id = ? AND conversation_id = ?) d
                 WHERE state = 'PROPOSED' OR newest <= ?
                    OR EXISTS (SELECT 1 FROM setup_draft p
                                WHERE p.company_id = d.company_id AND p.conversation_id = d.conversation_id
                                  AND p.state = 'PROPOSED' AND d.id = ANY (p.depends_on))
                 ORDER BY created_at, id""")
            .params(companyId, conversationId, MAX_PER_CONVERSATION)
            .query(DraftStore::row)
            .list();
    }

    /**
     * The drafts proposed to the person, by the Setup assistant or their AI clients (ADR-0132), oldest first: as
     * {@link #ofConversation}, every proposed one, every draft one of those depends on, and the newest
     * {@value #MAX_PER_PERSON} applied or discarded.
     */
    List<Row> ofPrincipal(UUID companyId, UUID principalId) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM (SELECT *, row_number() OVER (PARTITION BY state = 'PROPOSED' "
                + """
                ORDER BY created_at DESC, id DESC) AS newest
                  FROM setup_draft WHERE company_id = ? AND principal_id = ?) d
                 WHERE state = 'PROPOSED' OR newest <= ?
                    OR EXISTS (SELECT 1 FROM setup_draft p
                                WHERE p.company_id = d.company_id AND p.principal_id = d.principal_id
                                  AND p.state = 'PROPOSED' AND d.id = ANY (p.depends_on))
                 ORDER BY created_at, id""")
            .params(companyId, principalId, MAX_PER_PERSON)
            .query(DraftStore::row)
            .list();
    }

    /** The drafts that wait for the person, by whatever proposed them, oldest first: the inbox's. */
    List<Row> waitingFor(UUID companyId, UUID principalId) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM setup_draft " + """
                 WHERE company_id = ? AND principal_id = ? AND state = 'PROPOSED'
                 ORDER BY created_at, id""")
            .params(companyId, principalId)
            .query(DraftStore::row)
            .list();
    }

    /**
     * The waiting draft of the same change among those of the person's AI clients, or among their imports: a client that
     * asks again, or a file imported again, gets it.
     */
    Optional<Row> same(UUID companyId, UUID principalId, boolean imported, Kind kind, @Nullable UUID targetId,
            String body, List<UUID> dependsOn) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM setup_draft " + """
                 WHERE company_id = ? AND principal_id = ? AND conversation_id IS NULL AND state = 'PROPOSED'
                   AND (file_name IS NOT NULL) = ? AND kind = ? AND target_id IS NOT DISTINCT FROM CAST(? AS uuid) AND body = CAST(? AS jsonb)
                   AND depends_on = CAST(? AS uuid[])
                 ORDER BY created_at, id
                 LIMIT 1""")
            .params(companyId, principalId, imported, kind.name(), targetId != null ? targetId.toString() : null, body,
                    dependsOn.stream().map(UUID::toString).toArray(String[]::new))
            .query(DraftStore::row)
            .optional();
    }

    /** The size of a body as the table's check measures it: the bytes of its {@code jsonb} text. */
    int storedSize(String body) {
        return jdbc.sql("SELECT octet_length(CAST(? AS jsonb)::text)").params(body).query(Integer.class).single();
    }

    /**
     * Holds the proposals of a conversation, or of a person's AI clients (their principal), until the transaction ends:
     * one proposal counts and inserts at a time.
     */
    void lockProposals(UUID ownerId) {
        jdbc.sql("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))")
            .params("setup_draft:" + ownerId)
            .query((rs, row) -> 1)
            .list();
    }

    /** How many of the conversation's drafts are proposed. */
    int proposed(UUID companyId, UUID conversationId) {
        return jdbc.sql("""
                SELECT count(*) FROM setup_draft
                 WHERE company_id = ? AND conversation_id = ? AND state = 'PROPOSED'""")
            .params(companyId, conversationId)
            .query(Integer.class)
            .single();
    }

    /** How many drafts of the person's AI clients, and of files they imported, are proposed. */
    int proposedByClientsAndImports(UUID companyId, UUID principalId) {
        return jdbc.sql("""
                SELECT count(*) FROM setup_draft
                 WHERE company_id = ? AND principal_id = ? AND conversation_id IS NULL AND state = 'PROPOSED'""")
            .params(companyId, principalId)
            .query(Integer.class)
            .single();
    }

    /** Proposes a discarded draft again, as it was. */
    void reopen(UUID companyId, UUID id) {
        jdbc.sql("""
                UPDATE setup_draft SET state = 'PROPOSED', decided_at = NULL, decided_by = NULL
                 WHERE company_id = ? AND id = ? AND state = 'DISCARDED'""")
            .params(companyId, id)
            .update();
    }

    /**
     * How many drafts the person's AI clients proposed and the person imported, in any state. The Setup assistant's belong to their
     * conversations, whose purge and erasure take them (V102's cascade, {@link #sweep}).
     */
    long countOfClients(UUID companyId, UUID principalId) {
        return jdbc.sql("""
                SELECT count(*) FROM setup_draft
                 WHERE company_id = ? AND principal_id = ? AND conversation_id IS NULL""")
            .params(companyId, principalId)
            .query(Long.class)
            .single();
    }

    /** Deletes every draft the person's AI clients proposed and the person imported; answers how many. */
    long deleteOfClients(UUID companyId, UUID principalId) {
        return jdbc.sql("""
                DELETE FROM setup_draft
                 WHERE company_id = ? AND principal_id = ? AND conversation_id IS NULL""")
            .params(companyId, principalId)
            .update();
    }

    /** Decides a proposed draft: applied with the object it made, or discarded. */
    void decide(UUID companyId, UUID id, State state, @Nullable UUID objectId, Instant at, @Nullable UUID by) {
        jdbc.sql("""
                UPDATE setup_draft SET state = ?, object_id = ?, decided_at = ?, decided_by = ?
                 WHERE company_id = ? AND id = ? AND state = 'PROPOSED'""")
            .params(state.name(), objectId, ts(at), by, companyId, id)
            .update();
    }

    /** Every company, before any company context exists (V102's {@code assistant_companies}): the sweep's visits. */
    List<UUID> companies() {
        return jdbc.sql("SELECT company_id FROM assistant_companies()").query(UUID.class).list();
    }

    /**
     * Deletes the company's drafts proposed before {@code before}, but for those that a proposed draft kept by this
     * sweep needs, directly or through proposed drafts it needs (they go with it, or once it is decided), and all those
     * of conversations whose content was purged or erased; answers how many.
     */
    int sweep(UUID companyId, Instant before) {
        return jdbc.sql("""
                WITH RECURSIVE needed (id) AS (
                    SELECT u.id
                      FROM setup_draft p CROSS JOIN LATERAL unnest(p.depends_on) AS u (id)
                     WHERE p.company_id = ? AND p.state = 'PROPOSED' AND p.created_at >= ?
                    UNION
                    SELECT u.id
                      FROM needed n
                      JOIN setup_draft p ON p.company_id = ? AND p.id = n.id AND p.state = 'PROPOSED'
                      CROSS JOIN LATERAL unnest(p.depends_on) AS u (id)
                )
                DELETE FROM setup_draft d
                 WHERE d.company_id = ?
                   AND ((d.created_at < ? AND NOT EXISTS (SELECT 1 FROM needed n WHERE n.id = d.id))
                        OR EXISTS (SELECT 1 FROM conversation c
                                    WHERE c.company_id = d.company_id AND c.id = d.conversation_id
                                      AND (c.content_purged_at IS NOT NULL OR c.erased_at IS NOT NULL)))""")
            .params(companyId, ts(before), companyId, companyId, ts(before))
            .update();
    }

    private static Row row(ResultSet rs, int n) throws SQLException {
        return new Row(rs.getObject("id", UUID.class), rs.getObject("company_id", UUID.class),
                rs.getObject("conversation_id", UUID.class), rs.getObject("principal_id", UUID.class),
                rs.getObject("run_id", UUID.class), rs.getObject("request_id", UUID.class),
                Kind.valueOf(rs.getString("kind")), rs.getString("title"), rs.getString("note"), rs.getString("body"),
                uuids(rs.getArray("depends_on")), State.valueOf(rs.getString("state")),
                rs.getObject("object_id", UUID.class), instant(rs, "created_at"), instant(rs, "decided_at"),
                rs.getObject("decided_by", UUID.class), rs.getObject("target_id", UUID.class),
                rs.getObject("target_version", Integer.class), rs.getString("client_name"),
                rs.getString("file_name"));
    }

    private static List<UUID> uuids(@Nullable Array array) throws SQLException {
        List<UUID> ids = new ArrayList<>();
        if (array != null) {
            for (Object id : (Object[]) array.getArray()) {
                ids.add(id instanceof UUID uuid ? uuid : UUID.fromString(id.toString()));
            }
        }
        return ids;
    }

    private static @Nullable Instant instant(ResultSet rs, String column) throws SQLException {
        Timestamp value = rs.getTimestamp(column);
        return value != null ? value.toInstant() : null;
    }
}
