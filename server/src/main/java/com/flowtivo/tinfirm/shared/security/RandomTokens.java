package com.flowtivo.tinfirm.shared.security;

import java.security.SecureRandom;
import java.util.Base64;

/**
 * The random part of every opaque token the server hands out (runner hosts, the model relay, personal access tokens,
 * SCIM, sign-in links and states). The server keeps a token only as its {@link Sha256}.
 */
public final class RandomTokens {

    private static final SecureRandom RANDOM = new SecureRandom();

    private static final int BYTES = 32;

    private RandomTokens() {
    }

    /** 32 random bytes, base64url without padding: 43 characters. */
    public static String next() {
        byte[] bytes = new byte[BYTES];
        RANDOM.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }
}
