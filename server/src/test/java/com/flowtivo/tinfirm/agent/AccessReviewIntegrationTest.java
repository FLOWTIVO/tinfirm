package com.flowtivo.tinfirm.agent;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.SQLException;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.support.TransactionTemplate;

import com.flowtivo.tinfirm.shared.security.SystemContext;
import com.flowtivo.tinfirm.support.ApiClient;
import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.IntegrationTest;
import com.flowtivo.tinfirm.support.TenantSql;
import com.flowtivo.tinfirm.support.TestTriggers;

import tools.jackson.databind.JsonNode;

/**
 * Access reviews for agents (ADR-0122, CONVENTIONS §15.30): the usage of each thing an agent can reach, from the
 * aggregate; the removal of one item as a narrowing; the review that is due, its inbox item, "Mark as reviewed" and
 * the admins' list; who may do which, and another company's agent.
 */
class AccessReviewIntegrationTest extends IntegrationTest {

    @Autowired
    AgentAccessUsage usage;

    @Autowired
    TransactionTemplate transactions;

    @Test
    void theReviewShowsEachItemsUsageAndARemovalNarrowsTheAgentAtOnce() throws SQLException {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        ApiClient alice = loginAs(company.email("MEMBER"));
        UUID github = createSystem(owner, company, unique("GitHub"), "GITHUB", "https://api.github.com", false);
        UUID written = AgentIntegrationTest.addRepository(owner, company, github,
                "https://github.com/acme/" + unique("shop"));
        UUID read = AgentIntegrationTest.addRepository(owner, company, github,
                "https://github.com/acme/" + unique("docs"));
        UUID agentId = AgentIntegrationTest.createAgent(alice, company, unique("Developer"));
        String path = company.path("/agents/" + agentId);
        alice.put(path + "/systems", Map.of("systems", List.of(Map.of("systemId", github.toString(), "tools",
                List.of(Map.of("name", "get", "mode", "ALLOW"), Map.of("name", "search", "mode", "ALLOW"),
                        Map.of("name", "label", "mode", "ASK"))))));
        alice.put(path + "/repositories", Map.of("repositories", List.of(
                Map.of("repositoryId", written.toString(), "access", "WRITE"),
                Map.of("repositoryId", read.toString(), "access", "READ"))));
        alice.put(path + "/hosts", Map.of("hosts", List.of(Map.of("host", "api.example.com"))));
        UUID alicePrincipal = memberPrincipal(company, company.userId("MEMBER"));
        UUID triggerOfAlice = TestTriggers.schedule(company.id(), agentId, alicePrincipal, alicePrincipal);
        UUID ownerPrincipal = memberPrincipal(company, company.userId("OWNER"));
        TestTriggers.schedule(company.id(), agentId, ownerPrincipal, ownerPrincipal);

        // Used now: get, twice, and a push. Used a year ago: search. Never: label.
        SystemContext.runInCompany(company.id(), () -> transactions.executeWithoutResult(status -> {
            usage.toolCalled(company.id(), agentId, github, "get");
            usage.toolCalled(company.id(), agentId, github, "get");
            usage.pushed(company.id(), agentId, github, written);
        }));
        OffsetDateTime lastYear = OffsetDateTime.now(ZoneOffset.UTC).minusDays(365);
        try (TenantSql sql = TenantSql.in(company.id())) {
            sql.update("""
                    INSERT INTO agent_access_usage (company_id, agent_id, kind, system_id, item, used_on, uses, last_used_at)
                    VALUES (?, ?, 'TOOL', ?, 'search', ?, 7, ?)""", company.id(), agentId, github,
                    LocalDate.from(lastYear), lastYear);
            sql.commit();
        }

        JsonNode review = alice.get(path + "/access-review").json();
        assertThat(review.get("windowDays").asInt()).isEqualTo(90);
        assertThat(review.get("intervalDays").asInt()).isEqualTo(90);
        assertThat(review.get("due").asBoolean()).isFalse();
        assertThat(review.get("items")).hasSize(6);
        JsonNode get = item(review, "tool", "get");
        assertThat(get.get("usage").asString()).isEqualTo("USED");
        assertThat(get.get("recentUses").asInt()).isEqualTo(2);
        assertThat(get.get("mode").asString()).isEqualTo("ALLOW");
        assertThat(get.hasNonNull("lastUsedAt")).isTrue();
        // Last used a year ago: outside the 90 days, and still known.
        JsonNode search = item(review, "tool", "search");
        assertThat(search.get("usage").asString()).isEqualTo("NOT_IN_90_DAYS");
        assertThat(search.get("recentUses").asInt()).isZero();
        assertThat(OffsetDateTime.parse(search.get("lastUsedAt").asString()).toLocalDate())
            .isEqualTo(lastYear.toLocalDate());
        JsonNode label = item(review, "tool", "label");
        assertThat(label.get("usage").asString()).isEqualTo("NEVER_USED");
        assertThat(label.get("recentUses").asInt()).isZero();
        assertThat(item(review, "repositoryId", written.toString()).get("usage").asString()).isEqualTo("USED");
        assertThat(item(review, "repositoryId", written.toString()).get("recentUses").asInt()).isEqualTo(1);
        // The audit log records no read of a repository and no traffic of a sandbox.
        assertThat(item(review, "repositoryId", read.toString()).get("usage").asString()).isEqualTo("NOT_RECORDED");
        assertThat(item(review, "host", "api.example.com").get("usage").asString()).isEqualTo("NOT_RECORDED");
        // Alice sees her own trigger by name, and the Owner's as a number; the Owner sees both.
        assertThat(review.get("triggers")).singleElement()
            .satisfies(trigger -> assertThat(trigger.get("id").asString()).isEqualTo(triggerOfAlice.toString()));
        assertThat(review.get("hiddenTriggers").asInt()).isEqualTo(1);
        JsonNode ownersView = owner.get(path + "/access-review").json();
        assertThat(ownersView.get("triggers")).hasSize(2);
        assertThat(ownersView.get("hiddenTriggers").asInt()).isZero();

        // A removal is a narrowing: a version, the editor's audit, the tool gone for everyone.
        int version = review.get("version").asInt();
        ApiResponse removed = alice.post(path + "/access-review/removals",
                Map.of("kind", "TOOL", "systemId", github.toString(), "tool", "label"));
        assertThat(removed.status()).as("%s", removed).isEqualTo(200);
        assertThat(removed.json().get("version").asInt()).isEqualTo(version + 1);
        assertThat(removed.json().get("items")).hasSize(5);
        JsonNode changed = auditEvents(owner, company, "agent.tools_changed").getFirst().get("details");
        assertThat(changed.get("version").asInt()).isEqualTo(version + 1);
        assertThat(changed.get("widens").asBoolean()).isFalse();
        JsonNode agent = alice.get(path).json();
        assertThat(agent.get("wideningPending").asBoolean()).isFalse();
        assertThat(agent.get("systems").get(0).get("tools")).extracting(tool -> tool.get("name").asString())
            .containsExactly("get", "search");

        // A repository and a host; then the system, with what is left of it.
        assertThat(alice.post(path + "/access-review/removals",
                Map.of("kind", "REPOSITORY", "repositoryId", read.toString())).json().get("items")).hasSize(4);
        assertThat(auditEvents(owner, company, "agent.repositories_changed").getFirst().get("details")
            .get("repositories")).hasSize(1);
        assertThat(alice.post(path + "/access-review/removals", Map.of("kind", "HOST", "host", "api.example.com"))
            .json()
            .get("items")).hasSize(3);
        assertThat(alice.get(path).json().get("hosts")).isEmpty();
        // What the agent does not list is 404; a kind without its field is invalid; nothing was changed.
        assertThat(alice.post(path + "/access-review/removals", Map.of("kind", "HOST", "host", "api.example.com"))
            .status()).isEqualTo(404);
        assertThat(alice.post(path + "/access-review/removals",
                Map.of("kind", "TOOL", "systemId", github.toString(), "tool", "label")).status()).isEqualTo(404);
        assertThat(alice.post(path + "/access-review/removals", Map.of("kind", "TOOL", "tool", "get"))
            .problemCode()).isEqualTo("VALIDATION_FAILED");
        JsonNode emptied = alice
            .post(path + "/access-review/removals", Map.of("kind", "SYSTEM", "systemId", github.toString()))
            .json();
        assertThat(emptied.get("items")).isEmpty();
        // An agent that reaches nothing is never due.
        assertThat(emptied.hasNonNull("dueAt")).isFalse();
        assertThat(alice.get(path).json().get("systems")).isEmpty();
        assertThat(alice.get(path).json().get("repositories")).isEmpty();
    }

    @Test
    void aReviewIsDueAfterTheIntervalForItsOwnerAndMarkedReviewedByWhoeverEditsTheAgent() throws SQLException {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        ApiClient admin = loginAs(company.email("ADMIN"));
        ApiClient alice = loginAs(company.email("MEMBER"));
        UUID github = createSystem(owner, company, unique("GitHub"), "GITHUB", "https://api.github.com", false);
        String name = unique("Developer");
        UUID agentId = AgentIntegrationTest.createAgent(alice, company, name);
        UUID empty = AgentIntegrationTest.createAgent(alice, company, unique("Reaches nothing"));
        String path = company.path("/agents/" + agentId);
        alice.put(path + "/systems", Map.of("systems", List.of(Map.of("systemId", github.toString(), "tools",
                List.of(Map.of("name", "get", "mode", "ALLOW"))))));

        // Nothing is due yet.
        assertThat(accessReviews(alice, company)).isEmpty();
        assertThat(admin.get(company.path("/access-reviews")).json().get("total").asInt()).isZero();

        // 100 days later: due under the default of 90, for its owner alone; the agent that reaches nothing is not.
        age(company, 100, agentId, empty);
        JsonNode item = accessReviews(alice, company).getFirst();
        assertThat(accessReviews(alice, company)).hasSize(1);
        assertThat(item.get("accessReview").get("agentId").asString()).isEqualTo(agentId.toString());
        assertThat(item.get("accessReview").get("agentName").asString()).isEqualTo(name);
        assertThat(item.get("accessReview").hasNonNull("lastReviewedAt")).isFalse();
        assertThat(item.get("dismissible").asBoolean()).isFalse();
        assertThat(alice.put(company.path("/inbox/dismissals/" + item.get("noticeKey").asString()), null)
            .problemCode()).isEqualTo("NOTICE_NOT_DISMISSIBLE");
        assertThat(accessReviews(admin, company)).isEmpty();
        assertThat(accessReviews(owner, company)).isEmpty();
        // Admins see what is overdue.
        JsonNode due = admin.get(company.path("/access-reviews")).json();
        assertThat(due.get("total").asInt()).isEqualTo(1);
        assertThat(due.get("items").get(0).get("agentId").asString()).isEqualTo(agentId.toString());
        assertThat(due.get("items").get(0).get("ownerPrincipalId").asString())
            .isEqualTo(memberPrincipal(company, company.userId("MEMBER")).toString());
        assertThat(alice.get(company.path("/access-reviews")).status()).isEqualTo(403);
        assertThat(alice.get(path + "/access-review").json().get("due").asBoolean()).isTrue();

        // The interval is the company's: at 120 days it is not due, and back at 90 it is.
        assertThat(alice.put(company.path("/access-review-settings"), Map.of("intervalDays", 120)).status())
            .isEqualTo(403);
        assertThat(admin.put(company.path("/access-review-settings"), Map.of("intervalDays", 29)).status())
            .isEqualTo(400);
        assertThat(admin.put(company.path("/access-review-settings"), Map.of("intervalDays", 120)).json()
            .get("intervalDays").asInt()).isEqualTo(120);
        assertThat(accessReviews(alice, company)).isEmpty();
        JsonNode settings = auditEvents(owner, company, "access_review_settings.changed").getFirst().get("details");
        assertThat(settings.get("intervalDays").asInt()).isEqualTo(120);
        assertThat(settings.get("previousIntervalDays").asInt()).isEqualTo(90);
        admin.put(company.path("/access-review-settings"), Map.of("intervalDays", 90));
        admin.put(company.path("/access-review-settings"), Map.of("intervalDays", 90));
        assertThat(auditEvents(owner, company, "access_review_settings.changed")).hasSize(2);
        assertThat(admin.get(company.path("/access-review-settings")).json().get("intervalDays").asInt())
            .isEqualTo(90);
        assertThat(accessReviews(alice, company)).hasSize(1);

        // An admin may edit the agent, so may review it: who and when, audited, and the interval starts again.
        ApiResponse marked = admin.post(path + "/access-review", null);
        assertThat(marked.status()).as("%s", marked).isEqualTo(200);
        assertThat(marked.json().get("due").asBoolean()).isFalse();
        assertThat(marked.json().get("lastReviewedBy").asString()).isEqualTo(company.userId("ADMIN").toString());
        assertThat(marked.json().hasNonNull("lastReviewedAt")).isTrue();
        assertThat(marked.json().hasNonNull("lastReviewedByName")).isTrue();
        JsonNode reviewed = auditEvents(owner, company, "agent.access_reviewed").getFirst();
        assertThat(reviewed.get("actor").get("id").asString()).isEqualTo(company.userId("ADMIN").toString());
        assertThat(reviewed.get("targetId").asString()).isEqualTo(agentId.toString());
        assertThat(reviewed.get("details").get("items").asInt()).isEqualTo(1);
        assertThat(reviewed.get("details").get("unused").asInt()).isEqualTo(1);
        assertThat(reviewed.get("details").get("notRecorded").asInt()).isZero();
        assertThat(reviewed.get("details").get("intervalDays").asInt()).isEqualTo(90);
        assertThat(accessReviews(alice, company)).isEmpty();
        assertThat(admin.get(company.path("/access-reviews")).json().get("total").asInt()).isZero();
    }

    @Test
    void anAgentWhoseOwnerLeftIsTheAdminsToReview() throws SQLException {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        ApiClient admin = loginAs(company.email("ADMIN"));
        ApiClient alice = loginAs(company.email("MEMBER"));
        UUID agentId = AgentIntegrationTest.createAgent(alice, company, unique("Developer"));
        alice.put(company.path("/agents/" + agentId + "/hosts"),
                Map.of("hosts", List.of(Map.of("host", "api.example.com"))));
        age(company, 91, agentId);
        assertThat(accessReviews(admin, company)).isEmpty();

        assertThat(owner.delete(company.path("/members/" + company.userId("MEMBER"))).status()).isEqualTo(204);

        assertThat(accessReviews(admin, company)).singleElement()
            .satisfies(item -> assertThat(item.get("accessReview").get("agentId").asString())
                .isEqualTo(agentId.toString()));
        assertThat(accessReviews(owner, company)).hasSize(1);
        assertThat(admin.get(company.path("/access-reviews")).json().get("items").get(0).hasNonNull("ownerName")).isFalse();
        assertThat(owner.post(company.path("/agents/" + agentId + "/access-review"), null).status()).isEqualTo(200);
        assertThat(accessReviews(admin, company)).isEmpty();
    }

    @Test
    void onlyWhoMayEditTheAgentReviewsItAndAnotherCompanysAgentIsNotFound() {
        TestCompany company = companyWithRoles();
        TestCompany other = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        ApiClient alice = loginAs(company.email("MEMBER"));
        ApiClient admin = loginAs(company.email("ADMIN"));
        ApiClient stranger = loginAs(other.email("OWNER"));
        UUID agentId = AgentIntegrationTest.createAgent(owner, company, unique("Analyst"));
        String path = company.path("/agents/" + agentId);
        owner.put(path + "/hosts", Map.of("hosts", List.of(Map.of("host", "api.example.com"))));
        Map<String, Object> removal = Map.of("kind", "HOST", "host", "api.example.com");

        // Alice does not see it: 404, never 403.
        assertThat(alice.get(path + "/access-review").status()).isEqualTo(404);
        assertThat(alice.post(path + "/access-review", null).status()).isEqualTo(404);
        assertThat(alice.post(path + "/access-review/removals", removal).status()).isEqualTo(404);
        // Shared with her, she sees and uses it, and may not edit it.
        owner.put(path + "/shares", Map.of("groupIds", List.of(),
                "principalIds", List.of(memberPrincipal(company, company.userId("MEMBER")).toString())));
        assertThat(alice.get(path).status()).isEqualTo(200);
        assertThat(alice.get(path + "/access-review").problemCode()).isEqualTo("AGENT_NOT_EDITABLE");
        assertThat(alice.post(path + "/access-review", null).problemCode()).isEqualTo("AGENT_NOT_EDITABLE");
        assertThat(alice.post(path + "/access-review/removals", removal).problemCode())
            .isEqualTo("AGENT_NOT_EDITABLE");
        // Another company's owner, on this company's path and on their own.
        assertThat(stranger.get(path + "/access-review").status()).isEqualTo(404);
        assertThat(stranger.get(other.path("/agents/" + agentId + "/access-review")).status()).isEqualTo(404);
        assertThat(stranger.post(other.path("/agents/" + agentId + "/access-review"), null).status()).isEqualTo(404);
        assertThat(stranger.post(other.path("/agents/" + agentId + "/access-review/removals"), removal).status())
            .isEqualTo(404);
        assertThat(stranger.get(company.path("/access-reviews")).status()).isEqualTo(404);
        assertThat(stranger.get(company.path("/access-review-settings")).status()).isEqualTo(404);
        // Nothing was removed or marked; an admin edits every agent.
        assertThat(owner.get(path).json().get("hosts")).hasSize(1);
        assertThat(auditEvents(owner, company, "agent.access_reviewed")).isEmpty();
        assertThat(admin.get(path + "/access-review").status()).isEqualTo(200);
    }

    /** The caller's inbox items of the kind. */
    private static List<JsonNode> accessReviews(ApiClient caller, TestCompany company) {
        return caller.get(company.path("/inbox")).json().get("items").valueStream()
            .filter(item -> "ACCESS_REVIEW".equals(item.get("kind").asString()))
            .toList();
    }

    private static JsonNode item(JsonNode review, String field, String value) {
        return review.get("items").valueStream()
            .filter(item -> item.hasNonNull(field) && value.equals(item.get(field).asString()))
            .findFirst()
            .orElseThrow();
    }

    /** Moves the start of the agents' review interval back, as if they were created {@code days} ago. */
    private static void age(TestCompany company, int days, UUID... agentIds) throws SQLException {
        try (TenantSql sql = TenantSql.in(company.id())) {
            for (UUID agentId : agentIds) {
                sql.update("UPDATE agent SET access_review_from = ? WHERE id = ?",
                        OffsetDateTime.now(ZoneOffset.UTC).minusDays(days), agentId);
            }
            sql.commit();
        }
    }
}
