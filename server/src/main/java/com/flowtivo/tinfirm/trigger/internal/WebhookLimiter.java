package com.flowtivo.tinfirm.trigger.internal;

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;
import java.util.OptionalInt;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.shared.web.InboundRefusals;

/**
 * A webhook system's rates in this replica (the package 5 contract, §5.12, open point 11), in the order the inbox
 * applies them so that nobody without the secret spends the sender's rate (C1):
 * <ol>
 * <li>a client address with more than {@value InboundRefusals#REFUSALS_PER_MINUTE} refused deliveries for the system in
 * the last minute is refused at once ({@code 429}), before anything else ({@link InboundRefusals}): the flood of a
 * stranger who learned the URL, counted apart from the sender's deliveries;</li>
 * <li>only a verified delivery counts toward the system's deliveries a minute ({@code 429} with {@code Retry-After}).</li>
 * </ol>
 * Also the audit's pace: {@code webhook.refused} once a minute per system and reason, with the count since. In memory,
 * per replica, as package 2's {@code LoginThrottle} is: a sliding minute of instants per key.
 */
@Component
class WebhookLimiter {

    private static final long MINUTE = 60_000;

    private final InboundRefusals refusals;

    private final Map<UUID, Deque<Long>> deliveries = new ConcurrentHashMap<>();

    private final Map<String, long[]> audits = new ConcurrentHashMap<>();

    WebhookLimiter(InboundRefusals refusals) {
        this.refusals = refusals;
    }

    /** Whether the client address was refused more than its share for the system within the last minute. */
    boolean flooded(UUID systemId, String address, long now) {
        return refusals.flooded(systemId, address, now);
    }

    /** A refusal of the client address for the system. */
    void refused(UUID systemId, String address, long now) {
        refusals.refused(systemId, address, now);
    }

    /**
     * A verified delivery to the system, counted when admitted: empty when it is, else the seconds until it would be.
     */
    OptionalInt admit(UUID systemId, int perMinute, long now) {
        Deque<Long> times = deliveries.computeIfAbsent(systemId, key -> new ArrayDeque<>());
        synchronized (times) {
            prune(times, now);
            if (times.size() < perMinute) {
                times.addLast(now);
                return OptionalInt.empty();
            }
            long oldest = times.peekFirst() != null ? times.peekFirst() : now;
            return OptionalInt.of((int) Math.max(1, (oldest + MINUTE - now + 999) / 1000));
        }
    }

    /**
     * A refusal to audit, once a minute per system and reason: the count to audit now (this one and those since the
     * last audit), or empty while the minute runs.
     */
    OptionalInt toAudit(UUID systemId, String reason, long now) {
        long[] state = audits.computeIfAbsent(systemId + "|" + reason, key -> new long[] { Long.MIN_VALUE, 0 });
        synchronized (state) {
            state[1]++;
            if (state[0] != Long.MIN_VALUE && now - state[0] < MINUTE) {
                return OptionalInt.empty();
            }
            int count = (int) state[1];
            state[0] = now;
            state[1] = 0;
            return OptionalInt.of(count);
        }
    }

    private static void prune(Deque<Long> times, long now) {
        while (!times.isEmpty() && now - times.peekFirst() >= MINUTE) {
            times.pollFirst();
        }
    }
}
