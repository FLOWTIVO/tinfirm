package com.flowtivo.tinfirm.diagnostics.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.atLeast;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import net.javacrumbs.shedlock.core.LockProvider;
import net.javacrumbs.shedlock.core.SimpleLock;
import tools.jackson.databind.json.JsonMapper;

import com.flowtivo.tinfirm.diagnostics.internal.CapturedError.Source;
import com.flowtivo.tinfirm.diagnostics.internal.ErrorReportStore.ReportRow;
import com.flowtivo.tinfirm.diagnostics.internal.ErrorReportStore.SettingsRow;
import com.flowtivo.tinfirm.shared.config.BuildInfo;
import com.flowtivo.tinfirm.shared.config.TinfirmProperties;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;

/**
 * ADR-0070: the scheduled delivery on a worker, against a destination of the JDK on the loopback and the store and
 * lock as mocks: one pass at a time on a replica, and a destination that stalls its answer does not keep the replica
 * from its later passes.
 */
class ErrorDeliveryTest {

    private static final Duration TIMEOUT = Duration.ofMillis(500);

    private static final String TIMED_OUT = "The destination localhost could not be reached: HttpTimeoutException";

    private final ErrorReportingSettings reporting = mock(ErrorReportingSettings.class);

    private final ErrorReportStore store = mock(ErrorReportStore.class);

    private final SystemTransactions transactions = mock(SystemTransactions.class);

    private final LockProvider locks = mock(LockProvider.class);

    private final SimpleLock lock = mock(SimpleLock.class);

    private final ReportRow row = new ReportRow(UUID.randomUUID(), "fp", Source.SERVER,
            "java.lang.IllegalStateException", "x", "errorreports.test", "Delivery test", null, "Java 25", List.of(),
            1, 0, Instant.parse("2026-10-27T09:00:00Z"), Instant.parse("2026-10-27T09:30:00Z"), "0.1.0", "0.1.0",
            null, null);

    private ErrorDestination destination;

    private ErrorDelivery delivery;

    @BeforeEach
    void start() throws IOException {
        destination = new ErrorDestination();
        Dsn dsn = destination.dsn();

        when(reporting.delivering()).thenReturn(true);
        when(reporting.destination()).thenReturn(dsn);
        when(reporting.proxy()).thenReturn(null);
        when(reporting.label()).thenReturn(null);
        when(transactions.instanceWide(any())).thenAnswer(call -> call.<Supplier<Object>>getArgument(0).get());
        when(locks.lock(any())).thenReturn(Optional.of(lock));
        when(lock.extend(any(), any())).thenReturn(Optional.of(lock));
        when(store.startDelivery(any())).thenReturn(true);
        when(store.settings()).thenReturn(new SettingsRow(UUID.randomUUID(), true, null, null, null, null, null,
                null));
        when(store.undelivered(anyInt())).thenReturn(List.of(row));
        BuildInfo build = mock(BuildInfo.class);
        when(build.version()).thenReturn("0.1.0");
        ErrorReportProperties properties = new ErrorReportProperties(null, dsn.raw(), null, null, 1000, 250,
                Duration.ofDays(90), 200, 20, 50, 100, Duration.ofMinutes(10), TIMEOUT);
        delivery = new ErrorDelivery(reporting, store, transactions, build, new TimeSource(Clock.systemUTC()),
                properties, JsonMapper.builder().build(), locks,
                new TinfirmProperties(URI.create("https://tinfirm.example"), Set.of(TinfirmProperties.WORKER_ROLE)));
    }

    @AfterEach
    void stop() {
        destination.close();
    }

    @Test
    void aStalledSendEndsAtTheDeadlineAndALaterAutomaticPassProceeds() {
        destination.stalls();

        delivery.scheduledDelivery();
        await().atMost(Duration.ofSeconds(5)).untilAsserted(() -> assertThat(destination.requests()).hasValue(1));
        // The send is in flight: a tick meanwhile is skipped, since one pass runs at a time on a replica.
        delivery.scheduledDelivery();

        // The stalled answer fails the send at the deadline, as a timeout, which ends the pass and frees the replica.
        await().atMost(Duration.ofSeconds(5)).untilAsserted(() -> verify(store).finishDelivery(any(), eq(TIMED_OUT),
                isNull()));
        verify(locks, times(1)).lock(any());
        assertThat(destination.requests()).as("the skipped tick reached neither the lock nor the destination")
                .hasValue(1);

        // A later tick runs its pass: the destination answers now, and the report is delivered.
        destination.answers(200, "{\"id\":\"x\"}".getBytes(StandardCharsets.UTF_8));
        await().atMost(Duration.ofSeconds(5)).untilAsserted(() -> {
            delivery.scheduledDelivery();
            verify(locks, atLeast(2)).lock(any());
        });
        await().atMost(Duration.ofSeconds(5)).untilAsserted(() -> verify(store, atLeastOnce())
            .delivered(eq(row.id()), eq(row.occurrences()), any()));
        verify(store, times(1)).finishDelivery(any(), eq(TIMED_OUT), isNull());
        assertThat(destination.requests().get()).isGreaterThanOrEqualTo(2);
    }
}
