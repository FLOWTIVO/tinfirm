package com.flowtivo.tinfirm.system;

import java.time.Instant;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;

/**
 * Webhook systems (the package 5 contract, §3.1, §5.12), for the {@code trigger} module, which receives their
 * deliveries: a {@code WEBHOOK} system's scheme, header, mapping and rate, its secret and the previous one for 24
 * hours after a rotation. The secrets are managed company secrets the system keeps
 * ({@code WEBHOOK_SECRET_{HANDLE}}): Tinfirm generates them ({@code whsec_} and 32 random bytes in base64), or an admin
 * enters the one the sender made (ADR-0136); the Secrets API neither replaces nor deletes them, and they go with the
 * system. A {@code FEED} system (ADR-0129) is one
 * too, for its deliveries' sake: it has no secret and takes no delivery from a sender; Tinfirm reads its feed
 * ({@link Feeds}) and makes each new item a delivery of the system, which its {@code FEED} triggers fire on.
 */
public interface WebhookSystems {

    /** The header {@code SECRET_HEADER} reads when the system names none. */
    String DEFAULT_SECRET_HEADER = "X-Tinfirm-Secret";

    /** How long a rotated secret is still accepted. */
    java.time.Duration PREVIOUS_KEPT = java.time.Duration.ofHours(24);

    /** How a delivery proves it is the sender's (open point 15). */
    enum Scheme {
        /** Standard Webhooks: {@code webhook-id}, {@code webhook-timestamp}, {@code webhook-signature}. */
        STANDARD,
        /** The secret itself in a header, for a sender that cannot sign: weaker (§5.12). */
        SECRET_HEADER,
        /**
         * The HMAC-SHA256 of the raw body, keyed with the secret's text, in a header of the sender's own
         * ({@link Signature}, ADR-0136): how Linear, Bitbucket, Sentry and many others sign.
         */
        BODY_SIGNATURE,
        /**
         * A {@code FEED} system's, and only its (ADR-0129): no sender; Tinfirm reads the feed, an RSS, Atom or JSON Feed
         * document at the system's URL, and each item it has not read before is a delivery. Never stored, and never a
         * {@code WEBHOOK} system's scheme: it follows from the system's kind.
         */
        FEED;

        /** Whether senders post the system's deliveries, which it verifies with its secret: every scheme but a feed. */
        public boolean posted() {
            return this != FEED;
        }
    }

    /** How a {@code BODY_SIGNATURE} header writes the signature's bytes. */
    enum Encoding {
        HEX, BASE64
    }

    /**
     * Where a {@code BODY_SIGNATURE} system's deliveries carry their proof (ADR-0136).
     *
     * @param header           the header with the signature, such as {@code Linear-Signature}
     * @param encoding         how it is written
     * @param prefix           what stands before it, such as {@code sha256=}; null for nothing
     * @param deliveryIdHeader the header with the delivery's id, such as {@code Linear-Delivery}, which the signature does
     *                         not cover; null when the sender sends none
     * @param timestamp        the JSON Pointer of the time the sender sent it, in the body it signed, such as
     *                         {@code /webhookTimestamp}; null when the body holds none: then only the remembered
     *                         deliveries stop a replay
     */
    record Signature(String header, Encoding encoding, @Nullable String prefix, @Nullable String deliveryIdHeader,
            @Nullable String timestamp) {
    }

    /**
     * A feed's mapping, fixed (ADR-0129): the pointers into the body Tinfirm makes of each item ({@code id},
     * {@code title}, {@code link}, {@code published}, {@code updated}, {@code author}, {@code summary},
     * {@code category}, {@code categories}, {@code feed}). No event: a feed trigger takes every new item, and its
     * conditions choose among them, such as on {@code /category}.
     */
    Map<String, String> FEED_MAPPING = Map.of(MappingField.SUBJECT_KEY.key(), "/id", MappingField.SUBJECT_TITLE.key(),
            "/title", MappingField.SUBJECT_URL.key(), "/link", MappingField.ACTOR_NAME.key(), "/author",
            MappingField.TEXT.key(), "/summary");

    /** What a mapping reads, each by a JSON Pointer (RFC 6901). */
    enum MappingField {
        EVENT("event"), SUBJECT_KEY("subject.key"), SUBJECT_TITLE("subject.title"), SUBJECT_URL("subject.url"),
        ACTOR_ID("actor.id"), ACTOR_NAME("actor.name"), TEXT("text"), DELIVERY_ID("deliveryId");

        private final String key;

        MappingField(String key) {
            this.key = key;
        }

        /** Its name in the mapping: {@code subject.key}. */
        public String key() {
            return key;
        }
    }

    /**
     * A webhook system.
     *
     * @param signature      a {@code BODY_SIGNATURE} system's; null for every other scheme
     * @param mapping        each mapped field's JSON Pointer, by {@link MappingField#key()}
     * @param maxPerMinute   its deliveries a minute; null: the company's default
     * @param secretSetAt    when its secret was generated or last rotated
     * @param previousUntil  until when the previous secret is accepted; null when none is
     * @param feedUrl        a {@code FEED} system's URL, its base URL; null for a {@code WEBHOOK} system
     * @param feedInterval   how often a {@code FEED} system is read: its {@code pollIntervalSeconds}, else
     *                       {@link Feeds#DEFAULT_INTERVAL}; null for a {@code WEBHOOK} system
     */
    record WebhookSystem(UUID id, UUID companyId, String name, String handle, boolean paused, Scheme scheme,
            String secretHeader, @Nullable Signature signature, Map<String, String> mapping,
            @Nullable Integer maxPerMinute, @Nullable Instant secretSetAt, @Nullable Instant previousUntil,
            @Nullable String feedUrl, java.time.@Nullable Duration feedInterval) {

        public WebhookSystem {
            mapping = Map.copyOf(mapping);
        }

        /** A system whose deliveries senders post, with a scheme that needs no {@link Signature}. */
        public WebhookSystem(UUID id, UUID companyId, String name, String handle, boolean paused, Scheme scheme,
                String secretHeader, Map<String, String> mapping, @Nullable Integer maxPerMinute,
                @Nullable Instant secretSetAt, @Nullable Instant previousUntil) {
            this(id, companyId, name, handle, paused, scheme, secretHeader, null, mapping, maxPerMinute, secretSetAt,
                    previousUntil, null, null);
        }

        /** Whether it is a {@code FEED} system, which Tinfirm reads ({@link Scheme#FEED}). */
        public boolean feed() {
            return scheme == Scheme.FEED;
        }

        public @Nullable String pointer(MappingField field) {
            return mapping.get(field.key());
        }
    }

    /** The secrets a delivery may be verified with: the current one, and the previous for 24 hours. Never logged. */
    record Secrets(String current, @Nullable String previous) {

        @Override
        public String toString() {
            return "Secrets[***]";
        }
    }

    /**
     * The company of a webhook system by its id alone, for an inbound request (C2): the definer lookup
     * {@code webhook_system_by_id}, in a short transaction of its own without any company. Empty for anything else.
     */
    Optional<UUID> companyOf(UUID systemId);

    /** The company's webhook system, in the caller's transaction and tenant context. */
    Optional<WebhookSystem> find(UUID companyId, UUID systemId);

    /**
     * Reveals the system's secrets for one use, each audited as {@code secret.accessed} with the purpose
     * ({@code webhook-signing:{systemId}}). Outside any transaction: it reads and reveals in a short transaction of its
     * own. Empty when it keeps none.
     */
    Optional<Secrets> reveal(UUID companyId, UUID systemId, String purpose);

    /**
     * A new secret (§5.12): the current one is kept as the previous for 24 hours, the one before that goes. In the
     * caller's transaction, which authorised an admin; audited as {@code system.webhook_secret_rotated}. Answers the
     * new secret, which is shown once.
     */
    default String rotate(UUID companyId, UUID systemId) {
        return rotate(companyId, systemId, false, null);
    }

    /**
     * A new secret, as {@link #rotate(UUID, UUID)}; with {@code revokePrevious} the current one and any previous one
     * go at once instead of being kept (the security review of 2026-10-27, L8: a leaked secret is revoked by one
     * rotation), audited with {@code revokedPrevious}. Every replica drops a revoked secret at its next delivery, which
     * reads the system's {@code previousUntil}.
     *
     * @param entered the secret the sender made, which takes the generated one's place (ADR-0136), audited with
     *                {@code entered}; {@link #refusal} says first whether the system's scheme can use it. Null:
     *                Tinfirm generates one
     */
    String rotate(UUID companyId, UUID systemId, boolean revokePrevious, @Nullable String entered);

    /** What a {@code STANDARD} secret starts with. */
    String STANDARD_PREFIX = "whsec_";

    /** The fewest bytes a {@code STANDARD} secret an admin enters decodes to. */
    int MIN_KEY = 16;

    /**
     * Why the scheme cannot use a secret an admin enters, in words for them; null when it can. {@code STANDARD} is keyed
     * with the bytes of the base64 after {@code whsec_}, which an entered one must have; the other schemes take the text
     * as it is, whose length and characters the API's contract bounds.
     */
    static @Nullable String refusal(Scheme scheme, String entered) {
        if (scheme != Scheme.STANDARD) {
            return null;
        }
        byte[] key = entered.startsWith(STANDARD_PREFIX) ? key(entered) : null;
        return key != null && key.length >= MIN_KEY ? null : "A Standard Webhooks secret is whsec_ and at least "
                + MIN_KEY + " bytes in base64";
    }

    /** The key of a {@code STANDARD} secret: the bytes of the base64 after {@code whsec_}; null when it is not base64. */
    static byte @Nullable [] key(String secret) {
        String encoded = secret.startsWith(STANDARD_PREFIX) ? secret.substring(STANDARD_PREFIX.length()) : secret;
        try {
            return java.util.Base64.getDecoder().decode(encoded);
        }
        catch (IllegalArgumentException ex) {
            return null;
        }
    }

    /**
     * The company lowered its maximum of deliveries a minute: each webhook system above it is lowered to it, audited as
     * {@code system.changed}. In the caller's transaction. Answers how many were.
     */
    int lowerPerMinute(UUID companyId, int max);

    /** Whether the text is a JSON Pointer (RFC 6901) of at most 500 characters. */
    static boolean isPointer(String text) {
        if (text.length() > 500 || (!text.isEmpty() && text.charAt(0) != '/')) {
            return false;
        }
        for (int i = 0; i < text.length(); i++) {
            if (text.charAt(i) == '~' && (i + 1 >= text.length() || (text.charAt(i + 1) != '0'
                    && text.charAt(i + 1) != '1'))) {
                return false;
            }
        }
        return true;
    }
}
