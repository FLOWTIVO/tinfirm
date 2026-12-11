package com.flowtivo.tinfirm.conversation.internal;

import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.post;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doReturn;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

import com.flowtivo.tinfirm.support.JiraStub;

/**
 * ADR-0124, decision 9: the statement that takes an approved call to run counts the approvals of a decision that needs
 * two approvers itself. When it refuses, the call does not run, and it is settled so that the recovery finds nothing
 * to run. The service's own count always refuses first, so the statement's refusal is made here. TEST FIXTURE ONLY:
 * tokens are test values.
 */
class ApprovedCallClaimIntegrationTest extends ConversationBench {

    @MockitoSpyBean
    DecisionStore spiedStore;

    @Autowired
    CallRecovery recovery;

    @Test
    void aCallTheClaimRefusesDoesNotRunAndIsSettled() {
        Bench bench = bench(List.of(Map.of("name", "comment", "mode", "ASK", "twoApprovers", true)));
        connectOwnJira(bench, "test-claim-token", "clara");
        String comment = bench.jira().url("/rest/api/2/issue/SHOP-7/comment");
        JiraStub.server().stubFor(post(urlEqualTo(comment))
            .withHeader("Authorization", equalTo("Bearer test-claim-token"))
            .willReturn(JiraStub.json(201, Map.of("id", "10900"))));
        Conversation conversation = conversation(bench);
        String handle = String.valueOf(row(bench.companyId(), "SELECT handle FROM external_system WHERE id = ?",
                bench.jiraId()).get("handle"));
        UUID decision = pendingId(call(conversation, handle + "_comment", Map.of("key", "SHOP-7", "body", "Pay.")));
        endTurn(conversation);
        doReturn(false).when(spiedStore).claimCall(eq(decision), any());

        assertThat(bench.admin().post(bench.path("/decisions/" + decision + "/decide"),
                Map.of("outcome", "APPROVED")).status()).isEqualTo(200);
        assertThat(bench.owner().post(bench.path("/decisions/" + decision + "/decide"),
                Map.of("outcome", "APPROVED")).json().get("status").asString()).isEqualTo("DECIDED");
        awaitWorkers();

        JiraStub.server().verify(0, postRequestedFor(urlEqualTo(comment)));
        assertThat(String.valueOf(row(bench.companyId(), "SELECT result FROM decision WHERE id = ?", decision)
            .get("result"))).contains("two approvals of it are not on record");
        assertThat(requested(conversation)).containsExactly("DECIDED");
        // Settled: the recovery runs nothing, also once the statement would take it.
        org.mockito.Mockito.reset(spiedStore);
        recovery.recover();
        awaitWorkers();
        JiraStub.server().verify(0, postRequestedFor(urlEqualTo(comment)));
    }
}
