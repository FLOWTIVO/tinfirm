package com.flowtivo.tinfirm.shared.text;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class MarkdownTest {

    @Test
    void oneLineIsTheProseWithoutItsFormatting() {
        assertThat(Markdown.oneLine("""
                # Market brief

                **Guests** miss [three
                things](https://example.com):

                - a `saved` address
                - the delivery date

                ```sh
                rm -rf build
                ```

                | a | b |
                |---|---|
                | 1 | 2 |
                """)).isEqualTo("Guests miss three things: a saved address the delivery date");
    }

    @Test
    void oneLineOfATextWithoutProseIsWhatItHas() {
        assertThat(Markdown.oneLine("## Done")).isEqualTo("Done");
        assertThat(Markdown.oneLine("```\nmake test\n```")).isEqualTo("make test");
        assertThat(Markdown.oneLine("| a | b |\n|---|---|\n| 1 | 2 |")).isEqualTo("a b 1 2");
        assertThat(Markdown.oneLine("---\n")).isEmpty();
    }
}
