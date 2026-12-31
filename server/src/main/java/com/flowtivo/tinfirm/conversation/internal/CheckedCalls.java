package com.flowtivo.tinfirm.conversation.internal;

import java.time.Duration;
import java.util.function.Supplier;

import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.conversation.CallChecks;
import com.flowtivo.tinfirm.system.ToolEffect;
import com.flowtivo.tinfirm.system.ToolOutcome;

/**
 * A call that nobody approves, shown to {@link CallChecks} before it runs (ADR-0142), outside any transaction. Checks
 * that fail keep no call from running.
 */
@Component
class CheckedCalls {

    private static final Logger log = LoggerFactory.getLogger(CheckedCalls.class);

    /** How long a call waits for its checks at most; a shorter tool timeout leaves less ({@link #within}). */
    static final Duration WAIT = Duration.ofSeconds(15);

    /**
     * What the checks said of a call.
     *
     * @param hold       why a person decides whether the call runs; null when it runs
     * @param afterwards what is to be done once it ran ({@link #running})
     */
    record Shown(@Nullable String hold, Runnable afterwards) {
    }

    /** A call that no check holds, nor looks at afterwards. */
    static final Shown RUNS = new Shown(null, () -> {
    });

    private final ObjectProvider<CallChecks> checks;

    CheckedCalls(ObjectProvider<CallChecks> checks) {
        this.checks = checks;
    }

    /** Whether any call can be checked: without the port's implementation none is. */
    boolean any() {
        return checks.getIfAvailable() != null;
    }

    /** Shows the checks a call that is about to run. */
    Shown show(ToolRunner.Prepared call, @Nullable String what, Duration within) {
        CallChecks port = checks.getIfAvailable();
        if (port == null) {
            return RUNS;
        }
        try {
            CallChecks.Verdict verdict = port.check(new CallChecks.Call(call.companyId(), call.conversationId(),
                    call.runId(), call.agentId(), call.systemId(), call.name(), call.tool(),
                    call.effect() != ToolEffect.READ, what, call.arguments()), within);
            return switch (verdict) {
                case CallChecks.Verdict.Held held -> new Shown(held.reason(), RUNS.afterwards());
                case CallChecks.Verdict.Runs runs -> new Shown(null, runs.afterwards());
            };
        }
        catch (RuntimeException ex) {
            log.warn("A call of {} of conversation {} could not be checked, and runs unchecked", call.name(),
                    call.conversationId(), ex);
            return RUNS;
        }
    }

    /**
     * Runs a call, and then what the checks have to do about one that ran: also when nobody knows, since its system may
     * have done it.
     */
    static ToolRunner.Ran running(Supplier<ToolRunner.Ran> call, Runnable afterwards) {
        boolean ran = true;
        try {
            ToolRunner.Ran outcome = call.get();
            ran = ran(outcome);
            return outcome;
        }
        finally {
            if (ran) {
                try {
                    afterwards.run();
                }
                catch (RuntimeException ex) {
                    log.warn("A call that ran could not be checked", ex);
                }
            }
        }
    }

    private static boolean ran(ToolRunner.Ran outcome) {
        return outcome instanceof ToolRunner.Ran.Called called && switch (called.outcome()) {
            case ToolOutcome.Done done -> true;
            // Its credential was refused: it is parked, and shown to the checks again before it runs.
            case ToolOutcome.Reconnect reconnect -> false;
            case ToolOutcome.Refused refused -> refused.code() == ToolOutcome.Code.TOOL_FAILED
                    || refused.code() == ToolOutcome.Code.RESULT_TOO_LARGE;
        };
    }

    /** How long a call with this much time left waits: {@link #WAIT}, or a third of what is left when that is less. */
    static Duration within(Duration left) {
        Duration third = left.dividedBy(3);
        return third.compareTo(WAIT) < 0 ? third : WAIT;
    }
}
