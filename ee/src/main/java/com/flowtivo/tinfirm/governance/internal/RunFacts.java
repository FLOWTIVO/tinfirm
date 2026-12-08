package com.flowtivo.tinfirm.governance.internal;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Predicate;
import java.util.function.Supplier;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.audit.AuditRunEvents.Event;

/**
 * What the audit chain records of a run when it ended (ADR-0125, decision 1): the only input of a {@link RunRule}.
 * Ids, names and counts, as the events' details hold them; never a message, a tool's arguments or a result.
 *
 * @param triggerId       the conversation's trigger; null for a personal conversation, or one whose start is unknown
 * @param subjectSystemId the system of the conversation's subject; null without a subject
 * @param endedAt         the time of the {@code run.finished} event the rules are evaluated at
 * @param calls           the run's {@code tool.called} events, oldest first
 * @param denials         its {@code tool.denied} events: one per denied tool
 * @param requests        the run's requests for access: the {@code decision.created} events that name it with a
 *                        host or a repository as their subject
 * @param baselineSource  the agent's earlier runs' volumes, read when a rule first asks for them
 * @param wroteBefore     whether the agent made, in the 90 days before the run started, a call that ran of a tool
 *                        that is not {@code READ} on the system; read when a rule asks
 */
record RunFacts(UUID companyId, UUID runId, UUID conversationId, UUID agentId, @Nullable UUID triggerId,
        @Nullable UUID subjectSystemId, Instant endedAt, List<Event> calls, List<Event> denials,
        List<Event> requests, Supplier<Baseline> baselineSource, Predicate<UUID> wroteBefore) {

    RunFacts {
        calls = List.copyOf(calls);
        denials = List.copyOf(denials);
        requests = List.copyOf(requests);
    }

    Baseline baseline() {
        return baselineSource.get();
    }

    /**
     * The agent's usual volume, from its last tool calls of the 90 days before the run started (ADR-0125, decision
     * 2).
     *
     * @param callsByRun how many calls each earlier run made; a run cut by the window is left out
     */
    record Baseline(Map<UUID, Integer> callsByRun) {

        static final Baseline NONE = new Baseline(Map.of());

        Baseline {
            callsByRun = Map.copyOf(callsByRun);
        }

        int runs() {
            return callsByRun.size();
        }

        /** The 95th percentile of the runs' calls, by nearest rank; 0 without runs. */
        int percentile95() {
            if (callsByRun.isEmpty()) {
                return 0;
            }
            List<Integer> sorted = callsByRun.values().stream().sorted().toList();
            return sorted.get((int) Math.ceil(0.95 * sorted.size()) - 1);
        }
    }

    /** Whether the call's effect is not {@code READ}: {@code WRITE}, or {@code UNKNOWN}. */
    static boolean writes(Event call) {
        return !"READ".equals(call.text("effect"));
    }
}
