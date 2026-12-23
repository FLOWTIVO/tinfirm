package com.flowtivo.tinfirm.shared.text;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class SlugsTest {

    @Test
    void aSlugKeepsLowerCaseAsciiLettersAndDigits() {
        assertThat(Slugs.of("SHOP-123")).isEqualTo("shop-123");
        assertThat(Slugs.of("owner/repo#57")).isEqualTo("owner-repo-57");
        assertThat(Slugs.of("Ärger über Ölpreise")).isEqualTo("arger-uber-olpreise");
        assertThat(Slugs.of("  Vývojář!  ")).isEqualTo("vyvojar");
        assertThat(Slugs.of("--")).isEmpty();
        assertThat(Slugs.of("")).isEmpty();
    }

    @Test
    void theNamedCharactersAreTrimmedAtBothEndsOnly() {
        assertThat(Slugs.trim("-.a-.b.-", "-.")).isEqualTo("a-.b");
        assertThat(Slugs.trim("-.a-.b.-", "-")).isEqualTo(".a-.b.");
        assertThat(Slugs.trim("---", "-")).isEmpty();
    }
}
