package com.flowtivo.tinfirm.conversation.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.conversation.ShadowConversations;

/**
 * A shadow conversation's proposals and observations ({@code conversation_proposal}, {@code conversation_observation},
 * V100; ADR-0126), in the caller's transaction and tenant context. Their rows are written under the conversation's
 * lock, after its runs, bindings and decisions and before the audit chain head (CONVENTIONS §10).
 */
@Component
class ProposalStore {

    /** The most proposals, and the most observations, a conversation's page shows: the newest. */
    static final int MAX_LISTED = 500;

    private static final String COLUMNS = """
            id, company_id, conversation_id, run_id, origin, system_id, tool, target, summary,
            arguments::text AS arguments, binding_id, account_id, holder_principal_id, mark, marked_by, marked_at,
            created_at""";

    private final JdbcClient jdbc;

    ProposalStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** Where a proposal came from ({@code conversation_proposal.origin}). */
    enum Origin {
        /** A {@code WRITE} tool call. */
        TOOL,
        /** A row of the trigger's write-back outbox. */
        WRITE_BACK,
        /** A branch with new commits. */
        PUSH,
        /** The change request that push would have opened. */
        CHANGE_REQUEST
    }

    /** A person's comparison of a proposal with what people did. */
    enum Mark {
        MATCHES, DIFFERS
    }

    /**
     * A proposal to record.
     *
     * @param sourceKey what was held, once per conversation
     * @param arguments what would have been sent, a JSON object
     */
    record NewProposal(UUID companyId, UUID conversationId, @Nullable UUID runId, Origin origin, String sourceKey,
            @Nullable UUID systemId, String tool, @Nullable String target, @Nullable String summary, String arguments,
            @Nullable UUID bindingId, @Nullable UUID accountId, @Nullable UUID holderPrincipalId) {
    }

    /** A proposal as stored. */
    record Row(UUID id, UUID companyId, UUID conversationId, @Nullable UUID runId, Origin origin,
            @Nullable UUID systemId, String tool, @Nullable String target, @Nullable String summary, String arguments,
            @Nullable UUID bindingId, @Nullable UUID accountId, @Nullable UUID holderPrincipalId, @Nullable Mark mark,
            @Nullable UUID markedBy, @Nullable Instant markedAt, Instant createdAt) {
    }

    /**
     * The conversation is a shadow conversation from now on, open or ended: a write of it was held because its
     * trigger is in shadow mode (ADR-0126).
     */
    void markHeld(UUID companyId, UUID conversationId) {
        jdbc.sql("UPDATE conversation SET shadow = true WHERE company_id = ? AND id = ? AND NOT shadow")
            .params(companyId, conversationId)
            .update();
    }

    /** With an erasure that purges these runs' call journal: the proposals of the same runs. */
    int deleteOfRuns(java.util.Collection<UUID> runIds) {
        if (runIds.isEmpty()) {
            return 0;
        }
        return jdbc.sql("DELETE FROM conversation_proposal WHERE run_id = ANY (CAST(? AS uuid[]))")
            .params((Object) runIds.stream().map(UUID::toString).toArray(String[]::new))
            .update();
    }

    /** An observation as stored. */
    record Observed(String event, @Nullable String value, @Nullable String actor, Instant changedAt) {
    }

    /** Records the proposal; false when its source was recorded before. */
    boolean insert(UUID id, NewProposal proposal, Instant at) {
        return jdbc.sql("""
                INSERT INTO conversation_proposal (id, company_id, conversation_id, run_id, origin, source_key,
                                                   system_id, tool, target, summary, arguments, binding_id, account_id,
                                                   holder_principal_id, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS jsonb), ?, ?, ?, ?)
                ON CONFLICT (conversation_id, source_key) DO NOTHING""")
            .params(id, proposal.companyId(), proposal.conversationId(), proposal.runId(), proposal.origin().name(),
                    proposal.sourceKey(), proposal.systemId(), proposal.tool(), cut(proposal.target(), 500),
                    cut(proposal.summary(), 2000), proposal.arguments(), proposal.bindingId(), proposal.accountId(),
                    proposal.holderPrincipalId(), ts(at))
            .update() == 1;
    }

    /** The conversation's newest proposals, oldest first. */
    List<Row> ofConversation(UUID conversationId) {
        return jdbc.sql("SELECT * FROM (SELECT " + COLUMNS + " FROM conversation_proposal WHERE conversation_id = ?"
                + " ORDER BY created_at DESC, id DESC LIMIT ?) newest ORDER BY created_at, id")
            .params(conversationId, MAX_LISTED)
            .query(ProposalStore::row)
            .list();
    }

    Optional<Row> find(UUID conversationId, UUID proposalId) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM conversation_proposal WHERE conversation_id = ? AND id = ?")
            .params(conversationId, proposalId)
            .query(ProposalStore::row)
            .optional();
    }

    void mark(UUID proposalId, @Nullable Mark mark, UUID userId, Instant at) {
        jdbc.sql("UPDATE conversation_proposal SET mark = ?, marked_by = ?, marked_at = ? WHERE id = ?")
            .params(mark != null ? mark.name() : null, mark != null ? userId : null,
                    mark != null ? ts(at) : null, proposalId)
            .update();
    }

    /** The counts of the trigger's conversations' proposals. */
    ShadowConversations.Counts counts(UUID companyId, UUID triggerId) {
        return jdbc.sql("""
                SELECT count(*) AS total, count(p.mark) AS marked,
                       count(*) FILTER (WHERE p.mark = 'MATCHES') AS matched
                  FROM conversation_proposal p
                  JOIN conversation c ON c.id = p.conversation_id AND c.company_id = p.company_id
                 WHERE c.company_id = ? AND c.trigger_id = ? AND c.shadow""")
            .params(companyId, triggerId)
            .query((rs, rowNum) -> new ShadowConversations.Counts(rs.getInt("total"), rs.getInt("marked"),
                    rs.getInt("matched")))
            .single();
    }

    void observe(UUID id, UUID companyId, UUID conversationId, ShadowConversations.Observation observation,
            Instant at) {
        jdbc.sql("""
                INSERT INTO conversation_observation (id, company_id, conversation_id, event, value, changed_at,
                                                      created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)""")
            .params(id, companyId, conversationId, observation.event(), cut(observation.value(), 255),
                    ts(observation.changedAt()), ts(at))
            .update();
    }

    /** The conversation's newest observations, oldest first. */
    List<Observed> observations(UUID conversationId) {
        return jdbc.sql("""
                SELECT * FROM (SELECT event, value, changed_at, id FROM conversation_observation
                                WHERE conversation_id = ? ORDER BY changed_at DESC, id DESC LIMIT ?) newest
                 ORDER BY changed_at, id""")
            .params(conversationId, MAX_LISTED)
            .query((rs, rowNum) -> new Observed(rs.getString("event"), rs.getString("value"), null,
                    rs.getTimestamp("changed_at").toInstant()))
            .list();
    }

    /**
     * People's comments on the conversation's place, which the poll stored as its {@code EXTERNAL} messages: the
     * newest, oldest first, as observations {@code COMMENTED}, each cut to 2000 characters.
     */
    List<Observed> comments(UUID conversationId) {
        return jdbc.sql("""
                SELECT * FROM (SELECT left(body, 2000) AS body, created_at, id,
                                      coalesce(external_author ->> 'name', external_author ->> 'login') AS author
                                 FROM message
                                WHERE conversation_id = ? AND kind = 'EXTERNAL' AND purged_at IS NULL
                                ORDER BY created_at DESC, id DESC LIMIT ?) newest
                 ORDER BY created_at, id""")
            .params(conversationId, MAX_LISTED)
            .query((rs, rowNum) -> new Observed("COMMENTED", rs.getString("body"), rs.getString("author"),
                    rs.getTimestamp("created_at").toInstant()))
            .list();
    }

    /** The trigger's open conversations that are not shadow conversations yet, in the order of their ids. */
    List<UUID> openLive(UUID companyId, UUID triggerId) {
        return jdbc.sql("""
                SELECT id FROM conversation
                 WHERE company_id = ? AND trigger_id = ? AND state = 'OPEN' AND NOT shadow ORDER BY id""")
            .params(companyId, triggerId)
            .query(UUID.class)
            .list();
    }

    /** The conversation becomes a shadow conversation; false when it is one, or ended meanwhile. */
    boolean markShadow(UUID companyId, UUID conversationId) {
        return jdbc.sql("""
                UPDATE conversation SET shadow = true
                 WHERE company_id = ? AND id = ? AND state = 'OPEN' AND NOT shadow""")
            .params(companyId, conversationId)
            .update() == 1;
    }

    /** With the conversation's content, at a purge or an erasure. */
    void deleteOfConversation(UUID conversationId) {
        jdbc.sql("DELETE FROM conversation_proposal WHERE conversation_id = ?").param(conversationId).update();
        jdbc.sql("DELETE FROM conversation_observation WHERE conversation_id = ?").param(conversationId).update();
    }

    private static @Nullable String cut(@Nullable String text, int max) {
        return text == null || text.length() <= max ? text : text.substring(0, max - 1) + "…";
    }

    private static Row row(ResultSet rs, int rowNum) throws SQLException {
        String mark = rs.getString("mark");
        java.sql.Timestamp markedAt = rs.getTimestamp("marked_at");
        return new Row(rs.getObject("id", UUID.class), rs.getObject("company_id", UUID.class),
                rs.getObject("conversation_id", UUID.class), rs.getObject("run_id", UUID.class),
                Origin.valueOf(rs.getString("origin")), rs.getObject("system_id", UUID.class), rs.getString("tool"),
                rs.getString("target"), rs.getString("summary"), rs.getString("arguments"),
                rs.getObject("binding_id", UUID.class), rs.getObject("account_id", UUID.class),
                rs.getObject("holder_principal_id", UUID.class), mark != null ? Mark.valueOf(mark) : null,
                rs.getObject("marked_by", UUID.class), markedAt != null ? markedAt.toInstant() : null,
                rs.getTimestamp("created_at").toInstant());
    }
}
