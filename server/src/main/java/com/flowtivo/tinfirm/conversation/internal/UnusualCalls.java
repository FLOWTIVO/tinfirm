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
 * A call that nobody approves and that may change something, shown to {@link CallChecks} before it runs (ADR-0142),
 * outside any transaction. A check that fails is a call not judged: it never keeps a call from running.
 */
@Component
class UnusualCalls {

    private static final Logger log = LoggerFactory.getLogger(UnusualCalls.class);

    /** How long a call waits for its check at most; a shorter tool timeout leaves less ({@link #within}). */
    static final Duration WAIT = Duration.ofSeconds(15);

    static final CallChecks.Verdict NOT_ASKED = new CallChecks.Verdict.NotAsked();

    private final ObjectProvider<CallChecks> checks;

    UnusualCalls(ObjectProvider<CallChecks> checks) {
        this.checks = checks;
    }

    /** Whether any call can be checked: without the port's implementation none is. */
    boolean any() {
        return checks.getIfAvailable() != null;
    }

    /** What the check says of the call; {@link #NOT_ASKED} for one that only reads. */
    CallChecks.Verdict check(ToolRunner.Prepared call, @Nullable String what, Duration within) {
        CallChecks port = checks.getIfAvailable();
        if (port == null || call.effect() == ToolEffect.READ) {
            return NOT_ASKED;
        }
        try {
            return port.check(new CallChecks.Call(call.companyId(), call.conversationId(), call.runId(),
                    call.agentId(), call.systemId(), call.name(), call.tool(), what, call.arguments()), within);
        }
        catch (RuntimeException ex) {
            log.warn("A call of {} of conversation {} could not be checked, and runs unchecked", call.name(),
                    call.conversationId(), ex);
            return new CallChecks.Verdict.NotJudged();
        }
    }

    /** How long a call with this much time left waits: {@link #WAIT}, or a third of what is left when that is less. */
    static Duration within(Duration left) {
        Duration third = left.dividedBy(3);
        return third.compareTo(WAIT) < 0 ? third : WAIT;
    }
}
