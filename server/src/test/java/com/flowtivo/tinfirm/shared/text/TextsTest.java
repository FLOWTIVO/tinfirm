package com.flowtivo.tinfirm.shared.text;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class TextsTest {

    @Test
    void aBlankTextIsNone() {
        assertThat(Texts.blankToNull(null)).isNull();
        assertThat(Texts.blankToNull(" \n")).isNull();
        assertThat(Texts.blankToNull(" a ")).isEqualTo(" a ");
        assertThat(Texts.stripToNull(null)).isNull();
        assertThat(Texts.stripToNull(" \n")).isNull();
        assertThat(Texts.stripToNull(" a ")).isEqualTo("a");
    }

    /** Review of package 5b: a cut text never ends in the first half of a surrogate pair. */
    @Test
    void aCutNeverSplitsASurrogatePair() {
        assertThat(Texts.cut("ab😀", 3)).isEqualTo("ab");
        assertThat(Texts.cut("ab😀", 4)).isEqualTo("ab😀");
        assertThat(Texts.cut("abc😀", 3)).isEqualTo("abc");
        assertThat(Texts.cut(null, 3)).isNull();
    }

    @Test
    void aCutByCharactersCountsAnEmojiOnce() {
        assertThat(Texts.cutCharacters("ab😀d", 3)).isEqualTo("ab😀");
        assertThat(Texts.cutCharacters("ab😀", 3)).isEqualTo("ab😀");
        assertThat(Texts.cutCharacters(null, 3)).isNull();
    }

    @Test
    void anEllipsisIsWithinTheLimit() {
        assertThat(Texts.ellipsis("abcd", 4)).isEqualTo("abcd");
        assertThat(Texts.ellipsis("abcde", 4)).isEqualTo("abc…");
        assertThat(Texts.ellipsis("ab😀cd", 4)).isEqualTo("ab…");
        assertThat(Texts.ellipsis(null, 4)).isNull();
    }

    @Test
    void everyLineIsQuoted() {
        assertThat(Texts.quote("a\n\n b\n")).isEqualTo("> a\n>\n>  b\n>");
    }
}
