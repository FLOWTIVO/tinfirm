package com.flowtivo.tinfirm.governance.internal;

import java.time.Duration;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Predicate;
import java.util.function.Supplier;

import org.jspecify.annotations.Nullable;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.audit.AuditRunEvents;
import com.flowtivo.tinfirm.audit.AuditRunEvents.Event;

/**
 * Reads a run's {@link RunFacts} from the company's audit chain (ADR-0125, decision 1): every event of the run that
 * the chain holds up to a position, those recorded after its end included (a parked call that ran later), and its
 * agent's history as of the run's start. A run that has ended and gets no more events gives the same facts whenever
 * it is asked, so a rule run over a past run sees what the review saw last. In the caller's transaction and tenant
 * context.
 */
@Component
class RunFactsReader {

    /** The most events of one run that are read; a run past it is judged on its first ones. */
    static final int MAX_RUN_EVENTS = 10_000;

    /** The most checks by the company's model that are read of one run (ADR-0142). */
    static final int MAX_CHECKS = 1_000;

    /** The agent's usual volume is read from its last tool calls, at most this many. */
    static final int BASELINE_CALLS = 50_000;

    /** How far back the agent's history is read. */
    static final Duration BASELINE_PERIOD = Duration.ofDays(90);

    private final ObjectProvider<AuditRunEvents> events;

    RunFactsReader(ObjectProvider<AuditRunEvents> events) {
        this.events = events;
    }

    /**
     * The facts of the run from its events up to {@code uptoSeq}; empty for a run that has not ended by then, or
     * whose end names no conversation or agent.
     */
    Optional<RunFacts> read(UUID companyId, UUID runId, long uptoSeq) {
        AuditRunEvents chain = events.getObject();
        // The run's end is read by itself: a run with more events than are read is still judged, on its first ones.
        Event end = chain.runEnd(companyId, runId, uptoSeq).orElse(null);
        if (end == null) {
            return Optional.empty();
        }
        List<Event> ofRun = chain.ofRun(companyId, runId, uptoSeq, MAX_RUN_EVENTS);
        UUID conversationId = end.uuid("conversationId");
        UUID agentId = end.uuid("agentId");
        if (conversationId == null || agentId == null) {
            return Optional.empty();
        }
        // The run's start bounds its history: what the agent did before this run, whenever the rule is evaluated.
        Event start = ofRun.stream().filter(event -> "run.started".equals(event.action())).findFirst()
            .orElse(ofRun.isEmpty() ? end : ofRun.getFirst());
        Optional<Event> conversation = chain.conversationStart(companyId, conversationId);
        Supplier<Long> since = memoized(
                () -> chain.firstSeqSince(companyId, start.occurredAt().minus(BASELINE_PERIOD)));
        Supplier<RunFacts.Baseline> baseline = memoized(
                () -> baseline(chain.agentRunCalls(companyId, agentId, since.get(), start.seq(), BASELINE_CALLS),
                        runId));
        Map<UUID, Boolean> wrote = new HashMap<>();
        Predicate<UUID> wroteBefore = system -> wrote.computeIfAbsent(system,
                id -> chain.agentWroteOn(companyId, agentId, id, since.get(), start.seq()));
        return Optional.of(new RunFacts(companyId, runId, conversationId, agentId,
                conversation.map(event -> event.uuid("triggerId")).orElse(null),
                conversation.map(event -> event.uuid("subjectSystemId")).orElse(null), end.occurredAt(),
                ofRun.stream().filter(event -> "tool.called".equals(event.action())).toList(),
                ofRun.stream().filter(event -> "tool.denied".equals(event.action())).toList(),
                // A request is raised by a running turn: between the run's start and its end.
                chain.accessRequestsOfRun(companyId, runId, start.seq(), end.seq(), MAX_RUN_EVENTS),
                chain.checksOfRun(companyId, runId, MAX_CHECKS).stream().map(RunFacts.Check::of).toList(), baseline,
                wroteBefore));
    }

    /** The runs' volumes, without the run itself and without a run that the window cuts. */
    static RunFacts.Baseline baseline(List<AuditRunEvents.RunCalls> runs, UUID runId) {
        Map<UUID, Integer> byRun = new LinkedHashMap<>();
        for (AuditRunEvents.RunCalls run : runs) {
            // The window's oldest call and the call just past it are both the run's: its count is incomplete.
            boolean cut = run.oldest() && run.beyond();
            if (run.calls() > 0 && !cut && !run.runId().equals(runId)) {
                byRun.put(run.runId(), run.calls());
            }
        }
        return new RunFacts.Baseline(byRun);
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
