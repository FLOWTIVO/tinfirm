package com.flowtivo.tinfirm.trigger.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.SQLException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import com.flowtivo.tinfirm.shared.tx.SystemTransactions;
import com.flowtivo.tinfirm.support.ApiClient;
import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.GitHubStub;
import com.flowtivo.tinfirm.support.TenantSql;

import tools.jackson.databind.JsonNode;

/**
 * Two triggers whose agents work on one change request (ADR-0140): the agent of "Fix" opens it from an issue, the agent
 * of "Review" comments on it, and each hears the other. The comment continues the conversation that opened the change
 * request, the push continues the review; after {@code maxRounds} the conversation waits for a person, who sees it in
 * the inbox and lets it go on. Without the option neither hears anything (T9). TEST FIXTURE ONLY: tokens are test
 * values, and what the agents write is recorded as their turns would.
 */
class ReviewLoopIntegrationTest extends PollingTestSupport {

    private static final String SHOP = "acme/shop";

    private static final String CHANGE = "acme/shop#2";

    @Autowired
    SystemTransactions transactions;

    @Autowired
    SystemWriteRecorder writes;

    /** The change request #2 as GitHub answers it, and what the two agents did to it, each a minute after the last. */
    private final class Change {

        private final Bench bench;

        private final GitHub github;

        /** The conversation whose agent writes: a trigger's writes always have one. */
        private final UUID conversation;

        private final List<Map<String, Object>> comments = new ArrayList<>();

        private int minutesAgo = 45;

        private String head = "aaa000";

        private Change(Bench bench, GitHub github, UUID conversation) {
            this.bench = bench;
            this.github = github;
            this.conversation = conversation;
        }

        void comment(@Nullable UUID trigger, String login, String body) {
            int id = 5000 + comments.size();
            comments.add(GitHubStub.comment(id, login, body, isoAgo(Duration.ofMinutes(--minutesAgo))));
            if (trigger != null) {
                transactions.runInCompany(bench.id(), () -> writes.record(bench.id(), github.systemId(), CHANGE,
                        "COMMENT", Integer.toString(id), null, List.of(), List.of(), conversation, null, trigger));
            }
            answer();
        }

        void push(@Nullable UUID trigger, String sha) {
            minutesAgo--;
            head = sha;
            if (trigger != null) {
                transactions.runInCompany(bench.id(), () -> writes.record(bench.id(), github.systemId(),
                        "acme/shop@agent/fix-1", "PUSH", sha, null, List.of(), List.of(), conversation, null, trigger));
            }
            answer();
        }

        void answer() {
            Map<String, Object> pull = pull(902, 2, SHOP, Duration.ofMinutes(45), Duration.ofMinutes(minutesAgo));
            pull.put("comments", comments.size());
            github.stub().issues(SHOP, List.of(pull));
            github.stub().comments(SHOP, 2, comments);
            head(github, SHOP, 2, head);
        }
    }

    private UUID trigger(Bench bench, GitHub github, String name, List<Map<String, Object>> events, String subject,
            @Nullable List<Map<String, Object>> conditions) {
        Map<String, Object> body = tracker(bench, unique(name), github.systemId(), github.aliceAccount(),
                bench.alicePrincipal(), events, subject, SHOP, bench.team());
        if (conditions != null) {
            body.put("conditions", conditions);
        }
        return create(bench.alice(), bench, body);
    }

    private static void labelledIssue(GitHub github) {
        github.stub().issues(SHOP, List.of(GitHubStub.issue(901, 1, SHOP, "Totals", "Wrong", List.of(), List.of("ai"),
                isoAgo(Duration.ofMinutes(50)), isoAgo(Duration.ofMinutes(50)), 0)));
    }

    private static ApiResponse hear(ApiClient client, Bench bench, UUID trigger, int maxRounds, UUID... others) {
        return client.patch(bench.path("/triggers/" + trigger), Map.of("hears", Map.of("triggerIds",
                List.of(others).stream().map(UUID::toString).toList(), "maxRounds", maxRounds)));
    }

    private static List<Map<String, Object>> firingsPage(Bench bench, UUID trigger) {
        List<Map<String, Object>> found = new ArrayList<>();
        for (JsonNode item : bench.alice().get(bench.path("/triggers/" + trigger + "/firings")).json().get("items")) {
            found.add(Map.of("id", item.get("id").asString(), "outcome", item.get("outcome").asString(), "waits",
                    item.path("waitsForPerson").asBoolean(false), "heard", item.path("heardTriggerId").asString("")));
        }
        return found;
    }

    private static List<String> roundsEnded(ApiClient client, Bench bench) {
        List<String> found = new ArrayList<>();
        for (JsonNode item : client.get(bench.path("/inbox")).json().get("items")) {
            JsonNode trigger = item.path("trigger");
            if (trigger.path("reason").asString("").equals("ROUNDS_ENDED")) {
                found.add(trigger.get("detail").asString() + ":" + trigger.get("count").asInt());
            }
        }
        return found;
    }

    /** The trigger's firings that another agent's work caused: {@code event:outcome}. */
    private static List<String> heard(Bench bench, UUID trigger, UUID other) throws SQLException {
        try (TenantSql sql = TenantSql.in(bench.id())) {
            return sql.rows("SELECT event, outcome FROM trigger_firing WHERE trigger_id = ? AND heard_trigger_id = ?"
                    + " ORDER BY created_at, id", trigger, other).stream()
                .map(row -> row.get("event") + ":" + row.get("outcome"))
                .toList();
        }
    }

    @Test
    void aReviewAndItsFixesWakeEachOtherUntilTheRoundsAreUsedUpAndAPersonLetsThemGoOn() throws Exception {
        Bench bench = bench();
        GitHub github = github(bench);
        UUID fix = trigger(bench, github, "Fix", List.of(event("LABEL_ADDED", "ai")), "ISSUE", null);
        UUID review = trigger(bench, github, "Review", List.of(event("CHANGE_REQUEST_OPENED"),
                event("CHANGE_REQUEST_UPDATED")), "CHANGE_REQUEST", List.of(Map.of("authors", "TINFIRM")));
        UUID elsewhere = trigger(bench, github(bench), "Elsewhere", List.of(event("LABEL_ADDED", "ai")), "ISSUE", null);
        assertThat(hear(bench.alice(), bench, fix, 2, review, elsewhere).status()).isEqualTo(200);
        ApiResponse hears = hear(bench.alice(), bench, review, 3, fix);
        assertThat(hears.status()).as("%s", hears).isEqualTo(200);
        assertThat(hears.json().get("hears").get("triggers").get(0).get("triggerId").asString()).isEqualTo(fix.toString());
        assertThat(hears.json().get("hears").get("maxRounds").asInt()).isEqualTo(3);
        UUID poll = pollOf(bench, fix);
        assertThat(pollOf(bench, review)).isEqualTo(poll);
        armedAgo(bench, fix, Duration.ofHours(1));
        armedAgo(bench, review, Duration.ofHours(1));

        // An issue starts the fix, whose conversation opens #2, which starts the review.
        labelledIssue(github);
        pass(bench, poll);
        assertThat(firings(bench, fix)).containsExactly("LABEL_ADDED:STARTED:acme/shop#1");
        UUID fixing = (UUID) conversations(bench, fix).getFirst().get("id");
        transactions.runInCompany(bench.id(), () -> writes.record(bench.id(), github.systemId(), CHANGE,
                "CHANGE_REQUEST", "2", null, List.of(), List.of(), fixing, 0, null));
        Change change = new Change(bench, github, fixing);
        change.answer();
        pass(bench, poll);
        assertThat(firings(bench, review)).containsExactly("CHANGE_REQUEST_OPENED:STARTED:" + CHANGE);
        // The first read of #2 was before what follows.
        readAgo(bench, poll, Duration.ofMinutes(45));
        UUID reviewing = (UUID) conversations(bench, review).getFirst().get("id");

        // The review's comment continues the conversation that opened #2, though its trigger fires on issues only.
        change.comment(review, "alice", "Please round the total.");
        pass(bench, poll);
        assertThat(heard(bench, fix, review)).containsExactly("COMMENTED:CONTINUED");
        assertThat(firingRows(bench, fix).getLast()).containsEntry("conversation_id", fixing)
            .containsEntry("subject_key", CHANGE);
        assertThat(firingRows(bench, fix).getLast().get("request").toString()).contains("which this conversation "
                + "opened").contains("Please round the total.").contains("Act on the comment");
        assertThat(messages(bench, fixing)).anySatisfy(message -> assertThat(message).startsWith("EXTERNAL:")
            .contains("Please round the total."));
        assertThat(firings(bench, review)).hasSize(1);
        assertThat(conversations(bench, fix)).hasSize(1);

        // Its fix, pushed, continues the review.
        change.push(fix, "bbb111");
        pass(bench, poll);
        assertThat(heard(bench, review, fix)).containsExactly("CHANGE_REQUEST_UPDATED:CONTINUED");
        assertThat(firingRows(bench, review).getLast()).containsEntry("conversation_id", reviewing);
        assertThat(heard(bench, fix, review)).hasSize(1);

        // A second round, and the third comment waits for a person: recorded and told once.
        change.comment(review, "alice", "And the tax.");
        pass(bench, poll);
        // A person fires another trigger of the loop, on another system whose subject has the same id: no reset.
        try (TenantSql sql = TenantSql.in(bench.id())) {
            assertThat(sql.update("INSERT INTO trigger_firing SELECT (jsonb_populate_record(f, jsonb_build_object('id',"
                    + " gen_random_uuid(), 'trigger_id', CAST(? AS text), 'subject_id', '902', 'conversation_id', null, 'run_id',"
                    + " null, 'created_at', now()))).* FROM trigger_firing f WHERE f.trigger_id = ?"
                    + " AND f.outcome = 'STARTED'", elsewhere, fix)).isEqualTo(1);
            sql.commit();
        }
        change.comment(review, "alice", "And the label.");
        pass(bench, poll);
        change.comment(review, "alice", "And the title.");
        pass(bench, poll);
        assertThat(heard(bench, fix, review)).containsExactly("COMMENTED:CONTINUED", "COMMENTED:CONTINUED",
                "COMMENTED:SKIPPED_ROUNDS");
        assertThat(messages(bench, fixing)).filteredOn(message -> message.startsWith("SYSTEM:Other agents woke it 2 "
                + "times since a person last did on acme/shop#2")).hasSize(1);
        assertThat(messages(bench, fixing)).filteredOn(message -> message.startsWith("EXTERNAL:")).hasSize(4);
        Map<String, Object> held = firingsPage(bench, fix).getFirst();
        assertThat(held).containsEntry("outcome", "SKIPPED_ROUNDS").containsEntry("waits", true)
            .containsEntry("heard", review.toString());
        assertThat(roundsEnded(bench.alice(), bench)).containsExactly(CHANGE + ":2");
        assertThat(roundsEnded(bench.bob(), bench)).containsExactly(CHANGE + ":2");
        assertThat(roundsEnded(bench.carol(), bench)).isEmpty();

        // Carol does not see the trigger; Alice lets it go on, once.
        String goOn = bench.path("/triggers/" + fix + "/firings/" + held.get("id") + "/go-on");
        assertThat(bench.carol().post(goOn, null).status()).isEqualTo(404);
        ApiResponse gone = bench.alice().post(goOn, null);
        assertThat(gone.status()).as("%s", gone).isEqualTo(200);
        assertThat(gone.json().get("outcome").asString()).isEqualTo("CONTINUED");
        assertThat(firingRows(bench, fix).getLast().get("request").toString()).contains("let the work with the other "
                + "agents go on").contains("And the label.");
        assertThat(roundsEnded(bench.alice(), bench)).isEmpty();
        ApiResponse again = bench.alice().post(goOn, null);
        assertThat(again.status()).isEqualTo(409);
        assertThat(again.json().get("code").asString()).isEqualTo("ROUNDS_NOT_WAITING");
        assertThat(firingsPage(bench, fix)).noneSatisfy(firing -> assertThat(firing).containsEntry("waits", true));

        // Its rounds are counted again from there.
        change.comment(review, "alice", "One more.");
        pass(bench, poll);
        assertThat(heard(bench, fix, review)).hasSize(4).last().isEqualTo("COMMENTED:CONTINUED");

        // A person's push counts them again for both: the review's third round of its own is not reached.
        change.push(fix, "ccc222");
        pass(bench, poll);
        change.push(fix, "ddd333");
        pass(bench, poll);
        change.push(null, "eee444");
        pass(bench, poll);
        change.push(fix, "fff555");
        pass(bench, poll);
        assertThat(firings(bench, review)).containsExactly("CHANGE_REQUEST_OPENED:STARTED:" + CHANGE,
                "CHANGE_REQUEST_UPDATED:CONTINUED:" + CHANGE, "CHANGE_REQUEST_UPDATED:CONTINUED:" + CHANGE,
                "CHANGE_REQUEST_UPDATED:CONTINUED:" + CHANGE, "CHANGE_REQUEST_UPDATED:CONTINUED:" + CHANGE,
                "CHANGE_REQUEST_UPDATED:CONTINUED:" + CHANGE);
        assertThat(heard(bench, review, fix)).hasSize(4);
        assertThat(conversations(bench, review)).hasSize(1);
    }

    @Test
    void aTriggerHearsOnlyTheOnesItNamesAndTheirsAreThoseItsEditorSees() throws Exception {
        Bench bench = bench();
        GitHub github = github(bench);
        List<Map<String, Object>> events = List.of(event("COMMENTED"), event("CHANGE_REQUEST_UPDATED"));
        UUID deaf = trigger(bench, github, "Deaf", events, "CHANGE_REQUEST", null);
        UUID hearing = trigger(bench, github, "Hearing", events, "CHANGE_REQUEST", null);
        UUID other = trigger(bench, github, "Other", List.of(event("LABEL_ADDED", "ai")), "ISSUE", null);
        assertThat(hear(bench.alice(), bench, hearing, 1, other).status()).isEqualTo(200);
        UUID poll = pollOf(bench, deaf);
        for (UUID trigger : List.of(deaf, hearing, other)) {
            armedAgo(bench, trigger, Duration.ofHours(1));
        }
        labelledIssue(github);
        pass(bench, poll);
        Change change = new Change(bench, github, (UUID) conversations(bench, other).getFirst().get("id"));
        change.answer();
        pass(bench, poll);
        readAgo(bench, poll, Duration.ofMinutes(45));

        // What a trigger that nobody names wrote, and what Tinfirm wrote for no trigger, fire nothing.
        change.comment(deaf, "alice", "From the deaf one's agent.");
        pass(bench, poll);
        assertThat(firings(bench, deaf)).isEmpty();
        assertThat(firings(bench, hearing)).isEmpty();
        change.comment(other, "alice", "From the other's agent.");
        pass(bench, poll);
        assertThat(firings(bench, deaf)).isEmpty();
        assertThat(firings(bench, hearing)).containsExactly("COMMENTED:STARTED:" + CHANGE);
        // One round at most; a person's comment fires both, and counts the rounds again.
        change.push(other, "bbb111");
        pass(bench, poll);
        assertThat(firings(bench, hearing)).last().isEqualTo("CHANGE_REQUEST_UPDATED:SKIPPED_ROUNDS:" + CHANGE);
        change.comment(null, "dana", "I looked at it.");
        pass(bench, poll);
        assertThat(firings(bench, deaf)).containsExactly("COMMENTED:STARTED:" + CHANGE);
        assertThat(firings(bench, hearing)).last().isEqualTo("COMMENTED:CONTINUED:" + CHANGE);
        assertThat(roundsEnded(bench.alice(), bench)).isEmpty();
        change.push(other, "ccc222");
        pass(bench, poll);
        assertThat(firings(bench, hearing)).last().isEqualTo("CHANGE_REQUEST_UPDATED:CONTINUED:" + CHANGE);

        // Not itself, no unknown one, and no more than ten rounds; an empty list hears nothing any more.
        assertThat(hear(bench.alice(), bench, hearing, 1, hearing).status()).isEqualTo(400);
        assertThat(hear(bench.alice(), bench, hearing, 1, UUID.randomUUID()).status()).isEqualTo(400);
        assertThat(hear(bench.alice(), bench, hearing, 11, other).status()).isEqualTo(400);
        ApiResponse none = hear(bench.alice(), bench, hearing, 1);
        assertThat(none.status()).as("%s", none).isEqualTo(200);
        assertThat(none.json().get("hears").get("triggers").size()).isZero();
    }
}
