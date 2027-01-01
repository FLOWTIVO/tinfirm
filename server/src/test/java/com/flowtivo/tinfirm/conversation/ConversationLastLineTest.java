package com.flowtivo.tinfirm.conversation;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.SQLException;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.support.ApiClient;
import com.flowtivo.tinfirm.support.IntegrationTest;
import com.flowtivo.tinfirm.support.TenantSql;
import com.flowtivo.tinfirm.support.TestConversations;
import com.flowtivo.tinfirm.support.TestRuns;

import tools.jackson.databind.JsonNode;

/** What the list says was said last in a conversation ({@code ConversationSummary.lastLine}, ADR-0145), and to whom. */
class ConversationLastLineTest extends IntegrationTest {

    private TestCompany company;

    private UUID member;

    private UUID conversation;

    private ApiClient person;

    @BeforeEach
    void aConversationOfOneTurn() {
        company = companyWithRoles();
        member = memberPrincipal(company, company.userId("MEMBER"));
        conversation = UUID.randomUUID();
        TestConversations.bare(company.id(), conversation, unique("c"), TestRuns.agent(company.id()), member,
                "CLAUDE_CODE");
        said("PERSON", "Compare the two flows");
        person = loginAs(company.email("MEMBER"));
    }

    @Test
    void theNewestAnswerOrMessageWithoutItsMarkdown() {
        // The first message is the title already.
        assertThat(line(person).isMissingNode()).isTrue();

        said("AGENT", "## Result\n\n**Guests** miss `three` things:\n- " + "a saved address ".repeat(20));
        said("SYSTEM", "The conversation moved on");
        assertThat(line(person).get("kind").asString()).isEqualTo("ANSWER");
        assertThat(line(person).get("text").asString()).startsWith("Guests miss three things: a saved address")
            .hasSize(160)
            .endsWith("…");

        said("PERSON", "Write the brief");
        assertThat(line(person).toString()).isEqualTo("{\"kind\":\"MESSAGE\",\"text\":\"Write the brief\"}");
    }

    /** Written while the first turn works: it is no title, however few turns there were. */
    @Test
    void aSecondMessageOfTheFirstTurn() {
        said("SYSTEM", "The conversation moved on");
        assertThat(line(person).isMissingNode()).isTrue();

        said("PERSON", "The guests' one first");
        assertThat(line(person).toString()).isEqualTo("{\"kind\":\"MESSAGE\",\"text\":\"The guests' one first\"}");
    }

    @Test
    void theOldestOpenDecisionComesFirst() {
        said("AGENT", "One thing decides how big this is.");
        UUID approval = TestConversations.hostApproval(company.id(), conversation, member, "docs.example.com");
        assertThat(line(person).toString())
            .isEqualTo("{\"kind\":\"APPROVAL\",\"text\":\"Wants to reach docs.example.com\"}");

        sql("UPDATE decision SET status = 'CANCELLED', cancel_cause = 'TEST' WHERE id = ?", approval);
        TestConversations.question(company.id(), conversation, member, "Should it cover the **mobile app**?");
        TestConversations.question(company.id(), conversation, member, "And the web shop?");
        assertThat(line(person).toString())
            .isEqualTo("{\"kind\":\"QUESTION\",\"text\":\"Should it cover the mobile app?\"}");

        sql("UPDATE decision SET question = '```' WHERE conversation_id = ? AND status = 'OPEN'", conversation);
        assertThat(line(person).isMissingNode()).isTrue();

        TestConversations.end(company.id(), conversation);
        assertThat(line(person).get("kind").asString()).isEqualTo("ANSWER");
    }

    /** OWNER opens another person's conversation to read it, which is on record for that conversation. */
    @Test
    void anotherPersonsConversationSaysNothingInTheList() {
        said("AGENT", "The answer");

        assertThat(line(loginAs(company.email("OWNER"))).isMissingNode()).isTrue();
    }

    @Test
    void aRemovedMessageSaysNothing() {
        said("AGENT", "The answer");
        sql("UPDATE message SET body = NULL, purged_at = now() WHERE conversation_id = ?", conversation);

        assertThat(line(person).isMissingNode()).isTrue();
    }

    private JsonNode line(ApiClient client) {
        JsonNode items = client.get(company.path("/conversations")).json().get("items");
        assertThat(items).hasSize(1);
        return items.get(0).path("lastLine");
    }

    /** A message after those before it. */
    private void said(String kind, String body) {
        @Nullable UUID author = kind.equals("PERSON") ? member : null;
        sql("""
                INSERT INTO message (id, company_id, conversation_id, kind, author_principal_id, body, created_at)
                VALUES (?, ?, ?, ?, ?, ?, clock_timestamp())""", UUID.randomUUID(), company.id(), conversation, kind,
                author, body);
    }

    private void sql(String statement, Object... params) {
        try (TenantSql sql = TenantSql.in(company.id())) {
            sql.accepted(statement, params);
            sql.commit();
        }
        catch (SQLException ex) {
            throw new IllegalStateException(ex);
        }
    }
}
