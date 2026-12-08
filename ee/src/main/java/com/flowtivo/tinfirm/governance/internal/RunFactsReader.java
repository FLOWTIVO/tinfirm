package com.flowtivo.tinfirm.governance.internal;

import java.time.Duration;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;

import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.audit.AuditRunEvents;
import com.flowtivo.tinfirm.audit.AuditRunEvents.Event;

/**
 * Reads a run's {@link RunFacts} from the company's audit chain (ADR-0125, decision 1), as of one of its
 * {@code run.finished} events: the same facts whenever it is asked, so a rule run over a past run sees what it would
 * have seen when the run ended. In the caller's transaction and tenant context.
 */
@Component
class RunFactsReader {

    /** The most events of one run that are read; a run past it is judged on its first ones. */
    static final int MAX_RUN_EVENTS = 10_000;

    /** The agent's usual is read from its last tool calls, at most this many. */
    static final int BASELINE_CALLS = 2_000;

    /** How far back the agent's usual is read. */
    static final Duration BASELINE_PERIOD = Duration.ofDays(90);

    private final ObjectProvider<AuditRunEvents> events;

    RunFactsReader(ObjectProvider<AuditRunEvents> events) {
        this.events = events;
    }

    /** The facts of the run the event ended; empty for an event that names no run, conversation or agent. */
    Optional<RunFacts> read(UUID companyId, Event end) {
        AuditRunEvents chain = events.getObject();
        UUID runId = end.targetUuid();
        UUID conversationId = end.uuid("conversationId");
        UUID agentId = end.uuid("agentId");
        if (runId == null || conversationId == null || agentId == null) {
            return Optional.empty();
        }
        List<Event> ofRun = chain.ofRun(companyId, runId, end.seq(), MAX_RUN_EVENTS);
        // The run's start bounds its baseline: what the agent did before this run, whenever the rule is evaluated.
        Event start = ofRun.stream().filter(event -> "run.started".equals(event.action())).findFirst().orElse(end);
        Optional<Event> conversation = chain.conversationStart(companyId, conversationId);
        Supplier<RunFacts.Baseline> baseline = memoized(() -> baseline(chain, companyId, agentId, runId, start));
        return Optional.of(new RunFacts(companyId, runId, conversationId, agentId,
                conversation.map(event -> event.uuid("triggerId")).orElse(null),
                conversation.map(event -> event.uuid("subjectSystemId")).orElse(null), end.occurredAt(),
                ofRun.stream().filter(event -> "tool.called".equals(event.action())).toList(),
                ofRun.stream().filter(event -> "tool.denied".equals(event.action())).toList(),
                chain.accessRequestsOfRun(companyId, conversationId, runId, end.seq(), MAX_RUN_EVENTS), baseline));
    }

    private static RunFacts.Baseline baseline(AuditRunEvents chain, UUID companyId, UUID agentId, UUID runId,
            Event start) {
        // One more than the window, to know whether the window cuts a run.
        List<Event> read = chain.agentToolCallsBefore(companyId, agentId, start.seq(),
                start.occurredAt().minus(BASELINE_PERIOD), BASELINE_CALLS + 1);
        List<Event> calls = read.size() > BASELINE_CALLS ? read.subList(0, BASELINE_CALLS) : read;
        Map<UUID, Integer> byRun = new LinkedHashMap<>();
        Set<UUID> writeSystems = new HashSet<>();
        for (Event call : calls) {
            UUID run = call.targetUuid();
            if (run != null && !run.equals(runId)) {
                byRun.merge(run, 1, Integer::sum);
            }
            UUID system = call.uuid("systemId");
            if (system != null && RunFacts.writes(call)) {
                writeSystems.add(system);
            }
        }
        if (read.size() > BASELINE_CALLS) {
            // The call just past the window is of the window's oldest run: the window cuts that run, whose count
            // is incomplete. When it is another run's, the oldest run is whole.
            UUID oldest = calls.getLast().targetUuid();
            if (oldest != null && oldest.equals(read.getLast().targetUuid())) {
                byRun.remove(oldest);
            }
        }
        return new RunFacts.Baseline(byRun, writeSystems);
    }

    private static <T> Supplier<T> memoized(Supplier<T> source) {
        return new Supplier<>() {

            private @Nullable T value;

            @Override
            public T get() {
                if (value == null) {
                    value = source.get();
                }
                return value;
            }
        };
    }
}
