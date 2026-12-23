package com.flowtivo.tinfirm.shared.web;

import java.io.IOException;
import java.util.Optional;

import jakarta.servlet.http.HttpServletRequest;

/** What the endpoints that verify a request themselves read of it before they know who sent it. */
public final class InboundRequests {

    /** The largest array the JVM allocates, less the byte read beyond a limit. */
    private static final long MAX_ARRAY = Integer.MAX_VALUE - 9;

    private InboundRequests() {
    }

    /** The raw body, at most {@code max} bytes of it: empty beyond that, and then nothing after it is read. */
    public static Optional<byte[]> body(HttpServletRequest request, long max) throws IOException {
        int limit = (int) Math.min(max, MAX_ARRAY);
        if (request.getContentLengthLong() > limit) {
            return Optional.empty();
        }
        byte[] body = request.getInputStream().readNBytes(limit + 1);
        return body.length <= limit ? Optional.of(body) : Optional.empty();
    }

    /** The client's address, as the server's forwarded-header settings resolve it. */
    public static String address(HttpServletRequest request) {
        return request.getRemoteAddr() != null ? request.getRemoteAddr() : "unknown";
    }
}
