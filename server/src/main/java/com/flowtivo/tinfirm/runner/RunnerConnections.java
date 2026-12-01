package com.flowtivo.tinfirm.runner;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.UUID;

import org.jspecify.annotations.Nullable;

/** The runner hosts connected to this server process (one replica: an accepted limit, PLATFORM.md §14). */
public interface RunnerConnections {

    boolean isConnected(UUID runnerHostId);

    /** The runner hosts connected to this process now. */
    Collection<UUID> connectedHostIds();

    /**
     * Whether the host is connected, has confirmed its capacity with {@code host.config.applied} on the current
     * connection, and answered within the last two heartbeat intervals (the server pings every interval). Only then may
     * runs be assigned to it (docs/archive/v1/CONVENTIONS.md §15.1, §15.7): a host that missed its pongs is cut off by
     * a network interruption more likely than not, and a run sent to it would wait for the interruption's end.
     */
    boolean isConfigured(UUID runnerHostId);

    /**
     * Closes the host's current connection as the keep-alive closes a silent one, unless a frame arrived on it after
     * {@code lastHeard}: the host's runs then wait for it for the reconnect grace, as after any disconnect. For the
     * reaper, which may notice a silent host before the keep-alive does.
     *
     * @return whether a connection was closed
     */
    boolean closeIfStillSilent(UUID runnerHostId, Instant lastHeard);

    /**
     * When the server last received a frame (a pong included) on the host's current connection; null when the host
     * is not connected. A host that talks is alive, whatever its heartbeats (docs/archive/v1/CONVENTIONS.md §15.1).
     */
    @Nullable Instant lastInbound(UUID runnerHostId);

    /**
     * The runner protocol version of the host's current connection (its {@code hello}), so that the module running work
     * sends each host the frames of its version; {@link RunnerMessages#PROTOCOL_V1} when the host is not connected.
     */
    int protocolVersion(UUID runnerHostId);

    /**
     * Whether the host's current connection implements an optional feature of protocol 2, which its {@code hello}
     * lists ({@link RunnerMessages#FEATURE_RUN_STEER}); false when the host is not connected.
     */
    boolean supports(UUID runnerHostId, String feature);

    /**
     * What the host reports about its health on its current connection (ADR-0117): its problems, none while it takes
     * runs, has not said otherwise on this connection, or is not connected. Kept with the connection, so that a
     * disconnect and a restart of the server forget it.
     */
    Health health(UUID runnerHostId);

    /**
     * A host's problems as its {@code host.health} named them, and since when (the host's {@code since}, never later
     * than the server received it); {@link #NONE} for a host that takes runs.
     */
    record Health(List<RunnerMessages.HostProblem> problems, @Nullable Instant since) {

        public static final Health NONE = new Health(List.of(), null);

        public Health {
            problems = List.copyOf(problems);
            since = problems.isEmpty() ? null : since;
        }

        /** Whether the host reports a problem, and so takes no run. */
        public boolean unhealthy() {
            return !problems.isEmpty();
        }
    }

    /**
     * Sends one frame if the host is connected. Returns false when it is not, or the send failed; callers rely on
     * accept timeouts, leases and the replay of pending commands on reconnect, never on delivery.
     */
    boolean send(UUID runnerHostId, RunnerMessages.Outbound message);
}
