package com.flowtivo.tinfirm.governance.internal;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import tools.jackson.databind.json.JsonMapper;

/** What the fixed rules read of a call's arguments, and what a person cannot see in them (ADR-0142). */
class CallRulesTest {

    @ParameterizedTest
    @ValueSource(strings = { "It is fixed.", "",
            // The flags of Scotland and England, a family, a heart with a variation selector, Persian with a joiner.
            "\uD83C\uDFF4\uDB40\uDC67\uDB40\uDC62\uDB40\uDC73\uDB40\uDC63\uDB40\uDC74\uDB40\uDC7F and \uD83C\uDFF4",
            "\uD83D\uDC69\u200D\u2764\uFE0F\u200D\uD83D\uDC8B\u200D\uD83D\uDC68", "\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645",
            "\uFEFFa file that starts with a mark", "\u200Fa mark of direction\u200E", "a\u200B\u200B\u200Bb\u200Bc" })
    void aTextWhoseEveryPartIsSeenOrShapesWhatIsSeenHidesNothing(String text) {
        assertThat(CallRules.hides(text)).isFalse();
    }

    @ParameterizedTest
    @ValueSource(strings = {
            // "hi" in tag characters, alone and after a flag that ended; text shown backwards; data in shapeless ones.
            "Thanks\uDB40\uDC68\uDB40\uDC69", "\uD83C\uDFF4\uDB40\uDC67\uDB40\uDC7F\uDB40\uDC68", "pay \u202Eevil\u202C now",
            "a\u2066b\u2069", "a\u200B\u200C\u200B\u200Db", "ok\uFE00\uFE01\uFE02\uFE03",
            "x\uDB40\uDD00\uDB40\uDD01\uDB40\uDD02\uDB40\uDD03" })
    void aTextWithWhatNobodySeesHidesSomething(String text) {
        assertThat(CallRules.hides(text)).isTrue();
    }

    @Test
    void theRulesReadEveryTextOfTheArgumentsAsItsSystemGetsIt() {
        assertThat(CallRules.texts(JsonMapper.builder().build()
            .readTree("{\"body\":\"a\\nb \\\"c\\\"\",\"labels\":[\"x\",{\"y\":\"z\"}],\"n\":7,\"none\":null}")))
            .isEqualTo("body\na\nb \"c\"\nlabels\nx\ny\nz\nn\nnone\n");
    }
}
