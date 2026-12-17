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
 * Access reviews for agents (ADR-0128, CONVENTIONS §15.30): the usage of each thing an agent can reach, from the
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
        UUID idle = AgentIntegrationTest.addRepository(owner, company, github,
                "https://github.com/acme/" + unique("nightly"));
        UUID agentId = AgentIntegrationTest.createAgent(alice, company, unique("Developer"));
        String path = company.path("/agents/" + agentId);
        alice.put(path + "/systems", Map.of("systems", List.of(Map.of("systemId", github.toString(), "tools",
                List.of(Map.of("name", "get", "mode", "ALLOW"), Map.of("name", "search", "mode", "ALLOW"),
                        Map.of("name", "label", "mode", "ASK"))))));
        alice.put(path + "/repositories", Map.of("repositories", List.of(
                Map.of("repositoryId", written.toString(), "access", "WRITE"),
                Map.of("repositoryId", idle.toString(), "access", "WRITE"),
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
        // The system, its three tools, three repositories and a host.
        assertThat(review.get("items")).hasSize(8);
        JsonNode system = review.get("items").valueStream()
            .filter(item -> "SYSTEM".equals(item.get("kind").asString()))
            .findFirst()
            .orElseThrow();
        assertThat(system.get("systemId").asString()).isEqualTo(github.toString());
        assertThat(system.get("usage").asString()).isEqualTo("USED");
        assertThat(system.get("recentUses").asInt()).isEqualTo(2);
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
        // The audit log records no read of a repository and no traffic of a sandbox: a repository that was never
        // pushed to may be read every night, so it is never called unused. What is known is said.
        assertThat(item(review, "repositoryId", read.toString()).get("usage").asString()).isEqualTo("NOT_RECORDED");
        assertThat(item(review, "repositoryId", read.toString()).hasNonNull("recentUses")).isFalse();
        JsonNode neverPushed = item(review, "repositoryId", idle.toString());
        assertThat(neverPushed.get("usage").asString()).isEqualTo("NOT_RECORDED");
        assertThat(neverPushed.get("recentUses").asInt()).isZero();
        assertThat(neverPushed.hasNonNull("lastUsedAt")).isFalse();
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
        assertThat(removed.json().get("items")).hasSize(7);
        JsonNode changed = auditEvents(owner, company, "agent.tools_changed").getFirst().get("details");
        assertThat(changed.get("version").asInt()).isEqualTo(version + 1);
        assertThat(changed.get("widens").asBoolean()).isFalse();
        JsonNode agent = alice.get(path).json();
        assertThat(agent.get("wideningPending").asBoolean()).isFalse();
        assertThat(agent.get("systems").get(0).get("tools")).extracting(tool -> tool.get("name").asString())
            .containsExactly("get", "search");

        // A repository and a host; then the system, with what is left of it.
        assertThat(alice.post(path + "/access-review/removals",
                Map.of("kind", "REPOSITORY", "repositoryId", read.toString())).json().get("items")).hasSize(6);
        assertThat(auditEvents(owner, company, "agent.repositories_changed").getFirst().get("details")
            .get("repositories")).hasSize(2);
        assertThat(alice.post(path + "/access-review/removals", Map.of("kind", "HOST", "host", "api.example.com"))
            .json()
            .get("items")).hasSize(5);
        assertThat(alice.get(path).json().get("hosts")).isEmpty();
        // What the agent does not list is 404; a kind without its field is invalid; nothing was changed.
        assertThat(alice.post(path + "/access-review/removals", Map.of("kind", "HOST", "host", "api.example.com"))
            .status()).isEqualTo(404);
        assertThat(alice.post(path + "/access-review/removals",
                Map.of("kind", "TOOL", "systemId", github.toString(), "tool", "label")).status()).isEqualTo(404);
        assertThat(alice.post(path + "/access-review/removals", Map.of("kind", "TOOL", "tool", "get"))
            .problemCode()).isEqualTo("VALIDATION_FAILED");
        // A system whose last tool went is still an item, and still something the agent reaches: its repositories.
        for (String tool : List.of("get", "search")) {
            alice.post(path + "/access-review/removals",
                    Map.of("kind", "TOOL", "systemId", github.toString(), "tool", tool));
        }
        JsonNode toolless = alice.get(path + "/access-review").json();
        assertThat(toolless.get("items")).extracting(item -> item.get("kind").asString())
            .containsExactly("SYSTEM", "REPOSITORY", "REPOSITORY");
        assertThat(toolless.get("items").get(0).get("usage").asString()).isEqualTo("NOT_RECORDED");
        assertThat(toolless.hasNonNull("dueAt")).isTrue();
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
        // Of the version the reviewer was shown: an agent changed since is refused, and nothing is recorded.
        int shown = admin.get(path + "/access-review").json().get("version").asInt();
        alice.put(path + "/hosts", Map.of("hosts", List.of(Map.of("host", "added-meanwhile.example.com"))));
        ApiResponse stale = admin.post(path + "/access-review", Map.of("version", shown));
        assertThat(stale.status()).isEqualTo(409);
        assertThat(stale.problemCode()).isEqualTo("AGENT_VERSION_CHANGED");
        assertThat(auditEvents(owner, company, "agent.access_reviewed")).isEmpty();
        assertThat(admin.post(path + "/access-review", Map.of()).status()).isEqualTo(400);
        ApiResponse marked = admin.post(path + "/access-review", Map.of("version", shown + 1));
        assertThat(marked.status()).as("%s", marked).isEqualTo(200);
        assertThat(marked.json().get("due").asBoolean()).isFalse();
        assertThat(marked.json().get("lastReviewedBy").asString()).isEqualTo(company.userId("ADMIN").toString());
        assertThat(marked.json().hasNonNull("lastReviewedAt")).isTrue();
        assertThat(marked.json().hasNonNull("lastReviewedByName")).isTrue();
        JsonNode reviewed = auditEvents(owner, company, "agent.access_reviewed").getFirst();
        assertThat(reviewed.get("actor").get("id").asString()).isEqualTo(company.userId("ADMIN").toString());
        assertThat(reviewed.get("targetId").asString()).isEqualTo(agentId.toString());
        // The tool and the host; the system is not counted beside its tool.
        assertThat(reviewed.get("details").get("items").asInt()).isEqualTo(2);
        assertThat(reviewed.get("details").get("unused").asInt()).isEqualTo(1);
        assertThat(reviewed.get("details").get("notRecorded").asInt()).isEqualTo(1);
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
        assertThat(owner.post(company.path("/agents/" + agentId + "/access-review"), Map.of("version", 2)).status())
            .isEqualTo(200);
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
        assertThat(alice.post(path + "/access-review", Map.of("version", 2)).status()).isEqualTo(404);
        assertThat(alice.post(path + "/access-review/removals", removal).status()).isEqualTo(404);
        // Shared with her, she sees and uses it, and may not edit it.
        owner.put(path + "/shares", Map.of("groupIds", List.of(),
                "principalIds", List.of(memberPrincipal(company, company.userId("MEMBER")).toString())));
        assertThat(alice.get(path).status()).isEqualTo(200);
        assertThat(alice.get(path + "/access-review").problemCode()).isEqualTo("AGENT_NOT_EDITABLE");
        assertThat(alice.post(path + "/access-review", Map.of("version", 2)).problemCode())
            .isEqualTo("AGENT_NOT_EDITABLE");
        assertThat(alice.post(path + "/access-review/removals", removal).problemCode())
            .isEqualTo("AGENT_NOT_EDITABLE");
        // Another company's owner, on this company's path and on their own.
        assertThat(stranger.get(path + "/access-review").status()).isEqualTo(404);
        assertThat(stranger.get(other.path("/agents/" + agentId + "/access-review")).status()).isEqualTo(404);
        assertThat(stranger.post(other.path("/agents/" + agentId + "/access-review"), Map.of("version", 2)).status())
            .isEqualTo(404);
        assertThat(stranger.post(other.path("/agents/" + agentId + "/access-review/removals"), removal).status())
            .isEqualTo(404);
        assertThat(stranger.get(company.path("/access-reviews")).status()).isEqualTo(404);
        assertThat(stranger.get(company.path("/access-review-settings")).status()).isEqualTo(404);
        // Nothing was removed or marked; an admin edits every agent.
        assertThat(owner.get(path).json().get("hosts")).hasSize(1);
        assertThat(auditEvents(owner, company, "agent.access_reviewed")).isEmpty();
        assertThat(admin.get(path + "/access-review").status()).isEqualTo(200);
    }

    @Test
    void aToolsTwoApproversSurviveEveryRemovalAndTheMark() {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        ApiClient alice = loginAs(company.email("MEMBER"));
        UUID github = createSystem(owner, company, unique("GitHub"), "GITHUB", "https://api.github.com", false);
        UUID jira = createSystem(owner, company, unique("Jira"), "JIRA_DC",
                com.flowtivo.tinfirm.support.JiraStub.newInstance().baseUrl(), false);
        UUID repository = AgentIntegrationTest.addRepository(owner, company, github,
                "https://github.com/acme/" + unique("shop"));
        UUID agentId = AgentIntegrationTest.createAgent(alice, company, unique("Developer"));
        String path = company.path("/agents/" + agentId);
        // label and comment need two approvers (ADR-0124); the others do not.
        assertThat(alice.put(path + "/systems", Map.of("systems", List.of(
                Map.of("systemId", github.toString(), "tools", List.of(Map.of("name", "get", "mode", "ALLOW"),
                        Map.of("name", "search", "mode", "ASK"),
                        Map.of("name", "label", "mode", "ASK", "twoApprovers", true))),
                Map.of("systemId", jira.toString(), "tools", List.of(Map.of("name", "get", "mode", "ALLOW"),
                        Map.of("name", "comment", "mode", "ASK", "twoApprovers", true)))))).status())
            .isEqualTo(200);
        alice.put(path + "/repositories", Map.of("repositories", List.of(
                Map.of("repositoryId", repository.toString(), "access", "WRITE"))));
        alice.put(path + "/hosts", Map.of("hosts", List.of(Map.of("host", "api.example.com"))));
        Map<String, Boolean> kept = Map.of(github + "/label", true, github + "/search", false,
                jira + "/get", false, jira + "/comment", true);

        // Adding the systems, the repository and the host widened; nothing after this does.
        int widenings = auditEvents(owner, company, "agent.widened").size();

        // A removal is a narrowing: dropping two approvers from a tool it leaves would widen, unseen.
        for (Map<String, Object> removal : List.<Map<String, Object>>of(
                Map.of("kind", "TOOL", "systemId", github.toString(), "tool", "get"),
                Map.of("kind", "REPOSITORY", "repositoryId", repository.toString()),
                Map.of("kind", "HOST", "host", "api.example.com"))) {
            assertThat(alice.post(path + "/access-review/removals", removal).status()).isEqualTo(200);
            assertThat(twoApprovers(alice.get(path).json())).as("after %s", removal).isEqualTo(kept);
        }
        JsonNode agent = alice.get(path).json();
        assertThat(agent.get("wideningPending").asBoolean()).isFalse();
        assertThat(auditEvents(owner, company, "agent.widened")).hasSize(widenings);
        // Marking it as reviewed changes nothing of the agent.
        int version = agent.get("version").asInt();
        assertThat(alice.post(path + "/access-review", Map.of("version", version)).status()).isEqualTo(200);
        assertThat(alice.get(path).json().get("version").asInt()).isEqualTo(version);
        assertThat(twoApprovers(alice.get(path).json())).isEqualTo(kept);
        // A whole system goes with its tools; the other system's stay as they were.
        assertThat(alice.post(path + "/access-review/removals",
                Map.of("kind", "SYSTEM", "systemId", github.toString())).status()).isEqualTo(200);
        assertThat(twoApprovers(alice.get(path).json()))
            .isEqualTo(Map.of(jira + "/get", false, jira + "/comment", true));
        assertThat(auditEvents(owner, company, "agent.widened")).hasSize(widenings);
    }

    /** Each tool of the agent, as {@code systemId/tool}, with whether it needs two approvers. */
    private static Map<String, Boolean> twoApprovers(JsonNode agent) {
        Map<String, Boolean> tools = new java.util.HashMap<>();
        agent.get("systems").forEach(system -> system.get("tools").forEach(tool -> tools.put(
                system.get("systemId").asString() + "/" + tool.get("name").asString(),
                tool.path("twoApprovers").asBoolean(false))));
        return tools;
    }

    @Test
    void theIntervalStartsWhenTheAgentFirstReachesSomethingAndAgainOnceAnEmptiedAgentDoes() throws SQLException {
        TestCompany company = companyWithRoles();
        ApiClient alice = loginAs(company.email("MEMBER"));
        UUID agentId = AgentIntegrationTest.createAgent(alice, company, unique("Developer"));
        String path = company.path("/agents/" + agentId);
        Map<String, Object> host = Map.of("hosts", List.of(Map.of("host", "api.example.com")));

        // Created 100 days ago and empty since: its first access is not overdue that minute.
        age(company, 100, agentId);
        alice.put(path + "/hosts", host);
        JsonNode review = alice.get(path + "/access-review").json();
        assertThat(review.get("due").asBoolean()).isFalse();
        assertThat(OffsetDateTime.parse(review.get("dueAt").asString()))
            .isAfter(OffsetDateTime.now(ZoneOffset.UTC).plusDays(89));
        assertThat(accessReviews(alice, company)).isEmpty();

        // More access while it reaches something starts nothing again.
        age(company, 100, agentId);
        alice.put(path + "/hosts", Map.of("hosts", List.of(Map.of("host", "api.example.com"),
                Map.of("host", "more.example.com"))));
        assertThat(accessReviews(alice, company)).hasSize(1);
        // Emptied, it is never due; with access again, its interval starts then.
        alice.put(path + "/hosts", Map.of("hosts", List.of()));
        assertThat(accessReviews(alice, company)).isEmpty();
        alice.put(path + "/hosts", host);
        assertThat(alice.get(path + "/access-review").json().get("due").asBoolean()).isFalse();
        assertThat(accessReviews(alice, company)).isEmpty();
    }

    @Test
    void anOwnerWhoCannotActLeavesTheReminderToTheAdmins() throws SQLException {
        TestCompany company = companyWithRoles();
        ApiClient owner = loginAs(company.email("OWNER"));
        ApiClient admin = loginAs(company.email("ADMIN"));
        ApiClient alice = loginAs(company.email("MEMBER"));
        UUID agentId = AgentIntegrationTest.createAgent(alice, company, unique("Developer"));
        String path = company.path("/agents/" + agentId);
        alice.put(path + "/hosts", Map.of("hosts", List.of(Map.of("host", "api.example.com"))));
        age(company, 91, agentId);
        assertThat(accessReviews(alice, company)).hasSize(1);
        assertThat(accessReviews(admin, company)).isEmpty();
        String member = company.path("/members/" + company.userId("MEMBER"));

        // Suspended, she reads no inbox: the admins get it, and it leaves them when she is resumed.
        assertThat(owner.post(member + "/suspend", Map.of("reason", "On leave")).status()).isLessThan(300);
        assertThat(accessReviews(admin, company)).hasSize(1);
        assertThat(accessReviews(owner, company)).hasSize(1);
        assertThat(owner.post(member + "/resume", null).status()).isLessThan(300);
        assertThat(accessReviews(admin, company)).isEmpty();

        // A Viewer keeps the agent and may not write: the item is the admins', not hers. She still reads the review.
        assertThat(owner.patch(member, Map.of("role", "VIEWER")).status()).isEqualTo(200);
        alice = loginAs(company.email("MEMBER"));
        assertThat(accessReviews(alice, company)).isEmpty();
        assertThat(accessReviews(admin, company)).hasSize(1);
        JsonNode review = alice.get(path + "/access-review").json();
        assertThat(review.get("due").asBoolean()).isTrue();
        assertThat(alice.post(path + "/access-review", Map.of("version", review.get("version").asInt()))
            .problemCode()).isEqualTo("VIEWER_READ_ONLY");
        assertThat(alice.post(path + "/access-review/removals", Map.of("kind", "HOST", "host", "api.example.com"))
            .problemCode()).isEqualTo("VIEWER_READ_ONLY");
        assertThat(admin.post(path + "/access-review", Map.of("version", review.get("version").asInt())).status())
            .isEqualTo(200);
        assertThat(accessReviews(admin, company)).isEmpty();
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
