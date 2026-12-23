package com.flowtivo.tinfirm.shared.web;

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import org.springframework.stereotype.Component;

/**
 * The per-address refusal limiter of the endpoints that verify each request themselves (the security review of
 * 2026-10-27, L6): Slack's events and interactivity, and the webhooks. A client address with more than
 * {@value #REFUSALS_PER_MINUTE} requests refused for a system in the last minute is answered {@code 429} at once,
 * before its body is read, the system looked up or a signature computed. Keyed by the system id in its canonical form
 * ({@code UUID.toString()}), so that no spelling of the id escapes it. Verified requests never count. In memory, per
 * replica: a sliding minute of instants per key.
 */
@Component
public class InboundRefusals {

    public static final int REFUSALS_PER_MINUTE = 60;

    private static final long MINUTE = 60_000;

    /** Keys kept before the stale ones are swept. */
    private static final int SWEEP_AT = 10_000;

    private final Map<String, Deque<Long>> refusals = new ConcurrentHashMap<>();

    /** Whether the address was refused more than its share for the system within the last minute. */
    public boolean flooded(UUID systemId, String address, long now) {
        Deque<Long> times = refusals.get(systemId + "|" + address);
        if (times == null) {
            return false;
        }
        synchronized (times) {
            prune(times, now);
            return times.size() > REFUSALS_PER_MINUTE;
        }
    }

    /** A refusal of the address for the system. */
    public void refused(UUID systemId, String address, long now) {
        sweep(now);
        Deque<Long> times = refusals.computeIfAbsent(systemId + "|" + address, key -> new ArrayDeque<>());
        synchronized (times) {
            prune(times, now);
            if (times.size() <= REFUSALS_PER_MINUTE) {
                times.addLast(now);
            }
        }
    }

    private static void prune(Deque<Long> times, long now) {
        while (!times.isEmpty() && now - times.peekFirst() >= MINUTE) {
            times.pollFirst();
        }
    }

    private void sweep(long now) {
        if (refusals.size() < SWEEP_AT) {
            return;
        }
        refusals.entrySet().removeIf(entry -> {
            synchronized (entry.getValue()) {
                prune(entry.getValue(), now);
                return entry.getValue().isEmpty();
            }
        });
    }
}
