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
import com.flowtivo.tinfirm.support.FakeRunner;

/**
 * The write-back to Linear (ADR-0137): the result's comment with the agent's label, the status, a label added and one
 * removed, and once per conversation the link to it; a comment whose attempt may have reached Linear found again by
 * its text and not written twice; a status the team does not have. TEST FIXTURE ONLY: keys are test values.
 */
class OutboxLinearIntegrationTest extends OutboxTestSupport {

    @Test
    void aLinearResultCommentsMovesLabelsAndLinksTheIssueAndAnAmbiguousCommentIsFoundByItsText() throws Exception {
        Bench bench = bench("Line");
        FakeLinear.Workspace workspace = FakeLinear.newWorkspace();
        Map<String, Object> team = workspace.team("ENG", null);
        String key = "lin_api_test-" + unique("alice");
        Map<String, Object> alice = workspace.user(key, "alice", "Alice Novak");
        Map<String, Object> issue = workspace.issue(team, 57, "Checkout fails", Instant.now()
            .minus(Duration.ofHours(2)));
        Map<String, Object> triage = workspace.label("triage", null);
        workspace.label("ready", team);
        workspace.wear(issue, List.of(triage), Instant.now().minus(Duration.ofHours(1)));
        UUID system = createSystem(bench.owner(), bench.company(), unique("Linear"), "LINEAR", workspace.url(), false);
        ApiResponse connected = bench.alice().put(bench.path("/me/accounts/" + system + "/token"),
                Map.of("token", key));
        assertThat(connected.status()).as("%s", connected).isEqualTo(200);
        UUID account = UUID.fromString(connected.json().get("id").asString());
        UUID triggerId = trigger(bench.alice(), bench, system, "ENG", account, bench.alicePrincipal(), bench.team(),
                results(true, false, List.of(action("TRANSITION", "in progress"), action("LABEL_ADD", "ready"),
                        action("LABEL_REMOVE", "triage"), action("TRANSITION", "Shipped")), List.of()));
        String issueId = String.valueOf(issue.get("id"));
        UUID poll = snapshot(bench.id(), system, account, bench.alicePrincipal(), issueId, "ENG-57", "Todo",
                "[\"triage\"]");
        // The comment's answer is lost, though Linear may have written it.
        workspace.fails("Comment", 503, "Unavailable", Map.of("type", "internal error"), Map.of());

        try (FakeRunner runner = runner(bench)) {
            UUID conversationId = start(bench, triggerId, system, issueId, "ENG-57",
                    String.valueOf(issue.get("url"))).conversation().id();
            Turn turn = take(runner);
            runner.send(completed(turn, "The total is **fixed**.", List.of()));
            awaitOutbox(bench.id(), conversationId, now -> now.size() == 6
                    && ((Number) now.getFirst().get("attempts")).intValue() == 1);
            assertThat(workspace.calls("Comment")).hasSize(1);
            String sent = workspace.calls("Comment").getFirst().variables().get("input").get("body").asString();
            assertThat(sent).startsWith("**Line (Tinfirm agent):** The total is **fixed**.");
            String commentId = String.valueOf(workspace.comment(issue, alice, sent, Instant.now()).get("id"));
            workspace.works("Comment");

            dueNow(bench.id(), conversationId);
            delivery.deliverDue();
            List<Map<String, Object>> rows = awaitOutbox(bench.id(), conversationId, now -> now.stream()
                .noneMatch(row -> "PENDING".equals(row.get("status"))));
            assertThat(column(rows, "kind")).containsExactly("COMMENT", "TRANSITION", "LABEL_ADD", "LABEL_REMOVE",
                    "TRANSITION", "REMOTE_LINK");
            assertThat(column(rows, "status")).containsExactly("DELIVERED", "DELIVERED", "DELIVERED", "DELIVERED",
                    "DROPPED", "DELIVERED");
            // Taken as written, by its text: Linear got the comment once.
            assertThat(rows.getFirst().get("external_id")).isEqualTo(commentId);
            assertThat(workspace.calls("Comment")).hasSize(1);
            assertThat(String.valueOf(rows.get(4).get("dropped_reason"))).contains("Shipped");
            runner.assertFramesValid();
        }
        assertThat(String.valueOf(issue.get("state"))).contains("In Progress");
        assertThat(String.valueOf(issue.get("labels"))).contains("ready").doesNotContain("triage");
        assertThat(workspace.calls("Link")).singleElement()
            .satisfies(link -> assertThat(link.variables().get("input").get("url").asString())
                .contains("/conversations/"));

        // T9: the status and the labels in every poll's snapshot, so that Tinfirm's own writes fire nothing.
        Map<String, Object> snapshot = snapshotOf(bench.id(), poll, issueId);
        assertThat(snapshot.get("status")).isEqualTo("In Progress");
        assertThat(String.valueOf(snapshot.get("labels"))).contains("ready").doesNotContain("triage");
    }
}
