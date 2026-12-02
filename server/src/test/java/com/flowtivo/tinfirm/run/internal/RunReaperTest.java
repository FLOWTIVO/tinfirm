package com.flowtivo.tinfirm.run.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Supplier;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.util.unit.DataSize;

import com.flowtivo.tinfirm.model.ModelRelay;
import com.flowtivo.tinfirm.run.RunStatus;
import com.flowtivo.tinfirm.runner.RunnerConnections;
import com.flowtivo.tinfirm.runner.RunnerProperties;
import com.flowtivo.tinfirm.shared.config.TinfirmProperties;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;

/**
 * The reaper and a host's silence (the test report's R20-9): a run whose lease expired is lost only when its host is
 * gone. A host that is still connected but silent, a network interruption the keep-alive has not noticed yet, gets the
 * reconnect grace and its connection closed, whichever of the two notices first.
 */
class RunReaperTest {

    private static final Instant NOW = Instant.parse("2026-12-01T10:00:00Z");

    private static final RunnerProperties PROPERTIES = new RunnerProperties(Duration.ofSeconds(30),
            Duration.ofSeconds(10), 1_048_576, Duration.ofMinutes(2), Duration.ofMinutes(10), 4,
            DataSize.ofMegabytes(64), 50, 200, 20, 200, 500);

    private final RunStore runs = mock(RunStore.class);

    private final RunLocks locks = mock(RunLocks.class);

    private final RunCompletion completion = mock(RunCompletion.class);

    private final SystemTransactions transactions = mock(SystemTransactions.class);

    private final RunnerConnections connections = mock(RunnerConnections.class);

    private final TinfirmProperties tinfirm = mock(TinfirmProperties.class);

    private final RunReaper reaper = new RunReaper(runs, locks, completion, mock(ModelRelay.class), transactions,
            connections, PROPERTIES, tinfirm, new TimeSource(Clock.fixed(NOW, ZoneOffset.UTC)));

    private final UUID companyId = UUID.randomUUID();

    private final UUID hostId = UUID.randomUUID();

    private final RunStore.RunRow run = mock(RunStore.RunRow.class);

    @BeforeEach
    @SuppressWarnings("unchecked")
    void anExpiredRun() {
        UUID runId = UUID.randomUUID();
        when(transactions.unscoped(any())).thenAnswer(call -> ((Supplier<Object>) call.getArgument(0)).get());
        org.mockito.Mockito.doAnswer(call -> {
            ((Runnable) call.getArgument(1)).run();
            return null;
        }).when(transactions).runInCompany(eq(companyId), any());
        when(runs.leaseExpired(any(), anyInt())).thenReturn(List.of(new RunStore.RunRef(runId, companyId)));
        when(locks.lock(runId)).thenReturn(Optional.of(run));
        when(run.id()).thenReturn(runId);
        when(run.epoch()).thenReturn(1L);
        when(run.status()).thenReturn(RunStatus.RUNNING);
        when(run.leaseExpiresAt()).thenReturn(NOW.minusSeconds(1));
        when(run.runnerHostId()).thenReturn(hostId);
        when(run.conversationKey()).thenReturn("builder-1");
    }

    @Test
    void aHostThatTalksRenewsTheLease() {
        when(connections.lastInbound(hostId)).thenReturn(NOW.minusSeconds(5));

        reaper.expireLeases();

        verify(runs).renewLease(run.id(), 1L, hostId, NOW.plus(PROPERTIES.leaseTtl()));
        verify(completion, never()).lose(any(), any(), anyString());
        verify(connections, never()).closeIfStillSilent(any(), any());
    }

    @Test
    void aConnectedButSilentHostGetsTheReconnectGraceAndItsConnectionClosed() {
        Instant heard = NOW.minusSeconds(31);
        when(connections.lastInbound(hostId)).thenReturn(heard);
        when(connections.closeIfStillSilent(hostId, heard)).thenReturn(true);

        reaper.expireLeases();

        verify(completion, never()).lose(any(), any(), anyString());
        verify(runs).renewLease(run.id(), 1L, hostId, NOW.plus(PROPERTIES.reconnectGrace()));
        verify(connections, times(1)).closeIfStillSilent(hostId, heard);
    }

    @Test
    void aRunIsLostOnlyOnceItsHostIsGone() {
        when(connections.lastInbound(hostId)).thenReturn(null);

        reaper.expireLeases();

        verify(completion).lose(eq(run), eq(LostCause.LEASE_EXPIRED), anyString());
        verify(runs, never()).renewLease(any(), anyLong(), any(), any());
        verify(connections, never()).closeIfStillSilent(any(), any());
    }

    @Test
    void aRunWhoseLeaseIsNoLongerExpiredUnderItsLockIsLeftAlone() {
        when(run.leaseExpiresAt()).thenReturn(NOW.plusSeconds(10));

        reaper.expireLeases();

        verify(completion, never()).lose(any(), any(), anyString());
        assertThat(org.mockito.Mockito.mockingDetails(runs).getInvocations())
            .noneMatch(call -> call.getMethod().getName().equals("renewLease"));
    }
}
