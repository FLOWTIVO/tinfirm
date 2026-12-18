package com.flowtivo.tinfirm.system.internal.feed;

import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.jspecify.annotations.Nullable;

/**
 * A feed's texts as plain text (ADR-0129): HTML's tags taken out and its entities read, so that an agent reads an
 * item's words and not its markup. Not an HTML parser: a block's end becomes a line break, a list item a line that
 * begins with {@code - }, a script or a style goes with its content, every other tag goes, and the named entities a
 * feed uses most, with every numeric one, are read; runs of spaces become one, and of empty lines one. Control
 * characters but the line break and the tab go, {@code U+0000} included, which {@code jsonb} refuses.
 */
public final class FeedText {

    private static final Pattern HIDDEN = Pattern.compile("(?is)<(script|style)\\b[^>]*>.*?</\\1\\s*>");

    private static final Pattern COMMENT = Pattern.compile("(?s)<!--.*?-->");

    private static final Pattern BREAK = Pattern.compile(
            "(?i)<br\\s*/?>|</(p|div|h[1-6]|blockquote|pre|tr|table|ul|ol|section|article)\\s*>");

    private static final Pattern ITEM = Pattern.compile("(?i)<li\\b[^>]*>");

    private static final Pattern TAG = Pattern.compile("(?s)<[a-zA-Z/!?][^>]*>");

    private static final Pattern ENTITY = Pattern.compile("&(#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z][a-zA-Z0-9]{1,31});");

    private static final Map<String, String> NAMED = Map.ofEntries(Map.entry("amp", "&"), Map.entry("lt", "<"),
            Map.entry("gt", ">"), Map.entry("quot", "\""), Map.entry("apos", "'"), Map.entry("nbsp", " "),
            Map.entry("ndash", "–"), Map.entry("mdash", "—"), Map.entry("hellip", "…"), Map.entry("lsquo", "‘"),
            Map.entry("rsquo", "’"), Map.entry("ldquo", "“"), Map.entry("rdquo", "”"), Map.entry("laquo", "«"),
            Map.entry("raquo", "»"), Map.entry("copy", "©"), Map.entry("reg", "®"), Map.entry("trade", "™"),
            Map.entry("bull", "•"), Map.entry("middot", "·"), Map.entry("times", "×"), Map.entry("euro", "€"));

    private FeedText() {
    }

    /** HTML as plain text; null for nothing, or nothing left. */
    public static @Nullable String fromHtml(@Nullable String html) {
        if (html == null) {
            return null;
        }
        String text = HIDDEN.matcher(html).replaceAll(" ");
        text = COMMENT.matcher(text).replaceAll(" ");
        text = BREAK.matcher(text).replaceAll("\n");
        text = ITEM.matcher(text).replaceAll("\n- ");
        text = TAG.matcher(text).replaceAll("");
        return plain(entities(text));
    }

    /** Text as it is, but its spaces, empty lines and control characters as {@link #fromHtml} leaves them. */
    public static @Nullable String plain(@Nullable String text) {
        if (text == null) {
            return null;
        }
        StringBuilder clean = new StringBuilder(text.length());
        text.codePoints().forEach(code -> {
            if (code == '\r') {
                return;
            }
            if (code == '\n' || code == '\t' || !Character.isISOControl(code)) {
                clean.appendCodePoint(code == '\t' || code == 0xA0 ? ' ' : code);
            }
        });
        StringBuilder lines = new StringBuilder(clean.length());
        int empty = 0;
        for (String line : clean.toString().split("\n", -1)) {
            String stripped = line.strip().replaceAll(" {2,}", " ");
            if (stripped.isEmpty()) {
                empty++;
                continue;
            }
            if (!lines.isEmpty()) {
                lines.append(empty > 0 ? "\n\n" : "\n");
            }
            lines.append(stripped);
            empty = 0;
        }
        return lines.isEmpty() ? null : lines.toString();
    }

    /** One line: a title's, an author's, a category's. */
    public static @Nullable String line(@Nullable String text) {
        String plain = plain(text);
        return plain == null ? null : plain.replace('\n', ' ').replaceAll(" {2,}", " ");
    }

    /** The entities read: the named ones {@link #NAMED} knows, and every numeric one but {@code U+0000}. */
    static String entities(String text) {
        if (text.indexOf('&') < 0) {
            return text;
        }
        Matcher matcher = ENTITY.matcher(text);
        StringBuilder out = new StringBuilder(text.length());
        while (matcher.find()) {
            String name = matcher.group(1);
            String replaced;
            if (name.charAt(0) == '#') {
                int code;
                try {
                    code = name.length() > 1 && (name.charAt(1) == 'x' || name.charAt(1) == 'X')
                            ? Integer.parseInt(name.substring(2), 16) : Integer.parseInt(name.substring(1));
                }
                catch (NumberFormatException ex) {
                    code = -1;
                }
                replaced = code > 0 && Character.isValidCodePoint(code) && (code < 0xD800 || code > 0xDFFF)
                        ? new String(Character.toChars(code)) : "";
            }
            else {
                String known = NAMED.get(name.toLowerCase(Locale.ROOT));
                replaced = known != null ? known : matcher.group();
            }
            matcher.appendReplacement(out, Matcher.quoteReplacement(replaced));
        }
        matcher.appendTail(out);
        return out.toString();
    }

    /** The text cut to at most {@code limit} UTF-16 units, never inside a surrogate pair. */
    public static String cut(String text, int limit) {
        if (text.length() <= limit) {
            return text;
        }
        int end = Character.isHighSurrogate(text.charAt(limit - 1)) ? limit - 1 : limit;
        return text.substring(0, end);
    }
}
