package com.flowtivo.tinfirm.system;

import java.net.URI;
import java.time.Duration;

/**
 * Tinfirm's calls to the browsers' push services (RFC 8030, ADR-0133), for the {@code notification} module: only to the
 * services of the browsers Tinfirm knows, since any member names the endpoint of their browser, and never to a private
 * address. Each runs outside any database transaction ({@link IllegalStateException} inside one) and answers a value,
 * never an exception. An endpoint is the browser's own address, so that no failure or log line names it.
 */
public interface PushCalls {

    /** Whether the endpoint is a push service's that Tinfirm sends to. */
    boolean knows(String endpoint);

    /**
     * Hands the push service a message for one browser. {@code NOT_FOUND} when the browser no longer takes any.
     *
     * @param endpoint      the subscription's
     * @param authorization the sender's signature (RFC 8292)
     * @param message       encrypted for the browser (RFC 8291)
     * @param keep          how long the service keeps it for a browser that is off
     * @param topic         a message with the topic of one the service still keeps replaces it: at most 32 characters
     */
    CallResult<Boolean> send(String endpoint, String authorization, byte[] message, Duration keep, String topic);

    /** The origin of the endpoint, for which the sender signs. */
    static String origin(String endpoint) {
        URI uri = URI.create(endpoint);
        return uri.getScheme() + "://" + uri.getAuthority();
    }
}
