package com.flowtivo.tinfirm.notification.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import java.sql.SQLException;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import com.flowtivo.tinfirm.agent.EffectiveSettings;
import com.flowtivo.tinfirm.agent.Settings;
import com.flowtivo.tinfirm.agent.SettingsOwner;
import com.flowtivo.tinfirm.conversation.Conversations;
import com.flowtivo.tinfirm.runner.RunnerMessages;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;
import com.flowtivo.tinfirm.support.ApiClient;
import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.TenantSql;
import com.flowtivo.tinfirm.support.TestConversations;
import com.flowtivo.tinfirm.support.TestRuns;

import tools.jackson.databind.JsonNode;

/**
 * The tool {@code notify} (ADR-0133): listed only where the agent's editor allows it; it tells the conversation's own
 * people, a trigger's author or team, in their inbox, and nobody else; once per request; refused with a reason for a
 * credential, too long a text, an ended run and the eleventh call in an hour; audited without its words.
 */
class NotifyToolTest extends NotificationBench {

    @Autowired
    private Settings settings;

    @Autowired
    private Conversations conversations;

    @Autowired
    private SystemTransactions transactions;

    private List<RunnerMessages.ToolSpec> specs(Talk talk) {
        Bench bench = talk.bench();
        return transactions.inCompany(bench.id(), () -> {
            EffectiveSettings effective = settings.effective(bench.id(), bench.agentId(),
                    new SettingsOwner.Person(bench.personPrincipal()));
            return tool.specs(conversations.find(bench.id(), talk.id()).orElseThrow(), effective);
        });
    }

    @Test
    void isListedOnlyWhereTheAgentsEditorAllowsIt() {
        Bench bench = bench();
        Talk talk = talk(bench);
        assertThat(specs(talk)).singleElement().satisfies(spec -> {
            assertThat(spec.name()).isEqualTo("notify");
            assertThat(spec.description()).contains("the person you are working for");
            assertThat(spec.inputSchema().get("properties").has("to")).isFalse();
        });

        ApiResponse off = bench.person().patch(bench.agentPath(), Map.of("notificationsAllowed", false));
        assertThat(off.status()).as("%s", off).isEqualTo(200);
        assertThat(off.json().get("notificationsAllowed").asBoolean()).isFalse();
        assertThat(specs(talk)).isEmpty();
        // A call that is on its way, and a crafted one.
        assertThat(notify(talk, Map.of("message", "Done.")).code()).isEqualTo("UNKNOWN_TOOL");
        assertThat(notices(bench.person(), bench)).isEmpty();

        // Off unless somebody allows it, and allowing it asks nobody again.
        ApiResponse other = bench.person().post(bench.path("/agents"), Map.of("name", unique("Quiet"), "runtimes",
                List.of("CLAUDE_CODE")));
        assertThat(other.json().get("notificationsAllowed").asBoolean()).isFalse();
        ApiResponse on = bench.person().patch(bench.agentPath(), Map.of("notificationsAllowed", true));
        assertThat(on.json().get("wideningPending").asBoolean()).isFalse();
        assertThat(specs(talk)).hasSize(1);
    }

    @Test
    void tellsTheConversationsPersonInTheirInboxOncePerRequest() {
        Bench bench = bench();
        Talk talk = talk(bench);
        UUID request = UUID.randomUUID();
        Map<String, Object> call = Map.of("title", "Release  2.4\nis out", "message", "All checks passed.\r\nDeploy "
                + "it when you are ready.\u0007\u202e");
        String answer = said(notify(talk, request, call));
        assertThat(answer).endsWith("was notified in Tinfirm's inbox.").doesNotContain("by email");
        assertThat(said(notify(talk, request, call))).isEqualTo(answer);

        JsonNode notice = notices(bench.person(), bench).getFirst();
        assertThat(notices(bench.person(), bench)).hasSize(1);
        assertThat(notice.get("notification").get("title").asString()).isEqualTo("Release 2.4 is out");
        assertThat(notice.get("notification").get("message").asString())
            .isEqualTo("All checks passed.\nDeploy it when you are ready.");
        assertThat(notice.get("conversation").get("id").asString()).isEqualTo(talk.id().toString());
        assertThat(notice.get("conversation").get("agentName").asString()).isEqualTo(bench.agentName());
        assertThat(notice.get("noticeKey").asString())
            .isEqualTo("NOTIFICATION:" + notice.get("notification").get("id").asString());
        // Theirs alone, also not the owner's.
        assertThat(notices(bench.owner(), bench)).isEmpty();

        assertThat(auditEvents(bench.owner(), bench.company(), "notification.sent")).singleElement()
            .satisfies(event -> {
                assertThat(event.get("actor").get("type").asString()).isEqualTo("AGENT");
                assertThat(event.get("details").get("principalIds").get(0).asString())
                    .isEqualTo(bench.personPrincipal().toString());
                assertThat(event.get("details").toString()).doesNotContain("Release", "checks");
            });

        // They dismiss it.
        assertThat(bench.person().put(bench.path("/inbox/dismissals/" + notice.get("noticeKey").asString()
            .replace(":", "%3A")), null).status()).isEqualTo(204);
        assertThat(notices(bench.person(), bench)).isEmpty();
    }

    @Test
    void aRequestSentTwiceAtOnceNotifiesOnceAndAnswersBoth() throws Exception {
        Bench bench = bench();
        Talk talk = talk(bench);
        UUID request = UUID.randomUUID();
        ExecutorService replicas = Executors.newFixedThreadPool(2);
        try (TenantSql another = TenantSql.in(bench.id())) {
            another.column("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))", "notification:" + talk.id());
            Future<RunnerMessages.RunRequestAck> one = replicas.submit(
                    () -> notify(talk, request, Map.of("message", "Done.")));
            Future<RunnerMessages.RunRequestAck> two = replicas.submit(
                    () -> notify(talk, request, Map.of("message", "Done.")));
            await().atMost(WAIT).until(() -> callsWaiting(bench) == 2);
            another.commit();
            assertThat(said(one.get(60, TimeUnit.SECONDS))).endsWith("was notified in Tinfirm's inbox.")
                .isEqualTo(said(two.get(60, TimeUnit.SECONDS)));
        }
        finally {
            replicas.shutdownNow();
        }
        assertThat(notices(bench.person(), bench)).hasSize(1);
    }

    /** The calls that wait for their conversation's lock. */
    private static long callsWaiting(Bench bench) throws SQLException {
        try (TenantSql sql = TenantSql.in(bench.id())) {
            return sql.count("""
                    SELECT count(*) FROM pg_stat_activity
                     WHERE datname = current_database() AND wait_event_type = 'Lock' AND wait_event = 'advisory'
                       AND query LIKE 'SELECT pg_advisory_xact_lock(hashtextextended%'""");
        }
    }

    @Test
    void refusesWithAReasonTheAgentReads() {
        Bench bench = bench();
        Talk talk = talk(bench);
        assertThat(notify(talk, Map.of()).code()).isEqualTo("INVALID_REQUEST");
        assertThat(notify(talk, Map.of("message", " \n ")).code()).isEqualTo("INVALID_REQUEST");
        assertThat(notify(talk, Map.of("message", "x".repeat(2001))).code()).isEqualTo("INVALID_REQUEST");
        assertThat(notify(talk, Map.of("message", "Hi", "title", "x".repeat(121))).code())
            .isEqualTo("INVALID_REQUEST");
        assertThat(notify(talk, Map.of("message", "Hi", "to", "team")).code()).isEqualTo("INVALID_REQUEST");
        assertThat(notify(talk, Map.of("message", "Hi", "to", "eve@example.test")).code())
            .isEqualTo("INVALID_REQUEST");
        // TEST FIXTURE: a token's form, never one that worked.
        assertThat(said(notify(talk, Map.of("message", "The key is ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"))))
            .startsWith("Nobody was notified: the text holds a credential");
        assertThat(notices(bench.person(), bench)).isEmpty();

        // Ten an hour; the eleventh is told so, and an hour later it works again.
        for (int i = 0; i < NotifyTool.MAX_PER_CONVERSATION; i++) {
            assertThat(said(notify(talk, Map.of("message", "Step " + i)))).contains("was notified");
        }
        assertThat(said(notify(talk, Map.of("message", "One more")))).contains("10 times in the last hour");
        assertThat(notices(bench.person(), bench)).hasSize(10);
        assertThat(said(notify(talk(bench), Map.of("message", "Another conversation")))).contains("was notified");

        // Its run ended, or its conversation did.
        Talk ended = talk(bench);
        TestRuns.ended(bench.id(), ended.run().runId());
        assertThat(notify(ended, Map.of("message", "Late")).code()).isEqualTo("RUN_NOT_ACTIVE");
        Talk closed = talk(bench);
        TestConversations.end(bench.id(), closed.id());
        assertThat(notify(closed, Map.of("message", "Late")).code()).isEqualTo("CONVERSATION_ENDED");
    }

    @Test
    void aTriggersConversationTellsItsAuthorOrItsTeam() {
        Bench bench = bench();
        Talk alone = triggered(bench, null);
        assertThat(specs(alone).getFirst().inputSchema().get("properties").has("to")).isFalse();
        assertThat(said(notify(alone, Map.of("message", "Yesterday's report is ready.")))).contains("was notified");
        assertThat(said(notify(alone, Map.of("message", "Hi", "to", "team")))).contains("the trigger has no team");
        assertThat(notices(bench.person(), bench)).hasSize(1);

        UUID team = createGroup(bench.owner(), bench.company(), unique("Support"),
                List.of(bench.company().userId("ADMIN"), bench.company().userId("MEMBER")));
        Talk shared = triggered(bench, team);
        assertThat(specs(shared).getFirst().inputSchema().get("properties").has("to")).isTrue();
        assertThat(said(notify(shared, Map.of("message", "For the author.", "to", "author"))))
            .contains("was notified");
        assertThat(notices(bench.admin(), bench)).isEmpty();
        assertThat(said(notify(shared, Map.of("message", "For all.", "to", "team")))).contains("was notified");
        assertThat(notices(bench.person(), bench)).hasSize(3);
        assertThat(notices(bench.admin(), bench)).singleElement()
            .satisfies(item -> assertThat(item.get("notification").get("message").asString()).isEqualTo("For all."));
        assertThat(notices(bench.owner(), bench)).isEmpty();

        // Out of the team, the admin no longer sees the trigger's conversation, nor what its agent told them.
        assertThat(bench.owner().delete(bench.path("/groups/" + team + "/members/"
                + bench.company().userId("ADMIN"))).status()).isIn(200, 204);
        assertThat(notices(bench.admin(), bench)).isEmpty();
    }

    @Test
    void whatAMemberNoLongerSeesHidesNoOlderNotice() {
        Bench bench = bench();
        List<UUID> members = List.of(bench.company().userId("ADMIN"), bench.company().userId("MEMBER"));
        UUID left = createGroup(bench.owner(), bench.company(), unique("Left"), members);
        UUID kept = createGroup(bench.owner(), bench.company(), unique("Kept"), members);
        said(notify(triggered(bench, kept), Map.of("message", "Older.", "to", "team")));
        said(notify(triggered(bench, left), Map.of("message", "Newer.", "to", "team")));
        // As many as the inbox lists of a kind.
        update(bench.id(), """
                INSERT INTO notification (id, company_id, conversation_id, trigger_id, principal_id, run_id, request_id,
                                          message, created_at)
                SELECT gen_random_uuid(), n.company_id, n.conversation_id, n.trigger_id, n.principal_id, n.run_id,
                       gen_random_uuid(), n.message, n.created_at
                  FROM notification n, generate_series(1, 99) WHERE n.message = 'Newer.'""");
        assertThat(notices(bench.admin(), bench)).hasSize(100)
            .noneSatisfy(item -> assertThat(item.get("notification").get("message").asString()).isEqualTo("Older."));

        assertThat(bench.owner().delete(bench.path("/groups/" + left + "/members/"
                + bench.company().userId("ADMIN"))).status()).isIn(200, 204);
        assertThat(notices(bench.admin(), bench)).singleElement()
            .satisfies(item -> assertThat(item.get("notification").get("message").asString()).isEqualTo("Older."));
    }

    @Test
    void anotherCompanysMemberAndASuspendedPersonGetNothing() {
        Bench bench = bench();
        Talk talk = talk(bench);
        said(notify(talk, Map.of("message", "Here.")));
        Bench other = bench();
        assertThat(rows(other.id(), "SELECT id FROM notification")).isEmpty();
        ApiClient stranger = other.person();
        assertThat(stranger.get(bench.path("/me/notifications")).status()).isEqualTo(404);
        assertThat(stranger.get(bench.path("/notifications/settings")).status()).isEqualTo(404);

        update(bench.id(), "UPDATE principal SET status = 'SUSPENDED', suspended_at = now() WHERE id = ?",
                bench.personPrincipal());
        assertThat(said(notify(talk, Map.of("message", "Anyone?")))).contains("suspended or left the company");
    }
}
