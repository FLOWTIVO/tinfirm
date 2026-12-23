package com.flowtivo.tinfirm.shared.text;

import org.jspecify.annotations.Nullable;

/** What the modules do to a text before they keep or show it. */
public final class Texts {

    private Texts() {
    }

    /** The text as it is; null for null and for nothing but whitespace. */
    public static @Nullable String blankToNull(@Nullable String text) {
        return text == null || text.isBlank() ? null : text;
    }

    /** The text without the whitespace around it; null for null and for nothing but whitespace. */
    public static @Nullable String stripToNull(@Nullable String text) {
        return text == null || text.isBlank() ? null : text.strip();
    }

    /** At most {@code max} UTF-16 units of the text, never ending inside a surrogate pair; null only for null. */
    public static @Nullable String cut(@Nullable String text, int max) {
        if (text == null || text.length() <= max) {
            return text;
        }
        return text.substring(0, Character.isHighSurrogate(text.charAt(max - 1)) ? max - 1 : max);
    }

    /**
     * At most {@code max} characters (code points) of the text, as PostgreSQL counts a {@code varchar}'s; null only for
     * null.
     */
    public static @Nullable String cutCharacters(@Nullable String text, int max) {
        if (text == null || text.codePointCount(0, text.length()) <= max) {
            return text;
        }
        return text.substring(0, text.offsetByCodePoints(0, max));
    }

    /** At most {@code max} UTF-16 units of the text, the last one an ellipsis when it is cut; null only for null. */
    public static @Nullable String ellipsis(@Nullable String text, int max) {
        return text == null || text.length() <= max ? text : cut(text, max - 1) + "…";
    }

    /** The text as a Markdown quote, line by line; a blank line as {@code >}. */
    public static String quote(String text) {
        StringBuilder quoted = new StringBuilder();
        for (String line : text.split("\n", -1)) {
            if (!quoted.isEmpty()) {
                quoted.append('\n');
            }
            quoted.append(line.isBlank() ? ">" : "> " + line);
        }
        return quoted.toString();
    }
}
