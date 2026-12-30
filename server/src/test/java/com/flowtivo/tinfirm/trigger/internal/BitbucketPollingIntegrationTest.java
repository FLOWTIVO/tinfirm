package com.flowtivo.tinfirm.trigger.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.FakeBitbucket;
import com.flowtivo.tinfirm.support.TestTriggers;

import tools.jackson.databind.JsonNode;

/**
 * Polling Bitbucket for triggers (ADR-0141), on both editions: a pull request opened, pushed to, given a reviewer and
 * closed, a mention in a comment, which on Data Center only its count tells; what a Bitbucket trigger takes and what it
 * refuses; the pull requests to run one on. TEST FIXTURE ONLY: tokens are test values.
 */
class BitbucketPollingIntegrationTest extends PollingTestSupport {

    private static final String REPOSITORY = "SHOP/web";

    record Bitbucket(FakeBitbucket.Site site, UUID systemId, UUID aliceAccount, FakeBitbucket.Account alice,
            FakeBitbucket.Account carol, FakeBitbucket.Repository web) {
    }

    private Bitbucket bitbucket(Bench bench, String kind) {
        FakeBitbucket.Site site = kind.equals("BITBUCKET_CLOUD") ? FakeBitbucket.cloud() : FakeBitbucket.dataCenter();
        UUID system = createSystem(bench.owner(), bench.company(), unique("Bitbucket"), kind, site.url(), false);
        String token = "test-bitbucket-" + unique("alice");
        FakeBitbucket.Account alice = site.account(token, "alice", "Alice Novak");
        ApiResponse connected = bench.alice().put(bench.path("/me/accounts/" + system + "/token"),
                Map.of("token", token));
        assertThat(connected.status()).as("%s", connected).isEqualTo(200);
        return new Bitbucket(site, system, UUID.fromString(connected.json().get("id").asString()), alice,
                site.person("carol", "Carol Dvorak"), site.repository(REPOSITORY));
    }

    private UUID trigger(Bench bench, Bitbucket bitbucket, String... events) {
        return create(bench.alice(), bench, tracker(bench, unique("Bitbucket"), bitbucket.systemId(),
                bitbucket.aliceAccount(), bench.alicePrincipal(), List.of(events).stream()
                    .map(PollingTestSupport::event)
                    .toList(), "CHANGE_REQUEST", REPOSITORY, null));
    }

    private static Instant ago(long minutes) {
        return Instant.now().minus(Duration.ofMinutes(minutes));
    }

    @ParameterizedTest
    @ValueSource(strings = {"BITBUCKET_CLOUD", "BITBUCKET_DC"})
    void aPullRequestFiresAsItOpensChangesAndCloses(String kind) throws Exception {
        Bench bench = bench();
        Bitbucket bitbucket = bitbucket(bench, kind);
        UUID opened = trigger(bench, bitbucket, "CHANGE_REQUEST_OPENED");
        UUID pushed = trigger(bench, bitbucket, "CHANGE_REQUEST_UPDATED");
        UUID asked = trigger(bench, bitbucket, "ASSIGNED");
        UUID closed = trigger(bench, bitbucket, "CLOSED");
        UUID poll = pollOf(bench, opened);
        FakeBitbucket.Pull old = bitbucket.web().pull("Old", "old", bitbucket.carol(), ago(600));
        for (UUID trigger : List.of(opened, pushed, asked, closed)) {
            armedAgo(bench, trigger, Duration.ofHours(1));
        }
        FakeBitbucket.Pull pull = bitbucket.web().pull("Fix the totals", "fix/totals", bitbucket.carol(), ago(30));
        pass(bench, poll);
        assertThat(firings(bench, opened)).containsExactly("CHANGE_REQUEST_OPENED:STARTED:SHOP/web#2");
        assertThat(firings(bench, pushed)).isEmpty();
        readAgo(bench, poll, Duration.ofMinutes(25));

        pull.push(ago(20));
        pull.review(bitbucket.alice(), ago(19));
        pass(bench, poll);
        assertThat(firings(bench, pushed)).containsExactly("CHANGE_REQUEST_UPDATED:STARTED:SHOP/web#2");
        assertThat(firings(bench, asked)).containsExactly("ASSIGNED:STARTED:SHOP/web#2");
        assertThat(firings(bench, closed)).isEmpty();

        readAgo(bench, poll, Duration.ofMinutes(15));
        assertThat(pass(bench, poll).fired()).isZero();
        pull.merge(ago(5));
        old.merge(ago(4));
        pass(bench, poll);
        assertThat(firings(bench, closed)).contains("CLOSED:STARTED:SHOP/web#2");
        assertThat(firings(bench, opened)).hasSize(1);
    }

    @ParameterizedTest
    @ValueSource(strings = {"BITBUCKET_CLOUD", "BITBUCKET_DC"})
    void aMentionInACommentFiresAndTheNextOneContinues(String kind) throws Exception {
        Bench bench = bench();
        Bitbucket bitbucket = bitbucket(bench, kind);
        UUID mentioned = trigger(bench, bitbucket, "MENTIONED");
        UUID poll = pollOf(bench, mentioned);
        armedAgo(bench, mentioned, Duration.ofHours(1));
        String alice = kind.equals("BITBUCKET_CLOUD") ? "@{" + bitbucket.alice().id() + "}" : "@alice";
        FakeBitbucket.Pull pull = bitbucket.web().pull("Fix the totals", "fix/totals", bitbucket.carol(), ago(600));
        pull.comment(bitbucket.carol(), alice + " this one is old", ago(500));
        pass(bench, poll);
        assertThat(firings(bench, mentioned)).isEmpty();

        pull.comment(bitbucket.carol(), "I looked at it.", ago(12));
        pull.comment(bitbucket.carol(), alice + " can you prepare it?", ago(10));
        pass(bench, poll);
        assertThat(firings(bench, mentioned)).containsExactly("MENTIONED:STARTED:SHOP/web#1");
        assertThat(pass(bench, poll).fired()).isZero();

        UUID conversation = (UUID) conversations(bench, mentioned).getFirst().get("id");
        readAgo(bench, poll, Duration.ofMinutes(8));
        pull.comment(bitbucket.carol(), alice + " and mind the rounding.", ago(4));
        pass(bench, poll);
        assertThat(messages(bench, conversation).toString()).contains("mind the rounding").doesNotContain("is old");
    }

    @Test
    void aTriggerTakesWhatBitbucketHas() {
        Bench bench = bench();
        Bitbucket bitbucket = bitbucket(bench, "BITBUCKET_CLOUD");
        bitbucket.web().pull("Login fails", "a", bitbucket.carol(), ago(20));
        bitbucket.web().pull("Totals", "b", bitbucket.carol(), ago(10));
        UUID trigger = trigger(bench, bitbucket, "ASSIGNED");

        JsonNode found = json(bench.alice().get(bench.path("/triggers/" + trigger + "/subjects?query=login")));
        assertThat(found.get("items")).singleElement()
            .satisfies(item -> assertThat(item.get("key").asString()).isEqualTo("SHOP/web#1"));

        // It has no issues, no labels and no statuses, and one repository is read at a time.
        assertThat(refused(bench, bitbucket, Map.of("subject", "ISSUE"))).isEqualTo(400);
        assertThat(refused(bench, bitbucket, Map.of("scope", "SHOP"))).isEqualTo(400);
        assertThat(refused(bench, bitbucket, Map.of("scope", ""))).isEqualTo(400);
        assertThat(refused(bench, bitbucket, Map.of("events", List.of(event("LABEL_ADDED", "ai"))))).isEqualTo(400);
        assertThat(refused(bench, bitbucket, Map.of("events", List.of(event("STATUS_ENTERED", "Done")))))
            .isEqualTo(400);
        assertThat(refused(bench, bitbucket, Map.of("conditions", List.of(Map.of("labels", List.of("ai"))))))
            .isEqualTo(400);
        assertThat(refused(bench, bitbucket, Map.of("results", Map.of("comment", true, "review", false, "onSuccess",
                List.of(Map.of("kind", "LABEL_ADD", "value", "done")), "onFailure", List.of())))).isEqualTo(400);
        assertThat(refused(bench, bitbucket, Map.of("results", Map.of("comment", true, "review", false, "onSuccess",
                List.of(Map.of("kind", "CLOSE")), "onFailure", List.of())))).isEqualTo(201);
    }

    private int refused(Bench bench, Bitbucket bitbucket, Map<String, Object> change) {
        Map<String, Object> body = tracker(bench, unique("Refused"), bitbucket.systemId(), bitbucket.aliceAccount(),
                bench.alicePrincipal(), List.of(event("ASSIGNED")), "CHANGE_REQUEST", REPOSITORY, null);
        body.putAll(change);
        return bench.alice().post(bench.path("/triggers"), TestTriggers.withModel(body)).status();
    }
}
