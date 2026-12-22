package com.flowtivo.tinfirm.company.scim;

import java.util.regex.Pattern;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.shared.security.RandomTokens;
import com.flowtivo.tinfirm.shared.security.Sha256;

/**
 * A company's SCIM token (ADR-0087, decision 3): {@code tfs_} and the base64url of 32 random bytes (43 characters), as
 * a personal access token is (ADR-0045) with a prefix of its own, so that secret scanners tell them apart. The server
 * keeps only {@code hex(sha256(token))}; the token is shown once, when it is issued.
 */
public final class ScimTokenFormat {

    public static final String PREFIX = "tfs_";

    private static final Pattern FORMAT = Pattern.compile("^tfs_[A-Za-z0-9_-]{43}$");

    private ScimTokenFormat() {
    }

    public static String generate() {
        return PREFIX + RandomTokens.next();
    }

    public static String hash(String token) {
        return Sha256.hex(token);
    }

    public static boolean isWellFormed(@Nullable String token) {
        return token != null && FORMAT.matcher(token).matches();
    }
}
