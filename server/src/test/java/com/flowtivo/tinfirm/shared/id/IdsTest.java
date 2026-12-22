package com.flowtivo.tinfirm.shared.id;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Locale;
import java.util.UUID;

import org.junit.jupiter.api.Test;

class IdsTest {

    private static final UUID ID = UUID.fromString("0190a0b1-c2d3-7e4f-8a5b-6c7d8e9f0a1b");

    @Test
    void aTextThatNamesNoIdIsNull() {
        assertThat(Ids.parse(ID.toString())).isEqualTo(ID);
        assertThat(Ids.parse(null)).isNull();
        assertThat(Ids.parse("")).isNull();
        assertThat(Ids.parse("not-a-uuid")).isNull();
    }

    @Test
    void theCanonicalFormIgnoresCaseAndTakesNoOtherSpelling() {
        assertThat(Ids.canonical(ID.toString())).isEqualTo(ID);
        assertThat(Ids.canonical(ID.toString().toUpperCase(Locale.ROOT))).isEqualTo(ID);
        assertThat(Ids.canonical(null)).isNull();
        assertThat(Ids.canonical("not-a-uuid")).isNull();
        assertThat(Ids.canonical(" " + ID)).isNull();
        // Both name an id for UUID.fromString, the second one in 36 characters.
        assertThat(Ids.canonical("1-2-3-4-5")).isNull();
        assertThat(Ids.canonical("0000000001-0002-0003-004-00000000005")).isNull();
    }
}
