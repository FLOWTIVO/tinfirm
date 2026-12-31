package com.flowtivo.tinfirm.trigger.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.FakeLinear;

import tools.jackson.databind.JsonNode;

/**
 * Polling Linear for triggers (ADR-0137): a label, a status, an assignment and a delegation, a mention in a comment
 * that is no change of its issue, a status that closes; a team the account does not see waits alone; what a Linear
 * trigger takes and what it refuses; the issues to run one on. TEST FIXTURE ONLY: keys are test values.
 */
class LinearPollingIntegrationTest extends PollingTestSupport {

    record Linear(FakeLinear.Workspace workspace, UUID systemId, UUID aliceAccount, Map<String, Object> alice,
            Map<String, Object> engineering) {
    }

    Linear linear(Bench bench) {
        FakeLinear.Workspace workspace = FakeLinear.newWorkspace();
        Map<String, Object> team = workspace.team("ENG", null);
        UUID system = createSystem(bench.owner(), bench.company(), unique("Linear"), "LINEAR", workspace.url(), false);
        String key = "lin_api_test-" + unique("alice");
        Map<String, Object> alice = workspace.user(key, "alice", "Alice Novak");
        ApiResponse connected = bench.alice().put(bench.path("/me/accounts/" + system + "/token"),
                Map.of("token", key));
        assertThat(connected.status()).as("%s", connected).isEqualTo(200);
        return new Linear(workspace, system, UUID.fromString(connected.json().get("id").asString()), alice, team);
    }

    private UUID trigger(Bench bench, Linear linear, String team, List<Map<String, Object>> events) {
        return create(bench.alice(), bench, tracker(bench, unique("Linear"), linear.systemId(), linear.aliceAccount(),
                bench.alicePrincipal(), events, "ISSUE", team, null));
    }

    private static Instant ago(long minutes) {
        return Instant.now().minus(Duration.ofMinutes(minutes));
    }

    @Test
    void labelsStatusesAssignmentsAndClosingFireOnce() throws Exception {
        Bench bench = bench();
        Linear linear = linear(bench);
        FakeLinear.Workspace workspace = linear.workspace();
        UUID labelled = trigger(bench, linear, "ENG", List.of(event("LABEL_ADDED", "ai")));
        UUID moved = trigger(bench, linear, "ENG", List.of(event("STATUS_ENTERED", "In Progress")));
        UUID mine = trigger(bench, linear, null, List.of(event("ASSIGNED")));
        UUID closed = trigger(bench, linear, "ENG", List.of(event("CLOSED")));
        UUID poll = pollOf(bench, labelled);
        for (UUID trigger : List.of(labelled, moved, mine, closed)) {
            armedAgo(bench, trigger, Duration.ofHours(1));
        }
        Map<String, Object> bug = workspace.issue(linear.engineering(), 1, "Checkout fails", ago(30));
        Map<String, Object> delegated = workspace.issue(linear.engineering(), 2, "Totals", ago(30));
        pass(bench, poll);
        readAgo(bench, poll, Duration.ofMinutes(25));

        workspace.wear(bug, List.of(workspace.label("ai", null)), ago(20));
        workspace.enter(bug, "In Progress", ago(20));
        delegated.put("delegate", linear.alice());
        delegated.put("updatedAt", FakeLinear.time(ago(19)));
        pass(bench, poll);

        assertThat(firings(bench, labelled)).containsExactly("LABEL_ADDED:STARTED:ENG-1");
        assertThat(firings(bench, moved)).containsExactly("STATUS_ENTERED:STARTED:ENG-1");
        assertThat(firings(bench, mine)).containsExactly("ASSIGNED:STARTED:ENG-2");
        assertThat(firings(bench, closed)).isEmpty();

        // The same listing again fires nothing; a completed state closes the issue.
        readAgo(bench, poll, Duration.ofMinutes(15));
        assertThat(pass(bench, poll).fired()).isZero();
        workspace.enter(bug, "Done", ago(5));
        pass(bench, poll);
        assertThat(firings(bench, closed)).containsExactly("CLOSED:STARTED:ENG-1");
        assertThat(firings(bench, labelled)).hasSize(1);
    }

    @Test
    void aMentionInACommentFiresThoughItsIssueDidNotChange() throws Exception {
        Bench bench = bench();
        Linear linear = linear(bench);
        FakeLinear.Workspace workspace = linear.workspace();
        UUID mentioned = trigger(bench, linear, "ENG", List.of(event("MENTIONED")));
        UUID poll = pollOf(bench, mentioned);
        armedAgo(bench, mentioned, Duration.ofHours(1));
        Map<String, Object> issue = workspace.issue(linear.engineering(), 7, "Totals", ago(600));
        Map<String, Object> carol = FakeLinear.Workspace.person("carol", "Carol Dvorak");
        workspace.comment(issue, carol, "@alice this one is old", ago(500));
        workspace.comment(issue, carol, "I looked at it.", ago(12));
        workspace.comment(issue, carol, "@alice can you prepare it?", ago(10));

        pass(bench, poll);

        assertThat(firings(bench, mentioned)).containsExactly("MENTIONED:STARTED:ENG-7");
        assertThat(pass(bench, poll).fired()).isZero();

        // Another comment on the same issue continues the open conversation with its words, as on every tracker.
        UUID conversation = (UUID) conversations(bench, mentioned).getFirst().get("id");
        readAgo(bench, poll, Duration.ofMinutes(8));
        workspace.comment(issue, carol, "@alice and mind the rounding.", ago(4));
        pass(bench, poll);
        assertThat(messages(bench, conversation).toString()).contains("mind the rounding").doesNotContain("is old");
    }

    @Test
    void aTeamTheAccountDoesNotSeeWaitsAndTheOthersFire() throws Exception {
        Bench bench = bench();
        Linear linear = linear(bench);
        UUID seen = trigger(bench, linear, "ENG", List.of(event("CREATED")));
        UUID hidden = trigger(bench, linear, "SEC", List.of(event("CREATED")));
        UUID poll = pollOf(bench, seen);
        armedAgo(bench, seen, Duration.ofHours(1));
        armedAgo(bench, hidden, Duration.ofHours(1));
        linear.workspace().issue(linear.engineering(), 3, "New", ago(20));

        pass(bench, poll);

        assertThat(firings(bench, seen)).containsExactly("CREATED:STARTED:ENG-3");
        assertThat(firings(bench, hidden)).isEmpty();
        assertThat(triggerRow(bench, hidden).get("waiting_reason")).isEqualTo("SCOPE_UNREADABLE");
        assertThat(triggerRow(bench, seen).get("waiting_reason")).isNull();
    }

    @Test
    void aTriggerTakesWhatLinearHas() {
        Bench bench = bench();
        Linear linear = linear(bench);
        linear.workspace().issue(linear.engineering(), 4, "Login fails", ago(20));
        linear.workspace().issue(linear.engineering(), 5, "Totals", ago(10));
        UUID trigger = trigger(bench, linear, "ENG", List.of(event("ASSIGNED")));

        JsonNode found = json(bench.alice().get(bench.path("/triggers/" + trigger + "/subjects?query=login")));
        assertThat(found.get("items")).singleElement()
            .satisfies(item -> assertThat(item.get("key").asString()).isEqualTo("ENG-4"));

        // A change request is a code host's; a type is Jira's; a team is named by its key.
        assertThat(refused(bench, linear, Map.of("events", List.of(event("CHANGE_REQUEST_OPENED"))))).isEqualTo(400);
        assertThat(refused(bench, linear, Map.of("scope", "acme/shop"))).isEqualTo(400);
        assertThat(refused(bench, linear, Map.of("conditions", List.of(Map.of("types", List.of("Bug"))))))
            .isEqualTo(400);
        assertThat(refused(bench, linear, Map.of("results", Map.of("comment", true, "review", false, "onSuccess",
                List.of(Map.of("kind", "CLOSE")), "onFailure", List.of())))).isEqualTo(400);
    }

    private int refused(Bench bench, Linear linear, Map<String, Object> change) {
        Map<String, Object> body = tracker(bench, unique("Refused"), linear.systemId(), linear.aliceAccount(),
                bench.alicePrincipal(), List.of(event("ASSIGNED")), "ISSUE", "ENG", null);
        body.putAll(change);
        return bench.alice().post(bench.path("/triggers"), com.flowtivo.tinfirm.support.TestTriggers.withModel(body))
            .status();
    }
}
