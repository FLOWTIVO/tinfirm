package com.flowtivo.tinfirm.shared.level;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * The strictest security level of some systems, and the systems of that level (ADR-0131): what a refusal names.
 *
 * @param systemIds the systems of {@code level}, in the order they were met; empty for {@code STANDARD}
 */
public record Strictest(SecurityLevel level, List<UUID> systemIds) {

    /** Nothing above {@code STANDARD}. */
    public static final Strictest NONE = new Strictest(SecurityLevel.STANDARD, List.of());

    public Strictest {
        systemIds = level == SecurityLevel.STANDARD ? List.of() : List.copyOf(systemIds);
    }

    /** A level that no system sets: the conversation's own so far. */
    public static Strictest of(SecurityLevel level) {
        return new Strictest(level, List.of());
    }

    /** The stricter of the two, with the systems of both when they are of the same level. */
    public Strictest with(Strictest other) {
        if (other.level.above(level)) {
            return other;
        }
        if (level.above(other.level) || other.systemIds.isEmpty()) {
            return this;
        }
        List<UUID> both = new ArrayList<>(systemIds);
        other.systemIds.stream().filter(id -> !both.contains(id)).forEach(both::add);
        return new Strictest(level, both);
    }

    /** The stricter of this and a system's level. */
    public Strictest with(UUID systemId, SecurityLevel systemLevel) {
        return with(new Strictest(systemLevel, List.of(systemId)));
    }
}
