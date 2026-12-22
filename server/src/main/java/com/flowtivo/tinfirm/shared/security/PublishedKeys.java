package com.flowtivo.tinfirm.shared.security;

import java.time.Duration;
import java.time.Instant;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.Predicate;
import java.util.function.Supplier;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.shared.time.TimeSource;

/**
 * The signing keys a platform publishes for its tokens (Google's, the Bot Framework's): kept a day; read again when
 * stale or for a key they lack, one read at a time and at most once a minute, so that no request, whatever its token,
 * makes Tinfirm call the platform more often, even while it cannot be reached. A stale set is used while it cannot be
 * read again: a token still needs a key the platform published.
 * <p>
 * The read runs outside any monitor (the security review of 2026-10-27, L9): while one thread reads, another that holds
 * a set verifies with it at once rather than waiting on the platform; only a thread with no set at all waits for the
 * read in flight, at most the time a read may take.
 *
 * @param <K> the platform's key set, with what its verifier needs besides
 */
public final class PublishedKeys<K> {

    static final Duration KEPT = Duration.ofDays(1);

    /** The keys are read at most this often, whatever asks: a stale set, a key it lacks, no set yet. */
    public static final Duration READ_AGAIN = Duration.ofMinutes(1);

    /** How long a verification without any key set waits for a read in flight. */
    private static final Duration WAIT_FOR_READ = Duration.ofSeconds(25);

    private record Kept<K>(K keys, Instant at) {
    }

    private volatile @Nullable Kept<K> kept;

    private volatile Instant read = Instant.EPOCH;

    private final ReentrantLock reading = new ReentrantLock();

    private final TimeSource time;

    public PublishedKeys(TimeSource time) {
        this.time = time;
    }

    /**
     * The keys to verify a token with, or null while none could be read.
     *
     * @param suffice whether the kept keys have the one the token names
     * @param fetch   reads the platform's keys; null when it cannot
     */
    public @Nullable K get(Predicate<K> suffice, Supplier<@Nullable K> fetch) {
        Kept<K> current = kept;
        if (!due(current, suffice, time.now())) {
            return keys(current);
        }
        boolean locked;
        try {
            locked = current == null ? reading.tryLock(WAIT_FOR_READ.toMillis(), TimeUnit.MILLISECONDS)
                    : reading.tryLock();
        }
        catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            return keys(kept);
        }
        if (!locked) {
            // Another thread reads them: this one goes on with what it holds.
            return keys(kept);
        }
        try {
            Instant now = time.now();
            if (due(kept, suffice, now) && !read.plus(READ_AGAIN).isAfter(now)) {
                read = now;
                K fetched = fetch.get();
                if (fetched != null) {
                    kept = new Kept<>(fetched, now);
                }
            }
            return keys(kept);
        }
        finally {
            reading.unlock();
        }
    }

    /** Whether the keys are to be read again: none yet, stale, or without the one asked for. */
    private static <K> boolean due(@Nullable Kept<K> current, Predicate<K> suffice, Instant now) {
        return current == null || current.at().plus(KEPT).isBefore(now) || !suffice.test(current.keys());
    }

    private static <K> @Nullable K keys(@Nullable Kept<K> kept) {
        return kept != null ? kept.keys() : null;
    }
}
