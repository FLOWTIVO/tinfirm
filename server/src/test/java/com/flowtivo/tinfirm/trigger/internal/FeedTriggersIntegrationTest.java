package com.flowtivo.tinfirm.trigger.internal;

import static com.flowtivo.tinfirm.support.TestTriggers.withModel;
import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.absent;
import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.get;
import static com.github.tomakehurst.wiremock.client.WireMock.getRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlPathEqualTo;
import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.function.BooleanSupplier;

import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import com.flowtivo.tinfirm.chat.ChatTestBench;
import com.flowtivo.tinfirm.shared.security.SystemContext;
import com.flowtivo.tinfirm.support.ApiClient;
import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.FakeRunner;
import com.flowtivo.tinfirm.support.StubServers;
import com.github.tomakehurst.wiremock.WireMockServer;

import tools.jackson.databind.JsonNode;

/**
 * A feed as a trigger's source (ADR-0129): a {@code FEED} system, whose URL is its base URL and which Tinfirm reads
 * itself, and its {@code FEED} triggers. Its registration (no secret, no URL to post to, no account), its checks and
 * its test; a first read that records the feed as it is and fires nothing, then one delivery per new item, which fires
 * the system's feed triggers as a posted delivery fires a webhook's; a {@code 304} to the last read's {@code ETag}; a
 * failure said on the deliveries' page; no read without an active trigger; a pause, the company's stop and a new URL
 * that deliver nothing of what they missed, also when no read sees them; a trigger of either source on the other's
 * system refused; and more feeds than a tick reads, read in turn. TEST FIXTURE ONLY.
 */
class FeedTriggersIntegrationTest extends ChatTestBench {

    private static final WireMockServer FEEDS = new WireMockServer(StubServers.options().dynamicPort());

    private static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();

    private static final Duration NONE_WITHIN = Duration.ofSeconds(2);

    static {
        FEEDS.start();
    }

    @AfterAll
    static void stopFeeds() {
        FEEDS.stop();
    }

    @Autowired
    private FeedPolls polls;

    @Test
    void aFeedFiresItsTriggersOncePerNewItem() {
        Bench bench = bench(true);
        try (FakeRunner runner = companyHost(bench, 2)) {
            String path = "/" + unique("cve") + "/feed.xml";
            String url = "http://localhost:" + FEEDS.port() + path;
            serve(path, "\"v1\"", rss(item("CVE-2026-0001", "OpenSSL: a flaw in the handshake", "Mon, 14 Dec 2026"
                    + " 10:00:00 GMT")));

            // The admin registers the feed by its URL: no secret, no URL to post to, read every 5 minutes.
            ApiResponse created = bench.admin().post(bench.path("/systems"), Map.of("name", unique("CVEs"), "kind",
                    "FEED", "baseUrl", url));
            assertThat(created.status()).as("%s", created).isEqualTo(201);
            UUID systemId = UUID.fromString(created.json().get("id").asString());
            assertThat(created.json().get("kind").asString()).isEqualTo("FEED");
            assertThat(created.json().get("baseUrl").asString()).isEqualTo(url);
            assertThat(created.json().get("webhook")).isNull();
            assertThat(created.json().get("receivesData").asBoolean()).isFalse();
            assertThat(created.json().get("pollIntervalSeconds").asInt()).isEqualTo(300);

            // Its test reads it as its poll does; it has no secret to rotate, nobody may post to it, and it takes no
            // account: it is not on a member's accounts page.
            JsonNode tested = bench.admin().post(bench.path("/systems/" + systemId + "/test"), Map.of()).json();
            assertThat(tested.get("ok").asBoolean()).as("%s", tested).isTrue();
            assertThat(tested.get("message").asString()).isEqualTo("Read 1 item of \"CVE feed\" (RSS 2.0)");
            assertThat(bench.admin().post(bench.path("/systems/" + systemId + "/test?credentialId=" + UUID.randomUUID()),
                    Map.of()).status()).as("a feed holds no credential").isEqualTo(404);
            assertThat(bench.admin().post(bench.path("/systems/" + systemId + "/webhook/rotate"), Map.of())
                .problemCode()).isEqualTo("SYSTEM_KIND_INVALID");
            assertThat(post(systemId, "{\"id\":\"forged\"}")).isEqualTo(404);
            assertThat(bench.member().get(bench.path("/me/accounts")).json().toString())
                .doesNotContain(systemId.toString());
            assertThat(bench.member().put(bench.path("/me/accounts/" + systemId + "/token"), Map.of("token", "t"))
                .problemCode()).isEqualTo("SYSTEM_KIND_INVALID");

            // Without an active trigger it is not read.
            assertThat(read(bench, systemId).status()).isEqualTo("IDLE");
            assertThat(FEEDS.countRequestsMatching(getRequestedFor(urlPathEqualTo(path)).build()).getCount()).isOne();

            // The trigger: a feed trigger, with a condition on the item's categories; one event, DELIVERED.
            String[] agent = agent(bench.member(), bench, "CVE agent", List.of());
            ApiResponse trigger = trigger(bench.member(), bench, "FEED", systemId, agent[0],
                    List.of(Map.of("pointer", "/category", "op", "IN", "values", List.of("critical", "high"))));
            assertThat(trigger.status()).as("%s", trigger).isEqualTo(201);
            UUID triggerId = UUID.fromString(trigger.json().get("id").asString());
            assertThat(trigger.json().get("source").asString()).isEqualTo("FEED");
            assertThat(trigger.json().get("events")).singleElement()
                .satisfies(event -> assertThat(event.get("event").asString()).isEqualTo("DELIVERED"));

            // The first read records the feed as it is and fires nothing: the item was there before the trigger.
            FeedPolls.Outcome seeded = read(bench, systemId);
            assertThat(seeded).isEqualTo(new FeedPolls.Outcome("SEEDED", 1, 0, 0, null));
            runner.expectNone("run.assign", NONE_WITHIN);

            // Two new items: each is a delivery; the critical one, by its second category, fires the trigger.
            serve(path, "\"v2\"", rss(item("CVE-2026-0003", "libxml2: an overflow", "Wed, 16 Dec 2026 10:00:00 GMT",
                    "low"), item("CVE-2026-0002", "OpenSSH: a <b>bypass</b> &amp; more", "Tue, 15 Dec 2026"
                            + " 10:00:00 GMT", "openssh", "critical"), item("CVE-2026-0001", "OpenSSL: a flaw in the handshake",
                                    "Mon, 14 Dec 2026 10:00:00 GMT")));
            FeedPolls.Outcome read = read(bench, systemId);
            assertThat(read).isEqualTo(new FeedPolls.Outcome("READ", 3, 2, 1, null));
            JsonNode assign = runner.expect("run.assign");
            assertThat(assign.get("prompt").asString()).contains("A new item of the feed", "CVE-2026-0002",
                    "OpenSSH: a bypass & more", "Check our exposure.");
            Map<String, Object> conversation = rows(bench.id(), "SELECT place, place_ref::text AS ref FROM"
                    + " conversation WHERE trigger_id = ?", triggerId).getFirst();
            assertThat(conversation).containsEntry("place", "WEBHOOK");
            assertThat((String) conversation.get("ref")).contains("CVE-2026-0002");

            // The deliveries' page: the items as deliveries, oldest first delivered, and how the feed is read.
            JsonNode deliveries = bench.admin().get(bench.path("/systems/" + systemId + "/webhook/deliveries")).json();
            assertThat(deliveries.get("items")).hasSize(2);
            assertThat(deliveries.get("items").get(0).get("deliveryId").asString()).isEqualTo("CVE-2026-0003");
            assertThat(deliveries.get("items").get(0).get("status").asString()).isEqualTo("NO_TRIGGER");
            assertThat(deliveries.get("items").get(1).get("deliveryId").asString()).isEqualTo("CVE-2026-0002");
            assertThat(deliveries.get("items").get(1).get("status").asString()).isEqualTo("FIRED");
            JsonNode body = deliveries.get("items").get(1).get("body");
            assertThat(body.get("link").asString()).isEqualTo("https://cve.example/CVE-2026-0002");
            assertThat(body.get("category").asString()).isEqualTo("openssh");
            assertThat(body.get("categories")).hasSize(2);
            assertThat(body.get("feed").get("url").asString()).isEqualTo(url);
            JsonNode feed = deliveries.get("feed");
            assertThat(feed.get("reading").asBoolean()).isTrue();
            assertThat(feed.get("items").asInt()).isEqualTo(3);
            assertThat(feed.get("failures").asInt()).isZero();
            assertThat(text(feed, "seededAt")).isNotNull();
            assertThat(text(feed, "nextReadAt")).isNotNull();

            // The same feed again: 304 to its ETag, nothing delivered twice.
            FEEDS.stubFor(get(urlPathEqualTo(path)).atPriority(1).withHeader("If-None-Match", equalTo("\"v2\""))
                .willReturn(aResponse().withStatus(304)));
            assertThat(read(bench, systemId).status()).isEqualTo("NOT_MODIFIED");

            // A failure: said on the deliveries' page until a read succeeds.
            FEEDS.stubFor(get(urlPathEqualTo(path)).atPriority(1).willReturn(aResponse().withStatus(500)));
            FeedPolls.Outcome failed = read(bench, systemId);
            assertThat(failed.status()).isEqualTo("FAILED");
            assertThat(failed.error()).isEqualTo("The feed answered 500");
            JsonNode afterFailure = bench.admin().get(bench.path("/systems/" + systemId + "/webhook/deliveries"))
                .json()
                .get("feed");
            assertThat(afterFailure.get("lastError").asString()).isEqualTo("The feed answered 500");
            assertThat(afterFailure.get("failures").asInt()).isOne();
            runner.assertFramesValid();
        }
    }

    @Test
    void aPauseTheCompanysStopAndANewUrlDeliverNothingOfWhatTheyMissed() {
        Bench bench = bench(true);
        String path = "/" + unique("advisories") + "/feed.atom";
        String url = "http://localhost:" + FEEDS.port() + path;
        serveAtom(path, "GHSA-1");
        ApiResponse created = bench.admin().post(bench.path("/systems"), Map.of("name", unique("Advisories"), "kind",
                "FEED", "baseUrl", url, "pollIntervalSeconds", 600));
        assertThat(created.status()).as("%s", created).isEqualTo(201);
        assertThat(created.json().get("pollIntervalSeconds").asInt()).isEqualTo(600);
        UUID systemId = UUID.fromString(created.json().get("id").asString());
        String[] agent = agent(bench.member(), bench, "Advisory agent", List.of());
        assertThat(trigger(bench.member(), bench, "FEED", systemId, agent[0], List.of()).status()).isEqualTo(201);
        assertThat(read(bench, systemId).status()).isEqualTo("SEEDED");

        // Paused: not read, and what the feed lists meanwhile never fires.
        assertThat(bench.owner().post(bench.path("/systems/" + systemId + "/pause"), Map.of("reason", "Noise",
                "stopRunning", false)).status()).isEqualTo(200);
        serveAtom(path, "GHSA-2", "GHSA-1");
        assertThat(read(bench, systemId).status()).isEqualTo("PAUSED");
        assertThat(bench.admin().get(bench.path("/systems/" + systemId + "/webhook/deliveries")).json().get("feed")
            .get("reading").asBoolean()).isFalse();
        assertThat(bench.owner().post(bench.path("/systems/" + systemId + "/resume"), Map.of()).status())
            .isEqualTo(200);
        assertThat(read(bench, systemId)).isEqualTo(new FeedPolls.Outcome("SEEDED", 2, 0, 0, null));
        serveAtom(path, "GHSA-3", "GHSA-2", "GHSA-1");
        assertThat(read(bench, systemId).delivered()).isOne();
        assertThat(deliveries(bench.id(), systemId)).containsExactly("urn:ghsa:GHSA-3");

        // The company's stop: the feed is read, its new items recorded and never delivered.
        assertThat(bench.owner().post(bench.path("/runs-stop"), Map.of("reason", "Incident")).status())
            .isEqualTo(200);
        serveAtom(path, "GHSA-4", "GHSA-3", "GHSA-2", "GHSA-1");
        assertThat(read(bench, systemId)).isEqualTo(new FeedPolls.Outcome("READ", 4, 0, 0, null));
        // The lift arms the trigger again (T16): an item the next read finds may be from the stop, so it is delivered
        // and fires nothing; the read after it fires again.
        assertThat(bench.owner().delete(bench.path("/runs-stop")).status()).isEqualTo(200);
        serveAtom(path, "GHSA-5", "GHSA-4", "GHSA-3", "GHSA-2", "GHSA-1");
        assertThat(read(bench, systemId).delivered()).isOne();
        assertThat(deliveries(bench.id(), systemId)).containsExactly("urn:ghsa:GHSA-3", "urn:ghsa:GHSA-5");
        serveAtom(path, "GHSA-6", "GHSA-5", "GHSA-4", "GHSA-3", "GHSA-2", "GHSA-1");
        assertThat(read(bench, systemId).delivered()).isOne();
        assertThat(fired(bench.id(), systemId)).containsExactly("urn:ghsa:GHSA-3", "urn:ghsa:GHSA-6");

        // A pause and a resume between two reads, which no read sees: the resume arms the trigger again, so what the
        // next read finds fires nothing.
        assertThat(bench.owner().post(bench.path("/systems/" + systemId + "/pause"), Map.of("reason", "Noise",
                "stopRunning", false)).status()).isEqualTo(200);
        assertThat(bench.owner().post(bench.path("/systems/" + systemId + "/resume"), Map.of()).status())
            .isEqualTo(200);
        serveAtom(path, "GHSA-7", "GHSA-6", "GHSA-5", "GHSA-4", "GHSA-3", "GHSA-2", "GHSA-1");
        assertThat(read(bench, systemId).delivered()).isOne();
        serveAtom(path, "GHSA-8", "GHSA-7", "GHSA-6", "GHSA-5", "GHSA-4", "GHSA-3", "GHSA-2", "GHSA-1");
        assertThat(read(bench, systemId).delivered()).isOne();
        assertThat(fired(bench.id(), systemId)).containsExactly("urn:ghsa:GHSA-3", "urn:ghsa:GHSA-6",
                "urn:ghsa:GHSA-8");

        // A new URL is another feed, read first as it is; one changed while a read of the old URL waits for its answer
        // delivers nothing of the old URL's.
        String otherPath = "/" + unique("other") + "/feed.atom";
        serveAtom(otherPath, "GHSA-90");
        FEEDS.stubFor(get(urlPathEqualTo(path)).atPriority(1).willReturn(aResponse().withStatus(200)
            .withFixedDelay(3000)
            .withHeader("Content-Type", "application/atom+xml")
            .withBody(atom("GHSA-9", "GHSA-8"))));
        long before = requests(path);
        CompletableFuture<FeedPolls.Outcome> slow = CompletableFuture.supplyAsync(() -> read(bench, systemId));
        await(() -> requests(path) > before);
        ApiResponse moved = bench.admin().patch(bench.path("/systems/" + systemId), Map.of("baseUrl",
                "http://localhost:" + FEEDS.port() + otherPath));
        assertThat(moved.status()).as("%s", moved).isEqualTo(200);
        assertThat(moved.json().get("baseUrl").asString()).endsWith(otherPath);
        assertThat(slow.join().delivered()).isZero();
        assertThat(read(bench, systemId).status()).isEqualTo("SEEDED");
        assertThat(deliveries(bench.id(), systemId)).hasSize(5).doesNotContain("urn:ghsa:GHSA-9", "urn:ghsa:GHSA-90");
    }

    @Test
    void aFeedsSettingsAreChecked() {
        Bench bench = bench(false);
        String url = "http://localhost:" + FEEDS.port() + "/" + unique("checked") + "/feed.xml";
        // A feed needs its URL; a URL with credentials or a fragment, or of another scheme, is refused; so are a
        // webhook's settings and a poll interval outside 30 to 3600 seconds.
        assertThat(register(bench, null, null).problemCode()).isEqualTo("INVALID_BASE_URL");
        assertThat(register(bench, "http://user:secret@localhost:" + FEEDS.port() + "/feed.xml", null).problemCode())
            .isEqualTo("INVALID_BASE_URL");
        assertThat(register(bench, url + "#top", null).problemCode()).isEqualTo("INVALID_BASE_URL");
        assertThat(register(bench, "ftp://localhost/feed.xml", null).problemCode()).isEqualTo("INVALID_BASE_URL");
        assertThat(bench.admin().post(bench.path("/systems"), Map.of("name", unique("Feed"), "kind", "FEED",
                "baseUrl", url, "webhook", Map.of("scheme", "STANDARD", "mapping", Map.of()))).problemCode())
            .isEqualTo("VALIDATION_FAILED");
        assertThat(register(bench, url, 10).problemCode()).isEqualTo("VALIDATION_FAILED");
        // A webhook that senders post to has no poll interval.
        assertThat(bench.admin().post(bench.path("/systems"), Map.of("name", unique("Hook"), "kind", "WEBHOOK",
                "webhook", Map.of("scheme", "STANDARD", "mapping", Map.of()), "pollIntervalSeconds", 300))
            .problemCode()).isEqualTo("VALIDATION_FAILED");

        // Its URL is kept as given, and changes with its poll interval; a webhook's base URL never does.
        ApiResponse feed = register(bench, url + "?lang=en", null);
        assertThat(feed.status()).as("%s", feed).isEqualTo(201);
        assertThat(feed.json().get("baseUrl").asString()).isEqualTo(url + "?lang=en");
        String feedId = feed.json().get("id").asString();
        ApiResponse changed = bench.admin().patch(bench.path("/systems/" + feedId), Map.of("baseUrl", url + "/",
                "pollIntervalSeconds", 900));
        assertThat(changed.status()).as("%s", changed).isEqualTo(200);
        assertThat(changed.json().get("baseUrl").asString()).isEqualTo(url + "/");
        assertThat(changed.json().get("pollIntervalSeconds").asInt()).isEqualTo(900);
        assertThat(bench.admin().patch(bench.path("/systems/" + feedId), Map.of("baseUrl", "ftp://localhost/feed"))
            .problemCode()).isEqualTo("INVALID_BASE_URL");
        ApiResponse hook = bench.admin().post(bench.path("/systems"), Map.of("name", unique("Hook"), "kind",
                "WEBHOOK", "webhook", Map.of("scheme", "STANDARD", "mapping", Map.of())));
        assertThat(hook.status()).as("%s", hook).isEqualTo(201);
        UUID hookId = UUID.fromString(hook.json().get("id").asString());
        assertThat(bench.admin().patch(bench.path("/systems/" + hookId), Map.of("baseUrl", url)).problemCode())
            .isEqualTo("SYSTEM_KIND_INVALID");

        // A feed trigger reads a feed, and a webhook trigger a webhook; a feed trigger's one event has no value.
        String[] agent = agent(bench.member(), bench, "Feed agent", List.of());
        UUID feedSystem = UUID.fromString(feedId);
        assertThat(trigger(bench.member(), bench, "FEED", hookId, agent[0], List.of()).problemCode())
            .isEqualTo("SYSTEM_KIND_INVALID");
        assertThat(trigger(bench.member(), bench, "WEBHOOK", feedSystem, agent[0], List.of()).problemCode())
            .isEqualTo("SYSTEM_KIND_INVALID");
        Map<String, Object> valued = triggerBody(bench.member(), bench, "FEED", feedSystem, agent[0], List.of());
        valued.put("events", List.of(Map.of("event", "DELIVERED", "value", "critical")));
        assertThat(bench.member().post(bench.path("/triggers"), withModel(valued)).problemCode())
            .isEqualTo("INVALID_TRIGGER");

        // A test of a feed whose document is no feed says why.
        String page = "/" + unique("page") + "/index.html";
        FEEDS.stubFor(get(urlPathEqualTo(page)).willReturn(aResponse().withStatus(200)
            .withHeader("Content-Type", "text/html")
            .withBody("<html><body>Hello</body></html>")));
        ApiResponse notAFeed = register(bench, "http://localhost:" + FEEDS.port() + page, null);
        JsonNode tested = bench.admin().post(bench.path("/systems/" + notAFeed.json().get("id").asString()
                + "/test"), Map.of()).json();
        assertThat(tested.get("ok").asBoolean()).isFalse();
        assertThat(tested.get("message").asString())
            .isEqualTo("The document is not an RSS, Atom or JSON feed: its root is <html>");
    }

    @Test
    void moreFeedsThanATickReadsAreReadInTurn() {
        Bench bench = bench(true);
        String[] agent = agent(bench.member(), bench, "Many feeds' agent", List.of());
        List<String> paths = new ArrayList<>();
        for (int feed = 0; feed <= FeedPolls.BATCH; feed++) {
            String path = "/" + unique("many") + "/feed.atom";
            serveAtom(path, "GHSA-1");
            ApiResponse created = register(bench, "http://localhost:" + FEEDS.port() + path, null);
            assertThat(created.status()).as("%s", created).isEqualTo(201);
            assertThat(trigger(bench.member(), bench, "FEED",
                    UUID.fromString(created.json().get("id").asString()), agent[0], List.of()).status())
                .isEqualTo(201);
            paths.add(path);
        }
        // The feeds a tick read are not due at the next one, which so gets to the others; the feeds of the tests
        // before this one may take a few places.
        for (int tick = 0; tick < 3; tick++) {
            polls.readDue();
        }
        assertThat(paths).allSatisfy(path -> assertThat(requests(path)).as(path).isOne());
    }

    @Test
    void aFeedWithoutAnActiveTriggerIsReadOnceMoreToForgetItsSeeding() {
        Bench bench = bench(true);
        String path = "/" + unique("idle") + "/feed.atom";
        serveAtom(path, "GHSA-1");
        UUID systemId = UUID.fromString(register(bench, "http://localhost:" + FEEDS.port() + path, null).json()
            .get("id")
            .asString());
        String[] agent = agent(bench.member(), bench, "Idle feed's agent", List.of());
        ApiResponse trigger = trigger(bench.member(), bench, "FEED", systemId, agent[0], List.of());
        assertThat(trigger.status()).as("%s", trigger).isEqualTo(201);
        assertThat(read(bench, systemId).status()).isEqualTo("SEEDED");
        assertThat(bench.member().delete(bench.path("/triggers/" + trigger.json().get("id").asString())).status())
            .isEqualTo(204);

        due(bench, systemId);
        polls.readDue();
        assertThat(seeded(bench, systemId)).as("a tick forgot the seeding").isFalse();
        // Once is enough: it is not due again without a trigger, whatever its time.
        due(bench, systemId);
        assertThat(isDue(bench, systemId)).isFalse();
        assertThat(requests(path)).isOne();
    }

    // ---- helpers -----------------------------------------------------------------------------------------------------

    @Test
    void aFeedThatIsNotPublicIsReadWithItsToken() {
        String path = "/private-" + UUID.randomUUID() + ".xml";
        String url = FEEDS.baseUrl() + path;
        Bench bench = bench(true);
        FEEDS.stubFor(get(urlPathEqualTo(path)).willReturn(aResponse().withStatus(401)));
        FEEDS.stubFor(get(urlPathEqualTo(path)).withHeader("Authorization", equalTo("Bearer glpat-1"))
            .willReturn(aResponse().withBody(rss(item("A-1", "First", "Mon, 14 Dec 2026 10:00:00 GMT")))));
        UUID systemId = UUID.fromString(register(bench, url, null).json().get("id").asString());
        String token = bench.path("/systems/" + systemId + "/feed/token");
        String test = bench.path("/systems/" + systemId + "/test");

        assertThat(bench.admin().post(test, Map.of()).json().get("message").asString())
            .contains("401", "An admin can store its token");
        assertThat(bench.member().put(token, Map.of("scheme", "BEARER", "token", "x")).status()).isEqualTo(403);
        assertThat(bench.admin().delete(token).status()).isEqualTo(404);

        // Stored: never answered, and seen only by whoever manages the feed.
        ApiResponse stored = bench.admin().put(token, Map.of("scheme", "BEARER", "token", " glpat-1 "));
        assertThat(stored.status()).as("%s", stored).isEqualTo(200);
        assertThat(stored.json().get("feedToken").get("scheme").asString()).isEqualTo("BEARER");
        assertThat(stored.json().get("feedToken").hasNonNull("setAt")).isTrue();
        assertThat(stored.toString()).doesNotContain("glpat-1");
        assertThat(bench.member().get(bench.path("/systems/" + systemId)).json().hasNonNull("feedToken"))
            .isFalse();
        assertThat(bench.admin().post(test, Map.of()).json().get("ok").asBoolean()).isTrue();

        // A refused token is said as such; the feed's other ways to take one, a password with its spaces.
        bench.admin().put(token, Map.of("scheme", "BEARER", "token", "wrong"));
        assertThat(bench.admin().post(test, Map.of()).json().get("message").asString())
            .contains("401", "does not accept the token");
        FEEDS.stubFor(get(urlPathEqualTo(path)).withBasicAuth("ann", " p:ä ").willReturn(aResponse()
            .withBody(rss())));
        bench.admin().put(token, Map.of("scheme", "BASIC", "username", "ann", "token", " p:ä "));
        assertThat(bench.admin().post(test, Map.of()).json().get("ok").asBoolean()).isTrue();
        FEEDS.stubFor(get(urlPathEqualTo(path)).withHeader("PRIVATE-TOKEN", equalTo("t-2"))
            .withHeader("Authorization", absent())
            .willReturn(aResponse().withBody(rss(item("A-1", "First", "Mon, 14 Dec 2026 10:00:00 GMT")))));
        ApiResponse header = bench.admin().put(token, Map.of("scheme", "HEADER", "header", "PRIVATE-TOKEN",
                "token", "t-2"));
        assertThat(header.json().get("feedToken").get("header").asString()).isEqualTo("PRIVATE-TOKEN");
        assertThat(header.json().get("feedToken").hasNonNull("username")).isFalse();
        assertThat(bench.admin().post(test, Map.of()).json().get("ok").asBoolean()).isTrue();

        for (Map<String, String> bad : List.of(Map.of("scheme", "HEADER", "token", "t"),
                Map.of("scheme", "HEADER", "header", "Authorization", "token", "t"),
                Map.of("scheme", "HEADER", "header", "If-None-Match", "token", "t"),
                Map.of("scheme", "BASIC", "token", "t"),
                Map.of("scheme", "BASIC", "username", "a:b", "token", "t"),
                Map.of("scheme", "BEARER", "username", "ann", "token", "t"),
                Map.of("scheme", "BEARER", "token", "a\nb"), Map.of("scheme", "BEARER", "token", "ä"),
                Map.of("scheme", "BEARER", "token", "  "))) {
            ApiResponse refused = bench.admin().put(token, bad);
            assertThat(refused.problemCode()).as("%s", bad).isEqualTo("VALIDATION_FAILED");
        }

        // The poll sends it too, and its secret is the system's: the Secrets page does not remove it.
        String[] agent = agent(bench.member(), bench, "Private agent", List.of());
        assertThat(trigger(bench.member(), bench, "FEED", systemId, agent[0], List.of()).status()).isEqualTo(201);
        assertThat(read(bench, systemId).status()).isEqualTo("SEEDED");
        UUID secret = secretOf(bench, systemId);
        assertThat(bench.admin().delete(bench.path("/secrets/" + secret)).status()).isEqualTo(409);
        assertThat(bench.admin().get(bench.path("/secrets")).toString()).contains("\"managedBy\":\"a feed's\"");

        // At another path of its origin the feed keeps its token; at another origin it goes, and is not sent.
        String moved = "/moved" + path;
        serve(moved, "\"m1\"", rss());
        assertThat(bench.admin().patch(bench.path("/systems/" + systemId), Map.of("baseUrl",
                FEEDS.baseUrl() + moved)).json().get("feedToken").get("scheme").asString()).isEqualTo("HEADER");
        assertThat(read(bench, systemId).status()).isEqualTo("SEEDED");
        FEEDS.verify(getRequestedFor(urlPathEqualTo(moved)).withHeader("PRIVATE-TOKEN", equalTo("t-2")));
        String elsewhere = "http://127.0.0.1:" + FEEDS.port() + "/elsewhere" + path;
        serve("/elsewhere" + path, "\"e1\"", rss());
        ApiResponse left = bench.admin().patch(bench.path("/systems/" + systemId), Map.of("baseUrl", elsewhere));
        assertThat(left.status()).as("%s", left).isEqualTo(200);
        assertThat(left.json().hasNonNull("feedToken")).isFalse();
        assertThat(read(bench, systemId).status()).isEqualTo("SEEDED");
        FEEDS.verify(getRequestedFor(urlPathEqualTo("/elsewhere" + path)).withHeader("PRIVATE-TOKEN", absent()));
        assertThat(secretsNamed(bench, secret)).isZero();

        // Removed by hand; and with the system.
        bench.admin().put(token, Map.of("scheme", "BEARER", "token", "t-3"));
        assertThat(bench.admin().delete(token).status()).isEqualTo(204);
        assertThat(bench.admin().get(bench.path("/systems/" + systemId)).json().hasNonNull("feedToken")).isFalse();
        bench.admin().put(token, Map.of("scheme", "BEARER", "token", "t-4"));
        UUID last = secretOf(bench, systemId);
        UUID other = UUID.fromString(register(bench, url + "?other", null).json().get("id").asString());
        bench.admin().put(bench.path("/systems/" + other + "/feed/token"), Map.of("scheme", "BEARER", "token",
                "t-5"));
        UUID gone = secretOf(bench, other);
        assertThat(bench.admin().delete(bench.path("/systems/" + other)).status()).isEqualTo(204);
        assertThat(secretsNamed(bench, gone)).isZero();
        assertThat(secretsNamed(bench, last)).isOne();
        assertThat(rows(bench.id(), "SELECT details::text AS details FROM audit_event WHERE company_id = ? AND"
                + " action = 'system.changed'", bench.id()).toString()).contains("feedToken", "feedTokenRemoved")
            .doesNotContain("glpat-1", "t-2", "t-3", "p:ä");
    }

    private static UUID secretOf(Bench bench, UUID systemId) {
        return (UUID) rows(bench.id(), "SELECT feed_secret_id FROM external_system WHERE id = ?", systemId).getFirst()
            .get("feed_secret_id");
    }

    private static long secretsNamed(Bench bench, UUID secretId) {
        return (long) rows(bench.id(), "SELECT count(*) AS n FROM secret WHERE id = ?", secretId).getFirst().get("n");
    }

    private FeedPolls.Outcome read(Bench bench, UUID systemId) {
        FeedPolls.Outcome outcome = SystemContext.callInCompany(bench.id(), () -> polls.read(bench.id(), systemId,
                true));
        assertThat(outcome).as("the read ran").isNotNull();
        return outcome;
    }

    /** As if the time of the feed's next read had come. */
    private static void due(Bench bench, UUID systemId) {
        inCompany(bench.id(), "UPDATE feed_poll SET next_read_at = now() - interval '1 minute' WHERE system_id = ?",
                systemId);
    }

    /** Whether the feed is among those a tick reads. */
    private static boolean isDue(Bench bench, UUID systemId) {
        return !rows(bench.id(), "SELECT system_id FROM feed_poll_due(now(), 500) WHERE system_id = ?", systemId)
            .isEmpty();
    }

    private static boolean seeded(Bench bench, UUID systemId) {
        return !rows(bench.id(), "SELECT system_id FROM feed_poll WHERE system_id = ? AND seeded_at IS NOT NULL",
                systemId).isEmpty();
    }

    private static void serve(String path, String etag, String document) {
        FEEDS.stubFor(get(urlPathEqualTo(path)).atPriority(5).willReturn(aResponse().withStatus(200)
            .withHeader("Content-Type", "application/rss+xml; charset=utf-8")
            .withHeader("ETag", etag)
            .withBody(document)));
    }

    /** An Atom feed of the advisories, newest first, without an ETag; the newest entry for a read without one. */
    private static void serveAtom(String path, String... ids) {
        FEEDS.stubFor(get(urlPathEqualTo(path)).withHeader("If-None-Match", absent())
            .willReturn(aResponse().withStatus(200)
                .withHeader("Content-Type", "application/atom+xml")
                .withBody(atom(ids))));
    }

    private static String atom(String... ids) {
        StringBuilder document = new StringBuilder("<feed xmlns=\"http://www.w3.org/2005/Atom\"><title>Advisories"
                + "</title>");
        for (String id : ids) {
            document.append("<entry><id>urn:ghsa:").append(id).append("</id><title>").append(id)
                .append("</title><link href=\"https://advisories.example/").append(id).append("\"/></entry>");
        }
        return document.append("</feed>").toString();
    }

    /** The feed's requests the stub server has received. */
    private static long requests(String path) {
        return FEEDS.countRequestsMatching(getRequestedFor(urlPathEqualTo(path)).build()).getCount();
    }

    private static void await(BooleanSupplier condition) {
        long until = System.nanoTime() + Duration.ofSeconds(10).toNanos();
        while (!condition.getAsBoolean()) {
            assertThat(System.nanoTime()).as("waited 10 seconds").isLessThan(until);
            try {
                Thread.sleep(20);
            }
            catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException(ex);
            }
        }
    }

    private static String rss(String... items) {
        return "<?xml version=\"1.0\" encoding=\"UTF-8\"?><rss version=\"2.0\"><channel><title>CVE feed</title>"
                + "<link>https://cve.example/</link>" + String.join("", items) + "</channel></rss>";
    }

    private static String item(String id, String title, String date, String... categories) {
        StringBuilder item = new StringBuilder("<item><guid isPermaLink=\"false\">").append(id)
            .append("</guid><title>")
            .append(title.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;"))
            .append("</title><link>https://cve.example/")
            .append(id)
            .append("</link><description>Details of ")
            .append(id)
            .append("</description><pubDate>")
            .append(date)
            .append("</pubDate>");
        for (String category : categories) {
            item.append("<category>").append(category).append("</category>");
        }
        return item.append("</item>").toString();
    }

    private ApiResponse register(Bench bench, @Nullable String url, @Nullable Integer interval) {
        Map<String, Object> body = new HashMap<>();
        body.put("name", unique("Feed"));
        body.put("kind", "FEED");
        if (url != null) {
            body.put("baseUrl", url);
        }
        if (interval != null) {
            body.put("pollIntervalSeconds", interval);
        }
        return bench.admin().post(bench.path("/systems"), body);
    }

    private ApiResponse trigger(ApiClient author, Bench bench, String source, UUID systemId, String agentId,
            List<Map<String, Object>> conditions) {
        return author.post(bench.path("/triggers"), withModel(triggerBody(author, bench, source, systemId, agentId,
                conditions)));
    }

    private Map<String, Object> triggerBody(ApiClient author, Bench bench, String source, UUID systemId,
            String agentId, List<Map<String, Object>> conditions) {
        JsonNode agent = author.get(bench.path("/agents/" + agentId)).json();
        Map<String, Object> body = new HashMap<>();
        body.put("name", unique("CVE trigger"));
        body.put("source", source);
        body.put("systemId", systemId.toString());
        body.put("events", List.of());
        body.put("webhookConditions", conditions);
        body.put("agentId", agentId);
        body.put("agentVersion", agent.get("version").asInt());
        body.put("instruction", "Check our exposure.");
        body.put("accounts", List.of());
        body.put("payerPrincipalId", bench.memberPrincipal().toString());
        body.put("acknowledgeOpenEvents", true);
        return body;
    }

    /** A post to the feed's id as a webhook's URL, as a sender would: not found, a feed has no sender. */
    private int post(UUID systemId, String body) {
        HttpRequest request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/hooks/"
                + systemId))
            .timeout(Duration.ofSeconds(20))
            .header("Content-Type", "application/json")
            .header("X-Tinfirm-Secret", "anything")
            .POST(HttpRequest.BodyPublishers.ofString(body))
            .build();
        try {
            return HTTP.send(request, HttpResponse.BodyHandlers.discarding()).statusCode();
        }
        catch (IOException ex) {
            throw new IllegalStateException(ex);
        }
        catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(ex);
        }
    }

    private static List<Object> deliveries(UUID companyId, UUID systemId) {
        return rows(companyId, "SELECT delivery_id FROM webhook_delivery WHERE system_id = ? ORDER BY received_at",
                systemId).stream()
            .map(row -> row.get("delivery_id"))
            .toList();
    }

    /** The deliveries that fired a trigger. */
    private static List<Object> fired(UUID companyId, UUID systemId) {
        return rows(companyId, "SELECT delivery_id FROM webhook_delivery WHERE system_id = ? AND status = 'FIRED'"
                + " ORDER BY received_at", systemId).stream()
            .map(row -> row.get("delivery_id"))
            .toList();
    }
}
