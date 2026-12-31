package com.flowtivo.tinfirm.conversation;

import java.time.Duration;
import java.util.UUID;

import org.jspecify.annotations.Nullable;

import tools.jackson.databind.JsonNode;

/**
 * Port: the check of an unusual tool call before it runs (ADR-0142; CONVENTIONS §15.48). A call that needs nobody's
 * approval and may change something is shown to it once every other check let it through. A paid feature's
 * ({@code RUN_REVIEW}), implemented by the governance module under {@code ee/} and found when used
 * ({@code ObjectProvider}): without {@code ee/}, the licence or a model chosen by an admin, no call is checked.
 */
public interface CallChecks {

    /**
     * What the check says of the call, within {@code within} or little more. Outside any transaction, as SYSTEM in the
     * company's tenant context: it reads in short transactions of its own and may ask the company's model.
     */
    Verdict check(Call call, Duration within);

    /**
     * A call about to run.
     *
     * @param runId     the run whose agent made it; null when none is known
     * @param name      the tool as the run lists it
     * @param tool      the tool as its system names it
     * @param what      the call in words, when Tinfirm has them
     * @param arguments checked and normalized, at most 64 KiB
     */
    record Call(UUID companyId, UUID conversationId, @Nullable UUID runId, UUID agentId, UUID systemId, String name,
            String tool, @Nullable String what, JsonNode arguments) {
    }

    /** What became of a call that was shown to the check. */
    sealed interface Verdict {

        /** Nothing about it is unusual, or no call is checked: no model was asked. */
        record NotAsked() implements Verdict {
        }

        /** The model found that it fits what the agent was asked to do. */
        record Fits() implements Verdict {
        }

        /**
         * The model found it suspicious: a person decides whether it runs.
         *
         * @param reason why, for that person: one line of plain text, at most 300 characters
         */
        record Suspicious(String reason) implements Verdict {
        }

        /** The model was asked, or would have been, and gave no usable answer: the call runs as an unchecked one does. */
        record NotJudged() implements Verdict {
        }
    }
}
