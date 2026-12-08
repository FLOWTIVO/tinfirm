package com.flowtivo.tinfirm.audit.internal;

import static com.flowtivo.tinfirm.audit.internal.AuditEventStore.COLUMNS;

import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Collection;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.audit.AuditRunEvents;
import com.flowtivo.tinfirm.shared.access.CompanyAccess;
import com.flowtivo.tinfirm.shared.api.model.AuditEvent;

import tools.jackson.databind.json.JsonMapper;

/**
 * The chain's reads of the security review of runs (ADR-0125, {@code RUN_REVIEW}), in SQL on the store's columns
 * ({@link AuditEventStore}), each on one of the filters' indexes (V023): the action's for the ends of runs, the
 * target's for a run's events and a conversation's start, the conversation's for the requests, the actor's for an
 * agent's calls. Row-level security decides which chain the caller reads.
 */
@Component
class AuditRunEventsImpl implements AuditRunEvents {

    private static final JsonMapper DETAILS = JsonMapper.builder().build();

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
    public List<Event> runEndsAfter(UUID companyId, long afterSeq, long uptoSeq, int limit) {
        return events("""
                company_id = ? AND action = 'run.finished' AND target_type = 'run' AND seq > ? AND seq <= ?
                 ORDER BY seq LIMIT ?""", companyId, afterSeq, uptoSeq, limit);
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
    public List<Event> ofRun(UUID companyId, UUID runId, long uptoSeq, int limit) {
        return events("company_id = ? AND target_type = 'run' AND target_id = ? AND seq <= ? ORDER BY seq LIMIT ?",
                companyId, runId.toString(), uptoSeq, limit);
    }

    @Override
    public List<Event> accessRequestsOfRun(UUID companyId, UUID conversationId, UUID runId, long uptoSeq,
            int limit) {
        return events("""
                company_id = ? AND details ->> 'conversationId' = ? AND action = 'decision.created'
                   AND details ->> 'runId' = ? AND details -> 'subject' ->> 'type' IN ('HOST', 'REPOSITORY')
                   AND seq <= ?
                 ORDER BY seq LIMIT ?""", companyId, conversationId.toString(), runId.toString(), uptoSeq, limit);
    }

    @Override
    public Optional<Event> conversationStart(UUID companyId, UUID conversationId) {
        return events("""
                company_id = ? AND target_type = 'conversation' AND target_id = ? AND action = 'conversation.started'
                 ORDER BY seq LIMIT 1""", companyId, conversationId.toString()).stream().findFirst();
    }

    @Override
    public List<Event> agentToolCallsBefore(UUID companyId, UUID agentId, long beforeSeq, Instant since, int limit) {
        return events("""
                company_id = ? AND actor_type = 'AGENT' AND actor_id = ? AND action = 'tool.called' AND seq < ?
                   AND occurred_at >= ?
                 ORDER BY seq DESC LIMIT ?""", companyId, agentId, beforeSeq, since.atOffset(ZoneOffset.UTC), limit);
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
