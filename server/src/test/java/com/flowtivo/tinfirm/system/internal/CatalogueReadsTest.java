package com.flowtivo.tinfirm.system.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;

import java.time.Duration;

import org.junit.jupiter.api.Test;

/** How long Tinfirm's own reads of a catalogue wait (ADR-0134). */
class CatalogueReadsTest {

    private static final Duration INTERVAL = Duration.ofHours(6);

    @Test
    void failuresWaitLongerEachTimeUpToTheInterval() {
        assertThat(CatalogueReads.backoff(1, INTERVAL, null)).isEqualTo(Duration.ofMinutes(5));
        assertThat(CatalogueReads.backoff(2, INTERVAL, null)).isEqualTo(Duration.ofMinutes(10));
        assertThat(CatalogueReads.backoff(7, INTERVAL, null)).isEqualTo(Duration.ofMinutes(320));
        assertThat(CatalogueReads.backoff(8, INTERVAL, null)).isEqualTo(INTERVAL);
        assertThat(CatalogueReads.backoff(Integer.MAX_VALUE, INTERVAL, null)).isEqualTo(INTERVAL);
        assertThat(CatalogueReads.backoff(3, Duration.ofMinutes(5), null)).isEqualTo(Duration.ofMinutes(5));
    }

    @Test
    void aRetryAfterIsFollowedUpToTheInterval() {
        assertThat(CatalogueReads.backoff(1, INTERVAL, Duration.ofHours(1))).isEqualTo(Duration.ofHours(1));
        assertThat(CatalogueReads.backoff(1, INTERVAL, Duration.ofSeconds(1))).isEqualTo(Duration.ofMinutes(5));
        assertThat(CatalogueReads.backoff(1, INTERVAL, Duration.ofDays(9))).isEqualTo(INTERVAL);
    }

    @Test
    void theIntervalIsOffOrAtLeastFiveMinutes() {
        assertThat(new CatalogueReadProperties(Duration.ZERO).on()).isFalse();
        assertThat(new CatalogueReadProperties(Duration.ofMinutes(5)).on()).isTrue();
        assertThatIllegalArgumentException().isThrownBy(() -> new CatalogueReadProperties(Duration.ofMinutes(4)));
        assertThatIllegalArgumentException().isThrownBy(() -> new CatalogueReadProperties(Duration.ofHours(-1)));
    }
}
