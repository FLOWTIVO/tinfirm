package com.flowtivo.tinfirm.system.internal.feed;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;

import org.junit.jupiter.api.Test;

/** A feed's texts as plain text, and its dates as feeds write them (ADR-0129). */
class FeedTextTest {

    @Test
    void htmlBecomesPlainText() {
        assertThat(FeedText.fromHtml("<p>One<br/>two</p><p>three</p>")).isEqualTo("One\ntwo\nthree");
        assertThat(FeedText.fromHtml("<script>alert('x')</script><style>p{}</style>Text<!-- hidden -->"))
            .isEqualTo("Text");
        assertThat(FeedText.fromHtml("<ul><li>a</li><li>b</li></ul>")).isEqualTo("- a\n- b");
        assertThat(FeedText.fromHtml("a &lt;b&gt; &amp;amp; &#233;&#x00e9; &unknown; &#0;"))
            .isEqualTo("a <b> &amp; éé &unknown;");
        assertThat(FeedText.fromHtml("   <p> </p> ")).isNull();
        assertThat(FeedText.fromHtml(null)).isNull();
        // A comparison is no tag.
        assertThat(FeedText.fromHtml("versions < 2.0 and > 1.0")).isEqualTo("versions < 2.0 and > 1.0");
    }

    @Test
    void controlCharactersSpacesAndEmptyLinesAreTidied() {
        assertThat(FeedText.plain("a\u0000b\tc\u00a0 d\r\n\n\n\ne  ")).isEqualTo("ab c d\n\ne");
        assertThat(FeedText.line("a\nb  c")).isEqualTo("a b c");
    }

    @Test
    void aCutNeverSplitsASurrogatePair() {
        assertThat(FeedText.cut("ab😀", 3)).isEqualTo("ab");
        assertThat(FeedText.cut("ab😀", 4)).isEqualTo("ab😀");
    }

    @Test
    void datesAreReadAsFeedsWriteThem() {
        Instant at = Instant.parse("2026-12-15T10:05:30Z");
        assertThat(FeedDates.parse("Tue, 15 Dec 2026 10:05:30 GMT")).isEqualTo(at);
        assertThat(FeedDates.parse("Tue, 15 Dec 2026 10:05:30 +0000")).isEqualTo(at);
        assertThat(FeedDates.parse("15 Dec 2026 05:05:30 EST")).isEqualTo(at);
        assertThat(FeedDates.parse("Tue 15 Dec 2026 11:05:30 +01:00")).isEqualTo(at);
        assertThat(FeedDates.parse("Tue, 15 dec 26 10:05 UT")).isEqualTo(Instant.parse("2026-12-15T10:05:00Z"));
        assertThat(FeedDates.parse("2026-12-15T11:05:30+01:00")).isEqualTo(at);
        assertThat(FeedDates.parse("2026-12-15T10:05:30Z")).isEqualTo(at);
        assertThat(FeedDates.parse("2026-12-15")).isEqualTo(Instant.parse("2026-12-15T00:00:00Z"));
        assertThat(FeedDates.parse("yesterday")).isNull();
        assertThat(FeedDates.parse("15 Dec 2026 10:05:30 Mars/Olympus")).isNull();
        assertThat(FeedDates.parse(" ")).isNull();
        assertThat(FeedDates.parse(null)).isNull();
    }
}
