package com.flowtivo.tinfirm.assistant;

import java.util.List;
import java.util.UUID;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.shared.api.model.Draft;
import com.flowtivo.tinfirm.shared.api.model.DraftKind;

import tools.jackson.databind.node.ObjectNode;

/**
 * Changes that a person's AI client proposes through the MCP endpoint (ADR-0132): drafts of the kinds the Setup
 * assistant's are (ADR-0127, ADR-0130), checked the same way. Every call is the caller's own: they see what they
 * propose, and only they read, apply or discard it, in the app, through the usual operation with their role's limits.
 * Nothing here changes an agent, a trigger, a system or an account.
 */
public interface ClientDrafts {

    /**
     * A change to propose.
     *
     * @param kind      what it makes or changes
     * @param targetId  the agent or trigger a change changes; null for a draft that creates
     * @param note      the client's words on why, for the person; at most 2000 characters
     * @param body      the operation's request body, as the REST API reads it; a trigger's without
     *                  {@code payerPrincipalId} is paid by the caller, and one without {@code accounts} has none yet
     * @param dependsOn earlier drafts of the caller's AI clients to apply first; the agent a trigger's {@code agentId}
     *                  names as {@code draft:<id>} is one without being listed
     */
    record Change(DraftKind kind, @Nullable UUID targetId, @Nullable String note, ObjectNode body,
            List<UUID> dependsOn) {

        public Change {
            dependsOn = List.copyOf(dependsOn);
        }
    }

    /** What a proposal answered: the draft, and whether it was made now (false: the same change waited already). */
    record Proposed(Draft draft, boolean made) {
    }

    /**
     * Proposes the change to the caller, as from the client of that name, with a title of Tinfirm's own: the name of
     * what it makes or changes. {@code 400 VALIDATION_FAILED} with what to correct, {@code 409 TOO_MANY_DRAFTS} while
     * 100 drafts of the caller's AI clients wait, {@code 403} for a Viewer.
     */
    Proposed propose(UUID companyId, String clientName, Change change);

    /** The drafts the caller's AI clients proposed, oldest first: every one that waits, and the newest decided. */
    List<Draft> list(UUID companyId);

    /**
     * Withdraws a waiting draft that one of the caller's AI clients proposed; one discarded already answers as it is.
     * {@code 404} for any other draft, the Setup assistant's included, {@code 409 DRAFT_NOT_OPEN} for an applied one.
     */
    Draft withdraw(UUID companyId, UUID draftId);
}
