package com.flowtivo.tinfirm.governance.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;

import com.flowtivo.tinfirm.ee.licence.EnterpriseLicence;
import com.flowtivo.tinfirm.support.ApiClient;
import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.IntegrationTest;
import com.flowtivo.tinfirm.support.TenantSql;
import com.flowtivo.tinfirm.support.TestContent;
import com.flowtivo.tinfirm.support.TestRuns;

import tools.jackson.databind.JsonNode;

/**
 * What the trigger module copied from a conversation goes with the conversation's words (V117, {@code
 * ConversationCopies}): a firing's request, its subject's summary and who caused it, and the texts of the write-back.
 */
@ExtendWith(EnterpriseLicence.class)
class CopiesOfWordsTest extends IntegrationTest {

    private static final String FIRING = "SELECT request, subject_summary, actor::text AS actor, subject_key, outcome"
            + " FROM trigger_firing WHERE id = ?";

    private static final String ROW = "SELECT body, value, status, dropped_reason, body_purged_at FROM outbox WHERE id = ?";

    @Autowired
    private RetentionSweep sweep;

    @Test
    void aFiringLosesItsWordsWithItsConversationsContentAndKeepsItsHistory() throws Exception {
        TestCompany company = companyWithRoles();
        UUID agent = TestRuns.agent(company.id());
        UUID admin = memberPrincipal(company, company.userId("ADMIN"));
        UUID conversation = TestContent.triggerConversation(company.id(), agent, admin, admin,
                unique("copies").toLowerCase());
        UUID firing = firing(company.id(), conversation, null, null);
        String hold = HoldTest.hold(loginAs(company.email("OWNER")), company, Map.of("conversationId",
                conversation.toString(), "reason", "Matter"));
        Instant due = Instant.now().plus(Duration.ofDays(366));

        // A hold keeps the copies as it keeps the words.
        sweep.sweep(company.id(), due);
        assertThat(row(company.id(), FIRING, firing).toString()).contains(TestContent.SECRET);
        loginAs(company.email("OWNER")).delete(company.path("/holds/" + hold));

        sweep.sweep(company.id(), due);

        assertThat(row(company.id(), FIRING, firing)).containsEntry("request", null)
            .containsEntry("subject_summary", null)
            .containsEntry("actor", null)
            .containsEntry("subject_key", "SHOP-1")
            .containsEntry("outcome", "CONTINUED");
    }

    @Test
    void whatWasPostedToAChatGoesWithTheChatsWordsAndWhatStillWaitsIsDropped() throws Exception {
        TestCompany company = companyWithRoles();
        UUID agent = TestRuns.agent(company.id());
        UUID person = memberPrincipal(company, company.userId("MEMBER"));
        TestContent.Content chat = TestContent.conversation(company.id(), agent, person, company.userId("MEMBER"),
                unique("chat").toLowerCase(), "CHAT_THREAD", true);
        UUID posted = posted(company.id(), chat, 1, "CHAT_POST", "DELIVERED", "Posted " + TestContent.SECRET, null,
                null);
        UUID file = posted(company.id(), chat, 2, "CHAT_FILE", "DELIVERED", null, TestContent.SECRET + ".md", null);
        UUID reaction = posted(company.id(), chat, 3, "CHAT_REACTION", "DELIVERED", null, "1700000000.1", null);
        UUID held = posted(company.id(), chat, 4, "CHAT_POST", "HELD", "Not posted " + TestContent.SECRET, null, null);
        Instant now = Instant.now();

        sweep.sweep(company.id(), now.plus(Duration.ofDays(29)));
        assertThat(row(company.id(), ROW, posted).get("body")).isNotNull();

        sweep.sweep(company.id(), now.plus(Duration.ofDays(31)));

        assertThat(row(company.id(), ROW, posted)).containsEntry("body", null).containsEntry("status", "DELIVERED")
            .doesNotContainEntry("body_purged_at", null);
        assertThat(row(company.id(), ROW, file)).containsEntry("value", null).containsEntry("status", "DELIVERED");
        // A reaction's value is a message's id, which is no text of anyone's.
        assertThat(row(company.id(), ROW, reaction)).containsEntry("value", "1700000000.1");
        // Removed words are not written anywhere any more.
        assertThat(row(company.id(), ROW, held)).containsEntry("body", null).containsEntry("status", "DROPPED")
            .containsEntry("dropped_reason", "its text was removed from Tinfirm");
        List<JsonNode> written = auditEvents(loginAs(company.email("OWNER")), company, "source.written");
        assertThat(written).singleElement().satisfies(event -> {
            assertThat(event.get("details").get("outcome").asString()).isEqualTo("DROPPED");
            assertThat(event.toString()).doesNotContain(TestContent.SECRET);
        });
    }

    @Test
    void aMemberWhoLeftIsErasedFromTheCopiesInConversationsThatStay() throws Exception {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        UUID agent = TestRuns.agent(company.id());
        UUID member = memberPrincipal(company, company.userId("MEMBER"));
        UUID admin = memberPrincipal(company, company.userId("ADMIN"));
        UUID triggers = TestContent.triggerConversation(company.id(), agent, admin, admin,
                unique("asked").toLowerCase());
        UUID mentioned = firing(company.id(), triggers, member, null);
        UUID byHand = firing(company.id(), triggers, null, company.userId("MEMBER"));
        UUID others = firing(company.id(), triggers, admin, null);
        // They answered a question in another person's chat, and the bot posted what they answered.
        TestContent.Content chat = TestContent.conversation(company.id(), agent, admin, company.userId("ADMIN"),
                unique("answered").toLowerCase(), "CHAT_THREAD", true);
        try (TenantSql sql = TenantSql.in(company.id())) {
            sql.accepted("UPDATE decision SET decided_by_principal_id = ? WHERE id = ?", member, chat.questionId());
            sql.commit();
        }
        UUID answer = posted(company.id(), chat, 1, "CHAT_POST", "DELIVERED", "They said " + TestContent.SECRET, null,
                chat.questionId());
        UUID approval = posted(company.id(), chat, 2, "CHAT_POST", "DELIVERED", "Another " + TestContent.SECRET, null,
                chat.approvalId());
        assertThat(owner.delete(company.path("/members/" + company.userId("MEMBER"))).status()).isEqualTo(204);
        String erase = company.path("/principals/" + member + "/erase");
        // They said nothing in the trigger's conversation, and only made its trigger run: a hold on it keeps that too.
        String hold = HoldTest.hold(owner, company, Map.of("conversationId", triggers.toString(), "reason", "Matter"));
        assertThat(owner.post(erase, Map.of()).problemCode()).isEqualTo("ON_HOLD");
        assertThat(row(company.id(), FIRING, mentioned).get("request")).isNotNull();
        owner.delete(company.path("/holds/" + hold));

        ApiResponse erased = owner.post(erase, Map.of());

        assertThat(erased.status()).as("%s", erased).isEqualTo(200);
        assertThat(row(company.id(), FIRING, mentioned)).containsEntry("request", null).containsEntry("actor", null);
        assertThat(row(company.id(), FIRING, byHand)).containsEntry("request", null);
        assertThat(row(company.id(), FIRING, others).get("request")).isNotNull();
        assertThat(row(company.id(), ROW, answer)).containsEntry("body", null);
        assertThat(row(company.id(), ROW, approval).get("body")).isNotNull();
    }

    /** A firing the conversation took, each of its texts holding {@link TestContent#SECRET}. */
    private static UUID firing(UUID companyId, UUID conversationId, @Nullable UUID askedBy, @Nullable UUID manualBy)
            throws SQLException {
        UUID id = UUID.randomUUID();
        try (TenantSql sql = TenantSql.in(companyId)) {
            sql.accepted("""
                    INSERT INTO trigger_firing (id, company_id, trigger_id, subject_id, subject_key, event, outcome,
                                                request, subject_summary, actor, conversation_id, changed_at,
                                                created_at, actor_principal_id, manual_by)
                    SELECT ?, c.company_id, c.trigger_id, '10001', 'SHOP-1', 'COMMENTED', 'CONTINUED',
                           'Asked for secret-words', 'About secret-words', '{"id":"u-1","name":"secret-words"}'::jsonb,
                           c.id, now(), now(), CAST(? AS uuid), CAST(? AS uuid)
                      FROM conversation c WHERE c.id = ?""", id, askedBy, manualBy, conversationId);
            sql.commit();
        }
        return id;
    }

    /** A row of the write-back that the chat's bot writes. */
    private static UUID posted(UUID companyId, TestContent.Content chat, int seq, String kind, String status,
            @Nullable String body, @Nullable String value, @Nullable UUID decisionId) throws SQLException {
        UUID id = UUID.randomUUID();
        try (TenantSql sql = TenantSql.in(companyId)) {
            sql.accepted("""
                    INSERT INTO outbox (id, company_id, conversation_id, system_id, writer, subject_key, seq, kind,
                                        cause, cause_key, decision_id, body, value, status, delivered_at, created_at,
                                        updated_at)
                    SELECT ?, c.company_id, c.id, CAST(c.place_ref ->> 'systemId' AS uuid), 'BOT', 'D1', ?, ?, 'RESULT',
                           ?, CAST(? AS uuid), ?, ?, ?, CASE WHEN ? = 'DELIVERED' THEN now() END, now(), now()
                      FROM conversation c WHERE c.id = ?""", id, seq, kind, "RESULT:" + seq, decisionId, body, value,
                    status, status, chat.conversationId());
            sql.commit();
        }
        return id;
    }

    private static Map<String, Object> row(UUID companyId, String query, UUID id) throws SQLException {
        try (TenantSql sql = TenantSql.in(companyId)) {
            return sql.rows(query, id).getFirst();
        }
    }
}
