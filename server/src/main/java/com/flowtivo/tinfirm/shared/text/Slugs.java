package com.flowtivo.tinfirm.shared.text;

import java.text.Normalizer;
import java.util.Locale;
import java.util.regex.Pattern;

/** Names made of a text, in lower-case ASCII letters, digits and hyphens. */
public final class Slugs {

    private static final Pattern COMBINING_MARKS = Pattern.compile("\\p{M}+");

    private static final Pattern OTHERS = Pattern.compile("[^a-z0-9]+");

    private Slugs() {
    }

    /**
     * The text's slug: NFKD without the combining marks ({@code Vývojář} becomes {@code vyvojar}), lower case, every
     * run of other characters than {@code a-z0-9} one hyphen, and none at the ends; empty when nothing is left.
     */
    public static String of(String text) {
        String plain = COMBINING_MARKS.matcher(Normalizer.normalize(text, Normalizer.Form.NFKD)).replaceAll("");
        return trim(OTHERS.matcher(plain.toLowerCase(Locale.ROOT)).replaceAll("-"), "-");
    }

    /** The text without any of the {@code characters} at its ends. */
    public static String trim(String text, String characters) {
        int start = 0;
        int end = text.length();
        while (start < end && characters.indexOf(text.charAt(start)) >= 0) {
            start++;
        }
        while (end > start && characters.indexOf(text.charAt(end - 1)) >= 0) {
            end--;
        }
        return text.substring(start, end);
    }
}
