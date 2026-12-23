package com.flowtivo.tinfirm.shared.time;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatNullPointerException;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;

import org.junit.jupiter.api.Test;

/** The one conversion of the stores' and the views' timestamps ({@link Timestamps}). */
class TimestampsTest {

    private static final Instant AT = Instant.parse("2026-12-22T08:15:30.123456Z");

    private final ResultSet rs = mock(ResultSet.class);

    @Test
    void anInstantIsWrittenInUtcToTheMicrosecond() {
        assertThat(Timestamps.ts(AT)).isEqualTo(OffsetDateTime.of(2026, 12, 22, 8, 15, 30, 123_456_000,
                ZoneOffset.UTC));
        assertThat(Timestamps.ts(AT).getOffset()).isEqualTo(ZoneOffset.UTC);
    }

    @Test
    void noInstantIsWrittenAsNull() {
        assertThat(Timestamps.ts(null)).isNull();
    }

    @Test
    void aColumnReadsAsTheInstantWhateverTheOffsetTheDriverGives() throws SQLException {
        when(rs.getObject("created_at", OffsetDateTime.class)).thenReturn(AT.atOffset(ZoneOffset.ofHours(2)));

        assertThat(Timestamps.instant(rs, "created_at")).isEqualTo(AT);
        assertThat(Timestamps.nullableInstant(rs, "created_at")).isEqualTo(AT);
    }

    @Test
    void aSqlNullIsNullOnlyWhereTheColumnMayBeNull() throws SQLException {
        assertThatNullPointerException().isThrownBy(() -> Timestamps.instant(rs, "ended_at"));
        assertThat(Timestamps.nullableInstant(rs, "ended_at")).isNull();
    }
}
