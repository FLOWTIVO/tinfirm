package com.flowtivo.tinfirm.conversation;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.support.ApiClient;
import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.FakeRunner;

import tools.jackson.databind.JsonNode;

/**
 * The test cases of an agent (ADR-0138; CONVENTIONS §15.44), end to end with the fake host: how a past conversation
 * began runs again on a change nobody saved, writes nothing, ends with its turn and stands beside the old result for
 * its tester; a written request, whose test waits for an answer and then goes on; what a test refuses, and who may do
 * what. TEST FIXTURE ONLY.
 */
class AgentTestsIntegrationTest extends ConversationTestBench {

    @Test
    void howAConversationBeganRunsAgainOnAnUnsavedChange() {
        Bench bench = bench(true);
        UUID[] git = gitHost(bench, "Shop");
        UUID agentId = agent(bench.member(), bench, "Builder", "You build the shop.", List.<UUID[]>of(git), "WRITE",
                List.of());
        connectOwn(bench.member(), bench, git[0], "test-own-git-token");
        String cases = bench.path("/agents/" + agentId + "/test-cases");
        String tests = bench.path("/agents/" + agentId + "/tests");
        try (FakeRunner runner = companyHost(bench, 4)) {
            String past = start(bench.member(), bench, agentId, "# Fix the checkout\n\nIt loses items.").get("id")
                .asString();
            // Not before its first turn ended.
            assertThat(bench.member().post(cases, Map.of("name", "Checkout", "conversationId", past)).problemCode())
                .isEqualTo("TURN_ACTIVE");
            finish(runner, runner.expect("run.assign"), "Fixed the cart.");
            awaitConversation(bench.member(), bench, past, now -> "SUCCEEDED".equals(now.path("turnStatus")
                .asString()));
            // A second turn is no part of the case.
            assertThat(bench.member().post(bench.path("/conversations/" + past + "/messages"), Map.of("body",
                    "And the coupons.")).status()).isEqualTo(201);
            finish(runner, runner.expect("run.assign"), "Fixed the coupons.");

            ApiResponse saved = bench.member().post(cases, Map.of("name", " Checkout ", "conversationId", past));
            assertThat(saved.status()).as("%s", saved).isEqualTo(201);
            String caseId = saved.json().get("id").asString();
            assertThat(saved.json().get("name").asString()).isEqualTo("Checkout");
            assertThat(saved.json().get("source").asString()).isEqualTo("CONVERSATION");
            assertThat(saved.json().get("request").asString()).isEqualTo("# Fix the checkout\n\nIt loses items.");
            assertThat(saved.json().get("conversationId").asString()).isEqualTo(past);
            assertThat(bench.member().post(cases, Map.of("name", "Again", "conversationId", past)).problemCode())
                .isEqualTo("AGENT_TEST_CASE_EXISTS");
            assertThat(bench.member().post(cases, Map.of("name", "CHECKOUT", "request", "Hello")).problemCode())
                .isEqualTo("AGENT_TEST_CASE_EXISTS");

            // The change by the rules of Save, and none of it on the agent.
            ApiResponse refused = bench.member().post(tests, Map.of("caseIds", List.of(caseId), "change",
                    Map.of("repositories", List.of(Map.of("repositoryId", UUID.randomUUID().toString(), "access",
                            "READ")))));
            assertThat(refused.status()).as("%s", refused).isEqualTo(400);
            int version = bench.member().get(bench.path("/agents/" + agentId)).json().get("version").asInt();
            ApiResponse started = bench.member().post(tests, Map.of("caseIds", List.of(caseId), "change",
                    Map.of("instructions", "You only explain.")));
            assertThat(started.status()).as("%s", started).isEqualTo(201);
            JsonNode test = started.json().get("tests").get(0);
            String testId = test.get("id").asString();
            assertThat(test.get("state").asString()).isEqualTo("RUNNING");
            assertThat(test.get("mine").asBoolean()).isTrue();
            assertThat(test.get("version").asInt()).isEqualTo(version);
            assertThat(test.get("changed")).extracting(JsonNode::asString).containsExactly("INSTRUCTIONS");
            assertThat(bench.member().put(tests + "/" + testId + "/mark", Map.of("mark", "SAME")).problemCode())
                .isEqualTo("AGENT_TEST_RUNNING");

            JsonNode assign = runner.expect("run.assign");
            String prompt = assign.get("prompt").asString();
            assertThat(prompt).startsWith("You only explain.")
                .contains("# Request\n> # Fix the checkout\n>\n> It loses items.")
                .doesNotContain("You build the shop.", "coupons", "Fixed the cart.");
            assertThat(assign.get("workspaces")).singleElement().satisfies(workspace -> assertThat(
                    workspace.get("componentId").asString()).isEqualTo(git[1].toString()));
            finish(runner, assign, "The cart loses items on reload.");
            JsonNode view = awaitConversation(bench.member(), bench, testId, now -> "ENDED".equals(now.get("state")
                .asString()));
            assertThat(view.get("endedReason").asString()).isEqualTo("TEST_DONE");
            assertThat(view.get("shadow").asBoolean()).isTrue();
            assertThat(view.get("mayPost").asBoolean()).isFalse();
            assertThat(view.get("test").get("caseName").asString()).isEqualTo("Checkout");
            assertThat(view.get("test").get("request").asString()).startsWith("# Fix the checkout");
            assertThat(view.get("test").get("changed").get(0).asString()).isEqualTo("INSTRUCTIONS");
            // Nobody said it here: the words stay where they were said.
            assertThat(view.get("messages")).extracting(message -> message.get("kind").asString())
                .containsExactly("AGENT");
            JsonNode agent = bench.member().get(bench.path("/agents/" + agentId)).json();
            assertThat(agent.get("version").asInt()).isEqualTo(version);
            assertThat(agent.get("instructions").asString()).isEqualTo("You build the shop.");

            // The two results, for the tester; the first turn's answer, not the second's.
            JsonNode compared = bench.member().get(tests + "/" + testId).json();
            assertThat(compared.get("before").get("answer").asString()).isEqualTo("Fixed the cart.");
            assertThat(compared.get("before").get("conversationId").asString()).isEqualTo(past);
            assertThat(compared.get("before").get("writesKnown").asBoolean()).isTrue();
            assertThat(compared.get("after").get("answer").asString()).isEqualTo("The cart loses items on reload.");
            assertThat(compared.get("after").get("state").asString()).isEqualTo("DONE");
            ApiResponse marked = bench.member().put(tests + "/" + testId + "/mark", Map.of("mark", "WORSE"));
            assertThat(marked.json().get("mark").asString()).as("%s", marked).isEqualTo("WORSE");

            // Another editor sees that it ran and how it was judged, and not its result.
            assertThat(bench.admin().get(tests).json().get("items")).singleElement().satisfies(item -> {
                assertThat(item.get("mine").asBoolean()).isFalse();
                assertThat(item.get("mark").asString()).isEqualTo("WORSE");
                assertThat(item.get("testerName").asString()).isNotBlank();
            });
            assertThat(bench.admin().get(tests + "/" + testId).status()).isEqualTo(404);
            assertThat(bench.admin().get(bench.path("/conversations/" + testId)).status()).isEqualTo(404);
            JsonNode shared = bench.admin().get(cases).json().get("items").get(0);
            assertThat(shared.get("request").asString()).startsWith("# Fix the checkout");
            assertThat(shared.has("conversationId") && !shared.get("conversationId").isNull()).isFalse();
            assertThat(shared.get("latestTest").get("id").asString()).isEqualTo(testId);
            // An admin who runs it reads what the case came from beside their own.
            connectOwn(bench.admin(), bench, git[0], "test-admin-git-token");
            JsonNode theirs = bench.admin().post(tests, Map.of("caseIds", List.of(caseId))).json().get("tests").get(0);
            assertThat(theirs.get("changed")).isEmpty();
            JsonNode second = runner.expect("run.assign");
            assertThat(second.get("prompt").asString()).startsWith("You build the shop.");
            assertThat(second.get("workspaces").toString()).contains("test-admin-git-token")
                .doesNotContain("test-own-git-token");
            finish(runner, second, "Fixed the cart again.");
            String byAdmin = theirs.get("id").asString();
            awaitConversation(bench.admin(), bench, byAdmin, now -> "ENDED".equals(now.get("state").asString()));
            JsonNode beside = bench.admin().get(tests + "/" + byAdmin).json();
            assertThat(beside.get("before").get("answer").asString()).isEqualTo("Fixed the cart.");
            assertThat(beside.get("before").path("conversationId").isMissingNode()
                    || beside.get("before").get("conversationId").isNull()).isTrue();

            // Tests are found on the agent's page, not among the conversations.
            assertThat(bench.member().get(bench.path("/conversations")).json().get("items"))
                .extracting(item -> item.get("id").asString()).containsExactly(past);
            assertThat(bench.member().post(cases, Map.of("name", "A test", "conversationId", testId)).status())
                .isEqualTo(400);

            // The audit names cases and parts, never what a case says.
            assertThat(auditEvents(bench.owner(), bench.company(), "agent.test_case_saved")).singleElement()
                .satisfies(event -> assertThat(event.toString()).contains(caseId, past).doesNotContain("loses items"));
            assertThat(auditEvents(bench.owner(), bench.company(), "agent.tested")).hasSize(2)
                .anySatisfy(event -> assertThat(event.get("details").get("changed").toString())
                    .contains("INSTRUCTIONS"));
            assertThat(auditEvents(bench.owner(), bench.company(), "agent.test_marked")).hasSize(1);
            runner.assertFramesValid();
        }
    }

    @Test
    void aWrittenRequestsTestWaitsForItsTestersAnswerAndEndsAfterIt() {
        Bench bench = bench(true);
        UUID agentId = agent(bench.member(), bench, "Writer", "You write reports.", List.of(), "WRITE", List.of());
        String cases = bench.path("/agents/" + agentId + "/test-cases");
        String tests = bench.path("/agents/" + agentId + "/tests");
        try (FakeRunner runner = companyHost(bench, 4)) {
            String caseId = bench.member().post(cases, Map.of("name", "Report", "request", "Write the sales report."))
                .json().get("id").asString();
            String testId = startOne(bench.member(), tests, caseId);
            JsonNode assign = runner.expect("run.assign");
            assertThat(assign.get("prompt").asString()).contains("# Request\n> Write the sales report.");
            UUID runId = UUID.fromString(assign.get("runId").asString());
            long epoch = assign.get("epoch").asLong();
            runner.accepted(runId, epoch);
            runner.requestAndAck(runId, epoch, "ASK", Map.of("question", "Which quarter?", "options", List.of()));
            runner.send(Map.of("type", "run.finished", "runId", runId.toString(), "epoch", epoch, "outcome",
                    "SUCCEEDED", "lastSeq", 0, "summary", "I asked.", "sessionId", "session-test", "git", List.of()));
            JsonNode waiting = awaitConversation(bench.member(), bench, testId, now -> "PERSON".equals(
                    now.get("waitingOn").asString()));
            assertThat(waiting.get("state").asString()).isEqualTo("OPEN");
            assertThat(waiting.get("mayPost").asBoolean()).isFalse();
            assertThat(waiting.get("mayAnswer").asBoolean()).isTrue();
            assertThat(bench.member().get(tests).json().get("items").get(0).get("state").asString())
                .isEqualTo("WAITING");
            assertThat(bench.member().get(tests + "/" + testId).json().get("after").get("answer").asString())
                .contains("Which quarter?");
            assertThat(bench.member().post(bench.path("/conversations/" + testId + "/messages"), Map.of("body",
                    "Also add a chart.")).problemCode()).isEqualTo("CONVERSATION_IS_TEST");

            assertThat(bench.member().post(bench.path("/conversations/" + testId + "/messages"), Map.of("body",
                    "The third.", "answersOpenQuestions", true)).status()).isEqualTo(201);
            JsonNode next = runner.expect("run.assign");
            assertThat(next.get("prompt").asString()).contains("**A:** The third.", "> Write the sales report.")
                .doesNotContain("# Request\n> Write");
            finish(runner, next, "Sales rose.");
            awaitConversation(bench.member(), bench, testId, now -> "ENDED".equals(now.get("state").asString()));
            JsonNode result = bench.member().get(tests + "/" + testId).json();
            assertThat(result.get("after").get("answer").asString()).isEqualTo("Sales rose.");
            // A written request's first test has nothing beside it; the next one has this.
            assertThat(result.path("before").isMissingNode() || result.get("before").isNull()).isTrue();
            assertThat(bench.member().patch(cases + "/" + caseId, Map.of("request", "Write the cost report."))
                .json().get("request").asString()).isEqualTo("Write the cost report.");
            String again = startOne(bench.member(), tests, caseId);
            finish(runner, runner.expect("run.assign"), "Costs rose.");
            awaitConversation(bench.member(), bench, again, now -> "ENDED".equals(now.get("state").asString()));
            JsonNode compared = bench.member().get(tests + "/" + again).json();
            assertThat(compared.get("before").get("answer").asString()).isEqualTo("Sales rose.");
            assertThat(compared.get("request").asString()).isEqualTo("Write the cost report.");
            // The test before keeps the words it ran with.
            assertThat(bench.member().get(tests + "/" + testId).json().get("request").asString())
                .isEqualTo("Write the sales report.");

            // Deleting the case cancels the one that runs and takes the others off the list.
            String running = startOne(bench.member(), tests, caseId);
            runner.expect("run.assign");
            assertThat(bench.member().delete(cases + "/" + caseId).status()).isEqualTo(204);
            assertThat(conversation(bench.member(), bench, running).get("state").asString()).isEqualTo("ENDED");
            assertThat(bench.member().get(tests).json().get("items")).isEmpty();
            assertThat(bench.member().get(tests + "/" + again).status()).isEqualTo(404);
            assertThat(conversation(bench.member(), bench, again).get("test").path("caseName").isString()).isFalse();
            runner.assertFramesValid();
        }
    }

    @Test
    void onlyWhoEditsTheAgentTestsIt() {
        Bench bench = bench(true);
        ApiResponse group = bench.owner().post(bench.path("/groups"), Map.of("name", unique("Shop team"),
                "memberIds", List.of(bench.company().userId("MEMBER").toString())));
        assertThat(group.status()).as("%s", group).isEqualTo(201);
        UUID groupId = UUID.fromString(group.json().get("id").asString());
        UUID agentId = agent(bench.admin(), bench, "Shared", "You help.", List.of(), "WRITE", List.of(groupId));
        UUID hidden = agent(bench.admin(), bench, "Hidden", "You help.", List.of(), "WRITE", List.of());
        String cases = bench.path("/agents/" + agentId + "/test-cases");
        try (FakeRunner runner = companyHost(bench, 4)) {
            String theirs = start(bench.member(), bench, agentId, "My own question").get("id").asString();
            finish(runner, runner.expect("run.assign"), "Answered.");
            awaitConversation(bench.member(), bench, theirs, now -> "SUCCEEDED".equals(now.path("turnStatus")
                .asString()));
            // A member who only uses it neither saves nor reads; whoever does not see it is told nothing.
            assertThat(bench.member().post(cases, Map.of("name", "Mine", "conversationId", theirs)).problemCode())
                .isEqualTo("AGENT_NOT_EDITABLE");
            assertThat(bench.member().get(cases).status()).isEqualTo(403);
            assertThat(bench.member().get(bench.path("/agents/" + hidden + "/test-cases")).status()).isEqualTo(404);
            // The agent's owner cannot save another person's conversation, and neither can the company's OWNER, who
            // reads it: only its person hands it on.
            assertThat(bench.admin().post(cases, Map.of("name", "Theirs", "conversationId", theirs)).status())
                .isEqualTo(404);
            assertThat(bench.owner().post(cases, Map.of("name", "Theirs", "conversationId", theirs)).status())
                .isEqualTo(404);
            Map<String, Object> both = new HashMap<>(Map.of("name", "Both", "conversationId", theirs, "request", "x"));
            assertThat(bench.admin().post(cases, both).status()).isEqualTo(400);
            assertThat(bench.admin().post(cases, Map.of("name", "None")).status()).isEqualTo(400);
            for (int n = 0; n < 50; n++) {
                assertThat(bench.admin().post(cases, Map.of("name", "Case " + n, "request", "Hello " + n)).status())
                    .isEqualTo(201);
            }
            assertThat(bench.admin().post(cases, Map.of("name", "One more", "request", "Hello")).problemCode())
                .isEqualTo("AGENT_TEST_CASE_LIMIT");
            runner.assertFramesValid();
        }
    }

    private static String startOne(ApiClient client, String tests, String caseId) {
        ApiResponse started = client.post(tests, Map.of("caseIds", List.of(caseId)));
        assertThat(started.status()).as("%s", started).isEqualTo(201);
        return started.json().get("tests").get(0).get("id").asString();
    }

    private static void finish(FakeRunner runner, JsonNode assign, String summary) {
        String runId = assign.get("runId").asString();
        long epoch = assign.get("epoch").asLong();
        runner.accepted(UUID.fromString(runId), epoch);
        runner.send(finished(runId, epoch, "SUCCEEDED", summary));
    }
}
