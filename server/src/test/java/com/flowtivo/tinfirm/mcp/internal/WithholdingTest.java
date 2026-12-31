package com.flowtivo.tinfirm.mcp.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.shared.config.TinfirmProperties;
import com.flowtivo.tinfirm.shared.level.SecurityLevel;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * What the MCP endpoint withholds from a client (ADR-0131, decisions 6 and 8), on the JSON of the REST DTOs: a conversation
 * above Standard keeps Tinfirm's own fields and loses its content, so does its decision, an inbox item's conversation
 * and turn, a note's text and a webhook's deliveries; Standard, and a field the allow-list knows, stay as they are.
 */
class WithholdingTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private static final UUID COMPANY = UUID.fromString("00000000-0000-0000-0000-00000000000c");

    private static final TinfirmProperties PROPERTIES = new TinfirmProperties(URI.create("https://t.example"),
            Set.of("api"));

    /** What a client is shown in a company that lets no app see more. */
    private final Withholding withholding = new Withholding(PROPERTIES, companyId -> SecurityLevel.STANDARD);

    @Test
    void aConversationAboveStandardKeepsOnlyTinfirmsOwnFields() {
        JsonNode conversation = JSON.readTree("""
                {"id": "c1", "key": "vault-1", "securityLevel": "CONFIDENTIAL", "title": "Salaries 2027",
                 "agentName": "HR", "state": "OPEN", "turnCount": 3, "mayPost": true,
                 "subject": {"key": "HR-7", "title": "Jane's raise"}, "messages": [{"body": "Jane earns..."}],
                 "decisions": [{"question": "Band?"}], "result": {"summary": "Done"}, "failureCause": "x",
                 "waitingReason": "Jane", "someFieldAddedLater": "secret", "cost": {"costUsd": 1.5}}""");
        JsonNode withheld = withholding.conversation(COMPANY, conversation);
        assertThat(withheld.get("id").asString()).isEqualTo("c1");
        assertThat(withheld.get("key").asString()).isEqualTo("vault-1");
        assertThat(withheld.get("agentName").asString()).isEqualTo("HR");
        assertThat(withheld.get("turnCount").asInt()).isEqualTo(3);
        assertThat(withheld.get("mayPost").asBoolean()).isTrue();
        assertThat(withheld.get("cost").get("costUsd").asDouble()).isEqualTo(1.5);
        for (String field : new String[] {"title", "failureCause", "waitingReason", "someFieldAddedLater"}) {
            assertThat(withheld.get(field).asString()).as(field).isEqualTo(Withholding.WITHHELD);
        }
        assertThat(withheld.get("subject").isNull()).isTrue();
        assertThat(withheld.get("result").isNull()).isTrue();
        assertThat(withheld.get("messages").isEmpty()).isTrue();
        assertThat(withheld.get("decisions").isEmpty()).isTrue();
        assertThat(withheld.get("withheld").asString()).isEqualTo("This conversation is Confidential: its title, "
                + "subject, messages, results, outputs, questions and calls are shown in Tinfirm, not to this AI client, "
                + "whose model Tinfirm cannot know and which the company does not show it to. Read it in Tinfirm: "
                + "https://t.example/c/" + COMPANY + "/conversations/c1");
        assertThat(withheld.toString()).doesNotContain("Salaries").doesNotContain("Jane").doesNotContain("secret");
    }

    @Test
    void standardAndAMissingOrUnknownLevel() {
        String standard = """
                {"id": "c1", "securityLevel": "STANDARD", "title": "Shop", "messages": [{"body": "Hi"}]}""";
        assertThat(withholding.conversation(COMPANY, JSON.readTree(standard))).isEqualTo(JSON.readTree(standard));
        String none = """
                {"id": "c1", "title": "Shop"}""";
        assertThat(withholding.conversation(COMPANY, JSON.readTree(none))).isEqualTo(JSON.readTree(none));
        // A level this build does not know is withheld as the strictest.
        JsonNode unknown = withholding.conversation(COMPANY, JSON.readTree("""
                {"id": "c1", "securityLevel": "TOP_SECRET", "title": "Shop"}"""));
        assertThat(unknown.get("title").asString()).isEqualTo(Withholding.WITHHELD);
        assertThat(unknown.get("withheld").asString()).startsWith("This conversation is Restricted");
        // A decision fails closed: one that does not name its conversation's level is withheld.
        JsonNode decision = withholding.decision(COMPANY, JSON.readTree("""
                {"id": "d", "conversationId": "c1", "kind": "QUESTION", "question": "Band for Jane?"}"""));
        assertThat(decision.get("question").asString()).isEqualTo(Withholding.WITHHELD);
        assertThat(decision.get("withheld").asString())
            .startsWith("This conversation's security level is not known here")
            .endsWith("/conversations/c1");
        String standardDecision = """
                {"id": "d", "conversationId": "c1", "conversationSecurityLevel": "STANDARD", "question": "Lunch?"}""";
        assertThat(withholding.decision(COMPANY, JSON.readTree(standardDecision)))
            .isEqualTo(JSON.readTree(standardDecision));
    }

    @Test
    void listsDecisionsAndTheInbox() {
        JsonNode page = withholding.conversations(COMPANY, JSON.readTree("""
                {"items": [{"id": "a", "securityLevel": "RESTRICTED", "title": "Vault"},
                           {"id": "b", "securityLevel": "STANDARD", "title": "Shop"}], "nextCursor": "n"}"""));
        assertThat(page.get("items").get(0).get("title").asString()).isEqualTo(Withholding.WITHHELD);
        assertThat(page.get("items").get(1).get("title").asString()).isEqualTo("Shop");
        assertThat(page.get("nextCursor").asString()).isEqualTo("n");

        JsonNode decision = withholding.decision(COMPANY, JSON.readTree("""
                {"id": "d", "conversationId": "a", "conversationSecurityLevel": "RESTRICTED", "kind": "APPROVAL",
                 "status": "OPEN", "mayDecide": true, "conversationTitle": "Vault", "question": null,
                 "subject": {"arguments": {"amount": 1000}}, "reason": "Pay Jane", "options": ["a"],
                 "approvals": [{"note": "ok"}], "amount": 1000, "urgent": true}"""));
        assertThat(decision.get("kind").asString()).isEqualTo("APPROVAL");
        assertThat(decision.get("mayDecide").asBoolean()).isTrue();
        // A number or a boolean the allow-list does not name is withheld too.
        assertThat(decision.get("amount").isNull()).isTrue();
        assertThat(decision.get("urgent").isNull()).isTrue();
        assertThat(decision.get("question").isNull()).isTrue();
        assertThat(decision.get("subject").isNull()).isTrue();
        assertThat(decision.get("reason").asString()).isEqualTo(Withholding.WITHHELD);
        assertThat(decision.get("options").isEmpty()).isTrue();
        assertThat(decision.get("approvals").isEmpty()).isTrue();
        assertThat(decision.get("withheld").asString()).endsWith("/conversations/a");

        JsonNode inbox = withholding.inbox(COMPANY, JSON.readTree("""
                {"items": [{"kind": "FAILED", "conversation": {"id": "a", "key": "k", "securityLevel": "RESTRICTED",
                            "title": "Vault"}, "turn": {"runId": "r", "status": "FAILED", "failureClass": "RUNTIME",
                            "failureCause": "Jane's file"}},
                           {"kind": "DECISION", "decision": {"id": "d", "conversationSecurityLevel": "RESTRICTED",
                            "question": "Band for Jane?"}},
                           {"kind": "NOTIFICATION", "conversation": {"id": "a", "securityLevel": "CONFIDENTIAL",
                            "title": "Vault"}, "notification": {"id": "n1", "title": "Jane's raise",
                            "message": "Jane got it"}},
                           {"kind": "NOTIFICATION", "conversation": {"id": "b", "securityLevel": "STANDARD"},
                            "notification": {"id": "n2", "message": "All green"}},
                           {"kind": "FAILED", "conversation": {"id": "b", "title": "Shop"},
                            "turn": {"failureCause": "timeout"}}],
                 "counts": {"failed": 2}}"""));
        assertThat(inbox.toString()).doesNotContain("Jane").doesNotContain("Vault").contains("Shop")
            .contains("timeout").contains("RUNTIME").contains("n1").contains("All green");
    }

    @Test
    void notesAndDeliveriesAboveStandardLoseTheirText() {
        JsonNode notes = withholding.memoryNotes(COMPANY, JSON.readTree("""
                {"inEffect": true, "notes": [{"id": "m1", "securityLevel": "CONFIDENTIAL", "about": "SYSTEM",
                 "text": "Payroll runs on the 25th"}, {"id": "m2", "securityLevel": "STANDARD", "text": "Use tabs"}]}"""));
        assertThat(notes.get("notes").get(0).get("text").asString()).isEqualTo(Withholding.WITHHELD);
        assertThat(notes.get("notes").get(0).get("about").asString()).isEqualTo("SYSTEM");
        assertThat(notes.get("notes").get(0).get("withheld").asString()).startsWith("This note is Confidential");
        assertThat(notes.get("notes").get(1).get("text").asString()).isEqualTo("Use tabs");

        JsonNode deliveries = withholding.webhookDeliveries(COMPANY, JSON.readTree("""
                {"securityLevel": "RESTRICTED", "items": [{"id": "w", "status": "FIRED", "firings": 1,
                 "event": "salary.changed", "subjectKey": "EMP-7", "failure": null, "body": {"name": "Jane"}}]}"""));
        JsonNode delivery = deliveries.get("items").get(0);
        assertThat(delivery.get("status").asString()).isEqualTo("FIRED");
        assertThat(delivery.get("firings").asInt()).isEqualTo(1);
        assertThat(delivery.get("event").asString()).isEqualTo(Withholding.WITHHELD);
        assertThat(delivery.get("body").isNull()).isTrue();
        assertThat(deliveries.toString()).doesNotContain("Jane").doesNotContain("EMP-7");
        assertThat(Withholding.text(deliveries)).startsWith("This system is Restricted");
        String standard = """
                {"securityLevel": "STANDARD", "items": [{"id": "w", "body": {"name": "Jane"}}]}""";
        assertThat(withholding.webhookDeliveries(COMPANY, JSON.readTree(standard))).isEqualTo(JSON.readTree(standard));
    }

    /** ADR-0131, decision 8: an app that the company shows Confidential reads it whole, and Restricted as before. */
    @Test
    void anAppReadsWhatTheCompanyShowsIt() {
        List<UUID> asked = new ArrayList<>();
        Withholding shown = new Withholding(PROPERTIES, companyId -> {
            asked.add(companyId);
            return SecurityLevel.CONFIDENTIAL;
        });
        String page = """
                {"items": [{"id": "a", "securityLevel": "CONFIDENTIAL", "title": "Salaries"},
                           {"id": "b", "securityLevel": "STANDARD", "title": "Shop"},
                           {"id": "c", "securityLevel": "RESTRICTED", "title": "Vault"},
                           {"id": "d", "securityLevel": "TOP_SECRET", "title": "Moon"}]}""";
        JsonNode conversations = shown.conversations(COMPANY, JSON.readTree(page));
        assertThat(conversations.get("items").get(0)).isEqualTo(JSON.readTree(page).get("items").get(0));
        assertThat(conversations.toString()).contains("Shop").doesNotContain("Vault").doesNotContain("Moon");
        // The company's rule is asked for once an answer.
        assertThat(asked).containsExactly(COMPANY);

        String decision = """
                {"id": "d", "conversationId": "c1", "conversationSecurityLevel": "CONFIDENTIAL", "question": "Band?"}""";
        assertThat(shown.decision(COMPANY, JSON.readTree(decision))).isEqualTo(JSON.readTree(decision));
        // One that does not name its conversation's level is withheld whatever the company shows.
        assertThat(shown.decision(COMPANY, JSON.readTree("""
                {"id": "d", "conversationId": "c1", "question": "Band?"}""")).get("question").asString())
            .isEqualTo(Withholding.WITHHELD);
        String notes = """
                {"notes": [{"id": "m1", "securityLevel": "CONFIDENTIAL", "text": "The 25th"}]}""";
        assertThat(shown.memoryNotes(COMPANY, JSON.readTree(notes))).isEqualTo(JSON.readTree(notes));
        String deliveries = """
                {"securityLevel": "CONFIDENTIAL", "items": [{"id": "w", "body": {"name": "Jane"}}]}""";
        assertThat(shown.webhookDeliveries(COMPANY, JSON.readTree(deliveries))).isEqualTo(JSON.readTree(deliveries));

        // Nothing above Standard: nothing to ask.
        asked.clear();
        shown.conversations(COMPANY, JSON.readTree("""
                {"items": [{"id": "b", "securityLevel": "STANDARD", "title": "Shop"}]}"""));
        assertThat(asked).isEmpty();
    }
}
