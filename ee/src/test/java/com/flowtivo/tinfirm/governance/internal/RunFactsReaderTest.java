package com.flowtivo.tinfirm.governance.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.audit.AuditRunEvents.RunCalls;

/**
 * ADR-0125, decision 2: the window of the agent's last tool calls leaves a run out of its usual volume only when the
 * window cuts it, never a whole run at the window's edge; and never counts the run under review.
 */
class RunFactsReaderTest {

    private static final UUID RUN = UUID.randomUUID();

    @Test
    void aWindowThatHoldsEveryCallKeepsEveryRun() {
        assertThat(RunFactsReader.baseline(runs(20, 100), RUN).runs()).isEqualTo(20);
    }

    @Test
    void aWholeRunAtTheWindowsEdgeIsKeptWhenTheCallPastItIsAnotherRuns() {
        List<RunCalls> runs = runs(19, 100);
        // The window's oldest call is this run's; the call just past the window is another run's, which the window
        // holds nothing of.
        runs.add(new RunCalls(UUID.randomUUID(), 100, true, false));
        runs.add(new RunCalls(UUID.randomUUID(), 0, false, true));

        RunFacts.Baseline baseline = RunFactsReader.baseline(runs, RUN);

        assertThat(baseline.runs()).isEqualTo(20);
        assertThat(baseline.callsByRun().values()).containsOnly(100);
    }

    @Test
    void theRunTheWindowCutsIsLeftOut() {
        List<RunCalls> runs = runs(19, 100);
        runs.add(new RunCalls(UUID.randomUUID(), 100, true, true));

        assertThat(RunFactsReader.baseline(runs, RUN).runs()).isEqualTo(19);
    }

    @Test
    void theRunUnderReviewIsNoPartOfItsOwnUsual() {
        List<RunCalls> runs = runs(20, 3);
        runs.add(new RunCalls(RUN, 500, false, false));

        assertThat(RunFactsReader.baseline(runs, RUN).callsByRun()).hasSize(20).doesNotContainKey(RUN);
    }

    private static List<RunCalls> runs(int runs, int each) {
        List<RunCalls> counted = new ArrayList<>();
        for (int run = 0; run < runs; run++) {
            counted.add(new RunCalls(UUID.randomUUID(), each, false, false));
        }
        return counted;
    }
}
