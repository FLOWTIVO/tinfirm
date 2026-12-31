package com.flowtivo.tinfirm.governance.internal;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;

import org.mockito.ArgumentMatchers;

import com.flowtivo.tinfirm.conversation.Conversations;
import com.flowtivo.tinfirm.model.BudgetAlerts;
import com.flowtivo.tinfirm.model.ModelAccessChoice;
import com.flowtivo.tinfirm.model.ModelRelay;
import com.flowtivo.tinfirm.model.SpendLogs;
import com.flowtivo.tinfirm.run.RunInfo;
import com.flowtivo.tinfirm.run.RunReads;
import com.flowtivo.tinfirm.run.RunStatus;
import com.flowtivo.tinfirm.run.TurnReason;
import com.flowtivo.tinfirm.runner.RuntimeKind;
import com.flowtivo.tinfirm.shared.config.TinfirmProperties;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;

/**
 * A {@link SpendSync} over mocks for one finished or finishing run of a company, with a clock that stands still: the
 * run's times, its settlement as this worker claims it, and transactions that run their work and nothing more.
 */
abstract class SpendSyncBench {

    static final UUID COMPANY = UUID.randomUUID();

    static final UUID RUN = UUID.randomUUID();

    static final UUID PAYER = UUID.randomUUID();

    static final Instant NOW = Instant.parse("2026-12-15T10:00:00Z");

    static final Instant CREATED = NOW.minus(Duration.ofMinutes(5));

    static final Instant STARTED = NOW.minus(Duration.ofMinutes(4));

    final SystemTransactions transactions = mock(SystemTransactions.class);

    final SpendStore store = mock(SpendStore.class);

    final RunReads runs = mock(RunReads.class);

    final ModelRelay relay = mock(ModelRelay.class);

    final SpendLogs logs = mock(SpendLogs.class);

    final SpendProperties properties = new SpendProperties(Duration.ofMinutes(1),
            SpendProperties.Source.LITELLM, Duration.ofMinutes(2), Duration.ofHours(1));

    final SpendSync sync = new SpendSync(transactions, store, runs, mock(Conversations.class), relay,
            logs, mock(BudgetAlerts.class), mock(TriggerSpend.class), properties,
            new TinfirmProperties(URI.create("https://tinfirm.test"), Set.of("api")),
            new TimeSource(Clock.fixed(NOW, java.time.ZoneOffset.UTC)));

    SpendSyncBench() {
        // The listener's own transaction of the company: the work runs, nothing more.
        doAnswer(call -> {
            ((Runnable) call.getArgument(1)).run();
            return null;
        }).when(transactions).runInCompany(any(), any());
        when(transactions.inCompany(any(), ArgumentMatchers.<Supplier<Object>>any()))
            .thenAnswer(call -> ((Supplier<?>) call.getArgument(1)).get());
        when(transactions.unscoped(ArgumentMatchers.<Supplier<Object>>any()))
            .thenAnswer(call -> ((Supplier<?>) call.getArgument(0)).get());
        // The company's gateway keeps spend logs Tinfirm reads (SpendLogs.recorded), as LiteLLM does.
        when(logs.recorded(COMPANY)).thenReturn(true);
    }

    static RunInfo run(ModelAccessChoice access, RunStatus status, Instant finishedAt) {
        return new RunInfo(RUN, COMPANY, UUID.randomUUID(), "conv-1", UUID.randomUUID(), RuntimeKind.CLAUDE_CODE,
                TurnReason.FIRST, 1, UUID.randomUUID(), PAYER, access, status, UUID.randomUUID(), null, null, null,
                null, null, null, null, null, 1, CREATED, STARTED, finishedAt);
    }

    /** The run's pending settlement of this span, due now and claimed by this worker. */
    SpendStore.Settlement claimed(Instant started, Instant ended) {
        SpendStore.Settlement settlement = new SpendStore.Settlement(RUN, COMPANY, PAYER, started, ended, "PENDING", 0,
                NOW.minusSeconds(1), NOW.plus(Duration.ofMinutes(5)), null, null);
        when(store.due(NOW, SpendSync.BATCH)).thenReturn(List.of(new SpendStore.Due(COMPANY, RUN)));
        when(store.claim(eq(COMPANY), eq(List.of(RUN)), eq(NOW), any())).thenReturn(List.of(settlement));
        when(store.lockClaimed(eq(RUN), any())).thenReturn(Optional.of(settlement));
        return settlement;
    }
}
