package com.flowtivo.tinfirm.shared.id;

import java.util.UUID;

import org.jspecify.annotations.Nullable;

import com.github.f4b6a3.uuid.UuidCreator;

/** Identifiers are UUIDv7 (time-ordered), generated in the application. */
public final class Ids {

    private Ids() {
    }

    public static UUID newId() {
        return UuidCreator.getTimeOrderedEpoch();
    }

    /** The id a text names in any form {@link UUID#fromString} takes; null for null and for a text that names none. */
    public static @Nullable UUID parse(@Nullable String text) {
        if (text == null) {
            return null;
        }
        try {
            return UUID.fromString(text);
        }
        catch (IllegalArgumentException ex) {
            return null;
        }
    }

    /**
     * The id a text names in its canonical 36-character form (any case), or null: {@link UUID#fromString} also takes
     * other forms such as {@code 1-2-3-4-5}, which would name the same thing under another spelling.
     */
    public static @Nullable UUID canonical(@Nullable String text) {
        UUID id = parse(text);
        return id != null && id.toString().equalsIgnoreCase(text) ? id : null;
    }
}
