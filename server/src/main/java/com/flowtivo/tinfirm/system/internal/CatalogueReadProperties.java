package com.flowtivo.tinfirm.system.internal;

import java.time.Duration;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * The settings of Tinfirm's own reads of MCP servers' catalogues ({@code tinfirm.system.*}, ADR-0134).
 *
 * @param catalogueReadInterval how long after a read of a catalogue Tinfirm reads it again by itself; zero switches its
 *                              own reads off, and a catalogue is then read at a refresh only
 */
@ConfigurationProperties("tinfirm.system")
record CatalogueReadProperties(@DefaultValue("PT6H") Duration catalogueReadInterval) {

    static final Duration SHORTEST = Duration.ofMinutes(5);

    CatalogueReadProperties {
        if (!catalogueReadInterval.isZero() && catalogueReadInterval.compareTo(SHORTEST) < 0) {
            throw new IllegalArgumentException("tinfirm.system.catalogue-read-interval is zero (off) or at least "
                    + SHORTEST);
        }
    }

    boolean on() {
        return !catalogueReadInterval.isZero();
    }
}
