package com.flowtivo.tinfirm.notification.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.support.ApiClient;
import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.FakePushService;
import com.flowtivo.tinfirm.support.TestConversations;

import tools.jackson.databind.JsonNode;

/**
 * Push notifications (ADR-0133): admins switch them on, which makes the company's key pair once; a member's browsers
 * subscribe, only at a push service Tinfirm knows, ten at most; a message reaches each of them, readable by it alone, and
 * a browser that is gone is forgotten.
 */
class PushNotificationsTest extends NotificationBench {

    static JsonNode pushOn(Bench bench) {
        ApiResponse on = bench.admin().put(bench.path("/notifications/settings"), Map.of("pushEnabled", true));
        assertThat(on.status()).as("%s", on).isEqualTo(200);
        return on.json();
    }

    private static ApiResponse subscribe(ApiClient who, Bench bench, Map<String, Object> subscription) {
        return who.put(bench.path("/me/notifications/devices"), subscription);
    }

    static FakePushService.Browser browser(ApiClient who, Bench bench, String label) {
        FakePushService.Browser browser = FakePushService.browser();
        ApiResponse stored = subscribe(who, bench, browser.subscription(label));
        assertThat(stored.status()).as("%s", stored).isEqualTo(200);
        return browser;
    }

    private static List<String> labels(ApiClient who, Bench bench) {
        return mine(who, bench).get("push").get("devices").valueStream().map(device -> device.get("label").asString())
            .toList();
    }

    @Test
    void theCompanysKeyIsMadeOnceAndNeverShown() {
        Bench bench = bench();
        assertThat(mine(bench.person(), bench).get("push").get("offered").asBoolean()).isFalse();
        assertThat(mine(bench.person(), bench).get("push").path("publicKey").isString()).isFalse();
        assertThat(subscribe(bench.person(), bench, FakePushService.browser().subscription("Firefox")).problemCode())
            .isEqualTo("NOTIFICATION_CHANNEL_OFF");
        JsonNode settings = pushOn(bench);
        assertThat(settings.get("push").get("enabled").asBoolean()).isTrue();
        // What the request leaves out stays as it was.
        assertThat(settings.get("email").get("enabled").asBoolean()).isFalse();
        String key = mine(bench.person(), bench).get("push").get("publicKey").asString();
        assertThat(PushEncryption.isPublicKey(key)).isTrue();
        browser(bench.person(), bench, "Firefox on Linux");

        bench.admin().put(bench.path("/notifications/settings"), Map.of("pushEnabled", false));
        assertThat(mine(bench.person(), bench).get("push").get("offered").asBoolean()).isFalse();
        pushOn(bench);
        assertThat(mine(bench.person(), bench).get("push").get("publicKey").asString()).isEqualTo(key);
        assertThat(labels(bench.person(), bench)).containsExactly("Firefox on Linux");
        assertThat(rows(bench.id(), "SELECT id FROM secret WHERE name LIKE 'NOTIFICATION_PUSH%'")).hasSize(1);
        assertThat(bench.owner().get(bench.path("/secrets")).body()).doesNotContain("NOTIFICATION_PUSH");
        assertThat(auditEvents(bench.owner(), bench.company(), "notification_settings.changed")).hasSize(3)
            .first()
            .satisfies(event -> assertThat(event.get("details").get("pushEnabled").asBoolean()).isTrue());
    }

    @Test
    void aMessageReachesEachBrowserReadableByItAlone() {
        Bench bench = bench();
        pushOn(bench);
        FakePushService.Browser laptop = browser(bench.person(), bench, "Chrome on Windows");
        FakePushService.Browser phone = browser(bench.person(), bench, "Safari on iPhone");
        FakePushService.Browser others = browser(bench.admin(), bench, "Edge on Windows");
        Talk talk = talk(bench);
        assertThat(said(notify(talk, Map.of("title", "Vydáno", "message", "Vše prošlo."))))
            .endsWith("was notified in Tinfirm's inbox, and by push.");
        deliveries.sendDue();
        for (FakePushService.Browser browser : List.of(laptop, phone)) {
            assertThat(browser.messages()).singleElement().satisfies(text -> {
                JsonNode message = JSON.readTree(text);
                assertThat(message.get("web_push").asInt()).isEqualTo(8030);
                assertThat(message.get("notification").get("title").asString())
                    .isEqualTo(bench.agentName() + ": Vydáno");
                assertThat(message.get("notification").get("body").asString()).isEqualTo("Vše prošlo.");
                assertThat(message.get("notification").get("navigate").asString())
                    .endsWith("/c/" + bench.id() + "/conversations/" + talk.id());
            });
            assertThat(browser.requests().getFirst()).satisfies(request -> {
                assertThat(request.getHeader("Content-Encoding")).isEqualTo("aes128gcm");
                assertThat(request.getHeader("Urgency")).isEqualTo("high");
                assertThat(request.getHeader("Topic")).matches("[0-9a-f]{32}");
                assertThat(Long.parseLong(request.getHeader("TTL"))).isBetween(86_000L, 86_400L);
                assertThat(request.getHeader("Authorization")).endsWith(", k="
                        + mine(bench.person(), bench).get("push").get("publicKey").asString());
            });
        }
        assertThat(others.requests()).isEmpty();
        assertThat(states(bench)).containsExactly("PUSH SENT 1");

        // Above Standard only that a message waits.
        TestConversations.securityLevel(bench.id(), talk.id(), "RESTRICTED");
        said(notify(talk, Map.of("title", "Payroll", "message", "Jane earns more.")));
        deliveries.sendDue();
        assertThat(laptop.messages().getLast()).contains("Restricted").doesNotContain("Payroll", "Jane");
    }

    @Test
    void aBrowserThatIsGoneIsForgottenAndABusyServiceTriedAgain() {
        Bench bench = bench();
        pushOn(bench);
        FakePushService.Browser gone = browser(bench.person(), bench, "Old");
        FakePushService.Browser kept = browser(bench.person(), bench, "New");
        gone.answers(410);
        kept.answers(503);
        said(notify(talk(bench), Map.of("message", "One.")));
        deliveries.sendDue();
        assertThat(labels(bench.person(), bench)).containsExactly("New");
        assertThat(states(bench)).containsExactly("PUSH PENDING 1 The browser's push service answered 503");
        kept.answers(201);
        dueNow(bench);
        deliveries.sendDue();
        assertThat(states(bench)).containsExactly("PUSH SENT 2");
        assertThat(gone.requests()).hasSize(1);

        // The last one goes too: the person is reached in the inbox only.
        kept.answers(404);
        ApiResponse test = bench.person().post(bench.path("/me/notifications/test"), Map.of("channel", "PUSH"));
        assertThat(test.json().get("delivered").asBoolean()).isFalse();
        assertThat(labels(bench.person(), bench)).isEmpty();
        assertThat(said(notify(talk(bench), Map.of("message", "Two.")))).endsWith("was notified in Tinfirm's inbox.");
    }

    @Test
    void onlyKnownPushServicesAndAtMostTenBrowsers() {
        Bench bench = bench();
        pushOn(bench);
        for (String endpoint : new String[] { "https://push.example.test/abc", "http://127.0.0.1:8080/abc",
                "https://fcm.googleapis.com.example.test/abc", "https://localhost@example.test/abc",
                "file:///etc/passwd" }) {
            Map<String, Object> subscription = new HashMap<>(FakePushService.browser().subscription("Evil"));
            subscription.put("endpoint", endpoint);
            assertThat(subscribe(bench.person(), bench, subscription).problemCode()).as(endpoint)
                .isEqualTo("PUSH_SERVICE_UNKNOWN");
        }
        Map<String, Object> badKey = new HashMap<>(FakePushService.browser().subscription("Bad"));
        badKey.put("p256dh", "A".repeat(87));
        assertThat(subscribe(bench.person(), bench, badKey).problemCode()).isEqualTo("VALIDATION_FAILED");
        assertThat(labels(bench.person(), bench)).isEmpty();

        for (int i = 1; i <= DeviceStore.MAX + 1; i++) {
            browser(bench.person(), bench, "Browser " + i);
        }
        assertThat(labels(bench.person(), bench)).hasSize(DeviceStore.MAX).doesNotContain("Browser 1");

        // The same browser, used by somebody else now: theirs.
        FakePushService.Browser shared = browser(bench.person(), bench, "Kiosk");
        assertThat(subscribe(bench.admin(), bench, shared.subscription("Kiosk")).status()).isEqualTo(200);
        assertThat(labels(bench.person(), bench)).doesNotContain("Kiosk");
        assertThat(labels(bench.admin(), bench)).containsExactly("Kiosk");
        String id = mine(bench.admin(), bench).get("push").get("devices").get(0).get("id").asString();
        // Nobody removes another's browser.
        assertThat(bench.person().delete(bench.path("/me/notifications/devices/" + id)).status()).isEqualTo(204);
        assertThat(labels(bench.admin(), bench)).containsExactly("Kiosk");
        assertThat(bench.admin().delete(bench.path("/me/notifications/devices/" + id)).status()).isEqualTo(204);
        assertThat(bench.admin().delete(bench.path("/me/notifications/devices/" + UUID.randomUUID())).status())
            .isEqualTo(204);
        assertThat(labels(bench.admin(), bench)).isEmpty();
    }
}
