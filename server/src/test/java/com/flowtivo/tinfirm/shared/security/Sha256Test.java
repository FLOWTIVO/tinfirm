package com.flowtivo.tinfirm.shared.security;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

import org.junit.jupiter.api.Test;

class Sha256Test {

    /** The FIPS 180-2 test vector of {@code abc}. */
    private static final String ABC = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    @Test
    void aTextAndItsBytesHaveTheSameDigestInLowerCaseHex() {
        assertThat(Sha256.hex("abc")).isEqualTo(ABC);
        assertThat(Sha256.hex("abc".getBytes(StandardCharsets.UTF_8))).isEqualTo(ABC);
        assertThat(Sha256.of("abc")).hasSize(32).isEqualTo(Sha256.of("abc".getBytes(StandardCharsets.UTF_8)));
    }

    @Test
    void aTextIsReadAsUtf8() {
        assertThat(Sha256.hex("Jiří")).isEqualTo(Sha256.hex("Jiří".getBytes(StandardCharsets.UTF_8)));
    }

    @Test
    void aDigestIsFedInParts() {
        MessageDigest digest = Sha256.newDigest();
        digest.update("ab".getBytes(StandardCharsets.UTF_8));
        assertThat(digest.digest("c".getBytes(StandardCharsets.UTF_8))).isEqualTo(Sha256.of("abc"));
    }

    @Test
    void randomTokensAre43CharactersOfBase64UrlAndNeverTheSame() {
        String token = RandomTokens.next();
        assertThat(token).matches("[A-Za-z0-9_-]{43}");
        assertThat(RandomTokens.next()).isNotEqualTo(token);
    }
}
