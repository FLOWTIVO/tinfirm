package com.flowtivo.tinfirm.shared.web;

import java.io.IOException;
import java.util.Set;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import org.springframework.http.HttpStatus;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.servlet.HandlerExceptionResolver;

/**
 * No operation of the API takes a body on {@code GET}, {@code HEAD}, {@code DELETE} or {@code OPTIONS}
 * ({@code api/openapi.yaml}). Such a request under {@code /api/} that declares a body larger than
 * {@value #MOST_IGNORED_BYTES} bytes is answered {@code 413} before anything reads it (the test report's O-3, where a
 * {@code DELETE} with 1.4 MB got its connection closed without a status). A smaller one, such as the {@code {}} some
 * clients send, passes and its body is ignored, as before.
 * <p>
 * With Tomcat's {@code continueResponseTiming=onRead} ({@link RequestInputConfiguration}), a client that waits for
 * {@code 100 Continue}, as curl does for a large body, gets the {@code 413} before it sends the body; otherwise Tomcat
 * reads and discards up to its {@code maxSwallowSize} (2 MB) after the answer, so that the connection stays usable.
 */
final class BodylessRequestFilter extends OncePerRequestFilter {

    /** The largest body of a bodyless method that is ignored rather than refused. */
    static final long MOST_IGNORED_BYTES = 64 * 1024;

    private static final Set<String> BODYLESS = Set.of("GET", "HEAD", "DELETE", "OPTIONS");

    private final HandlerExceptionResolver resolver;

    BodylessRequestFilter(HandlerExceptionResolver resolver) {
        this.resolver = resolver;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !request.getRequestURI().startsWith("/api/") || !BODYLESS.contains(request.getMethod());
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        if (request.getContentLengthLong() > MOST_IGNORED_BYTES) {
            resolver.resolveException(request, response, null, new ApiException(HttpStatus.CONTENT_TOO_LARGE, null,
                    "A " + request.getMethod() + " request takes no body; this one declares "
                            + request.getContentLengthLong() + " bytes."));
            return;
        }
        chain.doFilter(request, response);
    }
}
