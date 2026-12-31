package com.flowtivo.tinfirm.trigger;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.chat.ChatTestBench;
import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.ConnectionWatch;

import tools.jackson.databind.JsonNode;

/**
 * The webhook inbox's address limiter and the rotation's "revoke now" (the security review of 2026-10-27, L6 and L8):
 * the path's system id is parsed first and the limiter keyed by its canonical form, so a refused address that spells
 * the id in upper case is flooded as under the canonical one; anything that is not a UUID is {@code 404} before
 * anything is counted; a rotation with {@code revokePrevious} refuses the secret it replaced at once. And the scheme
 * {@code BODY_SIGNATURE} (ADR-0136): a delivery signed as Linear signs, with the secret the sender made, once per id and
 * per body, and only near the time in its body. TEST FIXTURES ONLY: every secret here is a test value.
 */
class WebhookInboxIntegrationTest extends ChatTestBench {

    private static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();

    private int deliver(String systemId, String secret) {
        return delivery(systemId, secret).statusCode();
    }

    private HttpResponse<String> delivery(String systemId, String secret) {
        HttpRequest request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/hooks/" + systemId))
            .timeout(Duration.ofSeconds(20))
            .header("Content-Type", "application/json")
            .header("X-Hook-Secret", secret)
            .POST(HttpRequest.BodyPublishers.ofString("{\"id\":\"" + UUID.randomUUID() + "\"}"))
            .build();
        return exchange(request);
    }

    private static HttpResponse<String> exchange(HttpRequest request) {
        try {
            return HTTP.send(request, HttpResponse.BodyHandlers.ofString());
        }
        catch (IOException ex) {
            throw new IllegalStateException(ex);
        }
        catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(ex);
        }
    }

    private record Hook(UUID id, String secret) {
    }

    private Hook hook(Bench bench) {
        ApiResponse created = bench.admin().post(bench.path("/systems"), Map.of("name", unique("Hook"), "kind",
                "WEBHOOK", "webhook", Map.of("scheme", "SECRET_HEADER", "secretHeader", "X-Hook-Secret", "mapping",
                        Map.of("deliveryId", "/id"))));
        assertThat(created.status()).as("%s", created).isEqualTo(201);
        return new Hook(UUID.fromString(created.json().get("id").asString()),
                created.json().get("webhook").get("secret").asString());
    }

    /**
     * A delivery whose own transaction finds no free connection: the lookups of its system before it (the secret's
     * reveal with its record included) are no change of the request, so the sender is told the server is busy, and
     * nothing is stored.
     */
    @Test
    void aDeliveryThatFindsNoFreeConnectionForItsOwnTransactionIsToldTheServerIsBusy() throws Exception {
        Bench bench = bench(false);
        Hook hook = hook(bench);

        HttpResponse<String> delivered;
        try (AutoCloseable busy = ConnectionWatch.timeOutAt("com.flowtivo.tinfirm.trigger.internal.WebhookReceiver")) {
            delivered = delivery(hook.id().toString(), hook.secret());
        }

        assertThat(delivered.statusCode()).as(delivered.body()).isEqualTo(503);
        assertThat(delivered.body()).contains("SERVER_BUSY");
        assertThat(delivered.headers().firstValue("Retry-After")).hasValue("2");
        assertThat(bench.admin().get(bench.path("/systems/" + hook.id() + "/webhook/deliveries")).json().get("items"))
            .isEmpty();
    }

    @Test
    void anUpperCaseIdIsFloodedAsTheCanonicalOne() {
        Bench bench = bench(false);
        Hook hook = hook(bench);
        String upper = hook.id().toString().toUpperCase(Locale.ROOT);

        // Refused deliveries under the upper-case spelling count for the system, and flood it under every spelling.
        int status = 0;
        for (int i = 0; i < 70 && status != 429; i++) {
            status = deliver(upper, "test-wrong-secret");
        }
        assertThat(status).isEqualTo(429);
        assertThat(deliver(hook.id().toString(), hook.secret())).isEqualTo(429);
        assertThat(deliver(upper, hook.secret())).isEqualTo(429);
        assertThat(auditEvents(bench.owner(), bench.company(), "webhook.refused"))
            .anySatisfy(event -> assertThat(event.toString()).contains("SOURCE_RATE"));

        // Not a UUID, or a short form of one: no system, nothing counted.
        assertThat(deliver("not-a-uuid", "x")).isEqualTo(404);
        assertThat(deliver("1-2-3-4-5", "x")).isEqualTo(404);
    }

    @Test
    void aRotationThatRevokesThePreviousSecretRefusesItAtOnce() {
        Bench bench = bench(false);
        Hook hook = hook(bench);
        assertThat(deliver(hook.id().toString(), hook.secret())).isEqualTo(202);

        JsonNode rotated = bench.admin().post(bench.path("/systems/" + hook.id() + "/webhook/rotate"),
                Map.of("revokePrevious", true)).json();
        String newSecret = rotated.get("secret").asString();
        // Null, which the API leaves out.
        assertThat(rotated.path("previousUntil").isMissingNode() || rotated.path("previousUntil").isNull()).isTrue();

        assertThat(deliver(hook.id().toString(), hook.secret())).isEqualTo(401);
        assertThat(deliver(hook.id().toString(), newSecret)).isEqualTo(202);
        assertThat(auditEvents(bench.owner(), bench.company(), "system.webhook_secret_rotated")).singleElement()
            .satisfies(event -> assertThat(event.get("details").get("revokedPrevious").asBoolean()).isTrue());

        // Without the option the rotation keeps the replaced secret for 24 hours.
        JsonNode kept = bench.admin().post(bench.path("/systems/" + hook.id() + "/webhook/rotate"), null).json();
        assertThat(kept.get("previousUntil").isNull()).isFalse();
        assertThat(deliver(hook.id().toString(), newSecret)).isEqualTo(202);
    }

    // ---- BODY_SIGNATURE (ADR-0136) -----------------------------------------------------------------------------------

    /** A secret the sender made. */
    private static final String SENDERS_SECRET = "test-senders-own-secret-0001";

    private static final Map<String, Object> LINEAR = Map.of("header", "Linear-Signature", "deliveryIdHeader",
            "Linear-Delivery", "timestamp", "/webhookTimestamp");

    private UUID signedHook(Bench bench, Map<String, Object> signature) {
        ApiResponse created = bench.admin().post(bench.path("/systems"), Map.of("name", unique("Signed"), "kind",
                "WEBHOOK", "webhook", Map.of("scheme", "BODY_SIGNATURE", "signature", signature, "mapping",
                        Map.of("event", "/type"))));
        assertThat(created.status()).as("%s", created).isEqualTo(201);
        // Tinfirm's own secret first, for a sender that takes one.
        assertThat(created.json().get("webhook").get("secret").asString()).startsWith("whsec_");
        UUID id = UUID.fromString(created.json().get("id").asString());
        ApiResponse entered = bench.admin().post(bench.path("/systems/" + id + "/webhook/rotate"),
                Map.of("secret", SENDERS_SECRET, "revokePrevious", true));
        assertThat(entered.status()).as("%s", entered).isEqualTo(200);
        assertThat(entered.toString()).doesNotContain(SENDERS_SECRET);
        return id;
    }

    private static String hex(String secret, String body) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal(body.getBytes(StandardCharsets.UTF_8)));
        }
        catch (GeneralSecurityException ex) {
            throw new IllegalStateException(ex);
        }
    }

    private static String linear(Instant at) {
        return "{\"type\":\"Issue\",\"action\":\"create\",\"nonce\":\"" + UUID.randomUUID() + "\",\"webhookTimestamp\":"
                + at.toEpochMilli() + "}";
    }

    private ApiResponse signed(UUID systemId, String body, String signature, String deliveryId) {
        HttpResponse<String> answer = exchange(HttpRequest
            .newBuilder(URI.create("http://localhost:" + port + "/api/hooks/" + systemId))
            .timeout(Duration.ofSeconds(20))
            .header("Content-Type", "application/json; charset=utf-8")
            .header("Linear-Signature", signature)
            .header("Linear-Delivery", deliveryId)
            .POST(HttpRequest.BodyPublishers.ofString(body))
            .build());
        return new ApiResponse(answer.statusCode(), answer.headers(), answer.body());
    }

    @Test
    void aDeliverySignedInTheSendersOwnSchemeIsTakenOncePerIdAndPerBody() {
        Bench bench = bench(false);
        UUID hook = signedHook(bench, LINEAR);
        String body = linear(Instant.now());

        ApiResponse first = signed(hook, body, hex(SENDERS_SECRET, body), "d-1");
        assertThat(first.status()).as("%s", first).isEqualTo(202);
        assertThat(first.json().get("deliveryId").asString()).isEqualTo("d-1");
        // The sender tries again, and a captured body comes under an id nobody signed: once each.
        assertThat(signed(hook, body, hex(SENDERS_SECRET, body), "d-1").json().get("duplicate").asBoolean()).isTrue();
        assertThat(signed(hook, body, hex(SENDERS_SECRET, body), "d-2").json().get("duplicate").asBoolean()).isTrue();
        // The same id with another body, as a sender's second try that says when it was sent: once.
        String again = linear(Instant.now());
        assertThat(signed(hook, again, hex(SENDERS_SECRET, again), "d-1").json().get("duplicate").asBoolean()).isTrue();
        assertThat(signed(hook, again, hex(SENDERS_SECRET, again), "d-3").status()).isEqualTo(202);

        JsonNode items = bench.admin().get(bench.path("/systems/" + hook + "/webhook/deliveries")).json().get("items");
        assertThat(items).hasSize(2).allSatisfy(item -> assertThat(item.get("signedAt").isNull()).isFalse());
        assertThat(auditEvents(bench.owner(), bench.company(), "system.webhook_secret_rotated")).singleElement()
            .satisfies(event -> {
                assertThat(event.get("details").get("entered").asBoolean()).isTrue();
                assertThat(event.toString()).doesNotContain(SENDERS_SECRET);
            });
    }

    @Test
    void aSignedBodyIsRefusedWithAnotherKeyOutsideTheWindowAndWithoutItsTime() {
        Bench bench = bench(false);
        UUID hook = signedHook(bench, LINEAR);

        String now = linear(Instant.now());
        assertThat(signed(hook, now, hex("another secret of 16", now), "d-1").status()).isEqualTo(401);
        assertThat(signed(hook, now + " ", hex(SENDERS_SECRET, now), "d-1").status()).isEqualTo(401);
        String old = linear(Instant.now().minusSeconds(600));
        assertThat(signed(hook, old, hex(SENDERS_SECRET, old), "d-1").status()).isEqualTo(401);
        String untimed = "{\"type\":\"Issue\"}";
        assertThat(signed(hook, untimed, hex(SENDERS_SECRET, untimed), "d-1").status()).isEqualTo(401);
        assertThat(signed(hook, "[1]", hex(SENDERS_SECRET, "[1]"), "d-1").status()).isEqualTo(400);

        assertThat(bench.admin().get(bench.path("/systems/" + hook + "/webhook/deliveries")).json().get("items"))
            .isEmpty();
        assertThat(auditEvents(bench.owner(), bench.company(), "webhook.refused"))
            .extracting(event -> event.get("details").get("reason").asString())
            .containsExactlyInAnyOrder("SIGNATURE", "WINDOW", "TIMESTAMP");
        // Refused deliveries used nothing up: the right one is taken.
        assertThat(signed(hook, now, hex(SENDERS_SECRET, now), "d-1").status()).isEqualTo(202);
    }

    @Test
    void theSignaturesSettingsAreCheckedKeptAndReplacedWhole() {
        Bench bench = bench(false);
        UUID hook = signedHook(bench, LINEAR);
        String path = bench.path("/systems/" + hook);
        JsonNode signature = bench.admin().get(path).json().get("webhook").get("signature");
        assertThat(signature.get("header").asString()).isEqualTo("Linear-Signature");
        assertThat(signature.get("encoding").asString()).isEqualTo("HEX");
        assertThat(signature.get("timestamp").asString()).isEqualTo("/webhookTimestamp");

        // A change of something else keeps it; its own change replaces the whole of it.
        assertThat(bench.admin().patch(path, Map.of("webhook", Map.of("maxPerMinute", 30))).status()).isEqualTo(200);
        assertThat(bench.admin().get(path).json().get("webhook").get("signature")).isEqualTo(signature);
        ApiResponse changed = bench.admin().patch(path, Map.of("webhook", Map.of("signature", Map.of("header",
                "X-Hub-Signature", "prefix", "sha256=", "encoding", "BASE64"))));
        assertThat(changed.status()).as("%s", changed).isEqualTo(200);
        JsonNode replaced = changed.json().get("webhook").get("signature");
        assertThat(replaced.get("prefix").asString()).isEqualTo("sha256=");
        assertThat(replaced.get("encoding").asString()).isEqualTo("BASE64");
        assertThat(replaced.path("timestamp").isMissingNode() || replaced.path("timestamp").isNull()).isTrue();

        for (Map<String, Object> bad : List.<Map<String, Object>>of(Map.of("header", "Authorization"),
                Map.of("header", "Content-Type"), Map.of("header", "X Signature"),
                Map.of("header", "X-Signature", "prefix", "a,b"),
                Map.of("header", "X-Signature", "deliveryIdHeader", "x-signature"),
                Map.of("header", "X-Signature", "timestamp", "webhookTimestamp"))) {
            assertThat(bench.admin().patch(path, Map.of("webhook", Map.of("signature", bad))).status()).as("%s", bad)
                .isEqualTo(400);
        }
        // Another scheme has none, and going back needs it again.
        assertThat(bench.admin().patch(path, Map.of("webhook", Map.of("scheme", "STANDARD", "signature", LINEAR)))
            .status()).isEqualTo(400);
        assertThat(bench.admin().patch(path, Map.of("webhook", Map.of("scheme", "STANDARD"))).json().get("webhook")
            .path("signature").path("header").isMissingNode()).isTrue();
        assertThat(bench.admin().patch(path, Map.of("webhook", Map.of("scheme", "BODY_SIGNATURE"))).status())
            .isEqualTo(400);
        // A secret that Standard Webhooks cannot use, and one too short for any scheme.
        assertThat(bench.admin().post(path + "/webhook/rotate", Map.of("secret", SENDERS_SECRET)).status())
            .isEqualTo(400);
        assertThat(bench.admin().post(path + "/webhook/rotate", Map.of("secret", "short")).status()).isEqualTo(400);
    }
}
