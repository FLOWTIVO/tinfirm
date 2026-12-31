package com.flowtivo.tinfirm.trigger.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.system.WebhookSystems;
import com.flowtivo.tinfirm.trigger.TriggerEvent;
import com.flowtivo.tinfirm.trigger.TriggerEventSpec;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The webhook's verification and mapping (the package 5 contract, §5.12, §9's {@code WebhookVerifierTest}): a
 * {@code STANDARD} signature keyed with the decoded secret, Standard Webhooks' own vector, the previous secret, the
 * window of 300 seconds either way, the secret header, the sender's own signature of the body (ADR-0136); the mapping's pointers and limits, a trigger's events and
 * conditions.
 */
class WebhookVerifierTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    /** Standard Webhooks' published vector. */
    private static final String SECRET = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw"; // gitleaks:allow (the published vector)

    private static final String ID = "msg_p5jXN8AQM9LWM0D4loKWxJek";

    private static final String TIMESTAMP = "1614265330";

    private static final byte[] BODY = "{\"test\": 2432232314}".getBytes(StandardCharsets.UTF_8);

    private static final String SIGNATURE = "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=";

    private static final Instant AT = Instant.ofEpochSecond(1614265330);

    @Test
    void aStandardSignatureIsKeyedWithTheDecodedSecret() {
        WebhookSystems.Secrets secrets = new WebhookSystems.Secrets(SECRET, null);
        assertThat(WebhookVerifier.standard(secrets, ID, TIMESTAMP, SIGNATURE, BODY, AT))
            .isInstanceOf(WebhookVerifier.Outcome.Verified.class);
        // Another listed signature first, then the right one.
        assertThat(WebhookVerifier.standard(secrets, ID, TIMESTAMP, "v1,AAAA " + SIGNATURE, BODY, AT))
            .isInstanceOf(WebhookVerifier.Outcome.Verified.class);
        // Keyed with the secret's string instead of its bytes: refused.
        String wrongKey = Base64.getEncoder().encodeToString(SECRET.getBytes(StandardCharsets.UTF_8));
        assertThat(WebhookVerifier.standard(new WebhookSystems.Secrets("whsec_" + wrongKey, null), ID, TIMESTAMP,
                SIGNATURE, BODY, AT)).isEqualTo(new WebhookVerifier.Outcome.Refused(WebhookVerifier.Refusal.SIGNATURE));
        // An altered body, another id, another version.
        assertThat(WebhookVerifier.standard(secrets, ID, TIMESTAMP, SIGNATURE, "{\"test\": 1}".getBytes(), AT))
            .isInstanceOf(WebhookVerifier.Outcome.Refused.class);
        assertThat(WebhookVerifier.standard(secrets, "msg_other", TIMESTAMP, SIGNATURE, BODY, AT))
            .isInstanceOf(WebhookVerifier.Outcome.Refused.class);
        assertThat(WebhookVerifier.standard(secrets, ID, TIMESTAMP, SIGNATURE.replace("v1,", "v2,"), BODY, AT))
            .isInstanceOf(WebhookVerifier.Outcome.Refused.class);
        assertThat(WebhookVerifier.standard(secrets, null, TIMESTAMP, SIGNATURE, BODY, AT))
            .isInstanceOf(WebhookVerifier.Outcome.Refused.class);
    }

    @Test
    void theWindowIsThreeHundredSecondsEitherWay() {
        WebhookSystems.Secrets secrets = new WebhookSystems.Secrets(SECRET, null);
        assertThat(WebhookVerifier.standard(secrets, ID, TIMESTAMP, SIGNATURE, BODY, AT.plusSeconds(300)))
            .isInstanceOf(WebhookVerifier.Outcome.Verified.class);
        assertThat(WebhookVerifier.standard(secrets, ID, TIMESTAMP, SIGNATURE, BODY, AT.minusSeconds(300)))
            .isInstanceOf(WebhookVerifier.Outcome.Verified.class);
        assertThat(WebhookVerifier.standard(secrets, ID, TIMESTAMP, SIGNATURE, BODY, AT.plusSeconds(301)))
            .isEqualTo(new WebhookVerifier.Outcome.Refused(WebhookVerifier.Refusal.WINDOW));
        assertThat(WebhookVerifier.standard(secrets, ID, TIMESTAMP, SIGNATURE, BODY, AT.minusSeconds(301)))
            .isEqualTo(new WebhookVerifier.Outcome.Refused(WebhookVerifier.Refusal.WINDOW));
    }

    @Test
    void thePreviousSecretCountsWhileItIsKept() {
        WebhookSystems.Secrets rotated = new WebhookSystems.Secrets("whsec_" + Base64.getEncoder()
            .encodeToString(new byte[32]), SECRET);
        assertThat(WebhookVerifier.standard(rotated, ID, TIMESTAMP, SIGNATURE, BODY, AT))
            .isInstanceOf(WebhookVerifier.Outcome.Verified.class);
        assertThat(WebhookVerifier.standard(new WebhookSystems.Secrets(rotated.current(), null), ID, TIMESTAMP,
                SIGNATURE, BODY, AT)).isInstanceOf(WebhookVerifier.Outcome.Refused.class);
        assertThat(WebhookVerifier.secretHeader(new WebhookSystems.Secrets("new", "old"), "old"))
            .isInstanceOf(WebhookVerifier.Outcome.Verified.class);
        assertThat(WebhookVerifier.secretHeader(new WebhookSystems.Secrets("new", null), "old"))
            .isInstanceOf(WebhookVerifier.Outcome.Refused.class);
        assertThat(WebhookVerifier.secretHeader(new WebhookSystems.Secrets("new", null), null))
            .isInstanceOf(WebhookVerifier.Outcome.Refused.class);
    }

    @Test
    void theMappingReadsTextCutToItsLimitsAndTheTriggersMatch() {
        WebhookSystems.WebhookSystem system = new WebhookSystems.WebhookSystem(UUID.randomUUID(), UUID.randomUUID(),
                "Desk", "desk", false, WebhookSystems.Scheme.STANDARD, WebhookSystems.DEFAULT_SECRET_HEADER,
                Map.of("event", "/type", "subject.key", "/issue/id", "subject.url", "/issue/url", "actor.name",
                        "/user/name", "text", "/items", "deliveryId", "/delivery"), null, null, null);
        JsonNode body = JSON.readTree("{\"type\":\"created\",\"issue\":{\"id\":42,\"url\":\"ftp://x\"},"
                + "\"user\":{\"name\":\"" + "a".repeat(300) + "\"},\"items\":[1,2],\"delivery\":\"d-1\","
                + "\"a~b\":{\"c/d\":true}}");
        WebhookMapping.Mapped mapped = ((WebhookMapping.Result.Read) WebhookMapping.map(system, body)).mapped();
        assertThat(mapped.event()).isEqualTo("created");
        assertThat(mapped.subjectKey()).isEqualTo("42");
        assertThat(mapped.subjectUrl()).isNull();
        assertThat(mapped.actorName()).hasSize(WebhookMapping.ACTOR);
        assertThat(mapped.text()).isNull();
        assertThat(mapped.deliveryId()).isEqualTo("d-1");
        assertThat(WebhookMapping.text(body, "/a~0b/c~1d", 10)).isEqualTo("true");

        assertThat(WebhookMapping.failed(List.of(new WebhookCondition("/type", WebhookCondition.Op.EQUALS,
                List.of("created")), new WebhookCondition("/issue/id", WebhookCondition.Op.IN, List.of("41", "42")),
                new WebhookCondition("/user", WebhookCondition.Op.PRESENT, List.of()),
                new WebhookCondition("/none", WebhookCondition.Op.ABSENT, List.of())), body, false)).isNull();
        // The first condition that fails, with what the body holds there (what the try answers).
        WebhookMapping.Mismatch.Condition closed = WebhookMapping.failed(List.of(new WebhookCondition("/user",
                WebhookCondition.Op.PRESENT, List.of()), new WebhookCondition("/type", WebhookCondition.Op.EQUALS,
                        List.of("closed")), new WebhookCondition("/none", WebhookCondition.Op.PRESENT, List.of())),
                body, false);
        assertThat(closed).isNotNull();
        assertThat(closed.index()).isEqualTo(1);
        assertThat(closed.actual()).isEqualTo("created");
        WebhookMapping.Mismatch.Condition array = WebhookMapping.failed(List.of(new WebhookCondition("/items",
                WebhookCondition.Op.IN, List.of("[1,2]"))), body, false);
        assertThat(array).isNotNull();
        assertThat(array.actual()).isNull();
        assertThat(WebhookMapping.failed(List.of(new WebhookCondition("no-slash", WebhookCondition.Op.ABSENT,
                List.of())), body, false)).isNotNull();
        WebhookMapping.Mismatch.Condition named = WebhookMapping.failed(List.of(new WebhookCondition("/user/name",
                WebhookCondition.Op.EQUALS, List.of("b"))), body, false);
        assertThat(named).isNotNull();
        assertThat(named.actual()).hasSize(300);

        // A mapped delivery id that is not printable fails the mapping.
        JsonNode spaced = JSON.readTree("{\"delivery\":\"a b\"}");
        assertThat(WebhookMapping.map(system, spaced)).isInstanceOf(WebhookMapping.Result.Failed.class);

        assertThat(new TriggerEventSpec(TriggerEvent.DELIVERED, null).value()).isNull();
        assertThat(WebhookInbox.parse("[1]".getBytes())).isNull();
        assertThat(WebhookInbox.parse("{\"a\":".getBytes())).isNull();
        assertThat(WebhookInbox.parse(("{\"a\":[" + "1,".repeat(10_000) + "1]}").getBytes())).isNull();
        assertThat(WebhookInbox.parse(("{\"a\":" + "[".repeat(40) + "]".repeat(40) + "}").getBytes())).isNull();
        assertThat(WebhookInbox.parse("{\"a\":[1,2,3]}".getBytes())).isNotNull();
    }

    @Test
    void aFeedsConditionLooksAtEveryCategoryOfTheItem() {
        JsonNode item = JSON.readTree("{\"title\":\"A flaw\",\"category\":\"openssl\",\"categories\":[\"openssl\","
                + "\"critical\",\"cve\"]}");
        JsonNode none = JSON.readTree("{\"title\":\"A flaw\",\"category\":null,\"categories\":[]}");
        for (String pointer : List.of("/category", "/categories")) {
            WebhookCondition second = new WebhookCondition(pointer, WebhookCondition.Op.EQUALS, List.of("critical"));
            WebhookCondition any = new WebhookCondition(pointer, WebhookCondition.Op.IN, List.of("high", "critical"));
            WebhookCondition other = new WebhookCondition(pointer, WebhookCondition.Op.IN, List.of("high", "low"));
            WebhookCondition present = new WebhookCondition(pointer, WebhookCondition.Op.PRESENT, List.of());
            WebhookCondition absent = new WebhookCondition(pointer, WebhookCondition.Op.ABSENT, List.of());
            assertThat(WebhookMapping.failed(List.of(second, any, present), item, true)).isNull();
            assertThat(WebhookMapping.failed(List.of(absent), none, true)).isNull();
            // What the item has is said whole, for the mapping's try.
            assertThat(WebhookMapping.failed(List.of(other), item, true))
                .isEqualTo(new WebhookMapping.Mismatch.Condition(0, other, "openssl, critical, cve", true));
            assertThat(WebhookMapping.failed(List.of(absent), item, true)).isNotNull();
            assertThat(WebhookMapping.failed(List.of(present), none, true))
                .isEqualTo(new WebhookMapping.Mismatch.Condition(0, present, null, true));
            assertThat(WebhookMapping.failed(List.of(any), none, true)).isNotNull();
        }
        // A webhook's body has no such fields: its pointers read what they name.
        WebhookCondition second = new WebhookCondition("/category", WebhookCondition.Op.EQUALS, List.of("critical"));
        assertThat(WebhookMapping.failed(List.of(second), item, false))
            .isEqualTo(new WebhookMapping.Mismatch.Condition(0, second, "openssl", false));
    }

    /** Review of package 5b: {@code jsonb} refuses {@code U+0000}, in a name or a string at any depth: a bad body. */
    @Test
    void aBodyWithANulEscapeAnywhereIsNotParsed() {
        assertThat(WebhookInbox.parse("{\"a\":\"x\\u0000y\"}".getBytes())).isNull();
        assertThat(WebhookInbox.parse("{\"a\\u0000\":1}".getBytes())).isNull();
        assertThat(WebhookInbox.parse("{\"a\":[{\"b\":[\"ok\",\"\\u0000\"]}]}".getBytes())).isNull();
        // Another control character's escape is kept, as jsonb keeps it.
        assertThat(WebhookInbox.parse("{\"a\":\"x\\u0001y\"}".getBytes())).isNotNull();
    }

    /** Review of package 5b: a cut text never ends in the first half of a surrogate pair. */
    @Test
    void aCutNeverSplitsASurrogatePair() {
        String smile = "\uD83D\uDE00";
        String body = "a".repeat(16 * 1024 - 1) + smile + "tail";
        String cut = WebhookMapping.cutBody(body.getBytes(StandardCharsets.UTF_8));
        assertThat(cut).startsWith("a".repeat(16 * 1024 - 1) + "\n");
        assertThat(cut.codePoints().noneMatch(point -> Character.isSurrogate((char) point))).isTrue();
    }

    /** Review of package 5b: a kept previous secret counts until its own {@code previousUntil}, not 10 minutes on. */
    @Test
    void aKeptPreviousSecretExpiresAtItsOwnPreviousUntil() {
        Instant until = Instant.parse("2026-10-13T10:00:00Z");
        WebhookSystems.Secrets kept = new WebhookSystems.Secrets("whsec_new", "whsec_old");
        assertThat(WebhookInbox.unexpired(kept, system(until), until.minusSeconds(1))).isEqualTo(kept);
        assertThat(WebhookInbox.unexpired(kept, system(until), until))
            .isEqualTo(new WebhookSystems.Secrets("whsec_new", null));
        assertThat(WebhookInbox.unexpired(kept, system(null), until.minusSeconds(1)).previous()).isNull();
    }

    // ---- BODY_SIGNATURE (ADR-0136) -----------------------------------------------------------------------------------

    /** The HMAC-SHA256 of RFC 4231, test case 2: a key and a body that are text. */
    private static final byte[] RFC_BODY = "what do ya want for nothing?".getBytes(StandardCharsets.UTF_8);

    private static final String RFC_KEY = "Jefe";

    private static final String RFC_HEX = "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843";

    private static WebhookSystems.Signature signature(WebhookSystems.Encoding encoding, @Nullable String prefix) {
        return new WebhookSystems.Signature("X-Signature", encoding, prefix, null, null);
    }

    private static boolean verified(WebhookSystems.Secrets secrets, WebhookSystems.Signature signature,
            @Nullable String header, byte[] body) {
        return WebhookVerifier.bodySignature(secrets, signature, header, body) instanceof
                WebhookVerifier.Outcome.Verified;
    }

    @Test
    void aBodySignatureIsKeyedWithTheSecretsTextInHexOrBase64() {
        WebhookSystems.Secrets secrets = new WebhookSystems.Secrets(RFC_KEY, null);
        WebhookSystems.Signature hex = signature(WebhookSystems.Encoding.HEX, null);
        assertThat(verified(secrets, hex, RFC_HEX, RFC_BODY)).isTrue();
        assertThat(verified(secrets, hex, RFC_HEX.toUpperCase(Locale.ROOT), RFC_BODY)).isTrue();
        String base64 = Base64.getEncoder().encodeToString(HexFormat.of().parseHex(RFC_HEX));
        assertThat(verified(secrets, signature(WebhookSystems.Encoding.BASE64, null), base64, RFC_BODY)).isTrue();

        // Another encoding, a changed body, another key, a cut signature, nothing, and text that is neither.
        assertThat(verified(secrets, hex, base64, RFC_BODY)).isFalse();
        assertThat(verified(secrets, hex, RFC_HEX, "what do ya want for something?".getBytes())).isFalse();
        assertThat(verified(new WebhookSystems.Secrets("Jeff", null), hex, RFC_HEX, RFC_BODY)).isFalse();
        assertThat(verified(secrets, hex, RFC_HEX.substring(0, 32), RFC_BODY)).isFalse();
        assertThat(verified(secrets, hex, null, RFC_BODY)).isFalse();
        assertThat(verified(secrets, hex, " , ", RFC_BODY)).isFalse();
        assertThat(verified(secrets, hex, "not hex", RFC_BODY)).isFalse();
    }

    @Test
    void aBodySignatureNeedsItsPrefixAndMayBeListedWithOthers() {
        WebhookSystems.Secrets secrets = new WebhookSystems.Secrets(RFC_KEY, null);
        WebhookSystems.Signature prefixed = signature(WebhookSystems.Encoding.HEX, "v1=");
        assertThat(verified(secrets, prefixed, "v1=" + RFC_HEX, RFC_BODY)).isTrue();
        assertThat(verified(secrets, prefixed, "v1=" + "0".repeat(64) + ",v1=" + RFC_HEX, RFC_BODY)).isTrue();
        assertThat(verified(secrets, prefixed, "v0=" + RFC_HEX + ", v1=" + RFC_HEX, RFC_BODY)).isTrue();
        assertThat(verified(secrets, prefixed, RFC_HEX, RFC_BODY)).isFalse();
        assertThat(verified(secrets, prefixed, "v0=" + RFC_HEX, RFC_BODY)).isFalse();
        // At most ten are compared, so that a header does not buy more work than that.
        assertThat(verified(secrets, prefixed, ("v1=" + "0".repeat(64) + ",").repeat(10) + "v1=" + RFC_HEX, RFC_BODY))
            .isFalse();
        // The previous secret counts while it is kept.
        assertThat(verified(new WebhookSystems.Secrets("the new one", RFC_KEY), prefixed, "v1=" + RFC_HEX, RFC_BODY))
            .isTrue();
    }

    @Test
    void theTimeInASignedBodyIsReadFromSecondsMillisecondsOrIso() {
        JsonNode body = JSON.readTree("{\"s\":1614265330,\"ms\":1614265330000,\"f\":1614265330.5,\"text\":\"1614265330\","
                + "\"iso\":\"2021-02-25T16:02:10+01:00\",\"bare\":\"2021-02-25T15:02:10\",\"no\":true,\"zero\":0,"
                + "\"huge\":1e999,\"long\":123456789012345678901234567890,\"at\":{\"sent\":1614265330}}");
        for (String pointer : List.of("/s", "/ms", "/text", "/iso", "/at/sent")) {
            assertThat(WebhookVerifier.time(body, pointer)).as(pointer).isEqualTo(AT);
        }
        assertThat(WebhookVerifier.time(body, "/f")).isEqualTo(AT.plusMillis(500));
        for (String pointer : List.of("/bare", "/no", "/zero", "/huge", "/long", "/at", "/none")) {
            assertThat(WebhookVerifier.time(body, pointer)).as(pointer).isNull();
        }
        assertThat(WebhookVerifier.within(AT, AT.plusSeconds(300))).isTrue();
        assertThat(WebhookVerifier.within(AT, AT.minusSeconds(301))).isFalse();
    }

    @Test
    void anEnteredSecretMustFitTheScheme() {
        assertThat(WebhookSystems.refusal(WebhookSystems.Scheme.STANDARD, SECRET)).isNull();
        assertThat(WebhookSystems.refusal(WebhookSystems.Scheme.STANDARD, SECRET.substring(6))).isNotNull();
        assertThat(WebhookSystems.refusal(WebhookSystems.Scheme.STANDARD, "whsec_" + "A".repeat(12))).isNotNull();
        String other = "lin_wh_" + "a1".repeat(8);
        assertThat(WebhookSystems.refusal(WebhookSystems.Scheme.STANDARD, other)).isNotNull();
        assertThat(WebhookSystems.refusal(WebhookSystems.Scheme.BODY_SIGNATURE, other)).isNull();
        assertThat(WebhookSystems.refusal(WebhookSystems.Scheme.SECRET_HEADER, other)).isNull();
    }

    private static WebhookSystems.WebhookSystem system(@Nullable Instant previousUntil) {
        return new WebhookSystems.WebhookSystem(UUID.randomUUID(), UUID.randomUUID(), "Desk", "desk", false,
                WebhookSystems.Scheme.STANDARD, WebhookSystems.DEFAULT_SECRET_HEADER, Map.of(), null, null,
                previousUntil);
    }
}
