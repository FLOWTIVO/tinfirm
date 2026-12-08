package com.flowtivo.tinfirm.conversation.internal;

import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.get;
import static com.github.tomakehurst.wiremock.client.WireMock.urlPathEqualTo;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationContext;

import com.flowtivo.tinfirm.audit.AuditAction;
import com.flowtivo.tinfirm.audit.AuditLog;
import com.flowtivo.tinfirm.audit.AuditRecord;
import com.flowtivo.tinfirm.audit.AuditRunEvents;
import com.flowtivo.tinfirm.ee.licence.TestLicences;
import com.flowtivo.tinfirm.governance.internal.RunReviewPasses;
import com.flowtivo.tinfirm.shared.security.Actor;
import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.JiraStub;

import tools.jackson.databind.JsonNode;

/**
 * ADR-0125, decision 5, on the events the conversation module itself records ({@code ToolAudit}, {@code ParkedCalls}):
 * the denials of a real turn raise a finding, and a parked call that runs once its account is bound, after its run
 * ended, is a point at which the review evaluates that run again. The bench writes its runs' rows itself, so the
 * run's start and end are recorded here as {@code TurnStarter} and {@code RunCompletion} record them. TEST FIXTURE
 * ONLY: tokens are test values.
 */
class LateToolCallsReviewTest extends ConversationBench {

    @Autowired
    private ApplicationContext context;

    @Autowired
    private AuditLog auditLog;

    @Autowired
    private AuditRunEvents chain;

    @BeforeEach
    void pro() {
        LocalDate today = TestLicences.today();
        TestLicences.hold("PRO", 100_000, today.minusMonths(1), today.plusYears(1));
    }

    @AfterEach
    void community() {
        TestLicences.clear();
    }

    @Test
    void aTurnsDenialsAreAFindingAndAParkedCallThatRunsLaterIsReviewedWithItsRun() {
        // An agent that lists Jira's and GitHub's get only: their other tools are not the agent's.
        Bench company = bench();
        UUID github = createSystem(company.admin(), company.company(), unique("GitHub"), "GITHUB",
                "https://api.github.com", false);
        List<Map<String, Object>> onlyGet = List.of(Map.of("name", "get", "mode", "ALLOW"));
        ApiResponse created = company.person().post(company.path("/agents"), Map.of("name", unique("Narrow"),
                "runtimes", List.of("CLAUDE_CODE"), "systems", List.of(
                        Map.of("systemId", company.jiraId().toString(), "tools", onlyGet),
                        Map.of("systemId", github.toString(), "tools", onlyGet))));
        assertThat(created.status()).as("%s", created).isEqualTo(201);
        Bench bench = new Bench(company.company(), company.owner(), company.admin(), company.person(),
                company.personPrincipalId(), UUID.fromString(created.json().get("id").asString()), "Narrow",
                company.jira(), company.jiraId());
        String handle = handleOf(bench, bench.jiraId());
        String githubHandle = handleOf(bench, github);
        RunReviewPasses.pass(context, bench.companyId());
        Conversation conversation = conversation(bench);
        record(bench, AuditAction.RUN_STARTED, conversation);

        // Six tools the agent does not list, each refused and audited by the conversation's own rules; and a read
        // that parks, since nothing is connected yet.
        for (String tool : List.of(handle + "_search", handle + "_comment", handle + "_transition",
                githubHandle + "_search", githubHandle + "_label", githubHandle + "_close")) {
            assertThat(call(conversation, tool, Map.of("key", "SHOP-1")).code()).as(tool).isEqualTo("TOOL_DENIED");
        }
        assertThat(call(conversation, handle + "_get", Map.of("key", "SHOP-1")).status().name()).isEqualTo("PENDING");
        endTurn(conversation);
        record(bench, AuditAction.RUN_FINISHED, conversation);
        assertThat(auditEvents(bench.owner(), bench.company(), "tool.denied")).hasSize(6);

        assertThat(RunReviewPasses.pass(context, bench.companyId())).isEqualTo(1);

        JsonNode found = bench.owner().get(bench.path("/run-findings")).json().get("items");
        assertThat(found).hasSize(1);
        assertThat(found.get(0).get("ruleId").asString()).isEqualTo("denied-tools");
        assertThat(found.get(0).get("runId").asString()).isEqualTo(conversation.runId().toString());
        assertThat(found.get(0).get("facts").get("tools")).hasSize(6);
        // The person's own conversation: its key for the Owner, and for them alone among the admins.
        assertThat(found.get(0).get("conversationKey").asString()).isEqualTo(conversation.key());
        assertThat(bench.admin().get(bench.path("/run-findings")).json().get("items").get(0)
            .hasNonNull("conversationKey")).isFalse();

        // The person connects their account: the parked call runs after the run ended, audited against that run.
        long reviewed = transactions.inCompany(bench.companyId(), () -> chain.head(bench.companyId()));
        JiraStub.server().stubFor(get(urlPathEqualTo(bench.jira().url("/rest/api/2/issue/SHOP-1")))
            .withHeader("Authorization", equalTo("Bearer test-late-token"))
            .willReturn(JiraStub.json(200, JiraStub.issue("10001", "SHOP-1", "Checkout fails", "Steps", null,
                    List.of(), "Open", "2026-10-01T10:00:00.000+0200", List.of()))));
        connectOwnJira(bench, "test-late-token", "lena");
        await().atMost(WAIT)
            .until(() -> auditEvents(bench.owner(), bench.company(), "tool.called").size() == 1);

        // That late call is a point of the review, and its run is evaluated again, with one finding still.
        List<AuditRunEvents.Event> points = transactions.inCompany(bench.companyId(),
                () -> chain.runPointsAfter(bench.companyId(), reviewed, Long.MAX_VALUE, 100));
        assertThat(points).extracting(AuditRunEvents.Event::action).containsExactly("tool.called");
        assertThat(points.getFirst().targetUuid()).isEqualTo(conversation.runId());
        assertThat(RunReviewPasses.pass(context, bench.companyId())).isEqualTo(1);
        assertThat(bench.owner().get(bench.path("/run-findings")).json().get("items")).hasSize(1);
        // A call of a run that still runs is no such point.
        Conversation running = conversation(bench);
        record(bench, AuditAction.RUN_STARTED, running);
        long before = transactions.inCompany(bench.companyId(), () -> chain.head(bench.companyId()));
        call(running, handle + "_get", Map.of("key", "SHOP-1"));
        assertThat(transactions.inCompany(bench.companyId(),
                () -> chain.runPointsAfter(bench.companyId(), before, Long.MAX_VALUE, 100))).isEmpty();
    }

    private String handleOf(Bench bench, UUID systemId) {
        return String.valueOf(row(bench.companyId(), "SELECT handle FROM external_system WHERE id = ?", systemId)
            .get("handle"));
    }

    private void record(Bench bench, AuditAction action, Conversation conversation) {
        transactions.runInCompany(bench.companyId(), () -> auditLog.record(AuditRecord
            .company(bench.companyId(), action, Actor.SYSTEM)
            .target("run", conversation.runId())
            .detail("conversationId", conversation.id().toString())
            .detail("agentId", bench.agentId().toString())
            .detail("turn", 1)
            .build()));
    }
}
