package com.flowtivo.tinfirm.system.internal.bitbucket;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.SystemKind;
import com.flowtivo.tinfirm.system.SystemPolls;
import com.flowtivo.tinfirm.system.internal.bitbucket.BitbucketPullRequest.Comment;
import com.flowtivo.tinfirm.system.internal.bitbucket.BitbucketPullRequest.Ref;
import com.flowtivo.tinfirm.system.internal.http.OutboundHttp;

/**
 * Bitbucket's reads for a poll (ADR-0141): the pull requests of one repository that changed or were commented on after
 * a bound, each with its newest comments and its head commit in full. A trigger names its repository, since neither
 * edition lists the pull requests of a workspace, a project or an account.
 */
public final class BitbucketPolls implements SystemPolls.Session {

    private final BitbucketApi api;

    public BitbucketPolls(OutboundHttp http, SystemKind kind, String baseUrl, String token) {
        this.api = BitbucketApi.of(http, kind, baseUrl, token);
    }

    @Override
    public SystemKind kind() {
        return api.kind();
    }

    @Override
    public SystemPolls.@Nullable RateLimit rate() {
        return api.rate();
    }

    @Override
    public Instant precision(Instant instant) {
        return instant.truncatedTo(ChronoUnit.SECONDS);
    }

    @Override
    public CallResult<SystemPolls.Page> list(SystemPolls.Listing listing, Instant since, SystemPolls.Position from,
            int limit, @Nullable String etag) {
        BitbucketRepository repository = listing.scopes().isEmpty() ? null
                : BitbucketRepository.parse(listing.scopes().getFirst()).orElse(null);
        if (repository == null) {
            return CallResult.failed(CallResult.Kind.INVALID, "Bitbucket is read one repository at a time: the "
                    + "trigger names none");
        }
        return api.changed(repository, precision(since), Math.max(0, from.offset()), limit, etag);
    }

    @Override
    public CallResult<SystemPolls.Subject> complete(SystemPolls.Subject subject, @Nullable Instant commentsSince) {
        Ref ref = BitbucketPullRequest.ref(subject.key());
        if (ref == null) {
            return CallResult.failed(CallResult.Kind.INVALID, "`" + subject.key() + "` is not a pull request's key");
        }
        CallResult<List<Comment>> comments = comments(ref, subject.commentTotal());
        return comments.value() != null ? whole(ref, subject, comments.value()) : comments.failedAs();
    }

    @Override
    public CallResult<SystemPolls.Subject> read(String key) {
        Ref ref = BitbucketPullRequest.ref(key);
        if (ref == null) {
            return CallResult.failed(CallResult.Kind.NOT_FOUND, "`" + key + "` is not a pull request's key "
                    + "owner/repo#number");
        }
        CallResult<BitbucketPullRequest> read = api.pullRequest(ref.repository(), ref.number());
        BitbucketPullRequest pullRequest = read.value();
        if (pullRequest == null) {
            return read.failedAs();
        }
        CallResult<List<Comment>> comments = comments(ref, pullRequest.comments());
        return comments.value() != null ? whole(ref, pullRequest.commented(comments.value()).polled(),
                comments.value()) : comments.failedAs();
    }

    private CallResult<List<Comment>> comments(Ref ref, int total) {
        return total == 0 ? CallResult.ok(List.of())
                : api.comments(ref.repository(), ref.number(), SystemPolls.COMMENTS);
    }

    private CallResult<SystemPolls.Subject> whole(Ref ref, SystemPolls.Subject subject, List<Comment> comments) {
        SystemPolls.Subject commented = subject.withComments(BitbucketPullRequest.polled(comments));
        return commented.headSha() == null ? CallResult.ok(commented)
                : api.fullCommit(ref.repository(), commented.headSha())
                    .map(full -> commented.withHeadSha(full.orElse(null)));
    }

    @Override
    public CallResult<List<SystemPolls.Subject>> search(@Nullable String scope, @Nullable String query, int limit) {
        String words = query != null ? query.strip() : "";
        if (BitbucketPullRequest.isKey(words)) {
            return read(words).map(List::of);
        }
        BitbucketRepository repository = scope != null ? BitbucketRepository.parse(scope).orElse(null) : null;
        if (repository == null) {
            return CallResult.failed(CallResult.Kind.INVALID, "Bitbucket is searched one repository at a time: name "
                    + "a pull request as owner/repo#number");
        }
        return api.search(new BitbucketQuery(repository, null, words), Math.clamp(limit, 1, SystemPolls.PAGE_SIZE))
            .map(found -> found.stream().map(BitbucketPullRequest::polled).toList());
    }
}
