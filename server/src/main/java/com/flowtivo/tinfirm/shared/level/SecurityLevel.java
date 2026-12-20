package com.flowtivo.tinfirm.shared.level;

import java.util.Collection;

import org.jspecify.annotations.Nullable;

/**
 * A system's security level (ADR-0131): which models may read what the system answers. A conversation keeps the
 * highest level of what its turns have read ({@link #max}), and its model's {@link ModelHosting} must satisfy it.
 * Ordered from the least to the most strict.
 */
public enum SecurityLevel {

    /** Any model. */
    STANDARD,
    /** A model in a cloud account the company controls, or a self-hosted one. */
    CONFIDENTIAL,
    /** A self-hosted model only. */
    RESTRICTED;

    /** The stricter of the two. */
    public SecurityLevel max(SecurityLevel other) {
        return compareTo(other) >= 0 ? this : other;
    }

    /** Whether this level is stricter than {@code other}. */
    public boolean above(SecurityLevel other) {
        return compareTo(other) > 0;
    }

    /** Whether content of {@code level} may be shown where this level is kept: it is not stricter. */
    public boolean covers(SecurityLevel level) {
        return compareTo(level) >= 0;
    }

    /** The names of this level and of every less strict one, for a query's {@code security_level = ANY (?)}. */
    public String[] atOrBelow() {
        return java.util.Arrays.stream(values()).filter(this::covers).map(SecurityLevel::name).toArray(String[]::new);
    }

    /** The names of every less strict level, for raising a stored level: {@code security_level = ANY (?)}. */
    public String[] below() {
        return java.util.Arrays.stream(values()).filter(this::above).map(SecurityLevel::name).toArray(String[]::new);
    }

    /** The strictest of the levels; {@link #STANDARD} for none. */
    public static SecurityLevel max(Collection<SecurityLevel> levels) {
        SecurityLevel strictest = STANDARD;
        for (SecurityLevel level : levels) {
            strictest = strictest.max(level);
        }
        return strictest;
    }

    /** The level stored as {@code text}; {@link #STANDARD} for null. */
    public static SecurityLevel of(@Nullable String text) {
        return text == null ? STANDARD : valueOf(text);
    }

    /** The level's name in the web app's and the docs' words: Standard, Confidential, Restricted. */
    public String label() {
        return switch (this) {
            case STANDARD -> "Standard";
            case CONFIDENTIAL -> "Confidential";
            case RESTRICTED -> "Restricted";
        };
    }

    /** The level in the API's words. */
    public com.flowtivo.tinfirm.shared.api.model.SecurityLevel api() {
        return com.flowtivo.tinfirm.shared.api.model.SecurityLevel.fromValue(name());
    }

    /** The level an API request names; {@link #STANDARD} for null. */
    public static SecurityLevel of(com.flowtivo.tinfirm.shared.api.model.@Nullable SecurityLevel level) {
        return level == null ? STANDARD : valueOf(level.getValue());
    }

    /** The weakest hosting that satisfies this level. */
    public ModelHosting requiredHosting() {
        return switch (this) {
            case STANDARD -> ModelHosting.CLOUD;
            case CONFIDENTIAL -> ModelHosting.PRIVATE_CLOUD;
            case RESTRICTED -> ModelHosting.SELF_HOSTED;
        };
    }
}
