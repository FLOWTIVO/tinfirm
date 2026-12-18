package com.flowtivo.tinfirm.system.internal.feed;

import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeFormatterBuilder;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoField;
import java.util.Locale;
import java.util.Map;

import org.jspecify.annotations.Nullable;

/**
 * A feed's dates, read leniently, since feeds write them as they like: RSS's RFC 822 ({@code Tue, 3 Jun 2008
 * 11:05:30 GMT}, with or without the day's name and the seconds, a zone as an offset or as one of RFC 822's names),
 * and Atom's, JSON Feed's and Dublin Core's RFC 3339 (ISO 8601 with an offset or {@code Z}, or a date alone, read as
 * midnight UTC). Anything else is null: a date only orders the items and is shown, it decides nothing.
 */
public final class FeedDates {

    /** RFC 822's zone names, and the ones feeds write beside them. */
    private static final Map<String, String> ZONES = Map.ofEntries(Map.entry("UT", "+0000"),
            Map.entry("UTC", "+0000"), Map.entry("GMT", "+0000"), Map.entry("Z", "+0000"), Map.entry("EST", "-0500"),
            Map.entry("EDT", "-0400"), Map.entry("CST", "-0600"), Map.entry("CDT", "-0500"), Map.entry("MST", "-0700"),
            Map.entry("MDT", "-0600"), Map.entry("PST", "-0800"), Map.entry("PDT", "-0700"));

    /** {@code 3 Jun 2008 11:05[:30] +0000}, the day's name taken off before. */
    private static final DateTimeFormatter RFC_822 = new DateTimeFormatterBuilder().parseCaseInsensitive()
        .appendValue(ChronoField.DAY_OF_MONTH, 1, 2, java.time.format.SignStyle.NOT_NEGATIVE)
        .appendLiteral(' ')
        .appendPattern("MMM")
        .appendLiteral(' ')
        .appendValueReduced(ChronoField.YEAR, 2, 4, 1970)
        .appendLiteral(' ')
        .appendPattern("HH:mm")
        .optionalStart()
        .appendPattern(":ss")
        .optionalEnd()
        .appendLiteral(' ')
        .appendOffset("+HHMM", "+0000")
        .toFormatter(Locale.ENGLISH);

    private FeedDates() {
    }

    /** The date, or null when it cannot be read. */
    public static @Nullable Instant parse(@Nullable String text) {
        if (text == null) {
            return null;
        }
        String value = text.strip();
        if (value.isEmpty() || value.length() > 100) {
            return null;
        }
        Instant iso = iso(value);
        return iso != null ? iso : rfc822(value);
    }

    private static @Nullable Instant iso(String value) {
        try {
            return OffsetDateTime.parse(value, DateTimeFormatter.ISO_OFFSET_DATE_TIME).toInstant();
        }
        catch (DateTimeParseException ex) {
            // Not with an offset.
        }
        try {
            return ZonedDateTime.parse(value, DateTimeFormatter.ISO_ZONED_DATE_TIME).toInstant();
        }
        catch (DateTimeParseException ex) {
            // Not with a zone.
        }
        try {
            return LocalDate.parse(value, DateTimeFormatter.ISO_LOCAL_DATE).atStartOfDay(ZoneOffset.UTC).toInstant();
        }
        catch (DateTimeParseException ex) {
            return null;
        }
    }

    private static @Nullable Instant rfc822(String value) {
        String rest = value.replaceAll("\\s+", " ");
        int comma = rest.indexOf(',');
        if (comma >= 0 && comma <= 10) {
            rest = rest.substring(comma + 1).strip();
        }
        else if (rest.length() > 4 && Character.isLetter(rest.charAt(0)) && rest.charAt(3) == ' ') {
            // A day's name without its comma: "Tue 3 Jun 2008 …".
            rest = rest.substring(4);
        }
        int space = rest.lastIndexOf(' ');
        if (space < 0) {
            return null;
        }
        String zone = rest.substring(space + 1);
        String offset = ZONES.get(zone.toUpperCase(Locale.ROOT));
        if (offset == null) {
            offset = zone.matches("[+-][0-9]{2}:?[0-9]{2}") ? zone.replace(":", "") : null;
        }
        if (offset == null) {
            return null;
        }
        try {
            return OffsetDateTime.parse(rest.substring(0, space) + " " + offset, RFC_822).toInstant();
        }
        catch (DateTimeParseException ex) {
            return null;
        }
    }
}
