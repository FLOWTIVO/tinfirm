package com.flowtivo.tinfirm.shared.level;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.Test;

/**
 * The levels and hostings of ADR-0131 as a table: which hosting a level needs, the strictest of several levels and the
 * systems that set it, and the levels a reader of a level may read.
 */
class SecurityLevelsTest {

    @Test
    void eachLevelNeedsItsHostingOrABetterOne() {
        assertThat(ModelHosting.CLOUD.satisfies(SecurityLevel.STANDARD)).isTrue();
        assertThat(ModelHosting.CLOUD.satisfies(SecurityLevel.CONFIDENTIAL)).isFalse();
        assertThat(ModelHosting.CLOUD.satisfies(SecurityLevel.RESTRICTED)).isFalse();
        assertThat(ModelHosting.PRIVATE_CLOUD.satisfies(SecurityLevel.STANDARD)).isTrue();
        assertThat(ModelHosting.PRIVATE_CLOUD.satisfies(SecurityLevel.CONFIDENTIAL)).isTrue();
        assertThat(ModelHosting.PRIVATE_CLOUD.satisfies(SecurityLevel.RESTRICTED)).isFalse();
        for (SecurityLevel level : SecurityLevel.values()) {
            assertThat(ModelHosting.SELF_HOSTED.satisfies(level)).as("%s", level).isTrue();
        }
        assertThat(ModelHosting.SELF_HOSTED.min(ModelHosting.PRIVATE_CLOUD)).isEqualTo(ModelHosting.PRIVATE_CLOUD);
        assertThat(ModelHosting.of(null)).isEqualTo(ModelHosting.CLOUD);
    }

    @Test
    void theStrictestLevelKeepsTheSystemsThatSetIt() {
        UUID jira = UUID.randomUUID();
        UUID payroll = UUID.randomUUID();
        UUID vault = UUID.randomUUID();
        Strictest strictest = Strictest.NONE.with(jira, SecurityLevel.STANDARD)
            .with(payroll, SecurityLevel.CONFIDENTIAL);
        assertThat(strictest).isEqualTo(new Strictest(SecurityLevel.CONFIDENTIAL, List.of(payroll)));
        assertThat(strictest.with(vault, SecurityLevel.CONFIDENTIAL).systemIds()).containsExactly(payroll, vault);
        assertThat(strictest.with(vault, SecurityLevel.RESTRICTED)).isEqualTo(new Strictest(SecurityLevel.RESTRICTED,
                List.of(vault)));
        // A conversation's own level so far names no system; a system of the same level adds itself.
        assertThat(Strictest.of(SecurityLevel.RESTRICTED).with(jira, SecurityLevel.STANDARD).systemIds()).isEmpty();
        assertThat(Strictest.of(SecurityLevel.RESTRICTED).with(vault, SecurityLevel.RESTRICTED).systemIds())
            .containsExactly(vault);
        // Standard names nobody.
        assertThat(new Strictest(SecurityLevel.STANDARD, List.of(jira)).systemIds()).isEmpty();
    }

    @Test
    void aReaderOfALevelReadsThatLevelAndBelow() {
        assertThat(SecurityLevel.STANDARD.atOrBelow()).containsExactly("STANDARD");
        assertThat(SecurityLevel.CONFIDENTIAL.atOrBelow()).containsExactly("STANDARD", "CONFIDENTIAL");
        assertThat(SecurityLevel.RESTRICTED.below()).containsExactly("STANDARD", "CONFIDENTIAL");
        assertThat(SecurityLevel.RESTRICTED.covers(SecurityLevel.CONFIDENTIAL)).isTrue();
        assertThat(SecurityLevel.CONFIDENTIAL.covers(SecurityLevel.RESTRICTED)).isFalse();
        assertThat(SecurityLevel.max(List.of(SecurityLevel.CONFIDENTIAL, SecurityLevel.STANDARD)))
            .isEqualTo(SecurityLevel.CONFIDENTIAL);
        assertThat(SecurityLevel.max(List.of())).isEqualTo(SecurityLevel.STANDARD);
        assertThat(SecurityLevel.of((String) null)).isEqualTo(SecurityLevel.STANDARD);
    }
}
