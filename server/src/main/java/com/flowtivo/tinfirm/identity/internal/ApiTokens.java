package com.flowtivo.tinfirm.identity.internal;

import java.util.regex.Pattern;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.shared.security.RandomTokens;
import com.flowtivo.tinfirm.shared.security.Sha256;

/**
 * Personal access tokens (ADR-0045): {@code tfp_} + base64url of 32 random bytes (43 characters). The server keeps
 * only {@code hex(sha256(token))}; the token is shown once, when it is created. The prefix lets secret scanners find
 * a leaked token, and lets the bearer chain tell a personal token from an OAuth access token (a JWT) by its format.
 */
final class ApiTokens {

    static final String PREFIX = "tfp_";

    private static final Pattern FORMAT = Pattern.compile("^tfp_[A-Za-z0-9_-]{43}$");

    private ApiTokens() {
    }

    static String generate() {
        return PREFIX + RandomTokens.next();
    }

    static String hash(String token) {
        return Sha256.hex(token);
    }

    /** Whether the value claims to be a personal access token: it starts with {@code tfp_}. */
    static boolean hasPrefix(@Nullable String token) {
        return token != null && token.startsWith(PREFIX);
    }

    /** Whether the value has the exact token format. */
    static boolean isWellFormed(@Nullable String token) {
        return token != null && FORMAT.matcher(token).matches();
    }
}
