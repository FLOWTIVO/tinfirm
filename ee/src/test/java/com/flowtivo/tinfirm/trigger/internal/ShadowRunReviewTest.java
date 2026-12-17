package com.flowtivo.tinfirm.trigger.internal;

import static com.flowtivo.tinfirm.support.TestTriggers.withModel;
import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.get;
import static com.github.tomakehurst.wiremock.client.WireMock.post;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.put;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static com.github.tomakehurst.wiremock.client.WireMock.urlPathEqualTo;
import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationContext;

import com.flowtivo.tinfirm.ee.licence.TestLicences;
import com.flowtivo.tinfirm.governance.internal.RunReviewPasses;
import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.FakeRunner;
import com.flowtivo.tinfirm.support.JiraStub;

import tools.jackson.databind.JsonNode;

/**
 * Shadow mode (ADR-0126) under the security review of runs (ADR-0125): a run of a shadow conversation that holds
 * several writes raises no finding for that. A held write is audited as {@code proposal.recorded} on its conversation,
 * never as {@code tool.called} or {@code tool.denied}, which are what the review's rules read of a run's calls; a
 * tool that reads runs and is reviewed as any call. Run through the real firing, the fake runner and the review's
 * own worker. TEST FIXTURE ONLY: every token is a test value.
 */
class ShadowRunReviewTest extends OutboxTestSupport {

    @Autowired
    private ApplicationContext context;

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
    void aShadowRunThatHoldsSeveralWritesRaisesNoFinding() {
        Jira jira = jira("Reviewed");
        Bench bench = jira.bench();
        JiraStub.server().stubFor(get(urlPathEqualTo(jira.issue(""))).willReturn(JiraStub.json(200,
                JiraStub.issue("10001", KEY, "Checkout fails", "EUR only", null, List.of(), "Open",
                        "2026-10-01T10:00:00.000+0200", List.of()))));
        JiraStub.server().stubFor(post(urlEqualTo(jira.issue("/comment")))
            .willReturn(JiraStub.json(201, Map.of("id", "950"))));
        JiraStub.server().stubFor(put(urlEqualTo(jira.issue(""))).willReturn(aResponse().withStatus(204)));
        // The agent reads Jira and comments without asking: nothing of this run waits for anyone.
        JsonNode agent = bench.owner().put(bench.path("/agents/" + bench.agentId() + "/systems"), Map.of("systems",
                List.of(Map.of("systemId", jira.system().toString(), "tools", List.of(
                        Map.of("name", "get", "mode", "ALLOW"), Map.of("name", "comment", "mode", "ALLOW")))))).json();
        UUID triggerId = shadowTrigger(bench, jira, agent.get("version").asInt());
        // The review starts from here: what the company did before is not this test's.
        RunReviewPasses.pass(context, bench.id());

        UUID conversationId;
        UUID runId;
        try (FakeRunner runner = runner(bench)) {
            conversationId = start(bench, triggerId, jira.system(), "10001", KEY, jira.stub().baseUrl() + "/browse/"
                    + KEY).conversation().id();
            JsonNode assign = runner.expect("run.assign");
            Turn turn = new Turn(UUID.fromString(assign.get("runId").asString()), assign.get("epoch").asLong());
            runId = turn.runId();
            runner.accepted(turn.runId(), turn.epoch());
            String comment = toolName(assign, "_comment");
            // Six writes, each held and recorded as a proposal; and one read, which runs.
            for (int i = 1; i <= 6; i++) {
                JsonNode held = runner.requestAndAck(turn.runId(), turn.epoch(), "TOOL", Map.of("tool", comment,
                        "arguments", Map.of("key", KEY, "body", "Step " + i + " of the fix.")));
                assertThat(held.get("status").asString()).as("%s", held).isEqualTo("DONE");
            }
            JsonNode read = runner.requestAndAck(turn.runId(), turn.epoch(), "TOOL", Map.of("tool",
                    toolName(assign, "_get"), "arguments", Map.of("key", KEY)));
            assertThat(read.get("status").asString()).as("%s", read).isEqualTo("DONE");
            runner.send(completed(turn, "Ready.", List.of()));
            awaitOutbox(bench.id(), conversationId, now -> !now.isEmpty() && now.stream()
                .allMatch(row -> "DROPPED".equals(row.get("status"))));
            runner.assertFramesValid();
        }
        JiraStub.server().verify(0, postRequestedFor(urlEqualTo(jira.issue("/comment"))));

        // What the chain holds of the run: its held writes as proposals of the conversation, its read as a call, and
        // no denial.
        assertThat(auditEvents(bench.owner(), bench.company(), "proposal.recorded")).hasSizeGreaterThanOrEqualTo(6);
        assertThat(auditEvents(bench.owner(), bench.company(), "tool.denied")).isEmpty();
        List<JsonNode> called = auditEvents(bench.owner(), bench.company(), "tool.called");
        assertThat(called).singleElement().satisfies(call -> {
            assertThat(call.get("targetId").asString()).isEqualTo(runId.toString());
            assertThat(call.get("details").get("tool").asString()).isEqualTo("get");
        });
        assertThat(auditEvents(bench.owner(), bench.company(), "run.finished")).isNotEmpty();

        // The review evaluated the run (the pass answers how many runs it reviewed) and found nothing.
        assertThat(RunReviewPasses.pass(context, bench.id())).isEqualTo(1);
        ApiResponse findings = bench.owner().get(bench.path("/run-findings"));
        assertThat(findings.status()).as("%s", findings).isEqualTo(200);
        assertThat(findings.json().get("items")).isEmpty();
        assertThat(auditEvents(bench.owner(), bench.company(), "run_finding.opened")).isEmpty();
    }

    /** A tracker trigger in shadow mode whose result is a comment. */
    private UUID shadowTrigger(Bench bench, Jira jira, int agentVersion) {
        Map<String, Object> body = new HashMap<>();
        body.put("name", unique("Shadow"));
        body.put("source", "TRACKER");
        body.put("systemId", jira.system().toString());
        body.put("events", List.of(Map.of("event", "ASSIGNED")));
        body.put("subject", "ISSUE");
        body.put("scope", "SHOP");
        body.put("agentId", bench.agentId().toString());
        body.put("agentVersion", agentVersion);
        body.put("instruction", "Prepare the issue for the team.");
        body.put("accounts", List.of(Map.of("systemId", jira.system().toString(), "accountId",
                jira.account().toString())));
        body.put("payerPrincipalId", bench.alicePrincipal().toString());
        body.put("teamGroupId", bench.team().toString());
        body.put("results", results(true, false, List.of(), List.of()));
        body.put("acknowledgeOpenEvents", true);
        body.put("shadow", true);
        ApiResponse created = bench.alice().post(bench.path("/triggers"), withModel(body));
        assertThat(created.status()).as("%s", created).isEqualTo(201);
        return UUID.fromString(created.json().get("id").asString());
    }

    private static String toolName(JsonNode assign, String suffix) {
        for (JsonNode tool : assign.get("tools")) {
            if (tool.get("name").asString().endsWith(suffix)) {
                return tool.get("name").asString();
            }
        }
        throw new AssertionError("No tool " + suffix + " in " + assign.get("tools"));
    }
}
