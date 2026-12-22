package com.flowtivo.tinfirm.shared.security;

import java.util.Optional;

import org.jspecify.annotations.Nullable;

/** The {@code Authorization: Bearer} header of a request (RFC 6750 §2.1). */
public final class BearerHeader {

    private static final String SCHEME = "Bearer ";

    private BearerHeader() {
    }

    /**
     * The header's credentials without the spaces around them, in any format and possibly empty; nothing when the
     * header is missing or of another scheme. The scheme's name ignores case.
     */
    public static Optional<String> token(@Nullable String authorization) {
        if (authorization == null || !authorization.regionMatches(true, 0, SCHEME, 0, SCHEME.length())) {
            return Optional.empty();
        }
        return Optional.of(authorization.substring(SCHEME.length()).trim());
    }
}
