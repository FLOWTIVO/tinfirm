package com.flowtivo.tinfirm.run;

import java.util.Collection;

import com.flowtivo.tinfirm.shared.text.Slugs;

/**
 * The directories of a run's repositories under {@code /workspace}: the prompt names them and the runner's offer makes
 * them, so both take them from here.
 */
public final class WorkspaceDirs {

    private static final int MAX_BASE_LENGTH = 40;

    private static final String EMPTY = "repo";

    private WorkspaceDirs() {
    }

    /**
     * The directory for {@code name} in a run whose other repositories have the directories {@code taken}: the name's
     * slug, cut to 40 characters and trimmed again, {@code repo} when empty, {@code -2}, {@code -3}... when taken.
     */
    public static String unique(String name, Collection<String> taken) {
        String base = base(name);
        if (!taken.contains(base)) {
            return base;
        }
        for (int suffix = 2;; suffix++) {
            String candidate = base + "-" + suffix;
            if (!taken.contains(candidate)) {
                return candidate;
            }
        }
    }

    private static String base(String name) {
        String slug = Slugs.of(name);
        if (slug.length() > MAX_BASE_LENGTH) {
            slug = Slugs.trim(slug.substring(0, MAX_BASE_LENGTH), "-");
        }
        return slug.isEmpty() ? EMPTY : slug;
    }
}
