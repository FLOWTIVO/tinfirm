package com.flowtivo.tinfirm.conversation.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.context.ApplicationEventPublisher;

import com.flowtivo.tinfirm.agent.EffectiveSettings;
import com.flowtivo.tinfirm.agent.Settings;
import com.flowtivo.tinfirm.conversation.ConversationBindings;
import com.flowtivo.tinfirm.conversation.ConversationInfo;
import com.flowtivo.tinfirm.model.ModelAccessChoice;
import com.flowtivo.tinfirm.run.RunReads;
import com.flowtivo.tinfirm.run.RunStatus;
import com.flowtivo.tinfirm.run.TurnEnded;
import com.flowtivo.tinfirm.run.TurnReason;
import com.flowtivo.tinfirm.run.TurnSource;
import com.flowtivo.tinfirm.runner.RuntimeKind;
import com.flowtivo.tinfirm.system.FixedTools;
import com.flowtivo.tinfirm.system.SystemInfo;
import com.flowtivo.tinfirm.system.SystemKind;
import com.flowtivo.tinfirm.system.Systems;
import com.flowtivo.tinfirm.system.ToolEffect;

/**
 * What a shadow conversation's turn would have pushed (ADR-0126, decision 6; {@code OutputTurnEnd.heldPushes}): a
 * repository that is read-only for the cause {@code SHADOW} alone, with new commits, is a proposal {@code PUSH} and,
 * when {@code open_change_request} is on the agent, a proposal {@code CHANGE_REQUEST}; a repository that another cause
 * makes read-only, one without commits, a failed turn and a conversation that is not a shadow conversation record
 * nothing. TEST FIXTURE ONLY.
 */
class OutputTurnEndShadowTest {

    private static final UUID COMPANY = UUID.randomUUID();

    private static final UUID SYSTEM = UUID.randomUUID();

    private static final UUID REPOSITORY = UUID.randomUUID();

    private static final UUID AGENT = UUID.randomUUID();

    private final Proposals proposals = mock(Proposals.class);

    private final Systems systems = mock(Systems.class);

    private final Settings settings = mock(Settings.class);

    private final EffectiveSettings effective = mock(EffectiveSettings.class);

    private final SystemInfo github = mock(SystemInfo.class);

    private final ConversationBindings bindings = mock(ConversationBindings.class);

    private final OutputTurnEnd turnEnd = new OutputTurnEnd(mock(OutputService.class), mock(ChangeRequestStore.class),
            mock(ChangeRequestPolicy.class), systems, mock(RunReads.class), mock(ApplicationEventPublisher.class),
            proposals, bindings, settings);

    OutputTurnEndShadowTest() {
        when(github.id()).thenReturn(SYSTEM);
        when(github.kind()).thenReturn(SystemKind.GITHUB);
        when(systems.find(COMPANY, SYSTEM)).thenReturn(Optional.of(github));
        when(settings.effective(eq(COMPANY), eq(AGENT), any())).thenReturn(effective);
        when(effective.modeOf(SYSTEM, FixedTools.OPEN_CHANGE_REQUEST, ToolEffect.WRITE))
            .thenReturn(EffectiveSettings.ToolDecision.ASK);
    }

    @Test
    void aShadowTurnsCommitsAreAPushAndAChangeRequestProposed() {
        ConversationInfo conversation = conversation(true);

        turnEnd.turnEnded(conversation, end(conversation, RunStatus.SUCCEEDED,
                repository(TurnSource.ReadOnlyCause.SHADOW, 2)));

        ArgumentCaptor<Proposals.Held> held = ArgumentCaptor.forClass(Proposals.Held.class);
        verify(proposals, times(2)).record(held.capture());
        Proposals.Held push = held.getAllValues().get(0);
        assertThat(push.origin()).isEqualTo(ProposalStore.Origin.PUSH);
        assertThat(push.tool()).isEqualTo("push");
        assertThat(push.target()).isEqualTo("shop@agent/shop-1-dev-1-abcdef");
        assertThat(push.summary()).isEqualTo("Push 2 commits to `agent/shop-1-dev-1-abcdef` in `shop`");
        assertThat(push.arguments().get("commits").asInt()).isEqualTo(2);
        assertThat(push.arguments().get("headSha").asString()).isEqualTo("0123abc");
        assertThat(push.sourceKey()).startsWith("PUSH:").endsWith(":" + REPOSITORY);
        Proposals.Held changeRequest = held.getAllValues().get(1);
        assertThat(changeRequest.origin()).isEqualTo(ProposalStore.Origin.CHANGE_REQUEST);
        assertThat(changeRequest.tool()).isEqualTo(FixedTools.OPEN_CHANGE_REQUEST);
        assertThat(changeRequest.summary()).startsWith("Open a pull request of");
    }

    @Test
    void withoutTheToolOnlyThePushIsProposed() {
        when(effective.modeOf(SYSTEM, FixedTools.OPEN_CHANGE_REQUEST, ToolEffect.WRITE))
            .thenReturn(EffectiveSettings.ToolDecision.NOT_ON_AGENT);
        ConversationInfo conversation = conversation(true);

        turnEnd.turnEnded(conversation, end(conversation, RunStatus.CANCELLED,
                repository(TurnSource.ReadOnlyCause.SHADOW, 1)));

        ArgumentCaptor<Proposals.Held> held = ArgumentCaptor.forClass(Proposals.Held.class);
        verify(proposals).record(held.capture());
        assertThat(held.getValue().origin()).isEqualTo(ProposalStore.Origin.PUSH);
        assertThat(held.getValue().summary()).startsWith("Push 1 commit to");
    }

    @Test
    void whatWouldNotHaveBeenPushedLiveIsNoProposal() {
        ConversationInfo shadow = conversation(true);
        // Read-only for another cause, without commits, after a failure; and a conversation that acts.
        turnEnd.turnEnded(shadow, end(shadow, RunStatus.SUCCEEDED, repository(TurnSource.ReadOnlyCause.AGENT, 2)));
        turnEnd.turnEnded(shadow, end(shadow, RunStatus.SUCCEEDED, repository(TurnSource.ReadOnlyCause.SHADOW, 0)));
        turnEnd.turnEnded(shadow, end(shadow, RunStatus.FAILED, repository(TurnSource.ReadOnlyCause.SHADOW, 2)));
        ConversationInfo live = conversation(false);
        turnEnd.turnEnded(live, end(live, RunStatus.SUCCEEDED, repository(TurnSource.ReadOnlyCause.AGENT, 2)));

        verify(proposals, never()).record(any());
    }

    private static TurnEnded.RepositoryResult repository(TurnSource.ReadOnlyCause cause, int commits) {
        return new TurnEnded.RepositoryResult(REPOSITORY, SYSTEM, null, "shop", "agent/shop-1-dev-1-abcdef", true,
                false, "0123abc", commits, cause);
    }

    private static TurnEnded.TurnEnd end(ConversationInfo conversation, RunStatus status,
            TurnEnded.RepositoryResult repository) {
        return new TurnEnded.TurnEnd(COMPANY, UUID.randomUUID(), conversation.id(), AGENT, TurnReason.FIRST, 1,
                UUID.randomUUID(), UUID.randomUUID(), ModelAccessChoice.BUDGET, status, null, null, "Done.", null,
                null, List.of(repository), List.of(), null);
    }

    private static ConversationInfo conversation(boolean shadow) {
        Instant now = Instant.now();
        return new ConversationInfo(UUID.randomUUID(), COMPANY, AGENT, "shop-1-dev-1", "Checkout fails",
                ConversationInfo.Place.TRACKER_ISSUE, ConversationInfo.Origin.TRIGGER, null, null,
                RuntimeKind.CLAUDE_CODE, UUID.randomUUID(), ModelAccessChoice.BUDGET, null, List.of(), List.of(),
                ConversationInfo.State.OPEN, null, null, null, ConversationInfo.WaitingOn.NONE, null, null, 1, null,
                null, null, now, now, UUID.randomUUID(), UUID.randomUUID(), 0, "agent/shop-1-dev-1-abcdef", shadow);
    }
}
