package com.flowtivo.tinfirm.conversation;

import java.time.Duration;
import java.util.UUID;

import org.jspecify.annotations.Nullable;

import tools.jackson.databind.JsonNode;

/**
 * Port: the checks of a tool call that nobody approves (ADR-0142; CONVENTIONS §15.48). A call is shown to them once
 * everything else let it through, before it runs. A paid feature's ({@code RUN_REVIEW}), implemented by the governance
 * module under {@code ee/} and found when used ({@code ObjectProvider}): without {@code ee/}, the licence or checks
 * that an admin turned on, no call is checked.
 */
public interface CallChecks {

    /**
     * What the checks say of the call, within {@code within} or little more; at once when they are to hold nothing up,
     * and then they go on by themselves. Outside any transaction, as SYSTEM in the company's tenant context: they read
     * in short transactions of their own and may ask the company's models.
     */
    Verdict check(Call call, Duration within);

    /**
     * A call about to run.
     *
     * @param runId     the run whose agent made it; null when none is known
     * @param name      the tool as the run lists it
     * @param tool      the tool as its system names it
     * @param changes   whether it may change something: its tool is no confirmed read
     * @param what      the call in words, when Tinfirm has them
     * @param arguments checked and normalized, at most 64 KiB
     */
    record Call(UUID companyId, UUID conversationId, @Nullable UUID runId, UUID agentId, UUID systemId, String name,
            String tool, boolean changes, @Nullable String what, JsonNode arguments) {
    }

    /** What becomes of a call that was shown to the checks. */
    sealed interface Verdict {

        /** The call runs: nothing flagged it, a model found that it fits, or nothing holds a call up. */
        record Runs() implements Verdict {
        }

        /**
         * A person decides whether it runs.
         *
         * @param reason why, for that person: one line of plain text in whole sentences, at most 500 characters
         */
        record Held(String reason) implements Verdict {
        }
    }
}
