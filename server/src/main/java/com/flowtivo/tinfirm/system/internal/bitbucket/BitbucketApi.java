package com.flowtivo.tinfirm.system.internal.bitbucket;

import java.net.http.HttpRequest;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.function.Function;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.SystemKind;
import com.flowtivo.tinfirm.system.SystemPolls;
import com.flowtivo.tinfirm.system.internal.bitbucket.BitbucketPullRequest.Comment;
import com.flowtivo.tinfirm.system.internal.http.Json;
import com.flowtivo.tinfirm.system.internal.http.OutboundHttp;
import com.flowtivo.tinfirm.system.internal.tools.PollSupport;

import tools.jackson.databind.JsonNode;

/**
 * Bitbucket's REST API for one credential (ADR-0141): what its two editions do each in their own way, so that the tools
 * ({@link BitbucketTracker}) and the polls ({@link BitbucketPolls}) are the same for both. A credential is always sent
 * as {@code Authorization: Bearer}, which Cloud takes for API tokens and access tokens alike, and Data Center for HTTP
 * access tokens. Failures are returned, never thrown, and never hold the credential.
 */
abstract class BitbucketApi {

    /** Comments read of a pull request, at most: the newest. */
    static final int MAX_COMMENTS = 50;

    private final OutboundHttp http;

    private final String origin;

    private final String token;

    private SystemPolls.@Nullable RateLimit rate;

    BitbucketApi(OutboundHttp http, String origin, String token) {
        this.http = http;
        this.origin = origin;
        this.token = token.strip();
    }

    /** The client of the kind's edition at the system's base URL. */
    static BitbucketApi of(OutboundHttp http, SystemKind kind, String baseUrl, String token) {
        return switch (kind) {
            case BITBUCKET_CLOUD -> new BitbucketCloud(http, baseUrl, token);
            case BITBUCKET_DC -> new BitbucketDataCenter(http, baseUrl, token);
            default -> throw new IllegalArgumentException(kind + " is no Bitbucket");
        };
    }

    abstract SystemKind kind();

    // ---- One pull request ------------------------------------------------------------------------------------------

    abstract CallResult<BitbucketPullRequest> pullRequest(BitbucketRepository repository, long number);

    /** The newest comments of people, at most {@code max} (at most {@link #MAX_COMMENTS}), oldest first. */
    abstract CallResult<List<Comment>> comments(BitbucketRepository repository, long number, int max);

    /** Writes a comment; answers its id and its page, where the answer names one. */
    abstract CallResult<Written> comment(BitbucketRepository repository, long number, String markdown);

    /** Closes it without merging: Bitbucket declines a pull request. */
    abstract CallResult<Boolean> decline(BitbucketRepository repository, long number);

    abstract CallResult<Boolean> describe(BitbucketRepository repository, long number, String description);

    /** The commit's name in full, for an answer that abbreviates it; empty when the repository has it no more. */
    abstract CallResult<Optional<String>> fullCommit(BitbucketRepository repository, String sha);

    /** @param url the comment's page, or null */
    record Written(long id, @Nullable String url) {
    }

    // ---- A repository's --------------------------------------------------------------------------------------------

    /** Opens one from a branch of the repository into {@code base}, or into its default branch. */
    abstract CallResult<BitbucketPullRequest> create(BitbucketRepository repository, String title, String head,
            @Nullable String base, String description);

    /** The open one of the branch, else {@code NOT_FOUND}. */
    abstract CallResult<BitbucketPullRequest> openOf(BitbucketRepository repository, String head);

    /** The pull requests the query finds, the last changed first, at most {@code limit}. */
    abstract CallResult<List<BitbucketPullRequest>> search(BitbucketQuery query, int limit);

    /**
     * A page of those changed or commented on at or after {@code since}, the first changed first, as
     * {@link SystemPolls.Session#list} answers it. {@code seen} is what the page said the last time in
     * {@link SystemPolls.Page#etag}, given for a first page only.
     */
    abstract CallResult<SystemPolls.Page> changed(BitbucketRepository repository, Instant since, int offset,
            int limit, @Nullable String seen);

    // ---- HTTP ------------------------------------------------------------------------------------------------------

    /** The rate limit as Bitbucket last named it, if it did. */
    SystemPolls.@Nullable RateLimit rate() {
        return rate;
    }

    <T> CallResult<T> get(String url, Function<JsonNode, CallResult<T>> handler) {
        return call(request(url).GET().build(), handler);
    }

    <T> CallResult<T> send(String method, String url, @Nullable Object body, Function<JsonNode, CallResult<T>> handler) {
        HttpRequest.Builder request = request(url);
        if (body != null) {
            request.header("Content-Type", "application/json");
        }
        return call(request.method(method, body != null ? HttpRequest.BodyPublishers.ofString(Json.write(body))
                : HttpRequest.BodyPublishers.noBody()).build(), handler);
    }

    private HttpRequest.Builder request(String url) {
        return http.request(url).header("Accept", "application/json").header("Authorization", "Bearer " + token);
    }

    private <T> CallResult<T> call(HttpRequest request, Function<JsonNode, CallResult<T>> handler) {
        CallResult<OutboundHttp.Response> sent = http.send(origin, request);
        OutboundHttp.Response response = sent.value();
        if (response == null) {
            return sent.failedAs();
        }
        SystemPolls.RateLimit said = PollSupport.rate(response);
        if (said != null) {
            rate = said;
        }
        JsonNode body = Json.parse(response.body());
        if (!response.success()) {
            return CallResult.failed(PollSupport.failure(failure(response, body), response));
        }
        if (body == null) {
            return CallResult.failed(CallResult.Kind.INVALID, "Bitbucket answered " + response.status()
                    + " without JSON");
        }
        return handler.apply(body);
    }

    /** Why a call failed: the status and Bitbucket's own words. */
    abstract CallResult.Failure failure(OutboundHttp.Response response, @Nullable JsonNode body);

    static <T> CallResult<T> unusable(String what) {
        return CallResult.failed(CallResult.Kind.INVALID, "Bitbucket returned no usable " + what);
    }
}
