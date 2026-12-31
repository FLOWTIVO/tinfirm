package com.flowtivo.tinfirm.system.internal.tools;

import java.net.http.HttpHeaders;
import java.net.http.HttpRequest;
import java.util.Map;
import java.util.function.BiFunction;
import java.util.function.Function;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.SystemPolls;
import com.flowtivo.tinfirm.system.internal.http.Json;
import com.flowtivo.tinfirm.system.internal.http.OutboundHttp;

import lombok.RequiredArgsConstructor;

import tools.jackson.databind.JsonNode;

/**
 * A tracker's JSON API with one credential, for its tools and its polls: sends a request with the tracker's headers and
 * hands the answer of any 2xx to its reader. Any other answer is a failure, never thrown, in the tracker's own words.
 */
@RequiredArgsConstructor
public final class JsonApi {

    /** Why the tracker refused a request: its answer, and the body when that is JSON. */
    @FunctionalInterface
    public interface Refusal {

        CallResult.Failure of(OutboundHttp.Response response, @Nullable JsonNode body);

        /** The same refusal for a poll, which waits as long as the answer says ({@link PollSupport#failure}). */
        static Refusal forPolls(Refusal refusal) {
            return (response, body) -> PollSupport.failure(refusal.of(response, body), response);
        }
    }

    private final OutboundHttp http;

    private final String baseUrl;

    /** The tracker's name, as its failures name it. */
    private final String name;

    /** The headers of every request, the credential's among them. */
    private final Map<String, String> headers;

    private final Refusal refusal;

    private SystemPolls.@Nullable RateLimit rate;

    /** The rate limit as the tracker last named it, if it did. */
    public SystemPolls.@Nullable RateLimit rate() {
        return rate;
    }

    public <T> CallResult<T> call(HttpRequest request, Function<JsonNode, CallResult<T>> reader) {
        return call(request, (body, responseHeaders) -> reader.apply(body));
    }

    public <T> CallResult<T> call(HttpRequest request, BiFunction<JsonNode, HttpHeaders, CallResult<T>> reader) {
        CallResult<OutboundHttp.Response> sent = send(request);
        OutboundHttp.Response response = sent.value();
        if (response == null) {
            return sent.failedAs();
        }
        JsonNode body = Json.parse(response.body());
        if (!response.success()) {
            return refused(response, body);
        }
        if (body == null) {
            return CallResult.failed(CallResult.Kind.INVALID, name + " answered " + response.status()
                    + " without JSON");
        }
        return reader.apply(body, response.headers());
    }

    /** The answer as it came, whatever its status. */
    public CallResult<OutboundHttp.Response> send(HttpRequest request) {
        CallResult<OutboundHttp.Response> sent = http.send(baseUrl, request);
        SystemPolls.RateLimit named = sent.value() != null ? PollSupport.rate(sent.value()) : null;
        if (named != null) {
            rate = named;
        }
        return sent;
    }

    public <T> CallResult<T> refused(OutboundHttp.Response response, @Nullable JsonNode body) {
        return CallResult.failed(refusal.of(response, body));
    }

    public HttpRequest get(String uri) {
        return request(uri).GET().build();
    }

    public HttpRequest send(String method, String uri, Object body) {
        return request(uri).method(method, HttpRequest.BodyPublishers.ofString(Json.write(body)))
            .header("Content-Type", "application/json")
            .build();
    }

    public HttpRequest.Builder request(String uri) {
        HttpRequest.Builder request = http.request(uri);
        headers.forEach(request::header);
        return request;
    }
}
