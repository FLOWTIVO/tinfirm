package com.flowtivo.tinfirm.conversation.internal;

import java.time.Duration;

import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.conversation.CallChecks;
import com.flowtivo.tinfirm.system.ToolEffect;

/**
 * A call that nobody approves, shown to {@link CallChecks} before it runs (ADR-0142), outside any transaction. Checks
 * that fail keep no call from running.
 */
@Component
class CheckedCalls {

    private static final Logger log = LoggerFactory.getLogger(CheckedCalls.class);

    /** How long a call waits for its checks at most; a shorter tool timeout leaves less ({@link #within}). */
    static final Duration WAIT = Duration.ofSeconds(15);

    private final ObjectProvider<CallChecks> checks;

    CheckedCalls(ObjectProvider<CallChecks> checks) {
        this.checks = checks;
    }

    /** Whether any call can be checked: without the port's implementation none is. */
    boolean any() {
        return checks.getIfAvailable() != null;
    }

    /** Why a person decides whether the call runs; null when it runs. */
    @Nullable String held(ToolRunner.Prepared call, @Nullable String what, Duration within) {
        CallChecks port = checks.getIfAvailable();
        if (port == null) {
            return null;
        }
        try {
            CallChecks.Verdict verdict = port.check(new CallChecks.Call(call.companyId(), call.conversationId(),
                    call.runId(), call.agentId(), call.systemId(), call.name(), call.tool(),
                    call.effect() != ToolEffect.READ, what, call.arguments()), within);
            return verdict instanceof CallChecks.Verdict.Held held ? held.reason() : null;
        }
        catch (RuntimeException ex) {
            log.warn("A call of {} of conversation {} could not be checked, and runs unchecked", call.name(),
                    call.conversationId(), ex);
            return null;
        }
    }

    /** How long a call with this much time left waits: {@link #WAIT}, or a third of what is left when that is less. */
    static Duration within(Duration left) {
        Duration third = left.dividedBy(3);
        return third.compareTo(WAIT) < 0 ? third : WAIT;
    }
}
