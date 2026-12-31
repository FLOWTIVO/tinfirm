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
import com.flowtivo.tinfirm.shared.id.Ids;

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

    /**
     * The points at which a run is evaluated, with {@code afterSeq < seq <= uptoSeq}, oldest first, at most
     * {@code limit}: each {@code run.finished}, and each {@code tool.called}, {@code tool.denied} or
     * {@code run_review.checked} of a tool call of a run that had ended before it (a parked call that ran, or was held,
     * once its account was bound, a call still at its system when its run was cancelled or lost).
     */
    List<Event> runPointsAfter(UUID companyId, long afterSeq, long uptoSeq, int limit);

    /**
     * The {@code run.finished} events that occurred from {@code from} (included) to {@code to} (not included) with
     * {@code seq > afterSeq}, oldest first, at most {@code limit}.
     */
    List<Event> runEndsWithin(UUID companyId, Instant from, Instant to, long afterSeq, int limit);

    /** The run's latest {@code run.finished} up to {@code uptoSeq}: a run lost and resumed ends twice. */
    Optional<Event> runEnd(UUID companyId, UUID runId, long uptoSeq);

    /** The events whose target is the run, up to {@code uptoSeq}, oldest first, at most {@code limit}. */
    List<Event> ofRun(UUID companyId, UUID runId, long uptoSeq, int limit);

    /**
     * The run's requests for access: the {@code decision.created} events with {@code afterSeq < seq <= uptoSeq} (the
     * run's own range in the chain, from its start to its end) that name the run and whose subject is a network host
     * or a repository ({@code HOST}, {@code REPOSITORY}), oldest first, at most {@code limit}; without its questions
     * and its tools' approvals.
     */
    List<Event> accessRequestsOfRun(UUID companyId, UUID runId, long afterSeq, long uptoSeq, int limit);

    /**
     * What the company's model said of the run (ADR-0142): its {@code run_review.checked} events, oldest first, at most
     * {@code limit}. Those recorded after the run's end too.
     */
    List<Event> checksOfRun(UUID companyId, UUID runId, int limit);

    /** Whether the company's model was asked about a call of this tool of this system in the run (ADR-0142). */
    boolean callChecked(UUID companyId, UUID runId, UUID systemId, String tool);

    /** The conversation's {@code conversation.started}. */
    Optional<Event> conversationStart(UUID companyId, UUID conversationId);

    /** The position of the chain's first event that occurred at or after the time; past the head when none did. */
    long firstSeqSince(UUID companyId, Instant since);

    /**
     * How many tool calls each of the agent's runs made, among the agent's last {@code window} {@code tool.called}
     * events with {@code fromSeq <= seq < beforeSeq}, counted in the database.
     */
    List<RunCalls> agentRunCalls(UUID companyId, UUID agentId, long fromSeq, long beforeSeq, int window);

    /**
     * Whether the agent made, with {@code fromSeq <= seq < beforeSeq}, a call that ran ({@code ok}) of a tool that is
     * not {@code READ} on the system. Read backwards from {@code beforeSeq}: short when it did so lately.
     */
    boolean agentWroteOn(UUID companyId, UUID agentId, UUID systemId, long fromSeq, long beforeSeq);

    /**
     * These events of the company's chain, oldest first, as the audit log shows them to the signed-in caller: with the
     * names the caller may see (CONVENTIONS §8). An id that is not in the chain is absent.
     */
    List<AuditEvent> shown(UUID companyId, CompanyAccess access, Collection<UUID> eventIds);

    /**
     * A run's tool calls within a window of its agent's calls.
     *
     * @param oldest whether the window's oldest call is the run's
     * @param beyond whether the call just past the window is the run's: with {@code oldest}, the window cuts the run
     */
    record RunCalls(UUID runId, int calls, boolean oldest, boolean beyond) {
    }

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
            return Ids.parse(text(key));
        }

        /** The event's target as a UUID; null when it has none or it is not one. */
        public @Nullable UUID targetUuid() {
            return Ids.parse(targetId);
        }

        /** The detail as a map; empty when it is absent or not one. */
        @SuppressWarnings("unchecked")
        public Map<String, @Nullable Object> map(String key) {
            return details.get(key) instanceof Map<?, ?> value ? (Map<String, @Nullable Object>) value : Map.of();
        }
    }
}
