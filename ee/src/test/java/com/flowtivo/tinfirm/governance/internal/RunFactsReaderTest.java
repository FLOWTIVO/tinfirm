package com.flowtivo.tinfirm.governance.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;

import com.flowtivo.tinfirm.audit.AuditRunEvents;
import com.flowtivo.tinfirm.shared.access.CompanyAccess;
import com.flowtivo.tinfirm.shared.api.model.AuditEvent;

/**
 * ADR-0125, decision 2: the baseline's window of the agent's last 2,000 tool calls leaves a run out only when the
 * window cuts it, never a whole run at the window's edge.
 */
class RunFactsReaderTest {

    private static final UUID COMPANY = UUID.randomUUID();

    private static final UUID AGENT = UUID.randomUUID();

    private static final Instant AT = Instant.parse("2026-12-01T10:00:00Z");

    @Test
    void aWindowThatHoldsEveryCallKeepsEveryRun() {
        // 20 whole runs of 100 calls: exactly the window, and nothing before it.
        assertThat(baseline(calls(20, 100)).runs()).isEqualTo(20);
    }

    @Test
    void aWholeRunAtTheWindowsEdgeIsKeptWhenTheCallPastItIsAnotherRuns() {
        List<AuditRunEvents.Event> calls = calls(20, 100);
        calls.add(call(UUID.randomUUID(), 0));

        RunFacts.Baseline baseline = baseline(calls);

        assertThat(baseline.runs()).isEqualTo(20);
        assertThat(baseline.callsByRun().values()).containsOnly(100);
    }

    @Test
    void theRunTheWindowCutsIsLeftOut() {
        List<AuditRunEvents.Event> calls = calls(20, 100);
        // One more call of the oldest run, past the window: its count of 100 is incomplete.
        calls.add(call(calls.getLast().targetUuid(), 0));

        assertThat(baseline(calls).runs()).isEqualTo(19);
    }

    /** The calls of the runs, newest first, as the chain answers them. */
    private static List<AuditRunEvents.Event> calls(int runs, int each) {
        List<AuditRunEvents.Event> calls = new ArrayList<>();
        long seq = (long) runs * each + 10;
        for (int run = 0; run < runs; run++) {
            UUID id = UUID.randomUUID();
            for (int call = 0; call < each; call++) {
                calls.add(call(id, seq--));
            }
        }
        return calls;
    }

    private static AuditRunEvents.Event call(UUID run, long seq) {
        return new AuditRunEvents.Event(UUID.randomUUID(), seq, AT, "tool.called", AGENT, run.toString(),
                Map.of("systemId", UUID.randomUUID().toString(), "tool", "search", "effect", "READ"));
    }

    private static RunFacts.Baseline baseline(List<AuditRunEvents.Event> agentCalls) {
        UUID run = UUID.randomUUID();
        AuditRunEvents.Event end = new AuditRunEvents.Event(UUID.randomUUID(), 1_000_000, AT, "run.finished", null,
                run.toString(), Map.of("conversationId", UUID.randomUUID().toString(), "agentId", AGENT.toString()));
        AuditRunEvents chain = new AuditRunEvents() {

            @Override
            public long head(UUID companyId) {
                return end.seq();
            }

            @Override
            public List<Event> runEndsAfter(UUID companyId, long afterSeq, long uptoSeq, int limit) {
                return List.of();
            }

            @Override
            public List<Event> runEndsWithin(UUID companyId, Instant from, Instant to, long afterSeq, int limit) {
                return List.of();
            }

            @Override
            public List<Event> ofRun(UUID companyId, UUID runId, long uptoSeq, int limit) {
                return List.of(end);
            }

            @Override
            public List<Event> accessRequestsOfRun(UUID companyId, UUID conversationId, UUID runId, long uptoSeq,
                    int limit) {
                return List.of();
            }

            @Override
            public Optional<Event> conversationStart(UUID companyId, UUID conversationId) {
                return Optional.empty();
            }

            @Override
            public List<Event> agentToolCallsBefore(UUID companyId, UUID agentId, long beforeSeq, Instant since,
                    int limit) {
                return agentCalls.stream().limit(limit).toList();
            }

            @Override
            public List<AuditEvent> shown(UUID companyId, CompanyAccess access, Collection<UUID> eventIds) {
                return List.of();
            }
        };
        ObjectProvider<AuditRunEvents> provider = new ObjectProvider<>() {

            @Override
            public AuditRunEvents getObject() {
                return chain;
            }
        };
        return new RunFactsReader(provider).read(COMPANY, end).orElseThrow().baseline();
    }
}
