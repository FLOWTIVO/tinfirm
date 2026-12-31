package com.flowtivo.tinfirm.conversation.internal;

import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.post;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.Statement;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import com.flowtivo.tinfirm.conversation.PlaceDecisions;
import com.flowtivo.tinfirm.conversation.TriggerConversations;
import com.flowtivo.tinfirm.support.ApiClient;
import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.JiraStub;
import com.flowtivo.tinfirm.support.TenantSql;
import com.flowtivo.tinfirm.support.TestDatabase;
import com.flowtivo.tinfirm.support.TestTriggers;

import tools.jackson.databind.JsonNode;

/**
 * ADR-0124: a call of a tool that needs two approvers runs only after two different members approved it, neither of
 * them the conversation's person. Who approves and what they see; the same member twice; one denial; the first
 * approval's lapse; the release, for an approval given before the setting; the database's own refusals; a chat's press
 * and a trigger's conversation. TEST FIXTURE ONLY: tokens are test values.
 */
class TwoApproversIntegrationTest extends ConversationBench {

    @Autowired
    PlaceDecisions placeDecisions;

    @Autowired
    TriggerConversations triggerConversations;

    @Autowired
    ApprovedCalls approvedCalls;

    @Autowired
    CallRecovery recovery;

    private static final List<Map<String, Object>> TOOLS = List.of(Map.of("name", "get", "mode", "ALLOW"),
            Map.of("name", "comment", "mode", "ASK", "twoApprovers", true));

    /** The bench's Jira takes a comment on SHOP-7 with the person's token; answers the comment's URL. */
    private String commentStub(Bench bench) {
        connectOwnJira(bench, "test-alice-token", "alice");
        String comment = bench.jira().url("/rest/api/2/issue/SHOP-7/comment");
        JiraStub.server().stubFor(post(urlEqualTo(comment))
            .withHeader("Authorization", equalTo("Bearer test-alice-token"))
            .willReturn(JiraStub.json(201, Map.of("id", "10900"))));
        return comment;
    }

    private UUID commentCall(Bench bench, Conversation conversation) {
        String handle = String.valueOf(row(bench.companyId(), "SELECT handle FROM external_system WHERE id = ?",
                bench.jiraId()).get("handle"));
        return pendingId(call(conversation, handle + "_comment", Map.of("key", "SHOP-7", "body", "Pay 1000 EUR.")));
    }

    private static ApiResponse approve(ApiClient client, Bench bench, UUID decision) {
        return client.post(bench.path("/decisions/" + decision + "/decide"), Map.of("outcome", "APPROVED"));
    }

    @Test
    void aCallRunsOnlyAfterTwoDifferentApproversNeitherOfThemThePerson() {
        Bench bench = bench(TOOLS);
        String comment = commentStub(bench);
        Conversation conversation = conversation(bench);
        update(bench.companyId(), "UPDATE conversation SET title = 'The secret plan' WHERE id = ?", conversation.id());
        // The agent's tool list says who approves.
        assertThat(listed(conversation)).filteredOn(tool -> tool.name().endsWith("_comment")).singleElement()
            .satisfies(tool -> assertThat(tool.description()).contains("the approval of two people other than"));

        UUID decision = commentCall(bench, conversation);
        endTurn(conversation);
        String path = bench.path("/decisions/" + decision);
        assertThat(row(bench.companyId(), "SELECT two_approvers, approver_admins, approver_principal_id FROM decision"
                + " WHERE id = ?", decision)).containsEntry("two_approvers", true)
            .containsEntry("approver_admins", true)
            .containsEntry("approver_principal_id", null);

        // The person sees it and never decides it; another member does not see it at all.
        JsonNode persons = bench.person().get(path).json();
        assertThat(persons.get("twoApprovers").asBoolean()).isTrue();
        assertThat(persons.get("mayDecide").asBoolean()).isFalse();
        assertThat(approve(bench.person(), bench, decision).problemCode()).isEqualTo("CONVERSATION_BOUND");
        assertThat(bench.person().post(path + "/decide", Map.of("outcome", "DENIED")).problemCode())
            .isEqualTo("CONVERSATION_BOUND");
        String other = uniqueEmail("other");
        createUser(admin(), other, false);
        addMember(bench.owner(), bench.companyId(), other, "MEMBER");
        ApiClient otherMember = loginAs(other);
        assertThat(otherMember.get(path).status()).isEqualTo(404);
        assertThat(approve(otherMember, bench, decision).status()).isEqualTo(404);

        // An ADMIN may not read the conversation, and gets the decision alone: the call, not the conversation's title.
        assertThat(bench.admin().get(bench.path("/conversations/" + conversation.id())).status()).isEqualTo(404);
        JsonNode card = bench.admin().get(path).json();
        assertThat(card.get("mayDecide").asBoolean()).isTrue();
        assertThat(card.get("conversationKey").asString()).isEqualTo(conversation.key());
        assertThat(card.path("conversationTitle").isMissingNode() || card.get("conversationTitle").isNull()).isTrue();
        assertThat(card.toString()).doesNotContain("The secret plan");
        assertThat(card.get("subject").get("arguments").get("body").asString()).isEqualTo("Pay 1000 EUR.");
        // As whose account: the person's, by name; "your own account" is the person's own reading.
        assertThat(card.get("subject").get("accountText").asString()).endsWith("'s own account")
            .doesNotContain("your own");
        assertThat(persons.get("subject").get("accountText").asString()).endsWith(": your own account");
        assertThat(bench.admin().get(bench.path("/inbox")).json().get("items"))
            .filteredOn(item -> item.path("decision").path("id").asString("").equals(decision.toString()))
            .singleElement()
            .satisfies(item -> {
                assertThat(item.path("conversation").isMissingNode() || item.get("conversation").isNull()).isTrue();
                assertThat(item.toString()).doesNotContain("The secret plan").doesNotContain("Pay 1000 EUR.");
            });
        // The person's own inbox does not ask them to decide it.
        assertThat(bench.person().get(bench.path("/inbox")).json().get("items"))
            .noneMatch(item -> item.path("decision").path("id").asString("").equals(decision.toString()));

        // A note is a denial's.
        assertThat(bench.admin().post(path + "/decide", Map.of("outcome", "APPROVED", "note", "Fine.")).status())
            .isEqualTo(400);
        // The first approval: recorded, the decision stays open, nothing runs and no turn follows.
        ApiResponse first = approve(bench.admin(), bench, decision);
        assertThat(first.status()).as("%s", first).isEqualTo(200);
        assertThat(first.json().get("status").asString()).isEqualTo("OPEN");
        assertThat(first.json().get("approvals")).hasSize(1);
        assertThat(first.json().get("approvalLapsesAt").asString()).isNotBlank();
        assertThat(first.json().get("mayDecide").asBoolean()).isFalse();
        awaitWorkers();
        JiraStub.server().verify(0, postRequestedFor(urlEqualTo(comment)));
        assertThat(requested(conversation)).isEmpty();
        // The same member twice does not count as two, through a second session either.
        assertThat(approve(bench.admin(), bench, decision).problemCode()).isEqualTo("DECISION_ALREADY_APPROVED");
        assertThat(approve(loginAs(bench.company().email("ADMIN")), bench, decision).problemCode())
            .isEqualTo("DECISION_ALREADY_APPROVED");
        // It no longer needs the admin: their inbox keeps it only as the approval they gave.
        assertThat(bench.admin().get(bench.path("/inbox")).json().get("items"))
            .filteredOn(item -> item.path("decision").path("id").asString("").equals(decision.toString()))
            .extracting(item -> item.get("kind").asString())
            .containsExactly("APPROVAL_GIVEN");
        JiraStub.server().verify(0, postRequestedFor(urlEqualTo(comment)));

        // The second approver, another member: decided, and the call runs once.
        ApiResponse second = approve(bench.owner(), bench, decision);
        assertThat(second.status()).as("%s", second).isEqualTo(200);
        assertThat(second.json().get("status").asString()).isEqualTo("DECIDED");
        assertThat(second.json().get("outcome").asString()).isEqualTo("APPROVED");
        assertThat(second.json().get("approvals")).hasSize(2);
        awaitWorkers();
        JiraStub.server().verify(1, postRequestedFor(urlEqualTo(comment)));
        assertThat(requested(conversation)).containsExactly("DECIDED");

        // The audit names both approvers of the call.
        UUID adminPrincipal = memberPrincipal(bench.company(), bench.company().userId("ADMIN"));
        UUID ownerPrincipal = memberPrincipal(bench.company(), bench.company().userId("OWNER"));
        List<String> both = List.of(adminPrincipal.toString(), ownerPrincipal.toString());
        assertThat(auditEvents(bench.owner(), bench.company(), "decision.approval_given"))
            .extracting(event -> event.get("details").get("approverPrincipalId").asString() + ":"
                    + event.get("details").get("approval").asInt())
            .containsExactlyInAnyOrder(adminPrincipal + ":1", ownerPrincipal + ":2");
        assertThat(auditEvents(bench.owner(), bench.company(), "decision.decided")).singleElement()
            .satisfies(event -> assertThat(strings(event.get("details").get("approverPrincipalIds")))
                .containsExactlyElementsOf(both));
        assertThat(auditEvents(bench.owner(), bench.company(), "tool.called")).singleElement()
            .satisfies(event -> {
                assertThat(event.get("details").get("decisionId").asString()).isEqualTo(decision.toString());
                assertThat(strings(event.get("details").get("approverPrincipalIds")))
                    .containsExactlyElementsOf(both);
                assertThat(event.toString()).doesNotContain("Pay 1000 EUR.");
            });
        // The call counts once for the agent's access review (ADR-0128): when it ran, not at either approval.
        assertThat(rows(bench.companyId(), "SELECT item, uses FROM agent_access_usage WHERE kind = 'TOOL'"))
            .singleElement()
            .satisfies(used -> assertThat(used).containsEntry("item", "comment").containsEntry("uses", 1));
        // The person, who reads the conversation, sees the result; an approver who does not, never.
        assertThat(bench.person().get(path).json().get("result").asString()).contains("Commented on SHOP-7");
        JsonNode after = bench.admin().get(path).json();
        assertThat(after.path("result").isMissingNode() || after.get("result").isNull()).isTrue();
    }

    @Test
    void oneDenialEndsItAndEachCallNeedsItsOwnTwoApprovals() {
        Bench bench = bench(TOOLS);
        String comment = commentStub(bench);
        Conversation conversation = conversation(bench);
        UUID denied = commentCall(bench, conversation);
        UUID next = commentCall(bench, conversation);
        endTurn(conversation);

        assertThat(approve(bench.admin(), bench, denied).json().get("status").asString()).isEqualTo("OPEN");
        ApiResponse denial = bench.owner().post(bench.path("/decisions/" + denied + "/decide"),
                Map.of("outcome", "DENIED", "note", "Not this month."));
        assertThat(denial.status()).as("%s", denial).isEqualTo(200);
        assertThat(denial.json().get("outcome").asString()).isEqualTo("DENIED");
        // The approvals of one call cover no other: the next call still has none.
        assertThat(bench.admin().get(bench.path("/decisions/" + next)).json().get("approvals")).isEmpty();
        assertThat(bench.admin().get(bench.path("/decisions/" + next)).json().get("mayDecide").asBoolean()).isTrue();
        awaitWorkers();
        JiraStub.server().verify(0, postRequestedFor(urlEqualTo(comment)));
        // A scope is a repository's or a host's: no approval of such a call covers the conversation or the agent.
        assertThat(bench.admin().post(bench.path("/decisions/" + next + "/decide"), Map.of("outcome", "APPROVED",
                "scope", "CONVERSATION")).status()).isEqualTo(400);
        // An approver who approved may still take it back with a denial: a denial releases nothing.
        assertThat(approve(bench.admin(), bench, next).json().get("mayDecide").asBoolean()).isFalse();
        assertThat(bench.admin().post(bench.path("/decisions/" + next + "/decide"), Map.of("outcome", "DENIED"))
            .json().get("outcome").asString()).isEqualTo("DENIED");
        awaitWorkers();
        JiraStub.server().verify(0, postRequestedFor(urlEqualTo(comment)));
    }

    @Test
    void theFirstApprovalLapsesAfterThreeDays() throws Exception {
        Bench bench = bench(TOOLS);
        String comment = commentStub(bench);
        Conversation conversation = conversation(bench);
        UUID decision = commentCall(bench, conversation);
        endTurn(conversation);
        String path = bench.path("/decisions/" + decision);

        JsonNode given = approve(bench.admin(), bench, decision).json();
        assertThat(java.time.Duration.between(java.time.OffsetDateTime.parse(given.get("approvals").get(0)
            .get("approvedAt").asString()), java.time.OffsetDateTime.parse(given.get("approvalLapsesAt").asString())))
            .isEqualTo(java.time.Duration.ofDays(3));
        // Two days and 23 hours later, after a weekend, it still counts.
        backdate(decision, "71 hours");
        assertThat(bench.admin().get(path).json().get("approvals")).hasSize(1);
        backdate(decision, "2 hours");
        // It no longer counts: the admin may approve again, and the owner's approval is the first of two.
        JsonNode lapsed = bench.admin().get(path).json();
        assertThat(lapsed.get("approvals")).isEmpty();
        assertThat(lapsed.get("mayDecide").asBoolean()).isTrue();
        ApiResponse owners = approve(bench.owner(), bench, decision);
        assertThat(owners.json().get("status").asString()).isEqualTo("OPEN");
        assertThat(owners.json().get("approvals")).hasSize(1);
        awaitWorkers();
        JiraStub.server().verify(0, postRequestedFor(urlEqualTo(comment)));
        assertThat(auditEvents(bench.owner(), bench.company(), "decision.approval_lapsed")).singleElement()
            .satisfies(event -> {
                assertThat(event.get("details").get("approverPrincipalId").asString())
                    .isEqualTo(memberPrincipal(bench.company(), bench.company().userId("ADMIN")).toString());
                assertThat(event.get("details").get("cause").asString()).isEqualTo("WINDOW");
            });

        assertThat(approve(bench.admin(), bench, decision).json().get("status").asString()).isEqualTo("DECIDED");
        awaitWorkers();
        JiraStub.server().verify(1, postRequestedFor(urlEqualTo(comment)));
    }

    /**
     * ADR-0124, decision 5: the member whose approval counts may take it back, which denies the call for everyone;
     * the server says so to the app ({@code mayTakeBack}) and lists the decision in that member's inbox as the
     * approval they gave, in no count. Nobody else is told so: not a second approver, not the conversation's person,
     * not a member who is no approver.
     */
    @Test
    void theMemberWhoApprovedMayTakeItBackAndNobodyElseIsOfferedIt() {
        Bench bench = bench(TOOLS);
        String comment = commentStub(bench);
        Conversation conversation = conversation(bench);
        UUID decision = commentCall(bench, conversation);
        endTurn(conversation);
        String path = bench.path("/decisions/" + decision);
        UUID adminPrincipal = memberPrincipal(bench.company(), bench.company().userId("ADMIN"));

        // Before any approval, nobody has one to take back.
        assertThat(bench.admin().get(path).json().get("mayTakeBack").asBoolean()).isFalse();
        int needsBefore = bench.admin().get(bench.path("/inbox")).json().get("counts").get("decisions").asInt();

        JsonNode first = approve(bench.admin(), bench, decision).json();
        assertThat(first.get("status").asString()).isEqualTo("OPEN");
        assertThat(first.get("mayDecide").asBoolean()).isFalse();
        assertThat(first.get("mayTakeBack").asBoolean()).isTrue();
        assertThat(first.get("approvals")).singleElement().satisfies(approval -> {
            assertThat(approval.get("principalId").asString()).isEqualTo(adminPrincipal.toString());
            assertThat(approval.get("mine").asBoolean()).isTrue();
            assertThat(approval.get("approvedAt").asString()).isNotBlank();
        });
        // A second approver decides it and has nothing to take back; the approval they read is not theirs.
        JsonNode owners = bench.owner().get(path).json();
        assertThat(owners.get("mayDecide").asBoolean()).isTrue();
        assertThat(owners.get("mayTakeBack").asBoolean()).isFalse();
        assertThat(owners.get("approvals")).singleElement()
            .satisfies(approval -> assertThat(approval.get("mine").asBoolean()).isFalse());
        // The conversation's person reads it and may do neither.
        JsonNode persons = bench.person().get(path).json();
        assertThat(persons.get("mayDecide").asBoolean()).isFalse();
        assertThat(persons.get("mayTakeBack").asBoolean()).isFalse();
        assertThat(bench.person().get(bench.path("/conversations/" + conversation.id())).json().get("decisions"))
            .singleElement()
            .satisfies(shown -> assertThat(shown.get("mayTakeBack").asBoolean()).isFalse());
        // A member who is no approver does not see it at all.
        String other = uniqueEmail("other");
        createUser(admin(), other, false);
        addMember(bench.owner(), bench.companyId(), other, "MEMBER");
        assertThat(loginAs(other).get(path).status()).isEqualTo(404);

        // The inbox: the admin's holds it as the approval they gave, outside what needs them; the owner's as a
        // decision to decide; the person's not at all.
        JsonNode inbox = bench.admin().get(bench.path("/inbox")).json();
        assertThat(inbox.get("items"))
            .filteredOn(item -> item.path("decision").path("id").asString("").equals(decision.toString()))
            .singleElement()
            .satisfies(item -> {
                assertThat(item.get("kind").asString()).isEqualTo("APPROVAL_GIVEN");
                assertThat(item.get("decision").get("mayDecide").asBoolean()).isFalse();
                assertThat(item.get("decision").get("mayTakeBack").asBoolean()).isTrue();
                // The admin may not read the conversation: the item names none.
                assertThat(item.path("conversation").isMissingNode() || item.get("conversation").isNull()).isTrue();
            });
        assertThat(inbox.get("counts").get("decisions").asInt()).isEqualTo(needsBefore - 1);
        assertThat(bench.owner().get(bench.path("/inbox")).json().get("items"))
            .filteredOn(item -> item.path("decision").path("id").asString("").equals(decision.toString()))
            .extracting(item -> item.get("kind").asString())
            .containsExactly("DECISION");
        assertThat(bench.person().get(bench.path("/inbox")).json().get("items"))
            .noneMatch(item -> item.path("decision").path("id").asString("").equals(decision.toString()));

        // Taking it back is a denial, with a note: decided for everyone, and the call never runs.
        ApiResponse back = bench.admin().post(path + "/decide", Map.of("outcome", "DENIED", "note", "I misread it."));
        assertThat(back.status()).as("%s", back).isEqualTo(200);
        assertThat(back.json().get("status").asString()).isEqualTo("DECIDED");
        assertThat(back.json().get("outcome").asString()).isEqualTo("DENIED");
        assertThat(back.json().get("note").asString()).isEqualTo("I misread it.");
        assertThat(back.json().get("mayTakeBack").asBoolean()).isFalse();
        assertThat(approve(bench.owner(), bench, decision).problemCode()).isEqualTo("DECISION_DECIDED");
        awaitWorkers();
        JiraStub.server().verify(0, postRequestedFor(urlEqualTo(comment)));
        assertThat(bench.admin().get(bench.path("/inbox")).json().get("items"))
            .noneMatch(item -> item.path("decision").path("id").asString("").equals(decision.toString()));
        assertThat(auditEvents(bench.owner(), bench.company(), "decision.decided")).singleElement()
            .satisfies(event -> assertThat(event.get("details").get("outcome").asString()).isEqualTo("DENIED"));
    }

    /** An approval that lapsed, or whose giver is no longer an approver, is none to take back. */
    @Test
    void nothingIsToTakeBackAfterALapseOrOnceTheGiverIsNoLongerAnApprover() throws Exception {
        Bench lapsing = bench(TOOLS);
        commentStub(lapsing);
        Conversation conversation = conversation(lapsing);
        UUID lapsed = commentCall(lapsing, conversation);
        endTurn(conversation);
        assertThat(approve(lapsing.admin(), lapsing, lapsed).json().get("mayTakeBack").asBoolean()).isTrue();
        backdate(lapsed, "73 hours");
        JsonNode after = lapsing.admin().get(lapsing.path("/decisions/" + lapsed)).json();
        assertThat(after.get("mayTakeBack").asBoolean()).isFalse();
        // They decide it again as any approver, and their inbox asks them to.
        assertThat(after.get("mayDecide").asBoolean()).isTrue();
        assertThat(lapsing.admin().get(lapsing.path("/inbox")).json().get("items"))
            .filteredOn(item -> item.path("decision").path("id").asString("").equals(lapsed.toString()))
            .extracting(item -> item.get("kind").asString())
            .containsExactly("DECISION");

        Bench demoting = bench(TOOLS);
        commentStub(demoting);
        Conversation other = conversation(demoting);
        UUID kept = commentCall(demoting, other);
        endTurn(other);
        UUID adminUser = demoting.company().userId("ADMIN");
        assertThat(approve(demoting.admin(), demoting, kept).json().get("mayTakeBack").asBoolean()).isTrue();
        assertThat(demoting.owner().patch(demoting.path("/members/" + adminUser), Map.of("role", "MEMBER")).status())
            .isBetween(200, 204);
        // No approver any more: the decision is none of theirs, in the inbox or by its id, and a denial is refused.
        assertThat(demoting.admin().get(demoting.path("/inbox")).json().get("items"))
            .noneMatch(item -> item.path("decision").path("id").asString("").equals(kept.toString()));
        assertThat(demoting.admin().get(demoting.path("/decisions/" + kept)).status()).isEqualTo(404);
        assertThat(demoting.admin().post(demoting.path("/decisions/" + kept + "/decide"),
                Map.of("outcome", "DENIED")).status()).isEqualTo(404);
        assertThat(row(demoting.companyId(), "SELECT status FROM decision WHERE id = ?", kept))
            .containsEntry("status", "OPEN");
    }

    /**
     * The inbox uses no OWNER's right to read another person's conversation and records no read: an OWNER who
     * approves a member's call gets the decision alone, before and after approving, as an ADMIN does.
     */
    @Test
    void anOwnersInboxNamesNoConversationOfAnotherPersonAndRecordsNoRead() {
        Bench bench = bench(TOOLS);
        commentStub(bench);
        Conversation conversation = conversation(bench);
        update(bench.companyId(), "UPDATE conversation SET title = 'The secret plan' WHERE id = ?", conversation.id());
        UUID decision = commentCall(bench, conversation);
        endTurn(conversation);
        UUID ownerPrincipal = memberPrincipal(bench.company(), bench.company().userId("OWNER"));

        JsonNode asked = bench.owner().get(bench.path("/inbox")).json();
        assertThat(asked.get("items"))
            .filteredOn(item -> item.path("decision").path("id").asString("").equals(decision.toString()))
            .singleElement()
            .satisfies(item -> {
                assertThat(item.get("kind").asString()).isEqualTo("DECISION");
                assertThat(item.path("conversation").isMissingNode() || item.get("conversation").isNull()).isTrue();
                assertThat(item.get("decision").get("conversationKey").asString()).isEqualTo(conversation.key());
            });
        assertThat(asked.toString()).doesNotContain("The secret plan").doesNotContain("Pay 1000 EUR.");

        // The OWNER is the first approver: the same decision, as the approval they gave, since they approved.
        assertThat(row(bench.companyId(), "SELECT count(*) AS n FROM decision_approval WHERE decision_id = ?",
                decision)).containsEntry("n", 0L);
        update(bench.companyId(), "INSERT INTO decision_approval (id, company_id, decision_id, principal_id,"
                + " approved_at) VALUES (?, ?, ?, ?, now() - interval '3 minutes')", UUID.randomUUID(),
                bench.companyId(), decision, ownerPrincipal);
        JsonNode given = bench.owner().get(bench.path("/inbox")).json();
        assertThat(given.get("items"))
            .filteredOn(item -> item.path("decision").path("id").asString("").equals(decision.toString()))
            .singleElement()
            .satisfies(item -> {
                assertThat(item.get("kind").asString()).isEqualTo("APPROVAL_GIVEN");
                assertThat(item.path("conversation").isMissingNode() || item.get("conversation").isNull()).isTrue();
                JsonNode shown = item.get("decision");
                assertThat(shown.get("mayTakeBack").asBoolean()).isTrue();
                assertThat(shown.path("conversationTitle").isMissingNode() || shown.get("conversationTitle").isNull())
                    .isTrue();
                // It waits since the approval, not since the agent asked.
                assertThat(java.time.OffsetDateTime.parse(item.get("since").asString()).toInstant())
                    .isEqualTo(java.time.OffsetDateTime.parse(shown.get("approvals").get(0).get("approvedAt")
                        .asString()).toInstant())
                    .isBefore(java.time.OffsetDateTime.parse(shown.get("createdAt").asString()).toInstant()
                        .plusSeconds(1).minusSeconds(120));
            });
        assertThat(given.toString()).doesNotContain("The secret plan").doesNotContain("Pay 1000 EUR.");
        assertThat(auditEvents(bench.owner(), bench.company(), "conversation.read")).isEmpty();
    }

    /**
     * ADR-0124, decision 4: what a call would do is content of the person's conversation. The inbox, which is polled,
     * says to an approver who may not read it only which tool waits; each answer with the call's content is a
     * {@code conversation.read}, and the person sees who read it, as for an OWNER's reads.
     */
    @Test
    void eachReadOfTheCallByAnApproverIsRecordedAndShownToThePerson() {
        Bench bench = bench(TOOLS);
        commentStub(bench);
        Conversation conversation = conversation(bench);
        UUID decision = commentCall(bench, conversation);
        endTurn(conversation);
        String path = bench.path("/decisions/" + decision);
        String readers = bench.path("/conversations/" + conversation.id() + "/reads");
        String adminUser = bench.company().userId("ADMIN").toString();

        // The inbox says which tool of which system, as whose account; not what the call would do. No read of it.
        JsonNode asked = inboxDecision(bench.admin(), bench, decision);
        assertThat(asked.get("contentWithheld").asBoolean()).isTrue();
        assertThat(asked.get("mayDecide").asBoolean()).isTrue();
        assertThat(asked.get("subject").get("tool").asString()).isEqualTo("comment");
        assertThat(asked.get("subject").get("systemName").asString()).isNotBlank();
        assertThat(asked.get("subject").get("accountText").asString()).endsWith("'s own account");
        for (String hidden : List.of("what", "arguments")) {
            assertThat(asked.get("subject").path(hidden).isMissingNode() || asked.get("subject").get(hidden).isNull())
                .as(hidden).isTrue();
        }
        assertThat(bench.person().get(readers).json()).isEmpty();

        // Each GET is a read; a decide that is refused answers no content and is none.
        JsonNode card = bench.admin().get(path).json();
        assertThat(card.path("contentWithheld").asBoolean(false)).isFalse();
        assertThat(card.get("subject").get("arguments").get("body").asString()).isEqualTo("Pay 1000 EUR.");
        bench.admin().get(path);
        assertThat(bench.admin().post(path + "/decide", Map.of("outcome", "APPROVED", "note", "Fine.")).status())
            .isEqualTo(400);
        assertThat(bench.person().get(readers).json()).singleElement().satisfies(reader -> {
            assertThat(reader.get("userId").asString()).isEqualTo(adminUser);
            assertThat(reader.get("reads").asInt()).isEqualTo(2);
            assertThat(strings(reader.get("kinds"))).containsExactly("approval");
        });

        // The answer of the approval shows the call again: one more. The inbox keeps it back afterwards too.
        approve(bench.admin(), bench, decision);
        JsonNode given = inboxDecision(bench.admin(), bench, decision);
        assertThat(given.get("mayTakeBack").asBoolean()).isTrue();
        assertThat(given.get("contentWithheld").asBoolean()).isTrue();
        assertThat(auditEvents(bench.owner(), bench.company(), "conversation.read")).hasSize(3)
            .allSatisfy(event -> {
                assertThat(event.get("actor").get("id").asString()).isEqualTo(adminUser);
                assertThat(event.get("details").get("conversationId").asString())
                    .isEqualTo(conversation.id().toString());
                assertThat(event.get("details").get("personPrincipalId").asString())
                    .isEqualTo(bench.personPrincipalId().toString());
                assertThat(event.get("details").get("decisionId").asString()).isEqualTo(decision.toString());
                assertThat(event.toString()).doesNotContain("Pay 1000 EUR.");
            });

        // An OWNER reads the conversation by right, and their approval's answer is a read as well.
        approve(bench.owner(), bench, decision);
        assertThat(bench.person().get(readers).json()).hasSize(2).anySatisfy(reader -> {
            assertThat(reader.get("userId").asString()).isEqualTo(bench.company().userId("OWNER").toString());
            assertThat(strings(reader.get("kinds"))).containsExactly("decisions");
        });
        // The person's own reads are none.
        int before = auditEvents(bench.owner(), bench.company(), "conversation.read").size();
        bench.person().get(path);
        assertThat(auditEvents(bench.owner(), bench.company(), "conversation.read")).hasSize(before);
    }

    private static JsonNode inboxDecision(ApiClient client, Bench bench, UUID decision) {
        for (JsonNode item : client.get(bench.path("/inbox")).json().get("items")) {
            if (item.path("decision").path("id").asString("").equals(decision.toString())) {
                return item.get("decision");
            }
        }
        throw new AssertionError("The inbox lists no decision " + decision);
    }

    /**
     * A trigger team's member: the approval they gave is theirs to take back while they are of the team, and their
     * inbox names the conversation, which is theirs to read; no other count moves.
     */
    @Test
    void aTeamMemberTakesBackOnlyWhileTheyAreOfTheTeam() throws Exception {
        Bench bench = bench(TOOLS);
        UUID author = bench.personPrincipalId();
        UUID trigger = TestTriggers.schedule(bench.companyId(), bench.agentId(), author, author);
        UUID conversationId = UUID.randomUUID();
        TestTriggers.conversation(bench.companyId(), conversationId, unique("trig").toLowerCase(), trigger,
                bench.agentId(), author, author);
        UUID memberUser = bench.company().userId("MEMBER");
        UUID team = createGroup(bench.owner(), bench.company(), unique("Team"),
                List.of(memberUser, bench.company().userId("ADMIN")));
        UUID decision = twoApproverCall(bench, conversationId, null, team, false);
        String path = bench.path("/decisions/" + decision);

        JsonNode before = bench.person().get(bench.path("/inbox")).json().get("counts");
        assertThat(approve(bench.person(), bench, decision).json().get("mayTakeBack").asBoolean()).isTrue();
        JsonNode inbox = bench.person().get(bench.path("/inbox")).json();
        assertThat(inbox.get("items"))
            .filteredOn(item -> item.path("decision").path("id").asString("").equals(decision.toString()))
            .singleElement()
            .satisfies(item -> {
                assertThat(item.get("kind").asString()).isEqualTo("APPROVAL_GIVEN");
                assertThat(item.get("conversation").get("id").asString()).isEqualTo(conversationId.toString());
                assertThat(item.path("noticeKey").isMissingNode() || item.get("noticeKey").isNull()).isTrue();
            });
        // It is in none of the counts: the decision left "decisions", and nothing else moved.
        JsonNode after = inbox.get("counts");
        assertThat(after.get("decisions").asInt()).isEqualTo(before.get("decisions").asInt() - 1);
        for (String count : List.of("bindings", "failed", "waiting", "accounts", "notices")) {
            assertThat(after.path(count).asInt(0)).as(count).isEqualTo(before.path(count).asInt(0));
        }
        // It is no notice to dismiss.
        assertThat(bench.person().put(bench.path("/inbox/dismissals/APPROVAL_GIVEN:" + decision), Map.of()).status())
            .isEqualTo(404);
        assertThat(bench.person().get(bench.path("/inbox")).json().get("items"))
            .anyMatch(item -> item.path("decision").path("id").asString("").equals(decision.toString()));
        // The other member of the team decides it, and is offered no take-back.
        assertThat(bench.admin().get(path).json().get("mayTakeBack").asBoolean()).isFalse();
        assertThat(bench.admin().get(path).json().get("mayDecide").asBoolean()).isTrue();

        // Out of the team: nothing to take back, in the inbox or on the card, and the denial is refused.
        tenant(bench, "DELETE FROM user_group_member WHERE group_id = ? AND user_id = ?", team, memberUser);
        assertThat(bench.person().get(bench.path("/inbox")).json().get("items"))
            .noneMatch(item -> item.path("decision").path("id").asString("").equals(decision.toString()));
        JsonNode gone = bench.person().get(path).json();
        assertThat(gone.get("mayTakeBack").asBoolean()).isFalse();
        assertThat(gone.get("mayDecide").asBoolean()).isFalse();
        assertThat(bench.person().post(path + "/decide", Map.of("outcome", "DENIED")).problemCode())
            .isEqualTo("CONVERSATION_BOUND");
        assertThat(row(bench.companyId(), "SELECT status FROM decision WHERE id = ?", decision))
            .containsEntry("status", "OPEN");
    }

    /** Suspended, made a Viewer or gone from the company: the approval is none to take back, and no denial lands. */
    @Test
    void aGiverWhoIsSuspendedAViewerOrGoneTakesNothingBack() {
        for (String how : List.of("SUSPENDED", "VIEWER", "LEFT")) {
            Bench bench = bench(TOOLS);
            commentStub(bench);
            Conversation conversation = conversation(bench);
            UUID decision = commentCall(bench, conversation);
            endTurn(conversation);
            UUID adminUser = bench.company().userId("ADMIN");
            assertThat(approve(bench.admin(), bench, decision).json().get("mayTakeBack").asBoolean()).as(how).isTrue();
            ApiResponse change = switch (how) {
                case "SUSPENDED" -> bench.owner().post(bench.path("/members/" + adminUser + "/suspend"),
                        Map.of("reason", "The account was taken over"));
                case "VIEWER" -> bench.owner().patch(bench.path("/members/" + adminUser), Map.of("role", "VIEWER"));
                default -> bench.owner().delete(bench.path("/members/" + adminUser));
            };
            assertThat(change.status()).as("%s: %s", how, change).isBetween(200, 204);

            ApiResponse inbox = bench.admin().get(bench.path("/inbox"));
            if (inbox.status() == 200) {
                assertThat(inbox.json().get("items")).as(how)
                    .noneMatch(item -> item.path("decision").path("id").asString("").equals(decision.toString()));
            }
            ApiResponse read = bench.admin().get(bench.path("/decisions/" + decision));
            if (read.status() == 200) {
                assertThat(read.json().path("mayTakeBack").asBoolean(false)).as(how).isFalse();
            }
            ApiResponse denial = bench.admin().post(bench.path("/decisions/" + decision + "/decide"),
                    Map.of("outcome", "DENIED"));
            assertThat(denial.status()).as("%s: %s", how, denial).isIn(403, 404, 409);
            assertThat(row(bench.companyId(), "SELECT status FROM decision WHERE id = ?", decision)).as(how)
                .containsEntry("status", "OPEN");
        }
    }

    /**
     * Once the decision is closed nothing is to take back: after the second approval a denial is
     * {@code DECISION_DECIDED} and the call has run; after a cancel likewise. A closed decision still names the
     * approvals that had not lapsed when it closed, the caller's own marked. After the lapse the giver denies as any
     * approver does.
     */
    @Test
    void aClosedDecisionHasNothingToTakeBackAndStillNamesItsApprovals() throws Exception {
        Bench bench = bench(TOOLS);
        String comment = commentStub(bench);
        Conversation conversation = conversation(bench);
        UUID approved = commentCall(bench, conversation);
        UUID lapsing = commentCall(bench, conversation);
        endTurn(conversation);

        assertThat(approve(bench.admin(), bench, approved).json().get("mayTakeBack").asBoolean()).isTrue();
        assertThat(approve(bench.owner(), bench, approved).json().get("status").asString()).isEqualTo("DECIDED");
        JsonNode closed = bench.admin().get(bench.path("/decisions/" + approved)).json();
        assertThat(closed.get("mayTakeBack").asBoolean()).isFalse();
        assertThat(closed.get("approvals")).hasSize(2);
        assertThat(bench.admin().post(bench.path("/decisions/" + approved + "/decide"), Map.of("outcome", "DENIED"))
            .problemCode()).isEqualTo("DECISION_DECIDED");
        awaitWorkers();
        JiraStub.server().verify(1, postRequestedFor(urlEqualTo(comment)));

        // After the lapse the admin has nothing to take back, and denies it as any approver does.
        assertThat(approve(bench.admin(), bench, lapsing).json().get("mayTakeBack").asBoolean()).isTrue();
        backdate(lapsing, "73 hours");
        assertThat(bench.admin().get(bench.path("/decisions/" + lapsing)).json().get("mayTakeBack").asBoolean())
            .isFalse();
        ApiResponse denial = bench.admin().post(bench.path("/decisions/" + lapsing + "/decide"),
                Map.of("outcome", "DENIED"));
        assertThat(denial.json().get("outcome").asString()).isEqualTo("DENIED");
        assertThat(denial.json().get("approvals")).isEmpty();

        // Taken back: the denied decision still names the approval, as the giver's own, and offers nothing.
        Bench other = bench(TOOLS);
        commentStub(other);
        Conversation second = conversation(other);
        UUID takenBack = commentCall(other, second);
        UUID cancelled = commentCall(other, second);
        endTurn(second);
        approve(other.admin(), other, takenBack);
        JsonNode denied = other.admin().post(other.path("/decisions/" + takenBack + "/decide"),
                Map.of("outcome", "DENIED")).json();
        assertThat(denied.get("mayTakeBack").asBoolean()).isFalse();
        assertThat(denied.get("approvals")).singleElement()
            .satisfies(approval -> assertThat(approval.get("mine").asBoolean()).isTrue());

        // Cancelled with the conversation: the same.
        assertThat(approve(other.admin(), other, cancelled).json().get("mayTakeBack").asBoolean()).isTrue();
        assertThat(other.person().post(other.path("/conversations/" + second.id() + "/end"), null).status())
            .isEqualTo(200);
        JsonNode after = other.admin().get(other.path("/decisions/" + cancelled)).json();
        assertThat(after.get("status").asString()).isEqualTo("CANCELLED");
        assertThat(after.get("mayTakeBack").asBoolean()).isFalse();
        assertThat(other.admin().get(other.path("/inbox")).json().get("items"))
            .noneMatch(item -> item.path("decision").path("id").asString("").equals(cancelled.toString()));
        assertThat(other.admin().post(other.path("/decisions/" + cancelled + "/decide"), Map.of("outcome", "DENIED"))
            .problemCode()).isEqualTo("DECISION_DECIDED");
    }

    /**
     * ADR-0124, decision 5: an approval counts only while its giver is still an approver of the decision. A first
     * approver who is suspended, loses the role, or leaves the company no longer counts when the second one approves.
     */
    @Test
    void aFirstApprovalStopsCountingOnceItsGiverIsNoLongerAnApprover() {
        for (String how : List.of("SUSPENDED", "DEMOTED", "LEFT")) {
            Bench bench = bench(TOOLS);
            String comment = commentStub(bench);
            Conversation conversation = conversation(bench);
            UUID decision = commentCall(bench, conversation);
            endTurn(conversation);
            UUID adminUser = bench.company().userId("ADMIN");
            UUID adminPrincipal = memberPrincipal(bench.company(), adminUser);

            assertThat(approve(bench.admin(), bench, decision).json().get("approvals")).as(how).hasSize(1);
            ApiResponse change = switch (how) {
                case "SUSPENDED" -> bench.owner().post(bench.path("/members/" + adminUser + "/suspend"),
                        Map.of("reason", "The account was taken over"));
                case "DEMOTED" -> bench.owner().patch(bench.path("/members/" + adminUser), Map.of("role", "MEMBER"));
                default -> bench.owner().delete(bench.path("/members/" + adminUser));
            };
            assertThat(change.status()).as("%s: %s", how, change).isBetween(200, 204);

            // The Owner's approval is the first of two again: the earlier one lapsed, and nothing runs.
            ApiResponse owners = approve(bench.owner(), bench, decision);
            assertThat(owners.status()).as("%s: %s", how, owners).isEqualTo(200);
            assertThat(owners.json().get("status").asString()).as(how).isEqualTo("OPEN");
            assertThat(owners.json().get("approvals")).as(how).hasSize(1);
            awaitWorkers();
            JiraStub.server().verify(0, postRequestedFor(urlEqualTo(comment)));
            assertThat(auditEvents(bench.owner(), bench.company(), "decision.approval_lapsed")).as(how)
                .singleElement()
                .satisfies(event -> {
                    assertThat(event.get("details").get("approverPrincipalId").asString())
                        .isEqualTo(adminPrincipal.toString());
                    assertThat(event.get("details").get("cause").asString()).isEqualTo("NOT_AN_APPROVER");
                });
        }
    }

    /** The same for a trigger's team: a member taken out of the team no longer counts. */
    @Test
    void aTeamMembersApprovalStopsCountingOnceTheyLeaveTheTeam() throws Exception {
        Bench bench = bench(TOOLS);
        UUID author = bench.personPrincipalId();
        UUID trigger = TestTriggers.schedule(bench.companyId(), bench.agentId(), author, author);
        UUID conversationId = UUID.randomUUID();
        TestTriggers.conversation(bench.companyId(), conversationId, unique("trig").toLowerCase(), trigger,
                bench.agentId(), author, author);
        UUID adminUser = bench.company().userId("ADMIN");
        UUID team = createGroup(bench.owner(), bench.company(), unique("Team"),
                List.of(bench.company().userId("MEMBER"), adminUser, bench.company().userId("OWNER")));
        UUID decision = twoApproverCall(bench, conversationId, null, team, false);

        assertThat(approve(bench.admin(), bench, decision).json().get("approvals")).hasSize(1);
        tenant(bench, "DELETE FROM user_group_member WHERE group_id = ? AND user_id = ?", team, adminUser);
        ApiResponse second = approve(bench.owner(), bench, decision);
        assertThat(second.json().get("status").asString()).isEqualTo("OPEN");
        assertThat(second.json().get("approvals")).hasSize(1);
        // Two who are of the team now complete it.
        assertThat(approve(bench.person(), bench, decision).json().get("status").asString()).isEqualTo("DECIDED");
    }

    /**
     * ADR-0124, decision 9: the release reads the approvers again. One who stopped being an approver between the
     * second approval and the release keeps the call from running, through the recovery's path too; with both still
     * approvers, the recovery runs it once.
     */
    @Test
    void theReleaseCountsTheApproversAgainAlsoThroughTheRecovery() throws Exception {
        for (boolean suspended : List.of(true, false)) {
            Bench bench = bench(TOOLS);
            String comment = commentStub(bench);
            Conversation conversation = conversation(bench);
            UUID decision = commentCall(bench, conversation);
            endTurn(conversation);
            UUID adminUser = bench.company().userId("ADMIN");
            // Approved by both, as a server that stopped before the call ran left it.
            String insert = "INSERT INTO decision_approval (id, company_id, decision_id, principal_id, approved_at)"
                    + " VALUES (?, ?, ?, ?, now())";
            tenant(bench, insert, UUID.randomUUID(), bench.companyId(), decision,
                    memberPrincipal(bench.company(), adminUser));
            tenant(bench, insert, UUID.randomUUID(), bench.companyId(), decision,
                    memberPrincipal(bench.company(), bench.company().userId("OWNER")));
            tenant(bench, "UPDATE decision SET status = 'DECIDED', outcome = 'APPROVED', decided_at = now() - interval"
                    + " '1 hour', decided_by_principal_id = ? WHERE id = ?",
                    memberPrincipal(bench.company(), bench.company().userId("OWNER")), decision);
            if (suspended) {
                assertThat(bench.owner().post(bench.path("/members/" + adminUser + "/suspend"),
                        Map.of("reason", "The account was taken over")).status()).isBetween(200, 204);
            }

            recovery.recover();
            awaitWorkers();
            String result = String.valueOf(row(bench.companyId(), "SELECT result FROM decision WHERE id = ?",
                    decision).get("result"));
            if (suspended) {
                JiraStub.server().verify(0, postRequestedFor(urlEqualTo(comment)));
                assertThat(result).contains("no longer one of its approvers");
            }
            else {
                JiraStub.server().verify(1, postRequestedFor(urlEqualTo(comment)));
                assertThat(result).contains("Commented on SHOP-7");
            }
            // Settled either way: a later pass runs nothing more.
            recovery.recover();
            awaitWorkers();
            JiraStub.server().verify(suspended ? 0 : 1, postRequestedFor(urlEqualTo(comment)));
            assertThat(requested(conversation)).containsExactly("DECIDED");
        }
    }

    /** Two approvals at the same moment, and an approval against a denial: one outcome, and at most one call. */
    @Test
    void approvalsAndADenialAtTheSameMomentGiveOneOutcome() throws Exception {
        Bench bench = bench(TOOLS);
        String comment = commentStub(bench);
        Conversation conversation = conversation(bench);
        UUID together = commentCall(bench, conversation);
        UUID sameMember = commentCall(bench, conversation);
        UUID against = commentCall(bench, conversation);
        endTurn(conversation);
        ApiClient adminAgain = loginAs(bench.company().email("ADMIN"));

        // Two different approvers at once: both are taken, the decision is approved and the call runs once.
        List<ApiResponse> both = atOnce(() -> approve(bench.admin(), bench, together),
                () -> approve(bench.owner(), bench, together));
        assertThat(both).extracting(ApiResponse::status).containsExactly(200, 200);
        awaitWorkers();
        assertThat(row(bench.companyId(), "SELECT outcome FROM decision WHERE id = ?", together))
            .containsEntry("outcome", "APPROVED");
        JiraStub.server().verify(1, postRequestedFor(urlEqualTo(comment)));

        // The same member in two sessions at once: one approval, never two.
        List<ApiResponse> twice = atOnce(() -> approve(bench.admin(), bench, sameMember),
                () -> approve(adminAgain, bench, sameMember));
        assertThat(twice).extracting(ApiResponse::status).containsExactlyInAnyOrder(200, 409);
        assertThat(row(bench.companyId(), "SELECT status, (SELECT count(*) FROM decision_approval a WHERE"
                + " a.decision_id = d.id) AS n FROM decision d WHERE id = ?", sameMember))
            .containsEntry("status", "OPEN").containsEntry("n", 1L);

        // The second approval against a denial: whichever is first decides, and the call runs only if approved.
        assertThat(approve(bench.admin(), bench, against).status()).isEqualTo(200);
        List<ApiResponse> race = atOnce(() -> approve(bench.owner(), bench, against),
                () -> adminAgain.post(bench.path("/decisions/" + against + "/decide"), Map.of("outcome", "DENIED")));
        awaitWorkers();
        String outcome = String.valueOf(row(bench.companyId(), "SELECT outcome FROM decision WHERE id = ?", against)
            .get("outcome"));
        assertThat(race).extracting(ApiResponse::status).contains(200);
        assertThat(outcome).isIn("APPROVED", "DENIED");
        JiraStub.server().verify("APPROVED".equals(outcome) ? 2 : 1, postRequestedFor(urlEqualTo(comment)));
    }

    /**
     * ADR-0124, "For the owner to confirm": whoever may edit the agent takes the setting off for their own next call.
     * The call that waits still needs two approvers.
     */
    @Test
    void theEditorsOwnTurnOffLeavesTheOpenDecisionWithTwoAndTheNextCallWithOne() {
        Bench bench = bench(TOOLS);
        String comment = commentStub(bench);
        Conversation conversation = conversation(bench);
        UUID open = commentCall(bench, conversation);

        // The person owns the agent: an explicit false takes the setting off, and they accept their own change.
        assertThat(bench.person().put(bench.agentPath("/systems"), Map.of("systems", List.of(Map.of("systemId",
                bench.jiraId().toString(), "tools", List.of(Map.of("name", "get", "mode", "ALLOW"),
                        Map.of("name", "comment", "mode", "ASK", "twoApprovers", false)))))).status()).isEqualTo(200);
        assertThat(auditEvents(bench.owner(), bench.company(), "agent.widened")).isNotEmpty();
        assertThat(approve(bench.person(), bench, open).problemCode()).isEqualTo("CONVERSATION_BOUND");
        UUID next = commentCall(bench, conversation);
        endTurn(conversation);
        assertThat(row(bench.companyId(), "SELECT two_approvers, approver_principal_id FROM decision WHERE id = ?",
                next)).containsEntry("two_approvers", false)
            .containsEntry("approver_principal_id", bench.personPrincipalId());
        assertThat(approve(bench.person(), bench, next).json().get("status").asString()).isEqualTo("DECIDED");
        awaitWorkers();
        JiraStub.server().verify(1, postRequestedFor(urlEqualTo(comment)));
    }

    /** Layer 3 only narrows: settings that say ASK without two approvers take nothing off the agent's setting. */
    @Test
    void settingsNeverTakeTheAgentsTwoApproversOff() {
        Bench bench = bench(TOOLS);
        commentStub(bench);
        for (Map<String, Object> mode : List.of(
                Map.<String, Object>of("systemId", bench.jiraId().toString(), "tool", "comment", "mode", "ASK"),
                Map.<String, Object>of("systemId", bench.jiraId().toString(), "tool", "comment", "mode", "ASK",
                        "twoApprovers", false))) {
            assertThat(bench.person().put(bench.agentPath("/settings/me"), Map.of("toolModes", List.of(mode)))
                .status()).isEqualTo(200);
            Conversation conversation = conversation(bench);
            UUID decision = commentCall(bench, conversation);
            assertThat(row(bench.companyId(), "SELECT two_approvers FROM decision WHERE id = ?", decision))
                .containsEntry("two_approvers", true);
            assertThat(approve(bench.person(), bench, decision).problemCode()).isEqualTo("CONVERSATION_BOUND");
        }
    }

    /** A lapsed approval is on record also when the decision closes without a second one. */
    @Test
    void aLapseIsRecordedWhenTheDecisionClosesWithADenial() throws Exception {
        Bench bench = bench(TOOLS);
        commentStub(bench);
        Conversation conversation = conversation(bench);
        UUID decision = commentCall(bench, conversation);
        endTurn(conversation);
        assertThat(approve(bench.admin(), bench, decision).status()).isEqualTo(200);
        backdate(decision, "73 hours");
        assertThat(bench.owner().post(bench.path("/decisions/" + decision + "/decide"), Map.of("outcome", "DENIED"))
            .json().get("outcome").asString()).isEqualTo("DENIED");
        assertThat(auditEvents(bench.owner(), bench.company(), "decision.approval_lapsed")).singleElement()
            .satisfies(event -> assertThat(event.get("details").get("cause").asString()).isEqualTo("WINDOW"));
        assertThat(row(bench.companyId(), "SELECT count(*) AS n FROM decision_approval WHERE decision_id = ? AND"
                + " lapsed_at IS NOT NULL", decision)).containsEntry("n", 1L);
    }

    /** ADR-0124, decision 9: the release counts the approvers of a tool that needs two now. */
    @Test
    void anApprovalOfOneGivenBeforeTheSettingDoesNotRun() {
        Bench bench = bench();
        String comment = commentStub(bench);
        Conversation conversation = conversation(bench);
        UUID before = commentCall(bench, conversation);
        endTurn(conversation);
        assertThat(row(bench.companyId(), "SELECT two_approvers FROM decision WHERE id = ?", before))
            .containsEntry("two_approvers", false);

        // The person's settings tighten the tool to two approvers: layer 3 only narrows.
        ApiResponse settings = bench.person().put(bench.agentPath("/settings/me"), Map.of("toolModes", List.of(
                Map.of("systemId", bench.jiraId().toString(), "tool", "comment", "mode", "ASK", "twoApprovers",
                        true))));
        assertThat(settings.status()).as("%s", settings).isEqualTo(200);
        assertThat(settings.json().get("toolModes").get(0).get("twoApprovers").asBoolean()).isTrue();
        assertThat(bench.person().put(bench.agentPath("/settings/me"), Map.of("toolModes", List.of(
                Map.of("systemId", bench.jiraId().toString(), "tool", "comment", "mode", "OFF", "twoApprovers",
                        true)))).status()).isEqualTo(400);

        assertThat(approve(bench.person(), bench, before).status()).isEqualTo(200);
        awaitWorkers();
        JiraStub.server().verify(0, postRequestedFor(urlEqualTo(comment)));
        assertThat(bench.person().get(bench.path("/decisions/" + before)).json().get("result").asString())
            .contains("needs two approvers now");

        // The next call is raised for two approvers.
        Conversation second = nextTurn(conversation, 2);
        UUID after = commentCall(bench, second);
        assertThat(row(bench.companyId(), "SELECT two_approvers FROM decision WHERE id = ?", after))
            .containsEntry("two_approvers", true);
    }

    /** The database's own refusals, as the runtime role: whatever path the server takes. */
    @Test
    void theDatabaseRefusesAnApprovalWithoutTwoApproversAndOneByThePerson() throws Exception {
        Bench bench = bench(TOOLS);
        commentStub(bench);
        Conversation conversation = conversation(bench);
        UUID decision = commentCall(bench, conversation);
        UUID admin = memberPrincipal(bench.company(), bench.company().userId("ADMIN"));
        String approveSql = "UPDATE decision SET status = 'DECIDED', outcome = 'APPROVED', decided_at = now(),"
                + " decided_by_principal_id = ? WHERE id = ?";
        String insert = "INSERT INTO decision_approval (id, company_id, decision_id, principal_id, approved_at)"
                + " VALUES (?, ?, ?, ?, now())";

        assertThatThrownBy(() -> tenant(bench, approveSql, admin, decision))
            .hasMessageContaining("approved by two different members");
        assertThatThrownBy(() -> tenant(bench, insert, UUID.randomUUID(), bench.companyId(), decision,
                bench.personPrincipalId())).hasMessageContaining("not one of its two approvers");
        tenant(bench, insert, UUID.randomUUID(), bench.companyId(), decision, admin);
        // One approver is not two, and the same one twice is refused.
        assertThatThrownBy(() -> tenant(bench, approveSql, admin, decision))
            .hasMessageContaining("approved by two different members");
        assertThatThrownBy(() -> tenant(bench, insert, UUID.randomUUID(), bench.companyId(), decision, admin))
            .hasMessageContaining("decision_approval_live_uq");
        assertThatThrownBy(() -> tenant(bench, "UPDATE decision SET two_approvers = false WHERE id = ?", decision))
            .hasMessageContaining("never changes");
        // Two approvals more than 3 days apart are not two: the database applies the window when it is decided.
        tenant(bench, insert, UUID.randomUUID(), bench.companyId(), decision,
                memberPrincipal(bench.company(), bench.company().userId("OWNER")));
        backdate(decision, "73 hours");
        assertThatThrownBy(() -> tenant(bench, approveSql, admin, decision))
            .hasMessageContaining("approved by two different members");
        // The release's own statement takes no call that lacks them.
        assertThat(transactions.inCompany(bench.companyId(), () -> decisionStore.claimCall(decision,
                java.time.Instant.now()))).isFalse();
        // Another company sees none of it.
        TestCompany stranger = companyWithRoles();
        try (TenantSql sql = TenantSql.in(stranger.id())) {
            assertThat(sql.column("SELECT count(*) FROM decision_approval")).containsExactly(0L);
        }
    }

    @Test
    void aChatsButtonNeverApprovesIt() {
        Bench bench = bench(TOOLS);
        String comment = commentStub(bench);
        Conversation conversation = conversation(bench);
        UUID decision = commentCall(bench, conversation);
        endTurn(conversation);
        UUID admin = memberPrincipal(bench.company(), bench.company().userId("ADMIN"));

        assertThat(transactions.inCompany(bench.companyId(), () -> placeDecisions.find(bench.companyId(), decision))
            .orElseThrow().twoApprovers()).isTrue();
        PlaceDecisions.Outcome pressed = transactions.inCompany(bench.companyId(), () -> placeDecisions.decide(
                bench.companyId(), decision, new PlaceDecisions.PlaceDecider(admin, "Ada", "SLACK", "U1", null),
                new PlaceDecisions.Approve()));
        assertThat(pressed).isInstanceOfSatisfying(PlaceDecisions.NotAllowed.class,
                refused -> assertThat(refused.why()).contains("decide it in Tinfirm"));
        assertThat(row(bench.companyId(), "SELECT count(*) AS n FROM decision_approval WHERE decision_id = ?",
                decision)).containsEntry("n", 0L);
        JiraStub.server().verify(0, postRequestedFor(urlEqualTo(comment)));
    }

    /** ADR-0124, decision 3: a trigger's team as today, and the Owners and Admins for a trigger without one. */
    @Test
    void aTriggersConversationTakesAnyTwoOfItsTeamOrTheAdminsWithoutOne() throws Exception {
        Bench bench = bench(TOOLS);
        UUID author = bench.personPrincipalId();
        UUID trigger = TestTriggers.schedule(bench.companyId(), bench.agentId(), author, author);
        UUID conversationId = UUID.randomUUID();
        TestTriggers.conversation(bench.companyId(), conversationId, unique("trig").toLowerCase(), trigger,
                bench.agentId(), author, author);
        UUID withoutTeam = twoApproverCall(bench, conversationId, null, null, true);
        // Without a team its author alone can never be two: the Owners and Admins decide, the author with them only
        // as one of them.
        assertThat(approve(bench.person(), bench, withoutTeam).problemCode()).isEqualTo("CONVERSATION_BOUND");
        assertThat(approve(bench.admin(), bench, withoutTeam).json().get("status").asString()).isEqualTo("OPEN");
        assertThat(approve(bench.owner(), bench, withoutTeam).json().get("status").asString())
            .isEqualTo("DECIDED");

        // With a team: any two of its members, the author among them, since a trigger's conversation has no person.
        UUID team = createGroup(bench.owner(), bench.company(), unique("Team"),
                List.of(bench.company().userId("MEMBER"), bench.company().userId("ADMIN")));
        UUID withTeam = twoApproverCall(bench, conversationId, null, team, false);
        assertThat(approve(bench.owner(), bench, withTeam).problemCode()).isEqualTo("CONVERSATION_BOUND");
        assertThat(approve(bench.person(), bench, withTeam).json().get("status").asString()).isEqualTo("OPEN");
        assertThat(approve(bench.person(), bench, withTeam).problemCode()).isEqualTo("DECISION_ALREADY_APPROVED");
        assertThat(approve(bench.admin(), bench, withTeam).json().get("status").asString()).isEqualTo("DECIDED");

        // A team's change moves an open one as today; without a team, to the Owners and Admins.
        UUID moved = twoApproverCall(bench, conversationId, null, team, false);
        transactions.runInCompany(bench.companyId(), () -> triggerConversations.approversChanged(bench.companyId(),
                trigger, null, author));
        assertThat(row(bench.companyId(), "SELECT approver_admins, approver_principal_id FROM decision WHERE id = ?",
                moved)).containsEntry("approver_admins", true).containsEntry("approver_principal_id", null);
    }

    /** An open approval of a call that needs two approvers, as {@code DecisionOps} raises it. */
    private UUID twoApproverCall(Bench bench, UUID conversationId, UUID principal, UUID group, boolean admins)
            throws Exception {
        UUID id = UUID.randomUUID();
        tenant(bench, """
                INSERT INTO decision (id, company_id, conversation_id, kind, subject, approver_principal_id,
                                      approver_group_id, approver_admins, two_approvers, created_at)
                VALUES (?, ?, ?, 'APPROVAL', jsonb_build_object('type', 'TOOL_CALL', 'systemId', ?::text, 'name',
                        'jira_comment', 'tool', 'comment', 'arguments', jsonb_build_object('key', 'SHOP-7', 'body',
                        'x')), ?, ?, ?, true, now())""", id, bench.companyId(), conversationId,
                bench.jiraId().toString(), principal, group, admins);
        return id;
    }

    private static void tenant(Bench bench, String sql, Object... params) throws Exception {
        try (TenantSql tenant = TenantSql.in(bench.companyId())) {
            tenant.update(sql, params);
            tenant.commit();
        }
    }

    /** Moves the decision's approvals back in time, as only someone with the database can. */
    private static void backdate(UUID decision, String by) throws Exception {
        try (Connection connection = TestDatabase.connectAsSuperuser(TestDatabase.jdbcUrl())) {
            connection.setAutoCommit(false);
            try (Statement statement = connection.createStatement()) {
                statement.execute("SET LOCAL session_replication_role = replica");
            }
            try (PreparedStatement statement = connection.prepareStatement("UPDATE decision_approval SET approved_at"
                    + " = approved_at - CAST(? AS interval) WHERE decision_id = ?")) {
                statement.setString(1, by);
                statement.setObject(2, decision);
                statement.executeUpdate();
            }
            connection.commit();
        }
    }

    /** Runs both at once, on two threads released together; answers their results in order. */
    @SafeVarargs
    private static List<ApiResponse> atOnce(java.util.function.Supplier<ApiResponse>... calls) throws Exception {
        java.util.concurrent.CountDownLatch start = new java.util.concurrent.CountDownLatch(1);
        try (java.util.concurrent.ExecutorService pool = java.util.concurrent.Executors.newFixedThreadPool(
                calls.length)) {
            List<java.util.concurrent.Future<ApiResponse>> futures = new java.util.ArrayList<>();
            for (java.util.function.Supplier<ApiResponse> call : calls) {
                futures.add(pool.submit(() -> {
                    start.await();
                    return call.get();
                }));
            }
            start.countDown();
            List<ApiResponse> results = new java.util.ArrayList<>();
            for (java.util.concurrent.Future<ApiResponse> future : futures) {
                results.add(future.get(60, java.util.concurrent.TimeUnit.SECONDS));
            }
            return results;
        }
    }

    private static List<String> strings(JsonNode array) {
        List<String> values = new java.util.ArrayList<>();
        array.forEach(value -> values.add(value.asString()));
        return values;
    }
}
