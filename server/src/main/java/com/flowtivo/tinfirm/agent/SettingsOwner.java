package com.flowtivo.tinfirm.agent;

import java.util.UUID;

/**
 * Whose settings of an agent (the package 3 contract, §3.7): a person's, or, from package 4, a trigger's, which
 * records the version its author accepted (contract §11). {@code agent_settings.trigger_id} is the other owner (V011),
 * and {@link Settings#effective} answers {@link Trigger} from the trigger's row ({@link TriggerSettings}).
 */
public sealed interface SettingsOwner {

    /** A member, by their principal. */
    record Person(UUID principalId) implements SettingsOwner {
    }

    /** A trigger (package 4). */
    record Trigger(UUID triggerId) implements SettingsOwner {
    }

    /**
     * A member who tests the agent (ADR-0138): the turns use the candidate ({@link AgentCandidates}) in place of the
     * version the member accepted, with the runtime, model and payment the member's settings choose, and nothing else
     * of those settings.
     */
    record Candidate(UUID principalId, UUID candidateId) implements SettingsOwner {
    }
}
