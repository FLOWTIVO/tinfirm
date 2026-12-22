package com.flowtivo.tinfirm.diagnostics.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.diagnostics.internal.SentryTransport.Failed;
import com.flowtivo.tinfirm.diagnostics.internal.SentryTransport.RateLimited;
import com.flowtivo.tinfirm.diagnostics.internal.SentryTransport.Sent;

/**
 * ADR-0070: one send to a destination that speaks Sentry's protocol, against a host of the JDK on the loopback: the
 * answer's status decides the result, and the configured timeout bounds the whole answer, its body included.
 */
class SentryTransportTest {

    private static final Instant NOW = Instant.parse("2026-10-27T10:00:00Z");

    private static final Duration TIMEOUT = Duration.ofMillis(500);

    private ErrorDestination destination;

    private Dsn dsn;

    @BeforeEach
    void start() throws IOException {
        destination = new ErrorDestination();
        dsn = destination.dsn();
    }

    @AfterEach
    void stop() {
        destination.close();
    }

    @Test
    void aDestinationThatStallsItsBodyAfterTheHeadersFailsAsATimeoutAtTheDeadline() {
        destination.stalls();
        SentryTransport transport = new SentryTransport(null, TIMEOUT);

        long started = System.nanoTime();
        SentryTransport.Result result = transport.send(dsn, "envelope".getBytes(StandardCharsets.UTF_8), "0.1.0",
                NOW);
        Duration took = Duration.ofNanos(System.nanoTime() - started);

        // The request's own timeout bounds the headers only; the body's deadline ended the call, as a timeout.
        assertThat(result).isEqualTo(new Failed("The destination localhost could not be reached: "
                + "HttpTimeoutException"));
        assertThat(took).as("the send returned at the deadline, not when the destination let go")
            .isLessThan(Duration.ofSeconds(5));
        assertThat(destination.requests()).hasValue(1);
    }

    @Test
    void aSuccessIsSentWhateverTheBodyAndAnAnswerLargerThanTheTransportReadsIsStillItsStatus() {
        SentryTransport transport = new SentryTransport(null, TIMEOUT);
        byte[] envelope = "envelope".getBytes(StandardCharsets.UTF_8);

        destination.answers(200, "{\"id\":\"x\"}".getBytes(StandardCharsets.UTF_8));
        assertThat(transport.send(dsn, envelope, "0.1.0", NOW)).isEqualTo(new Sent());

        // A body past the transport's limit is cut off and dropped: the status is all it needs.
        byte[] large = new byte[256 * 1024];
        Arrays.fill(large, (byte) 'a');
        destination.answers(200, large);
        assertThat(transport.send(dsn, envelope, "0.1.0", NOW)).isEqualTo(new Sent());

        destination.answers(503, new byte[0]);
        assertThat(transport.send(dsn, envelope, "0.1.0", NOW))
            .isEqualTo(new Failed("The destination localhost answered 503"));
    }

    @Test
    void aRateLimitWaitsItsRetryAfterAMinuteWithoutOne() {
        SentryTransport transport = new SentryTransport(null, TIMEOUT);
        byte[] envelope = "envelope".getBytes(StandardCharsets.UTF_8);

        destination.answersRetryAfter(429, "120");
        assertThat(transport.send(dsn, envelope, "0.1.0", NOW)).isEqualTo(new RateLimited(NOW.plusSeconds(120)));

        destination.answers(429, new byte[0]);
        assertThat(transport.send(dsn, envelope, "0.1.0", NOW)).isEqualTo(new RateLimited(NOW.plusSeconds(60)));
    }
}
