package com.flowtivo.tinfirm.runner.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.UUID;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.util.unit.DataSize;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.WebSocketSession;

import com.flowtivo.tinfirm.runner.ConnectedHost;
import com.flowtivo.tinfirm.runner.RunnerProperties;

/**
 * A host that stops answering (a network interruption, which keeps the TCP session open): it takes no new run once it
 * missed a pong, and the reaper may close its connection, unless it spoke again since the reaper looked.
 */
class RunnerConnectionRegistryTest {

    private static final RunnerProperties PROPERTIES = new RunnerProperties(Duration.ofSeconds(30),
            Duration.ofSeconds(10), 1_048_576, Duration.ofMinutes(2), Duration.ofMinutes(10), 4,
            DataSize.ofMegabytes(64), 50, 200, 20, 200, 500);

    private final MovingClock clock = new MovingClock(Instant.parse("2026-12-01T10:00:00Z"));

    private final RunnerConnectionRegistry registry = new RunnerConnectionRegistry(null, PROPERTIES, clock);

    private final UUID hostId = UUID.randomUUID();

    private final WebSocketSession session = mock(WebSocketSession.class);

    @BeforeEach
    void connect() {
        when(session.getId()).thenReturn("session-1");
        when(session.isOpen()).thenReturn(true);
        registry.register(new ConnectedHost(hostId, UUID.randomUUID(), 2), session);
        registry.markConfigured(hostId, "session-1");
    }

    @Test
    void aHostThatMissedAPongTakesNoRunUntilItAnswersAgain() {
        assertThat(registry.isConfigured(hostId)).isTrue();

        clock.advance(Duration.ofSeconds(19));
        assertThat(registry.isConfigured(hostId)).as("one interval late is normal").isTrue();

        clock.advance(Duration.ofSeconds(2));
        assertThat(registry.isConfigured(hostId)).as("silent for two intervals").isFalse();
        assertThat(registry.isConnected(hostId)).as("still connected: the keep-alive closes it later").isTrue();

        registry.markInbound(hostId, "session-1");
        assertThat(registry.isConfigured(hostId)).isTrue();
    }

    @Test
    void theReaperClosesASilentConnectionUnlessTheHostSpokeSinceItLooked() throws Exception {
        Instant heard = registry.lastInbound(hostId);
        clock.advance(Duration.ofSeconds(31));

        // A frame arrived after the reaper read the last one: the host is alive, nothing is closed.
        registry.markInbound(hostId, "session-1");
        assertThat(registry.closeIfStillSilent(hostId, heard)).isFalse();
        verify(session, never()).close(any());
        assertThat(registry.isConnected(hostId)).isTrue();

        Instant again = registry.lastInbound(hostId);
        clock.advance(Duration.ofSeconds(31));
        assertThat(registry.closeIfStillSilent(hostId, again)).isTrue();
        verify(session).close(CloseStatus.SESSION_NOT_RELIABLE);
        assertThat(registry.isConnected(hostId)).isFalse();
        assertThat(registry.closeIfStillSilent(hostId, again)).as("already gone").isFalse();
    }

    /** A clock the test moves. */
    private static final class MovingClock extends Clock {

        private Instant now;

        MovingClock(Instant now) {
            this.now = now;
        }

        void advance(Duration duration) {
            now = now.plus(duration);
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return now;
        }
    }
}
