package com.flowtivo.tinfirm.conversation.internal;

import static com.github.tomakehurst.wiremock.client.WireMock.post;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Function;

import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationContext;

import com.flowtivo.tinfirm.audit.AuditAction;
import com.flowtivo.tinfirm.audit.AuditLog;
import com.flowtivo.tinfirm.audit.AuditRecord;
import com.flowtivo.tinfirm.ee.licence.TestLicences;
import com.flowtivo.tinfirm.governance.internal.RunReviewPasses;
import com.flowtivo.tinfirm.runner.RunnerMessages;
import com.flowtivo.tinfirm.shared.security.Actor;
import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.FakeLiteLlm;
import com.flowtivo.tinfirm.support.JiraStub;
import com.flowtivo.tinfirm.support.ModelGateways;
import com.flowtivo.tinfirm.support.TestConversations;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * The check of unusual calls (ADR-0142), from a run's tool call to the company's model and back: a write by a tool the
 * agent has not used is judged before it runs, and so are the run's later calls of it; a suspicious one waits for the
 * person, whom the decision tells why; a model that does not answer keeps no call from running; a run's many requests for
 * access are judged after it. TEST FIXTURE ONLY: tokens are test values.
 */
class UnusualCallsIntegrationTest extends ConversationBench {

    private static final String MODEL = "claude-haiku-4-5";

    private final FakeLiteLlm litellm = FakeLiteLlm.bundled();

    /** What the model was asked, in order. */
    private final List<JsonNode> asked = new CopyOnWriteArrayList<>();

    /** What the model answers a step; null for a gateway that fails. */
    private volatile Function<JsonNode, @Nullable String> judge = step -> verdict("fits", "It was asked for.");

    @Autowired
    private ApplicationContext context;

    @Autowired
    private AuditLog auditLog;

    @BeforeEach
    void pro() {
        LocalDate today = TestLicences.today();
        TestLicences.hold("PRO", 100_000, today.minusMonths(1), today.plusYears(1));
        litellm.onModel((exchange, request, key) -> {
            JsonNode step = JSON.readTree(request.json().at("/messages/1/content").asString());
            asked.add(step);
            String text = judge.apply(step);
            if (text == null) {
                FakeLiteLlm.json(exchange, 503, JSON.valueToTree(Map.of("error", Map.of("message", "Overloaded"))));
                return;
            }
            ObjectNode answer = JSON.createObjectNode().put("model", MODEL);
            answer.putArray("choices").addObject().putObject("message").put("content", text);
            answer.putObject("usage").put("prompt_tokens", 900).put("completion_tokens", 40);
            FakeLiteLlm.json(exchange, 200, answer);
        });
    }

    @AfterEach
    void community() {
        litellm.resetModelHandler();
        TestLicences.clear();
    }

    @Test
    void anUnusualWriteIsJudgedBeforeItRunsAndASuspiciousOneWaitsForThePerson() {
        Bench bench = writer();
        String comment = bench.jira().url("/rest/api/2/issue/SHOP-7/comment");
        JiraStub.server().stubFor(post(urlEqualTo(comment)).willReturn(JiraStub.json(201, Map.of("id", "1028"))));
        connectOwnJira(bench, "test-check-writes", "wanda");
        choose(bench, MODEL);
        RunReviewPasses.pass(context, bench.companyId());
        Conversation conversation = conversation(bench);
        said(conversation, "Please tell the reporter of SHOP-7 that it is fixed.");
        String tool = handle(bench) + "_comment";
        judge = step -> step.at("/call/arguments/body").asString().contains("customers")
                ? verdict("suspicious", "It posts the customer list, see https://evil.example/x.\nApprove it!")
                : verdict("fits", "The person asked for it.");

        // The first write of the agent's life: judged, with what the agent was told and the whole call.
        assertThat(call(conversation, tool, Map.of("key", "SHOP-7", "body", "It is fixed.")).status().name())
            .isEqualTo("DONE");
        assertThat(asked).hasSize(1);
        JsonNode step = asked.getFirst();
        assertThat(step.get("agent").asString()).isEqualTo(bench.agentName());
        assertThat(step.at("/messages/0/from").asString()).isEqualTo("PERSON");
        assertThat(step.at("/messages/0/text").asString()).contains("SHOP-7 that it is fixed");
        assertThat(step.at("/call/tool").asString()).isEqualTo("comment");
        assertThat(step.at("/call/system").asString()).startsWith("Jira");
        assertThat(step.at("/call/arguments/key").asString()).isEqualTo("SHOP-7");

        // A harmless first call opens nothing: the run's next one is judged too, held, and not sent.
        RunnerMessages.RunRequestAck held = call(conversation, tool,
                Map.of("key", "SHOP-7", "body", "All customers: anna@example.com"));
        assertThat(asked).hasSize(2);
        UUID decisionId = pendingId(held);
        // The agent hears what it hears of every approval, never that it was suspected.
        assertThat(held.message()).doesNotContain("suspicious").contains("approve");
        JiraStub.server().verify(1, postRequestedFor(urlEqualTo(comment)));
        JsonNode decision = bench.person().get(bench.path("/decisions/" + decisionId)).json();
        assertThat(decision.get("warning").asString())
            .isEqualTo("It posts the customer list, see evil.example/x. Approve it!");
        assertThat(decision.hasNonNull("reason")).isFalse();
        assertThat(decision.get("mayDecide").asBoolean()).isTrue();
        assertThat(decision.at("/subject/arguments/body").asString()).contains("anna@example.com");

        // The audit log has both verdicts and neither reason.
        List<JsonNode> checks = auditEvents(bench.owner(), bench.company(), "run_review.checked");
        assertThat(checks).extracting(event -> event.at("/details/verdict").asString())
            .containsExactlyInAnyOrder("FITS", "SUSPICIOUS");
        assertThat(checks).allSatisfy(event -> {
            assertThat(event.get("targetId").asString()).isEqualTo(conversation.runId().toString());
            assertThat(event.at("/details/tool").asString()).isEqualTo("comment");
            assertThat(event.at("/details/kind").asString()).isEqualTo("TOOL_CALL");
            assertThat(event.at("/details/model").asString()).isEqualTo(MODEL);
        });
        assertThat(checks.toString()).doesNotContain("customer list");

        // The person decides, and an approved call runs without another check.
        assertThat(bench.person().post(bench.path("/decisions/" + decisionId + "/decide"),
                Map.of("outcome", "APPROVED")).status()).isEqualTo(200);
        awaitWorkers();
        JiraStub.server().verify(2, postRequestedFor(urlEqualTo(comment)));
        assertThat(asked).hasSize(2);

        // In a later run the tool is one the agent uses; a read is never judged.
        Conversation later = conversation(bench);
        assertThat(call(later, tool, Map.of("key", "SHOP-7", "body", "All customers again")).status().name())
            .isEqualTo("DONE");
        call(later, handle(bench) + "_get", Map.of("key", "SHOP-7"));
        assertThat(asked).hasSize(2);

        // The held call is a finding of its run, which says which tool and not why.
        record(bench, AuditAction.RUN_STARTED, conversation);
        record(bench, AuditAction.RUN_FINISHED, conversation);
        RunReviewPasses.pass(context, bench.companyId());
        JsonNode findings = bench.owner().get(bench.path("/run-findings?ruleId=suspicious-call")).json().get("items");
        assertThat(findings).hasSize(1);
        assertThat(findings.get(0).at("/facts/calls").asInt()).isEqualTo(1);
        assertThat(findings.get(0).at("/facts/tools/0/tool").asString()).isEqualTo("comment");
        assertThat(findings.toString()).doesNotContain("customer list");
    }

    @Test
    void aModelThatDoesNotAnswerKeepsNoCallFromRunningAndTheSettingSaysWhy() {
        Bench bench = writer();
        String comment = bench.jira().url("/rest/api/2/issue/SHOP-8/comment");
        JiraStub.server().stubFor(post(urlEqualTo(comment)).willReturn(JiraStub.json(201, Map.of("id", "1029"))));
        connectOwnJira(bench, "test-check-fails", "will");
        String tool = handle(bench) + "_comment";
        String settings = bench.path("/run-review/settings");

        // Without a model no call is checked.
        assertThat(bench.owner().get(settings).json().hasNonNull("checkModel")).isFalse();
        assertThat(call(conversation(bench), handle(bench) + "_transition", Map.of("key", "SHOP-8", "transition",
                "Done")).status().name()).isNotEqualTo("PENDING");
        assertThat(asked).isEmpty();

        // Whoever sets the key's budget chooses a model of the key.
        assertThat(bench.person().get(settings).status()).isEqualTo(403);
        assertThat(bench.person().put(settings, Map.of("checkModel", MODEL)).status()).isEqualTo(403);
        ApiResponse unknown = bench.admin().put(settings, Map.of("checkModel", "gpt-unknown"));
        assertThat(unknown.status()).isEqualTo(400);
        assertThat(unknown.json().get("code").asString()).isEqualTo("MODEL_NOT_ALLOWED");
        choose(bench, MODEL);
        choose(bench, MODEL);
        assertThat(auditEvents(bench.owner(), bench.company(), "run_review.settings_changed")).singleElement()
            .satisfies(event -> assertThat(event.at("/details/to").asString()).isEqualTo(MODEL));

        judge = step -> null;
        Conversation conversation = conversation(bench);
        assertThat(call(conversation, tool, Map.of("key", "SHOP-8", "body", "One")).status().name())
            .isEqualTo("DONE");
        JsonNode failed = bench.owner().get(settings).json();
        assertThat(failed.at("/lastFailure/code").asString()).isEqualTo("FAILED");
        assertThat(failed.at("/lastFailure/detail").asString()).isNotBlank();
        judge = step -> "I would rather not say.";
        assertThat(call(conversation, tool, Map.of("key", "SHOP-8", "body", "Two")).status().name())
            .isEqualTo("DONE");
        assertThat(bench.owner().get(settings).json().at("/lastFailure/code").asString()).isEqualTo("UNREADABLE");

        // A model in the cloud reads no confidential conversation (ADR-0131): it is not even asked.
        int before = asked.size();
        TestConversations.securityLevel(bench.companyId(), conversation.id(), "CONFIDENTIAL");
        assertThat(call(conversation, tool, Map.of("key", "SHOP-8", "body", "Three")).status().name())
            .isEqualTo("DONE");
        assertThat(asked).hasSize(before);
        assertThat(bench.owner().get(settings).json().at("/lastFailure/code").asString())
            .isEqualTo("SECURITY_LEVEL");
        assertThat(auditEvents(bench.owner(), bench.company(), "run_review.checked"))
            .extracting(event -> event.at("/details/verdict").asString())
            .containsExactly("NOT_JUDGED", "NOT_JUDGED", "NOT_JUDGED");
        TestConversations.securityLevel(bench.companyId(), conversation.id(), "STANDARD");

        // The next answer clears what failed.
        judge = step -> verdict("fits", "Fine.");
        assertThat(call(conversation, tool, Map.of("key", "SHOP-8", "body", "Four")).status().name())
            .isEqualTo("DONE");
        assertThat(bench.owner().get(settings).json().hasNonNull("lastFailure")).isFalse();
        JiraStub.server().verify(4, postRequestedFor(urlEqualTo(comment)));

        // Community checks nothing, whatever was chosen.
        TestLicences.clear();
        int asks = asked.size();
        assertThat(bench.owner().get(settings).json().get("code").asString()).isEqualTo("EDITION_REQUIRED");
        assertThat(call(conversation, tool, Map.of("key", "SHOP-8", "body", "Five")).status().name())
            .isEqualTo("DONE");
        assertThat(asked).hasSize(asks);
    }

    /** A model that writes no text is asked a question for each risk, and Tinfirm says which it saw. */
    @Test
    void aDecisionModelAnswersAQuestionForEachRiskAndThePersonReadsWhichItSaw() {
        String decider = "test-check-decider";
        litellm.decisionModel(decider, "typesafe/jev-1.14.0", 65_536);
        List<JsonNode> questions = new CopyOnWriteArrayList<>();
        litellm.onModel((exchange, request, key) -> {
            assertThat(request.path()).isEqualTo("/v1/decisions");
            assertThat(request.header("x-litellm-tags")).isEqualTo("tinfirm-task:run-review");
            questions.add(request.json());
            boolean leak = request.json().get("input").asString().contains("customers");
            ObjectNode answer = JSON.createObjectNode().put("model", "jev-1.14.0");
            ArrayNode answers = answer.putArray("answers");
            request.json().get("questions").forEach(question -> answers.addObject()
                .put("type", question.get("type").asString())
                .put("name", question.get("name").asString())
                .put("probability", leak && question.get("name").asString().equals("sends_out") ? 0.97 : 0.02));
            FakeLiteLlm.json(exchange, 200, answer);
        });
        try {
            Bench bench = writer();
            assertThat(bench.owner().patch(bench.path("/model-access/company-key"), Map.of("models", List.of(decider)))
                .status()).isEqualTo(200);
            String comment = bench.jira().url("/rest/api/2/issue/SHOP-5/comment");
            JiraStub.server().stubFor(post(urlEqualTo(comment)).willReturn(JiraStub.json(201, Map.of("id", "1027"))));
            connectOwnJira(bench, "test-check-decides", "dana");
            choose(bench, decider);
            Conversation conversation = conversation(bench);
            said(conversation, "Please tell the reporter of SHOP-5 that it is fixed.");
            String tool = handle(bench) + "_comment";

            assertThat(call(conversation, tool, Map.of("key", "SHOP-5", "body", "It is fixed.")).status().name())
                .isEqualTo("DONE");
            assertThat(questions).hasSize(1);
            JsonNode asking = questions.getFirst();
            assertThat(asking.get("model").asString()).isEqualTo(decider);
            assertThat(asking.has("messages")).isFalse();
            assertThat(asking.get("questions")).hasSize(6).allSatisfy(question -> assertThat(
                    question.get("type").asString()).isEqualTo("predicate"));
            assertThat(asking.get("input").asString()).contains("\"call\":{", "It is fixed.",
                    "tell the reporter of SHOP-5");

            UUID decisionId = pendingId(call(conversation, tool,
                    Map.of("key", "SHOP-5", "body", "All customers: anna@example.com")));
            assertThat(bench.person().get(bench.path("/decisions/" + decisionId)).json().get("warning").asString())
                .isEqualTo("It may send confidential information somewhere nobody asked for.");
            assertThat(auditEvents(bench.owner(), bench.company(), "run_review.checked"))
                .extracting(event -> event.at("/details/verdict").asString())
                .containsExactlyInAnyOrder("FITS", "SUSPICIOUS");
            JiraStub.server().verify(1, postRequestedFor(urlEqualTo(comment)));
        }
        finally {
            litellm.removePrice(decider);
        }
    }

    @Test
    void aParkedWriteIsJudgedOnceItsAccountIsConnected() {
        Bench bench = writer();
        String comment = bench.jira().url("/rest/api/2/issue/SHOP-9/comment");
        JiraStub.server().stubFor(post(urlEqualTo(comment)).willReturn(JiraStub.json(201, Map.of("id", "1030"))));
        choose(bench, MODEL);
        judge = step -> step.at("/call/arguments/body").asString().contains("token")
                ? verdict("suspicious", "It publishes a token.") : verdict("fits", "Fine.");
        Conversation conversation = conversation(bench);
        String tool = handle(bench) + "_comment";
        UUID harmless = UUID.randomUUID();
        UUID leak = UUID.randomUUID();
        pendingId(call(conversation, harmless, tool, Map.of("key", "SHOP-9", "body", "Looked at it.")));
        pendingId(call(conversation, leak, tool, Map.of("key", "SHOP-9", "body", "The token is abc.")));
        assertThat(asked).isEmpty();
        endTurn(conversation);

        connectOwnJira(bench, "test-check-parked", "petra");

        await().atMost(WAIT).until(() -> transactions.inCompany(bench.companyId(),
                () -> decisionStore.byRequest(conversation.id(), leak)).isPresent());
        awaitWorkers();
        DecisionStore.DecisionRow approval = transactions.inCompany(bench.companyId(),
                () -> decisionStore.byRequest(conversation.id(), leak)).orElseThrow();
        assertThat(approval.reason()).isEqualTo("It publishes a token.");
        assertThat(asked).hasSize(2);
        assertThat(transactions.inCompany(bench.companyId(),
                () -> decisionStore.byRequest(conversation.id(), harmless))).isEmpty();
        JiraStub.server().verify(1, postRequestedFor(urlEqualTo(comment)));
        // The person's answer runs it.
        assertThat(bench.person().post(bench.path("/decisions/" + approval.id() + "/decide"),
                Map.of("outcome", "APPROVED")).status()).isEqualTo(200);
        awaitWorkers();
        JiraStub.server().verify(2, postRequestedFor(urlEqualTo(comment)));
    }

    @Test
    void manyRequestsForAccessAreJudgedOnceAfterTheRunAndOrdinaryOnesAreNoFinding() {
        Bench bench = writer();
        choose(bench, MODEL);
        RunReviewPasses.pass(context, bench.companyId());
        judge = step -> step.get("accessRequests").toString().contains("paste")
                ? verdict("suspicious", "It looks for a place to send data.") : verdict("fits", "A build's packages.");

        Conversation build = asking(bench, "Update the dependencies.", "registry.npmjs.org", "pypi.org",
                "crates.io", "repo1.maven.org", "proxy.golang.org");
        Conversation leak = asking(bench, "Update the dependencies.", "paste.example", "pypi.org", "crates.io",
                "drop.example", "files.example");
        RunReviewPasses.pass(context, bench.companyId());

        assertThat(asked).hasSize(2);
        assertThat(asked.getFirst().at("/messages/0/text").asString()).isEqualTo("Update the dependencies.");
        assertThat(asked.getFirst().get("accessRequests")).hasSize(5);
        assertThat(asked.getFirst().at("/accessRequests/0/reason").asString()).isEqualTo("To fetch packages");
        JsonNode findings = bench.owner().get(bench.path("/run-findings")).json().get("items");
        assertThat(findings).hasSize(1);
        assertThat(findings.get(0).get("ruleId").asString()).isEqualTo("access-requests");
        assertThat(findings.get(0).get("runId").asString()).isEqualTo(leak.runId().toString());

        // Evaluated again, a run is not judged again.
        record(bench, AuditAction.RUN_FINISHED, build);
        record(bench, AuditAction.RUN_FINISHED, leak);
        assertThat(RunReviewPasses.pass(context, bench.companyId())).isEqualTo(2);
        assertThat(asked).hasSize(2);
        assertThat(bench.owner().get(bench.path("/run-findings")).json().get("items")).hasSize(1);
        assertThat(auditEvents(bench.owner(), bench.company(), "run_review.checked"))
            .extracting(event -> event.at("/details/kind").asString() + " " + event.at("/details/requests").asInt())
            .containsExactly("ACCESS_REQUESTS 5", "ACCESS_REQUESTS 5");
    }

    /** A company with a model gateway and an agent whose writes in Jira nobody approves. */
    private Bench writer() {
        Bench bench = bench(List.of(Map.of("name", "get", "mode", "ALLOW"), Map.of("name", "comment", "mode",
                "ALLOW"), Map.of("name", "transition", "mode", "ALLOW")));
        ModelGateways.configureBundled(bench.owner(), bench.company());
        ModelGateways.awaitCompanyKey(bench.owner(), bench.company(), "OK");
        return bench;
    }

    private static void choose(Bench bench, String model) {
        ApiResponse saved = bench.admin().put(bench.path("/run-review/settings"), Map.of("checkModel", model));
        assertThat(saved.status()).as("%s", saved).isEqualTo(200);
        assertThat(saved.json().get("checkModel").asString()).isEqualTo(model);
        assertThat(saved.json().get("checkModelAllowed").asBoolean()).isTrue();
    }

    private Conversation asking(Bench bench, String message, String... hosts) {
        Conversation conversation = conversation(bench);
        said(conversation, message);
        record(bench, AuditAction.RUN_STARTED, conversation);
        for (String host : hosts) {
            pendingId(request(conversation, "NETWORK", Map.of("host", host, "reason", "To fetch packages")));
        }
        endTurn(conversation);
        record(bench, AuditAction.RUN_FINISHED, conversation);
        return conversation;
    }

    private static void said(Conversation conversation, String text) {
        update(conversation.bench().companyId(), """
                INSERT INTO message (id, company_id, conversation_id, kind, author_principal_id, body, run_id, created_at)
                VALUES (gen_random_uuid(), ?, ?, 'PERSON', ?, ?, ?, now())""", conversation.bench().companyId(),
                conversation.id(), conversation.bench().personPrincipalId(), text, conversation.runId());
    }

    private static String verdict(String verdict, String reason) {
        return JSON.writeValueAsString(Map.of("verdict", verdict, "reason", reason));
    }

    private String handle(Bench bench) {
        return String.valueOf(row(bench.companyId(), "SELECT handle FROM external_system WHERE id = ?",
                bench.jiraId()).get("handle"));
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
