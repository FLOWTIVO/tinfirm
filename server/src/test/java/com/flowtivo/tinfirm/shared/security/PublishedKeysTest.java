package com.flowtivo.tinfirm.shared.security;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Set;

import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.shared.time.TimeSource;

/** How long a platform's keys are kept, and when they are read again; the verifiers' tests cover concurrent reads. */
class PublishedKeysTest {

    private Instant now = Instant.parse("2026-12-22T06:00:00Z");

    private final PublishedKeys<Set<String>> keys = new PublishedKeys<>(new TimeSource(new Clock() {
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
    }));

    /** What the platform answers next; it cannot be reached once they are used up. */
    private final Deque<Set<String>> answers = new ArrayDeque<>();

    private int reads;

    private @Nullable Set<String> keysFor(String id) {
        return keys.get(known -> known.contains(id), () -> {
            reads++;
            return answers.poll();
        });
    }

    @Test
    void keysAreKeptADay() {
        answers.add(Set.of("a"));
        assertThat(keysFor("a")).containsExactly("a");
        now = now.plus(PublishedKeys.KEPT);
        assertThat(keysFor("a")).containsExactly("a");
        assertThat(reads).isEqualTo(1);

        answers.add(Set.of("b"));
        now = now.plusSeconds(1);
        assertThat(keysFor("a")).containsExactly("b");
        assertThat(reads).isEqualTo(2);
    }

    @Test
    void anUnknownKeyReadsThemAgainAtMostOnceAMinute() {
        answers.add(Set.of("a"));
        assertThat(keysFor("a")).containsExactly("a");
        answers.add(Set.of("a", "b"));
        assertThat(keysFor("b")).containsExactly("a");
        now = now.plus(PublishedKeys.READ_AGAIN);
        assertThat(keysFor("b")).containsExactlyInAnyOrder("a", "b");
        assertThat(reads).isEqualTo(2);
    }

    @Test
    void staleKeysAreUsedWhileThePlatformCannotBeReached() {
        assertThat(keysFor("a")).isNull();
        answers.add(Set.of("a"));
        now = now.plus(PublishedKeys.READ_AGAIN);
        assertThat(keysFor("a")).containsExactly("a");
        now = now.plus(PublishedKeys.KEPT).plusSeconds(1);
        assertThat(keysFor("a")).containsExactly("a");
        assertThat(reads).isEqualTo(3);
    }
}
