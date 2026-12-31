package com.flowtivo.tinfirm.audit.internal;

import static com.flowtivo.tinfirm.audit.internal.AuditEventStore.COLUMNS;

import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Collection;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.audit.AuditRunEvents;
import com.flowtivo.tinfirm.shared.access.CompanyAccess;
import com.flowtivo.tinfirm.shared.api.model.AuditEvent;
import com.flowtivo.tinfirm.shared.id.Ids;

import tools.jackson.databind.json.JsonMapper;

/**
 * The chain's reads of the security review of runs (ADR-0125, {@code RUN_REVIEW}), in SQL on the store's columns
 * ({@link AuditEventStore}). Each is bounded by positions of the chain and uses an index whose columns the runtime
 * role may compare under row-level security (ids, types, actions, positions and times; never a key of the details):
 * the chain's own for the points to evaluate, the action's (V023) for a period's ends of runs and a run's requests,
 * the target's for a run's events and a conversation's start, the time's for a period's first position, the actor's
 * for an agent's calls. Row-level security decides which chain the caller reads.
 */
@Component
class AuditRunEventsImpl implements AuditRunEvents {

    private static final JsonMapper DETAILS = JsonMapper.builder().build();

    /** {@link AuditEventStore#COLUMNS}, of the alias {@code e}. */
    private static final String POINT_COLUMNS = """
            e.id, e.company_id, e.seq, e.occurred_at, e.actor_type, e.actor_id, e.action, e.target_type, e.target_id,
            e.details::text AS details, e.prev_hash, e.hash""";

    /** A run's {@code run_review.checked} events, on its target's index. */
    private static final String CHECKS = "company_id = ? AND target_type = 'run' AND target_id = ?"
            + " AND action = 'run_review.checked' ";

    private final JdbcClient jdbc;

    private final AuditPages pages;

    private final AuditNames names;

    private final AuditEventMapper mapper;

    AuditRunEventsImpl(JdbcClient jdbc, AuditPages pages, AuditNames names, AuditEventMapper mapper) {
        this.jdbc = jdbc;
        this.pages = pages;
        this.names = names;
        this.mapper = mapper;
    }

    @Override
    public long head(UUID companyId) {
        return jdbc.sql("SELECT last_seq FROM audit_chain_head WHERE company_id = ?")
            .params(companyId)
            .query(Long.class)
            .optional()
            .orElse(0L);
    }

    @Override
    public List<Event> runPointsAfter(UUID companyId, long afterSeq, long uptoSeq, int limit) {
        // The chain's own range, on its (company_id, seq) index; a tool's event counts when its run ended before it.
        return jdbc.sql("SELECT " + POINT_COLUMNS + """
                  FROM audit_event e
                 WHERE e.company_id = ? AND e.seq > ? AND e.seq <= ? AND e.target_type = 'run'
                   AND (e.action = 'run.finished'
                        OR ((e.action IN ('tool.called', 'tool.denied')
                             OR e.action = 'run_review.checked' AND e.details ->> 'kind' = 'TOOL_CALL')
                            AND EXISTS (SELECT 1
                                          FROM audit_event f
                                         WHERE f.company_id = e.company_id AND f.target_type = 'run'
                                           AND f.target_id = e.target_id AND f.action = 'run.finished'
                                           AND f.seq < e.seq)))
                 ORDER BY e.seq LIMIT ?""")
            .params(companyId, afterSeq, uptoSeq, limit)
            .query(AuditEventStore::map)
            .list()
            .stream()
            .map(AuditRunEventsImpl::event)
            .toList();
    }

    @Override
    public List<Event> runEndsWithin(UUID companyId, Instant from, Instant to, long afterSeq, int limit) {
        return events("""
                company_id = ? AND action = 'run.finished' AND target_type = 'run' AND seq > ?
                   AND occurred_at >= ? AND occurred_at < ?
                 ORDER BY seq LIMIT ?""", companyId, afterSeq, from.atOffset(ZoneOffset.UTC),
                to.atOffset(ZoneOffset.UTC), limit);
    }

    @Override
    public Optional<Event> runEnd(UUID companyId, UUID runId, long uptoSeq) {
        return events("""
                company_id = ? AND target_type = 'run' AND target_id = ? AND action = 'run.finished' AND seq <= ?
                 ORDER BY seq DESC LIMIT 1""", companyId, runId.toString(), uptoSeq).stream().findFirst();
    }

    @Override
    public List<Event> ofRun(UUID companyId, UUID runId, long uptoSeq, int limit) {
        return events("company_id = ? AND target_type = 'run' AND target_id = ? AND seq <= ? ORDER BY seq LIMIT ?",
                companyId, runId.toString(), uptoSeq, limit);
    }

    @Override
    public List<Event> accessRequestsOfRun(UUID companyId, UUID runId, long afterSeq, long uptoSeq, int limit) {
        // On audit_event_action_idx, bounded by the run's own range of the chain. Not by the conversation's index:
        // under row-level security a clause on details (->>, not leakproof) is never an index condition for the
        // runtime role, so the tests of the details are filters here.
        return events("""
                company_id = ? AND action = 'decision.created' AND seq > ? AND seq <= ?
                   AND details ->> 'runId' = ? AND details -> 'subject' ->> 'type' IN ('HOST', 'REPOSITORY')
                 ORDER BY seq LIMIT ?""", companyId, afterSeq, uptoSeq, runId.toString(), limit);
    }

    @Override
    public List<Event> checksOfRun(UUID companyId, UUID runId, int limit) {
        return events(CHECKS + " ORDER BY seq LIMIT ?", companyId, runId.toString(), limit);
    }

    @Override
    public boolean flaggedAsNew(UUID companyId, UUID runId, UUID systemId, String tool) {
        return jdbc.sql("SELECT 1 FROM audit_event WHERE " + CHECKS + """
                 AND details ->> 'kind' = 'TOOL_CALL' AND details ->> 'systemId' = ? AND details ->> 'tool' = ?
                 AND details -> 'flags' @> '["NEW_TOOL"]'
                 LIMIT 1""")
            .params(companyId, runId.toString(), systemId.toString(), tool)
            .query(Integer.class)
            .optional()
            .isPresent();
    }

    @Override
    public Optional<Event> conversationStart(UUID companyId, UUID conversationId) {
        return events("""
                company_id = ? AND target_type = 'conversation' AND target_id = ? AND action = 'conversation.started'
                 ORDER BY seq LIMIT 1""", companyId, conversationId.toString()).stream().findFirst();
    }

    @Override
    public long firstSeqSince(UUID companyId, Instant since) {
        // On audit_event_occurred_idx: the lower bound, by position, of a read that is bounded by time.
        Long first = jdbc.sql("""
                SELECT seq FROM audit_event WHERE company_id = ? AND occurred_at >= ?
                 ORDER BY occurred_at, seq LIMIT 1""")
            .params(companyId, since.atOffset(ZoneOffset.UTC))
            .query(Long.class)
            .optional()
            .orElse(null);
        return first != null ? first : head(companyId) + 1;
    }

    @Override
    public List<RunCalls> agentRunCalls(UUID companyId, UUID agentId, long fromSeq, long beforeSeq, int window) {
        // On audit_event_actor_idx, between two positions, newest first: at most window + 1 rows are read however
        // long the agent's history is, and they are counted here, never sent.
        return jdbc.sql("""
                SELECT target_id, count(*) FILTER (WHERE rn <= :window) AS calls,
                       bool_or(rn = :window) AS oldest, bool_or(rn = :window + 1) AS beyond
                  FROM (SELECT target_id, row_number() OVER (ORDER BY seq DESC) AS rn
                          FROM (SELECT target_id, seq
                                  FROM audit_event
                                 WHERE company_id = :companyId AND actor_type = 'AGENT' AND actor_id = :agentId
                                   AND seq >= :fromSeq AND seq < :beforeSeq AND action = 'tool.called'
                                   AND target_type = 'run'
                                 ORDER BY seq DESC
                                 LIMIT :window + 1) calls) numbered
                 GROUP BY target_id""")
            .param("window", window)
            .param("companyId", companyId)
            .param("agentId", agentId)
            .param("fromSeq", fromSeq)
            .param("beforeSeq", beforeSeq)
            .query((rs, row) -> {
                UUID run = Ids.parse(rs.getString("target_id"));
                return run == null ? null
                        : new RunCalls(run, rs.getInt("calls"), rs.getBoolean("oldest"), rs.getBoolean("beyond"));
            })
            .list()
            .stream()
            .filter(Objects::nonNull)
            .toList();
    }

    @Override
    public boolean agentWroteOn(UUID companyId, UUID agentId, UUID systemId, long fromSeq, long beforeSeq) {
        return jdbc.sql("""
                SELECT 1
                  FROM audit_event
                 WHERE company_id = ? AND actor_type = 'AGENT' AND actor_id = ? AND seq >= ? AND seq < ?
                   AND action = 'tool.called' AND details ->> 'systemId' = ? AND details ->> 'effect' <> 'READ'
                   AND details ->> 'ok' = 'true'
                 ORDER BY seq DESC LIMIT 1""")
            .params(companyId, agentId, fromSeq, beforeSeq, systemId.toString())
            .query(Integer.class)
            .optional()
            .isPresent();
    }

    @Override
    public List<AuditEvent> shown(UUID companyId, CompanyAccess access, Collection<UUID> eventIds) {
        if (eventIds.isEmpty()) {
            return List.of();
        }
        List<StoredAuditEvent> stored = jdbc.sql("SELECT " + COLUMNS + " FROM audit_event"
                + " WHERE company_id = :companyId AND id IN (:ids)")
            .param("companyId", companyId)
            .param("ids", eventIds)
            .query(AuditEventStore::map)
            .list()
            .stream()
            .sorted(Comparator.comparingLong(StoredAuditEvent::seq))
            .toList();
        AuditNames.Names resolved = names.of(pages.reader(companyId, access), stored);
        return stored.stream().map(event -> mapper.toDto(event, resolved)).toList();
    }

    private List<Event> events(String where, Object... params) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM audit_event WHERE " + where)
            .params(params)
            .query(AuditEventStore::map)
            .list()
            .stream()
            .map(AuditRunEventsImpl::event)
            .toList();
    }

    @SuppressWarnings("unchecked")
    private static Event event(StoredAuditEvent stored) {
        return new Event(stored.id(), stored.seq(), stored.occurredAt(), stored.action(), stored.actorId(),
                stored.targetId(), DETAILS.readValue(stored.detailsJson(), Map.class));
    }
}
