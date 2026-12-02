package com.flowtivo.tinfirm.audit.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.context.properties.source.MapConfigurationPropertySource;

/**
 * The anchor's sink as the configuration binds it (ADR-0111): unset or empty, the default, is not decided yet and
 * writes nothing; {@code none}, as before, is decided and writes nothing; any other sink still needs its key.
 */
class AuditAnchorPropertiesTest {

    private static AuditAnchorProperties bind(Map<String, String> settings) {
        return new Binder(new MapConfigurationPropertySource(settings)).bindOrCreate("tinfirm.audit.anchor",
                AuditAnchorProperties.class);
    }

    @Test
    void anUnsetOrEmptySinkIsNotDecidedAndWritesNothing() {
        for (Map<String, String> settings : List.of(Map.<String, String>of(),
                Map.of("tinfirm.audit.anchor.sink", ""))) {
            AuditAnchorProperties properties = bind(settings);
            assertThat(properties.sink()).as("%s", settings).isNull();
            assertThat(properties.decided()).isFalse();
            assertThat(properties.sinkOrNone()).isEqualTo(AuditAnchorProperties.Sink.NONE);
        }
    }

    @Test
    void noneIsDecidedAndASinkStillNeedsItsKey() {
        for (String none : List.of("none", "NONE")) {
            AuditAnchorProperties properties = bind(Map.of("tinfirm.audit.anchor.sink", none));
            assertThat(properties.sink()).isEqualTo(AuditAnchorProperties.Sink.NONE);
            assertThat(properties.decided()).isTrue();
            assertThat(properties.sinkOrNone()).isEqualTo(AuditAnchorProperties.Sink.NONE);
        }
        assertThatThrownBy(() -> bind(Map.of("tinfirm.audit.anchor.sink", "syslog")))
            .rootCause()
            .hasMessageContaining("TINFIRM_AUDIT_ANCHOR_ACTIVE_KEY");
    }
}
