package com.flowtivo.tinfirm.conversation.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.context.ApplicationEventPublisher;

import com.flowtivo.tinfirm.account.AccountInfo;
import com.flowtivo.tinfirm.account.Accounts;
import com.flowtivo.tinfirm.account.GrantInfo;
import com.flowtivo.tinfirm.conversation.BindingInfo;
import com.flowtivo.tinfirm.conversation.ConversationBindings;
import com.flowtivo.tinfirm.system.CallCredential;
import com.flowtivo.tinfirm.system.SystemCalls;
import com.flowtivo.tinfirm.system.SystemKind;
import com.flowtivo.tinfirm.system.SystemTools;
import com.flowtivo.tinfirm.system.ToolCallResult;
import com.flowtivo.tinfirm.system.ToolEffect;
import com.flowtivo.tinfirm.system.ToolOutcome;

import tools.jackson.databind.json.JsonMapper;

/**
 * A tool call hands {@code SystemTools} the binding's token pinned to the endpoint it was revealed for (ADR-0079), so
 * that the system module sends it nowhere else; a binding without an account calls with no credential and no pin.
 * TEST FIXTURE ONLY: the token is a test value.
 */
class ToolRunnerTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private static final UUID COMPANY = UUID.randomUUID();

    private static final UUID SYSTEM = UUID.randomUUID();

    private static final UUID BINDING = UUID.randomUUID();

    private static final UUID ACCOUNT = UUID.randomUUID();

    private final ConversationCore core = mock(ConversationCore.class);

    private final ConversationBindings bindings = mock(ConversationBindings.class);

    private final SystemTools systemTools = mock(SystemTools.class);

    private final Proposals proposals = mock(Proposals.class);

    private final ToolRunner runner = new ToolRunner(core, systemTools, mock(Accounts.class), mock(ToolAudit.class),
            mock(ApplicationEventPublisher.class), proposals);

    private final ToolRunner.Prepared call = new ToolRunner.Prepared(COMPANY, UUID.randomUUID(), UUID.randomUUID(),
            UUID.randomUUID(), BINDING, SYSTEM, "wiki_search", "search", JSON.createObjectNode(), ToolEffect.READ,
            "Analyst", "Alice");

    private final BindingInfo bound = new BindingInfo(BINDING, COMPANY, call.conversationId(), SYSTEM,
            BindingInfo.State.BOUND, BindingInfo.How.OWN, ACCOUNT, UUID.randomUUID(), "alice", null, null, List.of(),
            null, Instant.now());

    private final AccountInfo account = new AccountInfo(ACCOUNT, COMPANY, SYSTEM, bound.holderPrincipalId(), null,
            null, AccountInfo.Kind.TOKEN, "alice", "alice", AccountInfo.Status.OK, true);

    ToolRunnerTest() {
        when(core.bindings()).thenReturn(bindings);
        when(systemTools.call(any(), any(), any(), any(), any(), any())).thenReturn(new ToolOutcome.Done(
                ToolCallResult.text("found", null, false), null, null));
    }

    @Test
    void theTokenGoesToSystemToolsPinnedToTheEndpointItWasRevealedFor() {
        CallCredential.Endpoint atA = new CallCredential.Endpoint(SystemKind.MCP, "https://a.test/mcp");
        when(bindings.read(COMPANY, BINDING, "run-tool:1")).thenReturn(new ConversationBindings.BindingUse.Token(bound,
                account, GrantInfo.Access.WRITE, new Accounts.RevealedCredential(new SystemCalls.Credential(
                        "tool-token-0001", false), null, atA, null)));

        ToolRunner.Ran ran = runner.run(call, "run-tool:1");

        assertThat(ran).isInstanceOf(ToolRunner.Ran.Called.class);
        ArgumentCaptor<CallCredential> credential = ArgumentCaptor.forClass(CallCredential.class);
        verify(systemTools).call(eq(COMPANY), eq(SYSTEM), credential.capture(), eq("search"), any(),
                eq("Analyst (Tinfirm agent):"));
        assertThat(credential.getValue().token()).isEqualTo("tool-token-0001");
        assertThat(credential.getValue().endpoint()).isEqualTo(atA);
        assertThat(credential.getValue().toString()).doesNotContain("tool-token-0001");
    }

    @Test
    void anOpenBindingCallsWithoutACredential() {
        when(bindings.read(COMPANY, BINDING, "run-tool:2")).thenReturn(new ConversationBindings.BindingUse.Open(bound));

        ToolRunner.Ran ran = runner.run(call, "run-tool:2");

        assertThat(ran).isInstanceOf(ToolRunner.Ran.Called.class);
        verify(systemTools).call(eq(COMPANY), eq(SYSTEM), eq(CallCredential.none()), eq("search"), any(),
                eq("Analyst (Tinfirm agent):"));
    }

    // ---- shadow mode (ADR-0126) ------------------------------------------------------------------------------------

    private ToolRunner.Prepared writing() {
        return new ToolRunner.Prepared(COMPANY, call.conversationId(), call.runId(), call.agentId(), BINDING, SYSTEM,
                "tracker_add_comment", "add_comment", JSON.createObjectNode().put("body", "Looks done."),
                ToolEffect.WRITE, "Analyst", "Alice");
    }

    @Test
    void aReadAsksTheGateAsAReadAndAWriteAsAUse() {
        when(bindings.read(COMPANY, BINDING, "run-tool:3")).thenReturn(new ConversationBindings.BindingUse.Open(bound));
        when(bindings.use(COMPANY, BINDING, "run-tool:3")).thenReturn(new ConversationBindings.BindingUse.Open(bound));

        runner.run(call, "run-tool:3");
        verify(bindings).read(COMPANY, BINDING, "run-tool:3");
        verify(bindings, never()).use(COMPANY, BINDING, "run-tool:3");

        runner.run(writing(), "run-tool:3");
        verify(bindings).use(COMPANY, BINDING, "run-tool:3");
    }

    @Test
    void aWriteTheGateHoldsForShadowModeIsProposedAndNeverCalled() {
        when(bindings.use(COMPANY, BINDING, "run-tool:4")).thenReturn(new ConversationBindings.BindingUse.Held(bound,
                ConversationBindings.Hold.SHADOW, "this conversation runs in shadow mode"));

        ToolRunner.Ran ran = runner.run(writing(), "run-tool:4");

        assertThat(ran).isEqualTo(new ToolRunner.Ran.Proposed(bound));
        verify(systemTools, never()).call(any(), any(), any(), any(), any(), any());
    }

    @Test
    void aKillSwitchStaysAHoldNotAProposal() {
        when(bindings.use(COMPANY, BINDING, "run-tool:5")).thenReturn(new ConversationBindings.BindingUse.Held(bound,
                ConversationBindings.Hold.TRIGGER_PAUSED, "the trigger Triage is paused"));

        assertThat(runner.run(writing(), "run-tool:5")).isInstanceOf(ToolRunner.Ran.Held.class);
        verify(systemTools, never()).call(any(), any(), any(), any(), any(), any());
    }

    @Test
    void aProposalKeepsTheArgumentsAndTheBindingAndTellsTheAgentPlainly() {
        ToolRunner.Prepared write = writing();

        String told = runner.propose(write, new ToolRunner.Ran.Proposed(bound), "TOOL:r1", "Comment on SHOP-1",
                "Jira");

        ArgumentCaptor<Proposals.Held> held = ArgumentCaptor.forClass(Proposals.Held.class);
        verify(proposals).record(held.capture());
        assertThat(held.getValue().origin()).isEqualTo(ProposalStore.Origin.TOOL);
        assertThat(held.getValue().sourceKey()).isEqualTo("TOOL:r1");
        assertThat(held.getValue().tool()).isEqualTo("add_comment");
        assertThat(held.getValue().arguments()).isEqualTo(write.arguments());
        assertThat(held.getValue().binding()).isEqualTo(bound);
        assertThat(told).contains("`tracker_add_comment` was NOT carried out", "recorded your call as a proposal",
                "Nothing changed at Jira", "Do not call it again", "do not report it as done");
        assertThat(ToolRunner.proposedResult(told).isError()).isFalse();
    }
}
