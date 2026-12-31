package com.flowtivo.tinfirm.system.internal;

import java.net.http.HttpRequest;
import java.time.Duration;
import java.util.Objects;

import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.PushCalls;
import com.flowtivo.tinfirm.system.internal.http.OutboundHttp;
import com.flowtivo.tinfirm.system.internal.http.PushEndpoints;

/**
 * {@link PushCalls} through the outbound client of what any member may name ({@link OutboundHttp#personal}). What the
 * service says beyond its status is not kept: it may repeat the endpoint.
 */
@Component
class PushCallsImpl implements PushCalls {

    /** The largest answer read: a service says a reason at most. */
    private static final int MAX_ANSWER = 64 * 1024;

    private final OutboundHttp http;

    private final PushEndpoints endpoints;

    PushCallsImpl(OutboundHttp http, PushEndpoints endpoints) {
        this.http = http.personal();
        this.endpoints = endpoints;
    }

    @Override
    public boolean knows(String endpoint) {
        return endpoints.allows(endpoint);
    }

    @Override
    public CallResult<Boolean> send(String endpoint, String authorization, byte[] message, Duration keep,
            String topic) {
        if (!endpoints.allows(endpoint)) {
            return CallResult.failed(CallResult.Kind.INVALID, "The browser's push service is not one Tinfirm sends to");
        }
        HttpRequest request = http.request(endpoint)
            .header("Authorization", authorization)
            .header("Content-Type", "application/octet-stream")
            .header("Content-Encoding", "aes128gcm")
            .header("TTL", Long.toString(keep.toSeconds()))
            // Shown at once: the agent tells a person something they asked for.
            .header("Urgency", "high")
            .header("Topic", topic)
            .POST(HttpRequest.BodyPublishers.ofByteArray(message))
            .build();
        CallResult<OutboundHttp.Response> sent = http.send(PushCalls.origin(endpoint), request, MAX_ANSWER);
        if (sent.failure() != null) {
            return sent.failedAs();
        }
        OutboundHttp.Response response = Objects.requireNonNull(sent.value());
        if (response.success()) {
            return CallResult.ok(Boolean.TRUE);
        }
        int status = response.status();
        String said = "The browser's push service answered " + status;
        if (status == 404 || status == 410) {
            return CallResult.failed(CallResult.Kind.NOT_FOUND, said);
        }
        return CallResult.failed(new CallResult.Failure(OutboundHttp.kindOf(status), said,
                response.header("Retry-After").map(OutboundHttp::retryAfter).orElse(null)));
    }
}
