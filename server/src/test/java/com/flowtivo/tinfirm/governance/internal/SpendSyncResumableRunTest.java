package com.flowtivo.tinfirm.governance.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;

import org.junit.jupiter.api.Test;
import org.mockito.ArgumentMatchers;

import com.flowtivo.tinfirm.conversation.Conversations;
import com.flowtivo.tinfirm.model.BudgetAlerts;
import com.flowtivo.tinfirm.model.ModelAccessChoice;
import com.flowtivo.tinfirm.model.ModelEvents;
import com.flowtivo.tinfirm.model.ModelRelay;
import com.flowtivo.tinfirm.model.SpendLogs;
import com.flowtivo.tinfirm.run.RunEvents;
import com.flowtivo.tinfirm.run.RunInfo;
import com.flowtivo.tinfirm.run.RunReads;
import com.flowtivo.tinfirm.run.RunStatus;
import com.flowtivo.tinfirm.run.RunTokens;
import com.flowtivo.tinfirm.run.TurnReason;
import com.flowtivo.tinfirm.runner.RuntimeKind;
import com.flowtivo.tinfirm.shared.config.TinfirmProperties;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;

/**
 * A run lost by lease expiry, which its host may still bring back within the resume window and which then ends again
 * (CONVENTIONS §15.12, step 1): its settlement is never due before the window closed, a subscription's run included,
 * which a worker settles then from its tokens; a settlement claimed while the run may still come back waits; and the
 * run's resumption drops its pending settlement, so that its last end settles all it used. {@code run_spend} is
 * written once.
 */
class SpendSyncResumableRunTest {

    private static final UUID COMPANY = UUID.randomUUID();

    private static final UUID RUN = UUID.randomUUID();

    private static final UUID PAYER = UUID.randomUUID();

    private static final Instant NOW = Instant.parse("2026-12-15T10:00:00Z");

    private static final Instant CREATED = NOW.minus(Duration.ofMinutes(5));

    private static final Instant STARTED = NOW.minus(Duration.ofMinutes(4));

    private static final Instant LOST = NOW.minus(Duration.ofSeconds(10));

    /** The end of the resume window, ten minutes after the loss. */
    private static final Instant RESUMABLE = LOST.plus(Duration.ofMinutes(10));

    /** The window and a minute: a resumption decided at its last moment has committed. */
    private static final Instant AFTER_WINDOW = RESUMABLE.plus(Duration.ofMinutes(1));

    private final SystemTransactions transactions = mock(SystemTransactions.class);

    private final SpendStore store = mock(SpendStore.class);

    private final RunReads runs = mock(RunReads.class);

    private final ModelRelay relay = mock(ModelRelay.class);

    private final SpendLogs logs = mock(SpendLogs.class);

    private final SpendProperties properties = new SpendProperties(Duration.ofMinutes(1),
            SpendProperties.Source.LITELLM, Duration.ofMinutes(2), Duration.ofHours(1));

    private final SpendSync sync = new SpendSync(transactions, store, runs, mock(Conversations.class), relay,
            logs, mock(BudgetAlerts.class), mock(TriggerSpend.class), properties,
            new TinfirmProperties(URI.create("https://tinfirm.test"), Set.of("api")),
            new TimeSource(Clock.fixed(NOW, java.time.ZoneOffset.UTC)));

    SpendSyncResumableRunTest() {
        doAnswer(call -> {
            ((Runnable) call.getArgument(1)).run();
            return null;
        }).when(transactions).runInCompany(any(), any());
        when(transactions.inCompany(any(), ArgumentMatchers.<Supplier<Object>>any()))
            .thenAnswer(call -> ((Supplier<?>) call.getArgument(1)).get());
        when(transactions.unscoped(ArgumentMatchers.<Supplier<Object>>any()))
            .thenAnswer(call -> ((Supplier<?>) call.getArgument(0)).get());
        when(logs.recorded(COMPANY)).thenReturn(true);
    }

    private static RunInfo run(ModelAccessChoice access, RunStatus status, Instant finishedAt) {
        return new RunInfo(RUN, COMPANY, UUID.randomUUID(), "conv-1", UUID.randomUUID(), RuntimeKind.CLAUDE_CODE,
                TurnReason.FIRST, 1, UUID.randomUUID(), PAYER, access, status, UUID.randomUUID(), null, null, null,
                null, null, null, null, null, 1, CREATED, STARTED, finishedAt);
    }

    private void lost(ModelAccessChoice access) {
        when(runs.find(COMPANY, RUN)).thenReturn(Optional.of(run(access, RunStatus.LOST, LOST)));
        when(runs.resumableUntil(COMPANY, RUN)).thenReturn(Optional.of(RESUMABLE));
    }

    /** The run's pending settlement, due now and claimed by this worker. */
    private SpendStore.Settlement claimed() {
        SpendStore.Settlement settlement = new SpendStore.Settlement(RUN, COMPANY, PAYER, STARTED, LOST, "PENDING", 0,
                NOW.minusSeconds(1), NOW.plus(Duration.ofMinutes(5)), null, null);
        when(store.due(NOW, SpendSync.BATCH)).thenReturn(List.of(new SpendStore.Due(COMPANY, RUN)));
        when(store.claim(eq(COMPANY), eq(List.of(RUN)), eq(NOW), any())).thenReturn(List.of(settlement));
        when(store.lockClaimed(eq(RUN), any())).thenReturn(Optional.of(settlement));
        return settlement;
    }

    @Test
    void aBudgetsRunLostByLeaseExpiryIsDueOnlyAfterItsResumeWindow() {
        lost(new ModelAccessChoice.Budget());
        when(relay.usage(COMPANY, RUN)).thenReturn(new ModelRelay.RelayUsage(1, 10, 20));

        sync.runEnded(new RunEvents.RunEnded(COMPANY, RUN, UUID.randomUUID(), RunStatus.LOST));
        verify(store).pending(COMPANY, RUN, PAYER, STARTED, LOST, AFTER_WINDOW);

        // A request counted late moves it no earlier.
        sync.relayRequestCounted(new ModelEvents.RelayRequestCounted(COMPANY, RUN));
        verify(store).pendingOrDue(COMPANY, RUN, PAYER, STARTED, LOST, AFTER_WINDOW);
    }

    @Test
    void aSubscriptionsRunLostByLeaseExpiryIsPendingNotSettledAtOnce() {
        lost(new ModelAccessChoice.Subscription(UUID.randomUUID(), "claude"));
        when(runs.tokens(COMPANY, RUN)).thenReturn(Optional.of(new RunTokens("claude-x", 100, 10, 5, 1, null, null,
                CREATED, STARTED, LOST)));

        sync.runEnded(new RunEvents.RunEnded(COMPANY, RUN, UUID.randomUUID(), RunStatus.LOST));

        verify(store).pending(COMPANY, RUN, PAYER, STARTED, LOST, AFTER_WINDOW);
        verify(store, never()).settledAtOnce(any(), any(), any(), any(), any(), any());
        verify(store, never()).insert(any());
    }

    @Test
    void aSettlementClaimedWhileItsRunMayStillComeBackWaitsForTheWindow() {
        lost(new ModelAccessChoice.Budget());
        claimed();

        assertThat(sync.syncDue()).isZero();

        verify(store).postpone(eq(RUN), any(), eq(AFTER_WINDOW));
        verify(store, never()).settle(any(), any());
        verify(store, never()).insert(any());
        verify(store, never()).retry(any(), anyInt(), any(), any(), any());
        verifyNoInteractions(logs);
    }

    @Test
    void aSubscriptionsLostRunSettlesFromItsTokensOnceItsWindowClosed() {
        when(runs.find(COMPANY, RUN)).thenReturn(Optional.of(run(
                new ModelAccessChoice.Subscription(UUID.randomUUID(), "claude"), RunStatus.LOST, LOST)));
        when(runs.resumableUntil(COMPANY, RUN)).thenReturn(Optional.empty());
        when(runs.tokens(COMPANY, RUN)).thenReturn(Optional.of(new RunTokens("claude-x", 100, 10, 5, 1, null, null,
                CREATED, STARTED, LOST)));
        claimed();

        assertThat(sync.syncDue()).isEqualTo(1);

        verify(store).insert(argThat(row -> row.runId().equals(RUN) && row.model().equals("claude-x")
                && row.requests() == 0 && row.inputTokens() == 100 && row.outputTokens() == 10
                && row.cachedInputTokens() == 5 && row.cacheWriteTokens() == 1 && row.costUsd() == null
                && row.source().equals("SUBSCRIPTION") && row.endedAt().equals(LOST)));
        verify(store).settle(RUN, NOW);
        verifyNoInteractions(logs);
        verify(relay, never()).usageByModel(any(), any(UUID.class));
    }

    @Test
    void aClaimedRunThatRunsAgainBeforeItsRowsAreWrittenIsPostponedNotSettled() {
        claimed();
        // Settled from the relay's count (an hour after its end), but resumed meanwhile: RUNNING when the rows are
        // written.
        when(runs.find(COMPANY, RUN))
            .thenReturn(Optional.of(run(new ModelAccessChoice.Budget(), RunStatus.LOST, LOST)))
            .thenReturn(Optional.of(run(new ModelAccessChoice.Budget(), RunStatus.RUNNING, null)));
        SpendStore.Settlement late = new SpendStore.Settlement(RUN, COMPANY, PAYER, STARTED,
                NOW.minus(Duration.ofMinutes(61)), "PENDING", 0, NOW.minusSeconds(1), NOW.plus(Duration.ofMinutes(5)),
                null, null);
        when(store.claim(eq(COMPANY), eq(List.of(RUN)), eq(NOW), any())).thenReturn(List.of(late));
        when(relay.usageByModel(COMPANY, RUN))
            .thenReturn(List.of(new ModelRelay.ModelUsage("claude-x", "key", 1, 100, 10, 0, 0)));
        when(logs.prices(COMPANY)).thenReturn(Map.of());

        assertThat(sync.syncDue()).isZero();

        verify(store).postpone(eq(RUN), any(), eq(NOW.plus(Duration.ofMinutes(2))));
        verify(store, never()).insert(any());
        verify(store, never()).settle(any(), any());
    }

    @Test
    void aResumptionDropsTheRunsPendingSettlement() {
        sync.runResumed(new RunEvents.RunResumed(COMPANY, RUN, UUID.randomUUID()));

        verify(store).forgetPending(RUN);
    }
}
