package com.flowtivo.tinfirm.audit;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.shared.access.CompanyAccess;
import com.flowtivo.tinfirm.shared.api.model.AuditEvent;

/**
 * The company's chain as the security review of runs reads it (ADR-0125): the ends of runs, a run's own events, the
 * requests it raised, its conversation's start and its agent's earlier tool calls. For the governance module, whose
 * rules have no other input. A paid feature's reads ({@code RUN_REVIEW}), implemented under {@code ee/} and found when
 * used: without {@code ee/} nothing implements it. Each method runs in the caller's transaction and tenant context;
 * row-level security limits it to the company of that context.
 */
public interface AuditRunEvents {

    /** The chain's last position; 0 for a company without events. */
    long head(UUID companyId);

    /** The {@code run.finished} events with {@code afterSeq < seq <= uptoSeq}, oldest first, at most {@code limit}. */
    List<Event> runEndsAfter(UUID companyId, long afterSeq, long uptoSeq, int limit);

    /**
     * The {@code run.finished} events that occurred from {@code from} (included) to {@code to} (not included) with
     * {@code seq > afterSeq}, oldest first, at most {@code limit}.
     */
    List<Event> runEndsWithin(UUID companyId, Instant from, Instant to, long afterSeq, int limit);

    /** The events whose target is the run, up to {@code uptoSeq}, oldest first, at most {@code limit}. */
    List<Event> ofRun(UUID companyId, UUID runId, long uptoSeq, int limit);

    /**
     * The {@code decision.created} events of the conversation that name the run and whose subject is a network host
     * or a repository ({@code HOST}, {@code REPOSITORY}), up to {@code uptoSeq}, oldest first, at most {@code limit}:
     * the run's requests for access, without its questions and its tools' approvals.
     */
    List<Event> accessRequestsOfRun(UUID companyId, UUID conversationId, UUID runId, long uptoSeq, int limit);

    /** The conversation's {@code conversation.started}. */
    Optional<Event> conversationStart(UUID companyId, UUID conversationId);

    /**
     * The agent's {@code tool.called} events before {@code beforeSeq} that occurred from {@code since} on, newest
     * first, at most {@code limit}.
     */
    List<Event> agentToolCallsBefore(UUID companyId, UUID agentId, long beforeSeq, Instant since, int limit);

    /**
     * These events of the company's chain, oldest first, as the audit log shows them to the signed-in caller: with the
     * names the caller may see (CONVENTIONS §8). An id that is not in the chain is absent.
     */
    List<AuditEvent> shown(UUID companyId, CompanyAccess access, Collection<UUID> eventIds);

    /**
     * An event of the chain: what it records, never its hash.
     *
     * @param details the event's details: strings, numbers, booleans, null, and lists and maps of those
     */
    record Event(UUID id, long seq, Instant occurredAt, String action, @Nullable UUID actorId,
            @Nullable String targetId, Map<String, @Nullable Object> details) {

        /** The detail as a string; null when it is absent or not one. */
        public @Nullable String text(String key) {
            return details.get(key) instanceof String value ? value : null;
        }

        /** The detail as a UUID; null when it is absent or not one. */
        public @Nullable UUID uuid(String key) {
            return uuidOf(text(key));
        }

        /** The event's target as a UUID; null when it has none or it is not one. */
        public @Nullable UUID targetUuid() {
            return uuidOf(targetId);
        }

        /** The detail as a map; empty when it is absent or not one. */
        @SuppressWarnings("unchecked")
        public Map<String, @Nullable Object> map(String key) {
            return details.get(key) instanceof Map<?, ?> value ? (Map<String, @Nullable Object>) value : Map.of();
        }

        private static @Nullable UUID uuidOf(@Nullable String value) {
            if (value == null) {
                return null;
            }
            try {
                return UUID.fromString(value);
            }
            catch (IllegalArgumentException ex) {
                return null;
            }
        }
    }
}
