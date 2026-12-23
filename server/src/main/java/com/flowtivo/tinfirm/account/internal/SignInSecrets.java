package com.flowtivo.tinfirm.account.internal;

import java.util.Base64;

import com.flowtivo.tinfirm.shared.security.RandomTokens;
import com.flowtivo.tinfirm.shared.security.Sha256;

/**
 * The random values of one sign-in (the package 1 contract, §3.8): the {@code state} that binds the callback to the
 * person's session, kept only as its SHA-256, 32 random bytes in base64url without padding, 43 characters; and the
 * {@code S256} challenge of its PKCE code verifier (RFC 7636), which {@link SignInVerifiers} derives from the state.
 */
final class SignInSecrets {

    private SignInSecrets() {
    }

    /** 32 random bytes, base64url: a {@code state}. */
    static String random() {
        return RandomTokens.next();
    }

    /** The {@code S256} code challenge of a verifier: base64url of its SHA-256 (RFC 7636 §4.2). */
    static String challenge(String verifier) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(Sha256.of(verifier));
    }

    /** The SHA-256 of the text in hex: how a state and a session id are kept. */
    static String hash(String text) {
        return Sha256.hex(text);
    }
}
