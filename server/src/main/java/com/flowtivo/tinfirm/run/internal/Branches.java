package com.flowtivo.tinfirm.run.internal;

import java.util.Locale;
import java.util.regex.Pattern;

import com.flowtivo.tinfirm.shared.text.Slugs;

/**
 * The branch of a conversation, {@code agent/{key}} (the package 3 contract, §5.7): the key lower-cased, every run of
 * characters other than {@code a-z0-9._-} one hyphen, hyphens and dots trimmed from both ends, the whole at most 100
 * characters, so that two conversations on one subject never share a branch.
 */
final class Branches {

    static final String PREFIX = "agent/";

    static final int MAX_BRANCH_LENGTH = 100;

    private static final Pattern NOT_BRANCH = Pattern.compile("[^a-z0-9._-]+");

    private Branches() {
    }

    /** The branch of the conversation with this key. */
    static String of(String key) {
        String sanitized = NOT_BRANCH.matcher(key.strip().toLowerCase(Locale.ROOT)).replaceAll("-");
        sanitized = sanitized.replace("..", ".");
        int max = MAX_BRANCH_LENGTH - PREFIX.length();
        if (sanitized.length() > max) {
            sanitized = sanitized.substring(0, max);
        }
        sanitized = Slugs.trim(sanitized, "-.");
        return PREFIX + (sanitized.isEmpty() ? "work" : sanitized);
    }
}
