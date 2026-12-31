package com.flowtivo.tinfirm.trigger.internal;

import java.nio.charset.StandardCharsets;
import java.security.InvalidKeyException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.regex.Pattern;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.system.WebhookSystems;

import tools.jackson.databind.JsonNode;

/**
 * A webhook delivery's proof (the package 5 contract, §5.12, C1, row 14, open point 15), checked on the raw body before
 * anything is parsed, counted or stored:
 * <ul>
 * <li>{@code STANDARD} (Standard Webhooks): {@code webhook-id} (1 to 200 printable characters),
 * {@code webhook-timestamp} (Unix seconds, within 300 seconds of the server's clock either way) and
 * {@code webhook-signature} (space-separated {@code v1,{base64}}); one listed signature equals, in constant time, the
 * base64 HMAC-SHA256 of {@code {id}.{timestamp}.{raw body}} keyed with the decoded secret (the bytes of the base64
 * after {@code whsec_}), or for 24 hours after a rotation with the previous one;</li>
 * <li>{@code SECRET_HEADER}: the system's header equals the secret, or the previous one, in constant time;</li>
 * <li>{@code BODY_SIGNATURE} (ADR-0136): the system's header holds, after its prefix, the hexadecimal or base64
 * HMAC-SHA256 of the raw body keyed with the secret's text, or with the previous one's; several signatures may be
 * listed, with commas or spaces between them, as a sender does while its secret changes. The time the sender sent it,
 * where the body holds one, is read from the parsed body afterwards ({@link #time}, {@link #within}).</li>
 * </ul>
 */
final class WebhookVerifier {

    /** Row 14's window, and the libraries' own tolerance. */
    static final Duration WINDOW = Duration.ofSeconds(300);

    private static final Pattern ID = WebhookMapping.DELIVERY_ID;

    private static final Pattern TIMESTAMP = Pattern.compile("^[0-9]{1,12}$");

    /** A time written as a number in a string: Unix seconds, whole or not, or milliseconds. */
    private static final Pattern NUMBER = Pattern.compile("^[0-9]{1,15}(\\.[0-9]{1,9})?$");

    /** From here on a number is milliseconds: as seconds it would be the year 5138, as milliseconds it is 1973. */
    private static final double MILLIS = 1e11;

    /** The last number read as a time, in milliseconds: the year 33658. */
    private static final double LAST = 1e15;

    /** The most signatures of one header that are compared. */
    private static final int MAX_LISTED = 10;

    private WebhookVerifier() {
    }

    /** Why a delivery was refused, as {@code webhook.refused} counts it. */
    enum Refusal {
        /** No signature or secret, or not the right one. */
        SIGNATURE,
        /** Signed too long ago, or too far ahead. */
        WINDOW,
        /** A {@code BODY_SIGNATURE} body without a time where the system's settings say it is. */
        TIMESTAMP
    }

    /** What a verified {@code STANDARD} delivery said of itself. */
    record Signed(String id, Instant at) {
    }

    /** The outcome of a check: signed, or refused for a reason. */
    sealed interface Outcome {

        record Verified(@Nullable Signed signed) implements Outcome {
        }

        record Refused(Refusal refusal) implements Outcome {
        }
    }

    /** A {@code STANDARD} delivery's headers against the secrets. */
    static Outcome standard(WebhookSystems.Secrets secrets, @Nullable String id, @Nullable String timestamp,
            @Nullable String signature, byte[] body, Instant now) {
        if (id == null || !ID.matcher(id).matches() || timestamp == null || !TIMESTAMP.matcher(timestamp).matches()
                || signature == null || signature.isBlank()) {
            return new Outcome.Refused(Refusal.SIGNATURE);
        }
        Instant at = Instant.ofEpochSecond(Long.parseLong(timestamp));
        if (!within(at, now)) {
            return new Outcome.Refused(Refusal.WINDOW);
        }
        for (String key : keys(secrets)) {
            byte[] expected = sign(key, id, timestamp, body);
            if (expected == null) {
                continue;
            }
            for (String listed : signature.strip().split(" +")) {
                int comma = listed.indexOf(',');
                if (comma < 0 || !"v1".equals(listed.substring(0, comma))) {
                    continue;
                }
                byte[] given;
                try {
                    given = Base64.getDecoder().decode(listed.substring(comma + 1));
                }
                catch (IllegalArgumentException ex) {
                    continue;
                }
                if (MessageDigest.isEqual(expected, given)) {
                    return new Outcome.Verified(new Signed(id, at));
                }
            }
        }
        return new Outcome.Refused(Refusal.SIGNATURE);
    }

    /** A {@code SECRET_HEADER} delivery's header against the secrets. */
    static Outcome secretHeader(WebhookSystems.Secrets secrets, @Nullable String header) {
        if (header == null || header.isEmpty()) {
            return new Outcome.Refused(Refusal.SIGNATURE);
        }
        byte[] given = header.getBytes(StandardCharsets.UTF_8);
        boolean current = MessageDigest.isEqual(given, secrets.current().getBytes(StandardCharsets.UTF_8));
        boolean previous = secrets.previous() != null
                && MessageDigest.isEqual(given, secrets.previous().getBytes(StandardCharsets.UTF_8));
        return current || previous ? new Outcome.Verified(null) : new Outcome.Refused(Refusal.SIGNATURE);
    }

    /** A {@code BODY_SIGNATURE} delivery's header against the secrets. */
    static Outcome bodySignature(WebhookSystems.Secrets secrets, WebhookSystems.Signature signature,
            @Nullable String header, byte[] body) {
        if (header == null || header.isBlank()) {
            return new Outcome.Refused(Refusal.SIGNATURE);
        }
        String[] listed = header.strip().split("[, ]+", MAX_LISTED + 1);
        for (String key : keys(secrets)) {
            byte[] expected = hmac(key.getBytes(StandardCharsets.UTF_8), body);
            for (int i = 0; i < Math.min(listed.length, MAX_LISTED); i++) {
                byte[] given = decode(signature, listed[i]);
                if (given != null && MessageDigest.isEqual(expected, given)) {
                    return new Outcome.Verified(null);
                }
            }
        }
        return new Outcome.Refused(Refusal.SIGNATURE);
    }

    /** One listed signature's bytes: what follows the prefix, decoded; null without the prefix, or for other text. */
    private static byte @Nullable [] decode(WebhookSystems.Signature signature, String listed) {
        String prefix = signature.prefix();
        if (prefix != null && !listed.startsWith(prefix)) {
            return null;
        }
        String text = prefix != null ? listed.substring(prefix.length()) : listed;
        try {
            return switch (signature.encoding()) {
                case HEX -> HexFormat.of().parseHex(text);
                case BASE64 -> Base64.getDecoder().decode(text);
            };
        }
        catch (IllegalArgumentException ex) {
            return null;
        }
    }

    /**
     * The time at the pointer of a signed body: a number, or a number in a string, is Unix seconds or, from
     * {@code 1e11} on, milliseconds; another string is ISO 8601 with its offset. Null for anything else.
     */
    static @Nullable Instant time(JsonNode body, String pointer) {
        JsonNode node = body.at(pointer);
        if (node.isNumber()) {
            // Zero, which is no time, for a number a double cannot hold.
            return unix(node.asDouble(0));
        }
        if (!node.isString()) {
            return null;
        }
        String text = node.stringValue().strip();
        if (NUMBER.matcher(text).matches()) {
            return unix(Double.parseDouble(text));
        }
        try {
            return OffsetDateTime.parse(text).toInstant();
        }
        catch (DateTimeParseException ex) {
            return null;
        }
    }

    private static @Nullable Instant unix(double number) {
        double millis = number >= MILLIS ? number : number * 1000;
        return millis > 0 && millis < LAST ? Instant.ofEpochMilli((long) millis) : null;
    }

    /** Whether the time is within {@link #WINDOW} of the server's clock, either way. */
    static boolean within(Instant at, Instant now) {
        return Duration.between(at, now).abs().compareTo(WINDOW) <= 0;
    }

    private static List<String> keys(WebhookSystems.Secrets secrets) {
        return secrets.previous() != null ? List.of(secrets.current(), secrets.previous())
                : List.of(secrets.current());
    }

    /** The HMAC-SHA256 of {@code {id}.{timestamp}.{body}} keyed with the decoded secret; null for a secret not base64. */
    static byte @Nullable [] sign(String secret, String id, String timestamp, byte[] body) {
        byte[] key = WebhookSystems.key(secret);
        return key != null ? hmac(key, (id + "." + timestamp + ".").getBytes(StandardCharsets.UTF_8), body) : null;
    }

    private static byte[] hmac(byte[] key, byte[]... parts) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            for (byte[] part : parts) {
                mac.update(part);
            }
            return mac.doFinal();
        }
        catch (NoSuchAlgorithmException | InvalidKeyException ex) {
            throw new IllegalStateException(ex);
        }
    }
}
