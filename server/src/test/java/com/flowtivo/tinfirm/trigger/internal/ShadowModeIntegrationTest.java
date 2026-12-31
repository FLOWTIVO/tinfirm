package com.flowtivo.tinfirm.trigger.internal;

import static com.flowtivo.tinfirm.support.TestTriggers.withModel;
import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.anyRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.get;
import static com.github.tomakehurst.wiremock.client.WireMock.getRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.post;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.put;
import static com.github.tomakehurst.wiremock.client.WireMock.putRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static com.github.tomakehurst.wiremock.client.WireMock.urlPathEqualTo;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import java.sql.SQLException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import com.flowtivo.tinfirm.conversation.BindingInfo;
import com.flowtivo.tinfirm.conversation.ConversationBindings;
import com.flowtivo.tinfirm.conversation.TriggerConversations;
import com.flowtivo.tinfirm.shared.security.SystemContext;
import com.flowtivo.tinfirm.support.ApiClient;
import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.FakeRunner;
import com.flowtivo.tinfirm.support.JiraStub;
import com.flowtivo.tinfirm.support.ModelGateways;
import com.flowtivo.tinfirm.support.TenantSql;
import com.flowtivo.tinfirm.support.TestSettings;

import tools.jackson.databind.JsonNode;

/**
 * Shadow mode for a trigger (ADR-0126; CONVENTIONS §15.34), end to end against the Jira Data Center stub: a trigger in
 * shadow mode starts a conversation from a live subject; a {@code WRITE} tool call under {@code ASK} raises no approval,
 * reaches no system and is answered as a proposal; a {@code READ} tool runs; the write-back's rows end as proposals and
 * nothing is written; the gate itself ({@code ConversationBindings.use}) holds a write and lets a read through; the
 * audience reads the proposals, its author and team mark them, and the trigger counts the marks; only the author leaves
 * shadow mode, and a conversation that started in it stays a shadow conversation. After the switch nothing of the
 * trigger is written, a row of a conversation that ended before it included; and a shadow conversation's question,
 * which nobody on the issue saw, is a proposal, answered in Tinfirm and by no comment on the issue. TEST FIXTURE ONLY: every token is a
 * test value.
 */
class ShadowModeIntegrationTest extends OutboxTestSupport {

    @Autowired
    ConversationBindings bindings;

    @Test
    void aShadowTriggerWritesNothingAndRecordsEveryWriteAsAProposal() throws Exception {
        Jira jira = jira("Shadow");
        Bench bench = jira.bench();
        JiraStub.server().stubFor(get(urlPathEqualTo(jira.issue(""))).willReturn(JiraStub.json(200,
                JiraStub.issue("10001", KEY, "Checkout fails", "EUR only", null, List.of(), "Open",
                        "2026-10-01T10:00:00.000+0200", List.of()))));
        JiraStub.server().stubFor(post(urlEqualTo(jira.issue("/comment")))
            .willReturn(JiraStub.json(201, Map.of("id", "701"))));
        JiraStub.server().stubFor(put(urlEqualTo(jira.issue(""))).willReturn(aResponse().withStatus(204)));
        // The agent reads Jira without asking and comments only after an approval.
        JsonNode agent = bench.owner().put(bench.path("/agents/" + bench.agentId() + "/systems"), Map.of("systems",
                List.of(Map.of("systemId", jira.system().toString(), "tools", List.of(
                        Map.of("name", "get", "mode", "ALLOW"), Map.of("name", "comment", "mode", "ASK")))))).json();
        UUID triggerId = shadowTrigger(bench, jira, agent.get("version").asInt());
        JsonNode created = bench.alice().get(bench.path("/triggers/" + triggerId)).json();
        assertThat(created.get("shadow").asBoolean()).isTrue();
        assertThat(created.hasNonNull("proposals")).isFalse();
        assertThat(created.get("rights").get("leavesShadow").asBoolean()).isTrue();
        assertThat(auditEvents(bench.owner(), bench.company(), "trigger.shadow_entered")).hasSize(1);

        UUID conversationId;
        try (FakeRunner runner = runner(bench)) {
            conversationId = start(bench, triggerId, jira.system(), "10001", KEY, jira.stub().baseUrl() + "/browse/"
                    + KEY).conversation().id();
            JsonNode assign = runner.expect("run.assign");
            Turn turn = new Turn(UUID.fromString(assign.get("runId").asString()), assign.get("epoch").asLong());
            runner.accepted(turn.runId(), turn.epoch());
            String comment = toolName(assign, "_comment");
            assertThat(toolDescription(assign, "_comment")).contains("Shadow mode: a call is recorded as a proposal")
                .doesNotContain("waits for");

            // A WRITE tool under ASK: no approval, no call, a result that says so plainly.
            UUID requestId = UUID.randomUUID();
            Map<String, Object> call = Map.of("tool", comment, "arguments", Map.of("key", KEY, "body",
                    "The fix is in checkout.js."));
            runner.request(turn.runId(), turn.epoch(), requestId, "TOOL", call);
            JsonNode held = runner.expectAck(requestId);
            assertThat(held.get("status").asString()).as("%s", held).isEqualTo("DONE");
            assertThat(held.get("payload").get("isError").asBoolean()).isFalse();
            assertThat(held.get("payload").get("content").get(0).get("text").asString())
                .contains("was NOT carried out", "recorded your call as a proposal", "Do not call it again");
            // The same request again answers the same, and records nothing twice.
            runner.request(turn.runId(), turn.epoch(), requestId, "TOOL", call);
            assertThat(runner.expectAck(requestId).get("payload")).isEqualTo(held.get("payload"));
            assertThat(decisions(bench.id(), conversationId)).isZero();

            // A READ tool runs as usual, with the trigger's account.
            JsonNode read = runner.requestAndAck(turn.runId(), turn.epoch(), "TOOL", Map.of("tool",
                    toolName(assign, "_get"), "arguments", Map.of("key", KEY)));
            assertThat(read.get("status").asString()).as("%s", read).isEqualTo("DONE");
            JiraStub.server().verify(getRequestedFor(urlPathEqualTo(jira.issue(""))));

            // The gate itself: a use in a shadow conversation is held, a read is not.
            BindingInfo binding = transactions.inCompany(bench.id(), () -> bindings.of(bench.id(), conversationId,
                    jira.system())).orElseThrow();
            String purpose = "run-tool:" + turn.runId();
            assertThat(SystemContext.callInCompany(bench.id(), () -> bindings.use(bench.id(), binding.id(), purpose)))
                .isInstanceOfSatisfying(ConversationBindings.BindingUse.Held.class,
                        hold -> assertThat(hold.hold()).isEqualTo(ConversationBindings.Hold.SHADOW));
            assertThat(SystemContext.callInCompany(bench.id(), () -> bindings.read(bench.id(), binding.id(), purpose)))
                .isInstanceOf(ConversationBindings.BindingUse.Token.class);

            // The turn's result: its comment, its on-success transition and the issue's link to the conversation end as
            // proposals, not on the issue.
            runner.send(completed(turn, "Ready.", List.of()));
            List<Map<String, Object>> rows = awaitOutbox(bench.id(), conversationId, now -> now.size() == 3
                    && now.stream().allMatch(row -> "DROPPED".equals(row.get("status"))));
            assertThat(column(rows, "dropped_reason")).containsOnly(OutboxStore.SHADOW);
            assertThat(column(rows, "attempts")).containsOnly("0");
            runner.assertFramesValid();
        }
        JiraStub.server().verify(0, postRequestedFor(urlEqualTo(jira.issue("/comment"))));
        JiraStub.server().verify(0, putRequestedFor(urlEqualTo(jira.issue(""))));
        JiraStub.server().verify(0, anyRequestedFor(urlEqualTo(jira.issue("/transitions"))));

        // Whoever sees the conversation reads its proposals, in time order, as they would have been sent.
        JsonNode view = bench.alice().get(bench.path("/conversations/" + conversationId)).json();
        assertThat(view.get("shadow").asBoolean()).isTrue();
        assertThat(view.get("messages").toString()).doesNotContain("did not write");
        ApiResponse listed = bench.alice().get(bench.path("/conversations/" + conversationId + "/proposals"));
        assertThat(listed.status()).as("%s", listed).isEqualTo(200);
        assertThat(listed.json().get("marks").asBoolean()).isTrue();
        List<JsonNode> proposals = new ArrayList<>();
        listed.json().get("proposals").forEach(proposals::add);
        assertThat(proposals).extracting(proposal -> proposal.get("origin").asString() + " "
                + proposal.get("tool").asString()).containsExactly("TOOL comment", "WRITE_BACK COMMENT",
                        "WRITE_BACK TRANSITION", "WRITE_BACK REMOTE_LINK");
        JsonNode tool = proposals.get(0);
        assertThat(tool.get("arguments").get("body").asString()).isEqualTo("The fix is in checkout.js.");
        assertThat(tool.get("arguments").get("key").asString()).isEqualTo(KEY);
        assertThat(tool.get("systemId").asString()).isEqualTo(jira.system().toString());
        assertThat(tool.get("accountId").asString()).isEqualTo(jira.account().toString());
        assertThat(tool.get("accountName").asString()).contains("alice");
        assertThat(proposals.get(1).get("target").asString()).isEqualTo(KEY);
        assertThat(proposals.get(1).get("arguments").get("body").asString()).contains("Ready.");
        assertThat(proposals.get(2).get("arguments").get("value").asString()).isEqualTo("In Review");
        // An admin outside the author and the team reads them and does not mark; a stranger sees nothing.
        ApiResponse byOwner = bench.owner().get(bench.path("/conversations/" + conversationId + "/proposals"));
        assertThat(byOwner.json().get("proposals")).hasSize(4);
        assertThat(byOwner.json().get("marks").asBoolean()).isFalse();
        assertThat(bench.owner().put(mark(bench, conversationId, tool), Map.of("mark", "MATCHES")).problemCode())
            .isEqualTo("CONVERSATION_BOUND");

        // The author and the team mark; the trigger counts.
        ApiResponse matched = bench.alice().put(mark(bench, conversationId, tool), Map.of("mark", "MATCHES"));
        assertThat(matched.status()).as("%s", matched).isEqualTo(200);
        assertThat(matched.json().get("mark").asString()).isEqualTo("MATCHES");
        assertThat(matched.json().hasNonNull("markedByName")).isTrue();
        assertThat(bench.bob().put(mark(bench, conversationId, proposals.get(1)), Map.of("mark", "DIFFERS")).status())
            .isEqualTo(200);
        JsonNode counted = bench.alice().get(bench.path("/triggers/" + triggerId)).json().get("proposals");
        assertThat(counted.get("total").asInt()).isEqualTo(4);
        assertThat(counted.get("marked").asInt()).isEqualTo(2);
        assertThat(counted.get("matched").asInt()).isEqualTo(1);
        Map<String, Object> cleared = new HashMap<>();
        cleared.put("mark", null);
        assertThat(bench.bob().put(mark(bench, conversationId, proposals.get(1)), cleared).json().hasNonNull("mark"))
            .isFalse();

        // The audit holds ids and names, never a proposal's content.
        List<JsonNode> recorded = auditEvents(bench.owner(), bench.company(), "proposal.recorded");
        assertThat(recorded).hasSize(4);
        assertThat(recorded.toString()).doesNotContain("checkout.js", "Ready.", "In Review").contains("accountId");
        assertThat(auditEvents(bench.owner(), bench.company(), "proposal.marked")).hasSize(3);
        assertThat(auditEvents(bench.owner(), bench.company(), "tool.called").toString())
            .doesNotContain("\"tool\":\"comment\"");
        assertThat(conversationsListed(bench.alice(), bench, conversationId).get("shadow").asBoolean()).isTrue();

        // Leaving shadow mode is the author's own switch: not the team's, not an admin's.
        assertThat(bench.bob().post(bench.path("/triggers/" + triggerId + "/shadow/leave"), null).problemCode())
            .isEqualTo("TRIGGER_NOT_EDITABLE");
        assertThat(bench.owner().post(bench.path("/triggers/" + triggerId + "/shadow/leave"), null).problemCode())
            .isEqualTo("TRIGGER_NOT_EDITABLE");
        ApiResponse left = bench.alice().post(bench.path("/triggers/" + triggerId + "/shadow/leave"), null);
        assertThat(left.status()).as("%s", left).isEqualTo(200);
        assertThat(left.json().get("shadow").asBoolean()).isFalse();
        JsonNode leaving = auditEvents(bench.owner(), bench.company(), "trigger.shadow_left").getFirst();
        assertThat(leaving.get("details").get("proposals").asInt()).isEqualTo(4);
        assertThat(leaving.get("details").get("matched").asInt()).isEqualTo(1);
        // The conversation that started in shadow mode stays a shadow conversation.
        assertThat(shadow(bench.id(), conversationId)).isTrue();
        BindingInfo kept = transactions.inCompany(bench.id(), () -> bindings.of(bench.id(), conversationId,
                jira.system())).orElseThrow();
        assertThat(SystemContext.callInCompany(bench.id(), () -> bindings.use(bench.id(), kept.id(),
                "write-back:test"))).isInstanceOf(ConversationBindings.BindingUse.Held.class);

        // An admin may put it back: a narrowing, which reaches its open conversations.
        ApiResponse entered = bench.owner().post(bench.path("/triggers/" + triggerId + "/shadow"), null);
        assertThat(entered.status()).as("%s", entered).isEqualTo(200);
        assertThat(entered.json().get("shadow").asBoolean()).isTrue();
        assertThat(auditEvents(bench.owner(), bench.company(), "trigger.shadow_entered")).hasSize(2);
    }

    @Test
    void enteringShadowModeHoldsTheWritesOfAConversationThatStartedLive() throws Exception {
        Jira jira = jira("Entered");
        Bench bench = jira.bench();
        JiraStub.server().stubFor(post(urlEqualTo(jira.issue("/comment")))
            .willReturn(JiraStub.json(201, Map.of("id", "701"))));
        JiraStub.server().stubFor(post(urlEqualTo(jira.issue("/remotelink")))
            .willReturn(JiraStub.json(201, Map.of("id", 171))));
        UUID triggerId = trigger(bench.alice(), bench, jira.system(), "SHOP", jira.account(), bench.alicePrincipal(),
                bench.team(), results(true, false, List.of(), List.of()));
        try (FakeRunner runner = runner(bench)) {
            UUID conversationId = start(bench, triggerId, jira.system(), "10001", KEY, jira.stub().baseUrl()
                    + "/browse/" + KEY).conversation().id();
            Turn first = take(runner);
            runner.send(completed(first, "First.", List.of()));
            // Live: the result is written to the issue.
            awaitOutbox(bench.id(), conversationId, now -> allDelivered(now, 2));
            assertThat(shadow(bench.id(), conversationId)).isFalse();
            assertThat(bench.alice().get(bench.path("/conversations/" + conversationId + "/proposals")).json()
                .get("proposals")).isEmpty();

            // The team's own member may not switch; the author does, and the open conversation follows at once.
            assertThat(bench.bob().post(bench.path("/triggers/" + triggerId + "/shadow"), null).problemCode())
                .isEqualTo("TRIGGER_NOT_EDITABLE");
            assertThat(bench.alice().post(bench.path("/triggers/" + triggerId + "/shadow"), null).status())
                .isEqualTo(200);
            assertThat(shadow(bench.id(), conversationId)).isTrue();
            assertThat(auditEvents(bench.owner(), bench.company(), "trigger.shadow_entered").getFirst()
                .get("details").get("conversationsMarked").asInt()).isEqualTo(1);

            UUID second = event(bench, triggerId, conversationId, "bob commented: and GBP?");
            Turn turn = take(runner);
            assertThat(turn.runId()).isEqualTo(second);
            runner.send(completed(turn, "Second.", List.of()));
            List<Map<String, Object>> rows = awaitOutbox(bench.id(), conversationId, now -> now.size() == 3
                    && "DROPPED".equals(now.get(2).get("status")));
            assertThat(rows.get(2).get("dropped_reason")).isEqualTo(OutboxStore.SHADOW);
            JiraStub.server().verify(1, postRequestedFor(urlEqualTo(jira.issue("/comment"))));
            JsonNode proposals = bench.bob().get(bench.path("/conversations/" + conversationId + "/proposals"))
                .json().get("proposals");
            assertThat(proposals).hasSize(1);
            assertThat(proposals.get(0).get("arguments").get("body").asString()).contains("Second.");
            // A shadow conversation's rows are no write-back that went wrong: nothing for the author's inbox.
            assertThat(bench.alice().get(bench.path("/inbox")).body()).doesNotContain("WRITE_BACK_DROPPED");
            runner.assertFramesValid();
        }
    }

    @Test
    void aRowOfAConversationThatEndedBeforeTheSwitchIsNotWrittenAfterIt() throws Exception {
        // A closed subject's conversation keeps its undelivered rows (§5.8). Entering shadow mode marks the open
        // conversations only, so the gate asks the trigger's setting too: nothing of the trigger is written after the
        // switch, whatever the state of the conversation.
        Jira jira = jira("Closed");
        Bench bench = jira.bench();
        JiraStub.server().stubFor(post(urlEqualTo(jira.issue("/comment"))).willReturn(aResponse().withStatus(503)));
        JiraStub.server().stubFor(post(urlEqualTo(jira.issue("/remotelink")))
            .willReturn(JiraStub.json(201, Map.of("id", 171))));
        UUID triggerId = trigger(bench.alice(), bench, jira.system(), "SHOP", jira.account(), bench.alicePrincipal(),
                bench.team(), results(true, false, List.of(), List.of()));
        try (FakeRunner runner = runner(bench)) {
            UUID conversationId = start(bench, triggerId, jira.system(), "10001", KEY, jira.stub().baseUrl()
                    + "/browse/" + KEY).conversation().id();
            Turn turn = take(runner);
            runner.send(completed(turn, "Last words.", List.of()));
            // Live, and the tracker is down: the result's comment waits for its next attempt.
            List<Map<String, Object>> waiting = awaitOutbox(bench.id(), conversationId, now -> now.stream()
                .anyMatch(row -> "COMMENT".equals(row.get("kind")) && "PENDING".equals(row.get("status"))
                        && ((Number) row.get("attempts")).intValue() == 1));
            assertThat(waiting).isNotEmpty();
            int attempted = JiraStub.server().findAll(postRequestedFor(urlEqualTo(jira.issue("/comment")))).size();

            // The issue is closed: the conversation ends, its row stays to be written.
            try (TenantSql sql = TenantSql.in(bench.id())) {
                sql.accepted("UPDATE conversation SET state = 'ENDED', ended_reason = 'SUBJECT_CLOSED', "
                        + "ended_at = now() WHERE id = ?", conversationId);
                sql.commit();
            }
            // The author puts the trigger in shadow mode: no open conversation to mark.
            assertThat(bench.alice().post(bench.path("/triggers/" + triggerId + "/shadow"), null).status())
                .isEqualTo(200);
            assertThat(auditEvents(bench.owner(), bench.company(), "trigger.shadow_entered").getFirst()
                .get("details").get("conversationsMarked").asInt()).isZero();
            assertThat(shadow(bench.id(), conversationId)).isFalse();

            // The tracker is back and the rows are due: each is held, recorded as a proposal and ends.
            JiraStub.server().stubFor(post(urlEqualTo(jira.issue("/comment")))
                .willReturn(JiraStub.json(201, Map.of("id", "702"))));
            dueNow(bench.id(), conversationId);
            delivery.deliverDue();
            List<Map<String, Object>> rows = awaitOutbox(bench.id(), conversationId, now -> now.stream()
                .noneMatch(row -> "PENDING".equals(row.get("status"))));
            assertThat(column(rows, "status")).containsOnly("DROPPED");
            assertThat(column(rows, "dropped_reason")).containsOnly(OutboxStore.SHADOW);
            assertThat(JiraStub.server().findAll(postRequestedFor(urlEqualTo(jira.issue("/comment")))))
                .hasSize(attempted);
            JiraStub.server().verify(0, postRequestedFor(urlEqualTo(jira.issue("/remotelink"))));
            // From this write on it is a shadow conversation, listed and read as one.
            assertThat(shadow(bench.id(), conversationId)).isTrue();
            JsonNode proposals = bench.alice().get(bench.path("/conversations/" + conversationId + "/proposals"))
                .json().get("proposals");
            assertThat(proposals).hasSize(rows.size());
            assertThat(proposals.get(0).get("origin").asString()).isEqualTo("WRITE_BACK");
            assertThat(proposals.get(0).get("tool").asString()).isEqualTo("COMMENT");
            assertThat(proposals.get(0).get("arguments").get("body").asString()).contains("Last words.");
            assertThat(bench.alice().get(bench.path("/triggers/" + triggerId)).json().get("proposals").get("total")
                .asInt()).isEqualTo(rows.size());
            runner.assertFramesValid();
        }
    }

    @Test
    void aShadowConversationsQuestionIsAProposalAndIsAnsweredInTinfirmNotByACommentOnTheIssue() throws Exception {
        Jira jira = jira("Asker");
        Bench bench = jira.bench();
        JiraStub.server().stubFor(post(urlEqualTo(jira.issue("/comment")))
            .willReturn(JiraStub.json(201, Map.of("id", "801"))));
        JsonNode agent = bench.owner().get(bench.path("/agents/" + bench.agentId())).json();
        UUID triggerId = shadowTrigger(bench, jira, agent.get("version").asInt());
        try (FakeRunner runner = runner(bench)) {
            UUID conversationId = start(bench, triggerId, jira.system(), "10001", KEY, jira.stub().baseUrl()
                    + "/browse/" + KEY).conversation().id();
            Turn turn = take(runner);
            JsonNode asked = runner.requestAndAck(turn.runId(), turn.epoch(), "ASK", Map.of("question",
                    "Which currency?", "options", List.of("EUR", "USD")));
            assertThat(asked.get("status").asString()).as("%s", asked).isEqualTo("PENDING");
            runner.send(finished(turn, "SUCCEEDED", "I asked about the currency."));

            // The question's comment is not written: it is a proposal.
            List<Map<String, Object>> asking = awaitOutbox(bench.id(), conversationId, now -> now.stream()
                .anyMatch(row -> "QUESTION".equals(row.get("cause")) && "DROPPED".equals(row.get("status"))));
            assertThat(asking.stream().filter(row -> "QUESTION".equals(row.get("cause"))).findFirst().orElseThrow()
                .get("dropped_reason")).isEqualTo(OutboxStore.SHADOW);
            JsonNode question = proposal(bench, conversationId, "Which currency?");
            assertThat(question.get("origin").asString()).isEqualTo("WRITE_BACK");
            assertThat(question.get("tool").asString()).isEqualTo("COMMENT");

            // Nobody on the issue saw the question, so a comment there answers nothing: it is what people did.
            TriggerConversations.External comment = transactions.inCompany(bench.id(), () -> conversations.external(
                    bench.id(), conversationId, new TriggerConversations.ExternalComment("c-77", Map.of("id", "u-9",
                            "login", "carol", "name", "Carol Jira"), null, "I'd refund it in EUR.", Instant.now(),
                            true)));
            assertThat(comment.created()).isTrue();
            assertThat(comment.answered()).isZero();
            assertThat(comment.runId()).isEmpty();
            assertThat(openQuestions(bench.id(), conversationId)).isEqualTo(1);
            JsonNode listed = bench.alice().get(bench.path("/conversations/" + conversationId + "/proposals")).json();
            assertThat(listed.get("observations").toString()).contains("COMMENTED", "I'd refund it in EUR.",
                    "Carol Jira");
            // Its inbox row is marked as a shadow conversation's.
            assertThat(bench.alice().get(bench.path("/inbox")).body()).contains("\"conversationShadow\":true");

            // The team answers in Tinfirm; the answer's comment is a proposal too, and the turn goes on.
            ApiResponse answered = bench.bob().post(bench.path("/conversations/" + conversationId + "/messages"),
                    Map.of("body", "EUR, please.", "answersOpenQuestions", true));
            assertThat(answered.status()).as("%s", answered).isEqualTo(201);
            assertThat(openQuestions(bench.id(), conversationId)).isZero();
            awaitOutbox(bench.id(), conversationId, now -> now.stream().anyMatch(row -> "ANSWER".equals(
                    row.get("cause")) && OutboxStore.SHADOW.equals(row.get("dropped_reason"))));
            assertThat(proposal(bench, conversationId, "EUR, please.").get("origin").asString())
                .isEqualTo("WRITE_BACK");
            JsonNode decided = runner.expect("run.assign");
            assertThat(decided.get("prompt").asString()).contains("EUR, please.");
            JiraStub.server().verify(0, postRequestedFor(urlEqualTo(jira.issue("/comment"))));
            runner.assertFramesValid();
        }
    }

    // ---- ADR-0124 meets ADR-0126: a tool that needs two approvers --------------------------------------------------------

    @Test
    void aToolThatNeedsTwoApproversRaisesNoApprovalInAShadowConversationAndIsAProposal() throws Exception {
        Jira jira = jira("Two");
        Bench bench = jira.bench();
        JiraStub.server().stubFor(post(urlEqualTo(jira.issue("/comment")))
            .willReturn(JiraStub.json(201, Map.of("id", "901"))));
        JsonNode agent = twoApprovers(bench, jira);
        UUID triggerId = shadowTrigger(bench, jira, agent.get("version").asInt());
        try (FakeRunner runner = runner(bench)) {
            UUID conversationId = start(bench, triggerId, jira.system(), "10001", KEY, jira.stub().baseUrl()
                    + "/browse/" + KEY).conversation().id();
            JsonNode assign = runner.expect("run.assign");
            Turn turn = new Turn(UUID.fromString(assign.get("runId").asString()), assign.get("epoch").asLong());
            runner.accepted(turn.runId(), turn.epoch());
            // The tool waits for nobody, one approver or two: it says what shadow mode does with a call.
            assertThat(toolDescription(assign, "_comment")).contains("Shadow mode: a call is recorded as a proposal")
                .doesNotContain("two people");

            JsonNode held = runner.requestAndAck(turn.runId(), turn.epoch(), "TOOL", Map.of("tool",
                    toolName(assign, "_comment"), "arguments", Map.of("key", KEY, "body", "Pay 1000 EUR.")));
            assertThat(held.get("status").asString()).as("%s", held).isEqualTo("DONE");
            assertThat(held.get("payload").get("content").get(0).get("text").asString())
                .contains("was NOT carried out", "recorded your call as a proposal");
            // No approval of one or of two was raised, so nothing waits in anyone's inbox.
            assertThat(decisions(bench.id(), conversationId)).isZero();
            assertThat(bench.bob().get(bench.path("/inbox")).body()).doesNotContain("Pay 1000 EUR.");
            JsonNode proposal = proposal(bench, conversationId, "Pay 1000 EUR.");
            assertThat(proposal.get("origin").asString()).isEqualTo("TOOL");
            assertThat(proposal.get("summary").asString()).contains("Would have needed two approvers.");
            runner.assertFramesValid();
        }
        JiraStub.server().verify(0, postRequestedFor(urlEqualTo(jira.issue("/comment"))));
    }

    @Test
    void aTwoApproverDecisionOpenWhenTheTriggerEntersShadowModeReleasesNothingAndBecomesAProposal()
            throws Exception {
        Jira jira = jira("Open");
        Bench bench = jira.bench();
        JiraStub.server().stubFor(post(urlEqualTo(jira.issue("/comment")))
            .willReturn(JiraStub.json(201, Map.of("id", "902"))));
        JiraStub.server().stubFor(post(urlEqualTo(jira.issue("/remotelink")))
            .willReturn(JiraStub.json(201, Map.of("id", 172))));
        JsonNode agent = twoApprovers(bench, jira);
        // Live, and without a comment of its own on the issue: every comment there would be the tool's.
        UUID triggerId = trackerTrigger(bench, jira, agent.get("version").asInt(), false, results(false, false,
                List.of(), List.of()));
        try (FakeRunner runner = runner(bench)) {
            UUID conversationId = start(bench, triggerId, jira.system(), "10001", KEY, jira.stub().baseUrl()
                    + "/browse/" + KEY).conversation().id();
            JsonNode assign = runner.expect("run.assign");
            Turn turn = new Turn(UUID.fromString(assign.get("runId").asString()), assign.get("epoch").asLong());
            runner.accepted(turn.runId(), turn.epoch());
            String comment = toolName(assign, "_comment");
            // Two calls, each waiting for two approvers.
            for (String body : List.of("First payment.", "Second payment.")) {
                JsonNode asked = runner.requestAndAck(turn.runId(), turn.epoch(), "TOOL", Map.of("tool", comment,
                        "arguments", Map.of("key", KEY, "body", body)));
                assertThat(asked.get("status").asString()).as("%s", asked).isEqualTo("PENDING");
            }
            runner.send(finished(turn, "SUCCEEDED", "I asked for two approvals."));
            UUID first = decisionOf(bench.id(), conversationId, "First payment.");
            UUID second = decisionOf(bench.id(), conversationId, "Second payment.");
            // Bob, of the team, gives the first of two approvals of the first call: it stays open, nothing runs.
            ApiResponse one = bench.bob().post(bench.path("/decisions/" + first + "/decide"), Map.of("outcome",
                    "APPROVED"));
            assertThat(one.status()).as("%s", one).isEqualTo(200);
            assertThat(one.json().get("status").asString()).isEqualTo("OPEN");
            // While it waits for a second approver, Bob may take the approval back, and his inbox keeps the call
            // as the approval he gave (ADR-0124, decision 5).
            assertThat(one.json().get("mayTakeBack").asBoolean()).isTrue();
            assertThat(bench.bob().get(bench.path("/inbox")).json().get("items"))
                .filteredOn(item -> item.path("decision").path("id").asString("").equals(first.toString()))
                .extracting(item -> item.get("kind").asString())
                .containsExactly("APPROVAL_GIVEN");

            // The author puts the trigger in shadow mode.
            assertThat(bench.alice().post(bench.path("/triggers/" + triggerId + "/shadow"), null).status())
                .isEqualTo(200);

            // The call with one approval can no longer run and waits for nobody: it is the conversation's proposal,
            // and its decision is cancelled with that cause, never approved. Nothing hangs in the inbox for it.
            JsonNode settled = bench.bob().get(bench.path("/decisions/" + first)).json();
            assertThat(settled.get("status").asString()).as("%s", settled).isEqualTo("CANCELLED");
            assertThat(settled.get("cancelCause").asString()).isEqualTo("SHADOW_MODE");
            assertThat(cancelled(bench, first).get("details").get("cause").asString()).isEqualTo("SHADOW_MODE");
            assertThat(proposal(bench, conversationId, "First payment.").get("summary").asString())
                .contains("Would have needed two approvers.");
            assertThat(bench.bob().get(bench.path("/inbox")).body()).doesNotContain("First payment.");
            // Nothing is left to take back: the field, the inbox's item, and a take-back sent in that moment,
            // which answers as for any decision decided or cancelled, so the app reads again.
            assertThat(settled.get("mayTakeBack").asBoolean()).isFalse();
            assertThat(settled.get("mayDecide").asBoolean()).isFalse();
            assertThat(bench.bob().get(bench.path("/inbox")).json().get("items"))
                .noneMatch(item -> item.path("decision").path("id").asString("").equals(first.toString()));
            assertThat(bench.bob().post(bench.path("/decisions/" + first + "/decide"),
                    Map.of("outcome", "DENIED", "note", "I take it back.")).problemCode())
                .isEqualTo("DECISION_DECIDED");
            assertThat(bench.bob().get(bench.path("/decisions/" + first)).json().get("status").asString())
                .isEqualTo("CANCELLED");

            // The call nobody approved yet stays open; one approval after the switch settles it the same way,
            // without a second approver, and releases nothing.
            assertThat(bench.bob().get(bench.path("/decisions/" + second)).json().get("status").asString())
                .isEqualTo("OPEN");
            ApiResponse after = bench.bob().post(bench.path("/decisions/" + second + "/decide"), Map.of("outcome",
                    "APPROVED"));
            assertThat(after.status()).as("%s", after).isEqualTo(200);
            assertThat(after.json().get("status").asString()).isEqualTo("CANCELLED");
            assertThat(after.json().get("cancelCause").asString()).isEqualTo("SHADOW_MODE");
            // Bob is not told "you approved, it waits for a second approver": no take-back, no item of his own.
            assertThat(after.json().get("mayTakeBack").asBoolean()).isFalse();
            assertThat(bench.bob().get(bench.path("/inbox")).json().get("items"))
                .noneMatch(item -> "APPROVAL_GIVEN".equals(item.get("kind").asString()));
            assertThat(proposal(bench, conversationId, "Second payment.").get("origin").asString())
                .isEqualTo("TOOL");
            // Neither was ever approved: the database keeps "approved" for two approvers.
            assertThat(auditEvents(bench.owner(), bench.company(), "decision.decided")).isEmpty();
            assertThat(auditEvents(bench.owner(), bench.company(), "decision.approval_given")).hasSize(2);

            // Both are told to the agent in its next turn; nothing was written to the issue.
            JsonNode next = runner.expect("run.assign");
            assertThat(next.get("prompt").asString()).contains("shadow mode now", "did NOT carry it out");
            assertThat(auditEvents(bench.owner(), bench.company(), "tool.called").toString())
                .doesNotContain("\"tool\":\"comment\"");
            runner.assertFramesValid();
        }
        JiraStub.server().verify(0, postRequestedFor(urlEqualTo(jira.issue("/comment"))));
    }

    @Test
    void aTestOfATriggersEventReadsTheSameEventAndHoldsTheWrites() throws Exception {
        // ADR-0138: how a trigger's conversation began, run again by who edits the agent, with their own account.
        Jira jira = jira("Tested");
        Bench bench = jira.bench();
        JiraStub.server().stubFor(post(urlEqualTo(jira.issue("/comment")))
            .willReturn(JiraStub.json(201, Map.of("id", "903"))));
        JsonNode agent = bench.owner().put(bench.path("/agents/" + bench.agentId() + "/systems"), Map.of("systems",
                List.of(Map.of("systemId", jira.system().toString(), "tools", List.of(
                        Map.of("name", "comment", "mode", "ALLOW")))))).json();
        UUID triggerId = trackerTrigger(bench, jira, agent.get("version").asInt(), false, results(false, false,
                List.of(), List.of()));
        String cases = bench.path("/agents/" + bench.agentId() + "/test-cases");
        String tests = bench.path("/agents/" + bench.agentId() + "/tests");
        connectToken(bench.owner(), bench.path("/me/accounts/" + jira.system()), jira.stub(), "test-jira-owner",
                "olga");
        UUID tester = memberPrincipal(bench.company(), bench.company().userId("OWNER"));
        ModelGateways.awaitKey(litellm, bench.company(), tester);
        ModelGateways.awaitStatus(bench.owner(), bench.company(), tester, "OK");
        TestSettings.nameModel(bench.id(), bench.agentId(), tester);
        try (FakeRunner runner = runner(bench)) {
            TriggerConversations.Started fired = start(bench, triggerId, jira.system(), "10001", KEY,
                    jira.stub().baseUrl() + "/browse/" + KEY);
            UUID conversationId = fired.conversation().id();
            told(bench.id(), triggerId, conversationId, fired.runId().orElseThrow(), "alice assigned SHOP-1.",
                    "SHOP-1: the checkout fails in EUR.");
            JsonNode live = runner.expect("run.assign");
            Turn first = new Turn(UUID.fromString(live.get("runId").asString()), live.get("epoch").asLong());
            runner.accepted(first.runId(), first.epoch());
            assertThat(runner.requestAndAck(first.runId(), first.epoch(), "TOOL", Map.of("tool",
                    toolName(live, "_comment"), "arguments", Map.of("key", KEY, "body", "Live.")))
                .get("status").asString()).isEqualTo("DONE");
            runner.send(completed(first, "Prepared.", List.of()));
            await().atMost(WAIT).until(() -> "SUCCEEDED".equals(bench.owner().get(bench.path("/conversations/"
                    + conversationId)).json().path("turnStatus").asString("")));

            ApiResponse saved = bench.owner().post(cases, Map.of("name", "EUR", "conversationId",
                    conversationId.toString()));
            assertThat(saved.status()).as("%s", saved).isEqualTo(201);
            assertThat(saved.json().get("request").asString()).contains("alice assigned SHOP-1.",
                    "the checkout fails in EUR");
            assertThat(saved.json().get("triggerName").asString()).startsWith("Shadow");
            assertThat(saved.json().get("subject").get("key").asString()).isEqualTo(KEY);

            ApiResponse started = bench.owner().post(tests, Map.of("caseIds", List.of(saved.json().get("id")
                .asString()), "change", Map.of("instructions", "You ask first.")));
            assertThat(started.status()).as("%s", started).isEqualTo(201);
            UUID testId = UUID.fromString(started.json().get("tests").get(0).get("id").asString());
            JsonNode assign = runner.expect("run.assign");
            assertThat(assign.get("prompt").asString()).startsWith("You ask first.")
                .contains("alice assigned SHOP-1.", "the checkout fails in EUR", "Prepare the issue for the team.",
                        KEY);
            Turn turn = new Turn(UUID.fromString(assign.get("runId").asString()), assign.get("epoch").asLong());
            runner.accepted(turn.runId(), turn.epoch());
            JsonNode held = runner.requestAndAck(turn.runId(), turn.epoch(), "TOOL", Map.of("tool",
                    toolName(assign, "_comment"), "arguments", Map.of("key", KEY, "body", "Tested.")));
            assertThat(held.get("payload").get("content").get(0).get("text").asString())
                .contains("was NOT carried out");
            runner.send(completed(turn, "Asked.", List.of()));
            await().atMost(WAIT).until(() -> "ENDED".equals(bench.owner().get(bench.path("/conversations/" + testId))
                .json().path("state").asString("")));

            JsonNode compared = bench.owner().get(tests + "/" + testId).json();
            assertThat(compared.get("before").get("answer").asString()).isEqualTo("Prepared.");
            assertThat(compared.get("before").get("writes")).singleElement().satisfies(write -> {
                assertThat(write.get("tool").asString()).isEqualTo("comment");
                assertThat(write.get("held").asBoolean()).isFalse();
            });
            assertThat(compared.get("after").get("answer").asString()).isEqualTo("Asked.");
            assertThat(compared.get("after").get("writes")).singleElement().satisfies(write -> {
                assertThat(write.get("held").asBoolean()).isTrue();
                assertThat(write.get("arguments").get("body").asString()).isEqualTo("Tested.");
            });
            // A test is a person's: it owes the issue nothing, and its result goes nowhere.
            assertThat(outbox(bench.id(), testId)).isEmpty();
            JiraStub.server().verify(1, postRequestedFor(urlEqualTo(jira.issue("/comment"))));
            runner.assertFramesValid();
        }
    }

    /** A firing that the turn took, with what a poll records of it: its request and its subject's summary. */
    private static void told(UUID companyId, UUID triggerId, UUID conversationId, UUID runId, String request,
            String summary) {
        try (TenantSql sql = TenantSql.in(companyId)) {
            sql.accepted("""
                    INSERT INTO trigger_firing (id, company_id, trigger_id, subject_id, subject_key, event, outcome,
                                                request, subject_summary, conversation_id, run_id, changed_at,
                                                created_at)
                    VALUES (?, ?, ?, '10001', 'SHOP-1', 'ASSIGNED', 'CONTINUED', ?, ?, ?, ?, now(), now())""",
                    UUID.randomUUID(), companyId, triggerId, request, summary, conversationId, runId);
            sql.commit();
        }
        catch (SQLException ex) {
            throw new IllegalStateException(ex);
        }
    }

    /** The agent reads Jira without asking, and each comment needs two approvers (ADR-0124): the agent. */
    private static JsonNode twoApprovers(Bench bench, Jira jira) {
        ApiResponse saved = bench.owner().put(bench.path("/agents/" + bench.agentId() + "/systems"), Map.of("systems",
                List.of(Map.of("systemId", jira.system().toString(), "tools", List.of(
                        Map.of("name", "get", "mode", "ALLOW"),
                        Map.of("name", "comment", "mode", "ASK", "twoApprovers", true))))));
        assertThat(saved.status()).as("%s", saved).isEqualTo(200);
        return saved.json();
    }

    /** The conversation's approval of the tool call whose arguments hold the text. */
    private static UUID decisionOf(UUID companyId, UUID conversationId, String text) throws SQLException {
        try (TenantSql sql = TenantSql.in(companyId)) {
            return (UUID) sql.rows("SELECT id FROM decision WHERE conversation_id = ? AND two_approvers "
                    + "AND subject::text LIKE ?", conversationId, "%" + text + "%").getFirst().get("id");
        }
    }

    /** {@code decision.cancelled} of the decision. */
    private JsonNode cancelled(Bench bench, UUID decisionId) {
        for (JsonNode event : auditEvents(bench.owner(), bench.company(), "decision.cancelled")) {
            if (event.get("targetId").asString().equals(decisionId.toString())) {
                return event;
            }
        }
        throw new AssertionError("No decision.cancelled of " + decisionId);
    }

    /** The conversation's proposal whose body holds the text. */
    private static JsonNode proposal(Bench bench, UUID conversationId, String text) {
        for (JsonNode proposal : bench.alice().get(bench.path("/conversations/" + conversationId + "/proposals"))
            .json().get("proposals")) {
            if (proposal.get("arguments").toString().contains(text)) {
                return proposal;
            }
        }
        throw new AssertionError("No proposal holds " + text);
    }

    private static long openQuestions(UUID companyId, UUID conversationId) throws SQLException {
        try (TenantSql sql = TenantSql.in(companyId)) {
            return sql.rows("SELECT id FROM decision WHERE conversation_id = ? AND kind = 'QUESTION' "
                    + "AND status = 'OPEN'", conversationId).size();
        }
    }

    /** A tracker trigger in shadow mode whose result is a comment and, on success, a transition. */
    private UUID shadowTrigger(Bench bench, Jira jira, int agentVersion) {
        // A review would be an approval: a shadow conversation raises none for a write (decision 5).
        return trackerTrigger(bench, jira, agentVersion, true, results(true, true,
                List.of(action("TRANSITION", "In Review")), List.of()));
    }

    /** A tracker trigger of this version of the bench's agent, with these results, in shadow mode or live. */
    private UUID trackerTrigger(Bench bench, Jira jira, int agentVersion, boolean shadow,
            Map<String, Object> results) {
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
        body.put("results", results);
        body.put("acknowledgeOpenEvents", true);
        body.put("shadow", shadow);
        ApiResponse created = bench.alice().post(bench.path("/triggers"), withModel(body));
        assertThat(created.status()).as("%s", created).isEqualTo(201);
        return UUID.fromString(created.json().get("id").asString());
    }

    private static String mark(Bench bench, UUID conversationId, JsonNode proposal) {
        return bench.path("/conversations/" + conversationId + "/proposals/" + proposal.get("id").asString()
                + "/mark");
    }

    private static JsonNode tool(JsonNode assign, String suffix) {
        for (JsonNode tool : assign.get("tools")) {
            if (tool.get("name").asString().endsWith(suffix)) {
                return tool;
            }
        }
        throw new AssertionError("No tool " + suffix + " in " + assign.get("tools"));
    }

    private static String toolName(JsonNode assign, String suffix) {
        return tool(assign, suffix).get("name").asString();
    }

    private static String toolDescription(JsonNode assign, String suffix) {
        return tool(assign, suffix).get("description").asString();
    }

    private static JsonNode conversationsListed(ApiClient reader, Bench bench, UUID conversationId) {
        for (JsonNode item : reader.get(bench.path("/conversations?limit=100")).json().get("items")) {
            if (item.get("id").asString().equals(conversationId.toString())) {
                return item;
            }
        }
        throw new AssertionError("The conversation is not listed");
    }

    private static long decisions(UUID companyId, UUID conversationId) throws SQLException {
        try (TenantSql sql = TenantSql.in(companyId)) {
            return sql.rows("SELECT id FROM decision WHERE conversation_id = ?", conversationId).size();
        }
    }

    private static boolean shadow(UUID companyId, UUID conversationId) throws SQLException {
        try (TenantSql sql = TenantSql.in(companyId)) {
            return Boolean.TRUE.equals(sql.rows("SELECT shadow FROM conversation WHERE id = ?", conversationId)
                .getFirst().get("shadow"));
        }
    }
}
