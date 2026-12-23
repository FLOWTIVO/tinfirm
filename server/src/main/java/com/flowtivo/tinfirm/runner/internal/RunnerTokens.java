package com.flowtivo.tinfirm.runner.internal;

import java.util.Optional;
import java.util.regex.Pattern;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.shared.security.BearerHeader;
import com.flowtivo.tinfirm.shared.security.RandomTokens;
import com.flowtivo.tinfirm.shared.security.Sha256;

/**
 * Runner host tokens (the threat model's A11): {@code tfr_} + base64url of 32 random bytes (43 characters). The server
 * keeps only {@code hex(sha256(token))}; the token is shown once at registration.
 */
final class RunnerTokens {

    static final String PREFIX = "tfr_";

    private static final Pattern FORMAT = Pattern.compile("^tfr_[A-Za-z0-9_-]{43}$");

    private RunnerTokens() {
    }

    static String generate() {
        return PREFIX + RandomTokens.next();
    }

    static String hash(String token) {
        return Sha256.hex(token);
    }

    /** The token of an {@code Authorization: Bearer} header, if it has the token format. */
    static Optional<String> fromAuthorization(@Nullable String header) {
        return BearerHeader.token(header).flatMap(RunnerTokens::fromValue);
    }

    /** A bare token, as the model relay's {@code X-Tinfirm-Runner-Token} carries it, if it has the token format. */
    static Optional<String> fromValue(@Nullable String value) {
        if (value == null) {
            return Optional.empty();
        }
        String token = value.trim();
        return FORMAT.matcher(token).matches() ? Optional.of(token) : Optional.empty();
    }
}
