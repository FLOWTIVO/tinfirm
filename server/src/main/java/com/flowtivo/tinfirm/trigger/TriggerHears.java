package com.flowtivo.tinfirm.trigger;

import java.util.List;
import java.util.UUID;

/**
 * The other triggers that a trigger hears (ADR-0140): a comment or a push of their agents raises an event for it, which
 * Tinfirm's own writes otherwise never do.
 *
 * @param triggerIds at most {@link #MAX}; none: it hears people only
 * @param maxRounds  how often one of them starts it on a subject, 1 to {@link #MAX_ROUNDS}, before a person is asked
 *                   whether it goes on
 */
public record TriggerHears(List<UUID> triggerIds, int maxRounds) {

    public static final int MAX = 5;

    public static final int MAX_ROUNDS = 10;

    public static final int DEFAULT_ROUNDS = 3;

    public static final TriggerHears NONE = new TriggerHears(List.of(), DEFAULT_ROUNDS);

    public TriggerHears {
        triggerIds = List.copyOf(triggerIds);
    }

    public boolean any() {
        return !triggerIds.isEmpty();
    }
}
