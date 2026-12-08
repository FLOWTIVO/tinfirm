package com.flowtivo.tinfirm.conversation.internal;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.context.ApplicationEventPublisher;

import com.flowtivo.tinfirm.agent.EffectiveSettings;
import com.flowtivo.tinfirm.agent.Settings;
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
 * What a turn would have pushed, had its conversation not written nothing (ADR-0126, decision 6;
 * {@code OutputTurnEnd.heldPushes}): a repository with new commits that is read-only for the cause {@code SHADOW}, or
 * that is writable and was not pushed (its trigger entered shadow mode while the turn ran, and its host dropped the
 * token), is a proposal {@code PUSH} whatever the turn's status and, after a turn that succeeded or was cancelled with
 * {@code open_change_request} on the agent, a proposal {@code CHANGE_REQUEST}. A repository that another cause makes
 * read-only, one without commits, one that was pushed and a conversation that acts record nothing. TEST FIXTURE ONLY.
 */
class OutputTurnEndShadowTest {

    private static final UUID COMPANY = UUID.randomUUID();

    private static final UUID SYSTEM = UUID.randomUUID();

    private static final UUID REPOSITORY = UUID.randomUUID();

    private static final UUID AGENT = UUID.randomUUID();

    private static final String BRANCH = "agent/shop-1-dev-1-abcdef";

    private final Proposals proposals = mock(Proposals.class);

    private final Systems systems = mock(Systems.class);

    private final Settings settings = mock(Settings.class);

    private final EffectiveSettings effective = mock(EffectiveSettings.class);

    private final SystemInfo github = mock(SystemInfo.class);

    private final TriggerPorts triggers = mock(TriggerPorts.class);

    private final OutputTurnEnd turnEnd = new OutputTurnEnd(mock(OutputService.class), mock(ChangeRequestStore.class),
            mock(ChangeRequestPolicy.class), systems, mock(RunReads.class), mock(ApplicationEventPublisher.class),
            proposals, triggers, settings);

    OutputTurnEndShadowTest() {
        when(github.id()).thenReturn(SYSTEM);
        when(github.kind()).thenReturn(SystemKind.GITHUB);
        when(systems.find(COMPANY, SYSTEM)).thenReturn(Optional.of(github));
        when(settings.effective(eq(COMPANY), eq(AGENT), any())).thenReturn(effective);
        when(effective.modeOf(SYSTEM, FixedTools.OPEN_CHANGE_REQUEST, ToolEffect.WRITE))
            .thenReturn(EffectiveSettings.ToolDecision.ASK);
        when(triggers.shadow(any())).thenAnswer(call -> call.<ConversationInfo>getArgument(0).shadow());
    }

    @Test
    void aShadowTurnsCommitsAreAPushAndAChangeRequestProposed() {
        ConversationInfo conversation = conversation(true);
        TurnEnded.TurnEnd end = end(conversation, RunStatus.SUCCEEDED, repository(TurnSource.ReadOnlyCause.SHADOW, 2));

        turnEnd.turnEnded(conversation, end);

        verify(proposals).heldPush(conversation, end.runId(), REPOSITORY, SYSTEM, "shop", BRANCH, 2, "0123abc");
        // Under ASK no approval is raised: the change request is a proposal like the push.
        verify(proposals).heldChangeRequest(conversation, end.runId(), REPOSITORY, SYSTEM, "pull request", "shop",
                BRANCH, 2, "0123abc");
    }

    @Test
    void withoutTheToolOnlyThePushIsProposed() {
        when(effective.modeOf(SYSTEM, FixedTools.OPEN_CHANGE_REQUEST, ToolEffect.WRITE))
            .thenReturn(EffectiveSettings.ToolDecision.NOT_ON_AGENT);
        ConversationInfo conversation = conversation(true);
        TurnEnded.TurnEnd end = end(conversation, RunStatus.CANCELLED, repository(TurnSource.ReadOnlyCause.SHADOW, 1));

        turnEnd.turnEnded(conversation, end);

        verify(proposals).heldPush(conversation, end.runId(), REPOSITORY, SYSTEM, "shop", BRANCH, 1, "0123abc");
        verify(proposals, never()).heldChangeRequest(any(), any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void aFailedShadowTurnsCommitsAreAPushProposedWithoutAChangeRequest() {
        // A host pushes a failed turn's commits too; a change request follows a turn that succeeded or was cancelled.
        ConversationInfo conversation = conversation(true);
        TurnEnded.TurnEnd end = end(conversation, RunStatus.FAILED, repository(TurnSource.ReadOnlyCause.SHADOW, 2));

        turnEnd.turnEnded(conversation, end);

        verify(proposals).heldPush(conversation, end.runId(), REPOSITORY, SYSTEM, "shop", BRANCH, 2, "0123abc");
        verify(proposals, never()).heldChangeRequest(any(), any(), any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void aPushDroppedWhenTheTriggerEnteredShadowModeIsProposed() {
        // The turn started live, with a writable workspace; the switch revoked its git token before the push.
        ConversationInfo conversation = conversation(true);
        TurnEnded.TurnEnd end = end(conversation, RunStatus.SUCCEEDED, writable(false, 3));

        turnEnd.turnEnded(conversation, end);

        verify(proposals).heldPush(conversation, end.runId(), REPOSITORY, SYSTEM, "shop", BRANCH, 3, "0123abc");
        verify(proposals).heldChangeRequest(conversation, end.runId(), REPOSITORY, SYSTEM, "pull request", "shop",
                BRANCH, 3, "0123abc");
    }

    @Test
    void aConversationHeldByItsTriggersSettingAloneIsProposedToo() {
        // Not marked yet (its firing raced with the switch): its trigger's setting holds it.
        ConversationInfo conversation = conversation(false);
        when(triggers.shadow(conversation)).thenReturn(true);
        TurnEnded.TurnEnd end = end(conversation, RunStatus.SUCCEEDED, writable(false, 1));

        turnEnd.turnEnded(conversation, end);

        verify(proposals).heldPush(conversation, end.runId(), REPOSITORY, SYSTEM, "shop", BRANCH, 1, "0123abc");
    }

    @Test
    void whatWouldNotHaveBeenPushedLiveIsNoProposal() {
        ConversationInfo shadow = conversation(true);
        // Read-only for another cause, without commits, pushed before the switch; and a conversation that acts.
        turnEnd.turnEnded(shadow, end(shadow, RunStatus.SUCCEEDED, repository(TurnSource.ReadOnlyCause.AGENT, 2)));
        turnEnd.turnEnded(shadow, end(shadow, RunStatus.SUCCEEDED, repository(TurnSource.ReadOnlyCause.SHADOW, 0)));
        turnEnd.turnEnded(shadow, end(shadow, RunStatus.SUCCEEDED, writable(true, 2)));
        ConversationInfo live = conversation(false);
        turnEnd.turnEnded(live, end(live, RunStatus.SUCCEEDED, repository(TurnSource.ReadOnlyCause.AGENT, 2)));
        turnEnd.turnEnded(live, end(live, RunStatus.SUCCEEDED, writable(false, 2)));

        verify(proposals, never()).heldPush(any(), any(), any(), any(), any(), any(), any(), any());
        verify(proposals, never()).heldChangeRequest(any(), any(), any(), any(), any(), any(), any(), any(), any());
    }

    private static TurnEnded.RepositoryResult repository(TurnSource.ReadOnlyCause cause, int commits) {
        return new TurnEnded.RepositoryResult(REPOSITORY, SYSTEM, null, "shop", BRANCH, true, false, "0123abc", commits,
                cause);
    }

    private static TurnEnded.RepositoryResult writable(boolean pushed, int commits) {
        return new TurnEnded.RepositoryResult(REPOSITORY, SYSTEM, null, "shop", BRANCH, false, pushed, "0123abc",
                commits, null);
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
                null, null, now, now, UUID.randomUUID(), UUID.randomUUID(), 0, BRANCH, shadow);
    }
}
