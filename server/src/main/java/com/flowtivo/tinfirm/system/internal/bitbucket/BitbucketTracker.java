package com.flowtivo.tinfirm.system.internal.bitbucket;

import java.util.List;
import java.util.regex.Pattern;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.shared.text.Texts;
import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.ChangeRequests;
import com.flowtivo.tinfirm.system.SystemKind;
import com.flowtivo.tinfirm.system.internal.bitbucket.BitbucketPullRequest.Comment;
import com.flowtivo.tinfirm.system.internal.bitbucket.BitbucketPullRequest.Ref;
import com.flowtivo.tinfirm.system.internal.http.OutboundHttp;
import com.flowtivo.tinfirm.system.internal.tools.MarkdownLabels;
import com.flowtivo.tinfirm.system.internal.tools.Subject;
import com.flowtivo.tinfirm.system.internal.tools.Tracker;

/**
 * Bitbucket for the tools (ADR-0141), a client for one call: Cloud or Data Center ({@link BitbucketApi}). Its subjects
 * are pull requests, {@code workspace/repo#12} or {@code PROJECT/repo#12}; it has no issues and no labels. Markdown
 * stays as it is.
 */
public final class BitbucketTracker implements Tracker, Tracker.CodeHost {

    /** The markers of a text that Tinfirm finds again, as GitHub and GitLab hide them. */
    private static final Pattern MARKER = Pattern.compile("<!-- (/?tinfirm:[a-z-]+) -->");

    /** The same on Bitbucket, whose Markdown shows an HTML comment: a link definition, which nothing refers to. */
    private static final Pattern HIDDEN = Pattern.compile("\\n?\\[//]: # \\((/?tinfirm:[a-z-]+)\\)\\n?");

    private final BitbucketApi api;

    public BitbucketTracker(OutboundHttp http, SystemKind kind, String baseUrl, String token) {
        this.api = BitbucketApi.of(http, kind, baseUrl, token);
    }

    /** Whether the text is a pull request's key. */
    public static boolean isKey(String key) {
        return BitbucketPullRequest.isKey(key);
    }

    @Override
    public String name() {
        return "Bitbucket";
    }

    // ---- Tools -----------------------------------------------------------------------------------------------------

    @Override
    public CallResult<Subject> get(String key, int comments) {
        Ref ref = BitbucketPullRequest.ref(key);
        if (ref == null) {
            return notAKey(key);
        }
        CallResult<BitbucketPullRequest> read = api.pullRequest(ref.repository(), ref.number());
        BitbucketPullRequest pullRequest = read.value();
        if (pullRequest == null) {
            return read.failedAs();
        }
        List<Comment> written = pullRequest.comments() == 0 ? List.of()
                : api.comments(ref.repository(), ref.number(), comments).value();
        return CallResult.ok(pullRequest.subject(written != null ? written : List.of()));
    }

    @Override
    public CallResult<List<Subject>> search(String query, int limit) {
        BitbucketQuery parsed;
        try {
            parsed = BitbucketQuery.parse(query);
        }
        catch (IllegalArgumentException ex) {
            return CallResult.failed(CallResult.Kind.INVALID, ex.getMessage());
        }
        return api.search(parsed, limit).map(found -> found.stream()
            .map(pullRequest -> pullRequest.subject(List.of()))
            .toList());
    }

    @Override
    public CallResult<Subject.Posted> comment(String key, String markdown, @Nullable String label) {
        Ref ref = BitbucketPullRequest.ref(key);
        if (ref == null) {
            return notAKey(key);
        }
        return api.comment(ref.repository(), ref.number(), label != null ? MarkdownLabels.withLabel(label, markdown)
                : markdown).map(written -> new Subject.Posted(Long.toString(written.id()), written.url()));
    }

    /** Declines it: Bitbucket has no other way to close one that is not merged. */
    @Override
    public CallResult<Boolean> close(String key) {
        Ref ref = BitbucketPullRequest.ref(key);
        return ref == null ? notAKey(key) : api.decline(ref.repository(), ref.number());
    }

    @Override
    public @Nullable String toMarkdown(@Nullable String text) {
        return Texts.blankToNull(text);
    }

    // ---- Pull requests ---------------------------------------------------------------------------------------------

    /**
     * The open one of the branch is looked for first: Data Center refuses a second one, and Cloud changes the first
     * instead of saying so.
     */
    @Override
    public CallResult<ChangeRequests.Opened> open(String repositoryUrl, ChangeRequests.New request) {
        BitbucketRepository repository = BitbucketRepository.fromUrl(repositoryUrl).orElse(null);
        if (repository == null) {
            return notAddressable(repositoryUrl);
        }
        CallResult<BitbucketPullRequest> known = api.openOf(repository, request.head());
        if (known.value() != null) {
            return opened(known.value(), false);
        }
        if (known.failure() == null || known.failure().kind() != CallResult.Kind.NOT_FOUND) {
            return known.failedAs();
        }
        CallResult<BitbucketPullRequest> created = api.create(repository, request.title(), request.head(),
                request.base(), hidden(request.body()));
        return created.value() != null ? opened(created.value(), true) : created.failedAs();
    }

    private static CallResult<ChangeRequests.Opened> opened(BitbucketPullRequest pullRequest, boolean created) {
        return pullRequest.url() != null ? CallResult.ok(pullRequest.opened(created))
                : BitbucketApi.unusable("pull request URL");
    }

    @Override
    public CallResult<ChangeRequests.Read> state(String repositoryUrl, int number) {
        CallResult<BitbucketPullRequest> read = read(repositoryUrl, number);
        BitbucketPullRequest pullRequest = read.value();
        if (pullRequest == null) {
            return read.failedAs();
        }
        String head = ChangeRequests.commit(pullRequest.headSha());
        return head == null ? CallResult.ok(new ChangeRequests.Read(pullRequest.state(), null))
                : api.fullCommit(pullRequest.repository(), head)
                    .map(full -> new ChangeRequests.Read(pullRequest.state(), full.orElse(null)));
    }

    @Override
    public CallResult<String> body(String repositoryUrl, int number) {
        return read(repositoryUrl, number).map(pullRequest -> pullRequest.description() != null
                ? shown(pullRequest.description()) : "");
    }

    @Override
    public CallResult<Boolean> updateBody(String repositoryUrl, int number, String body) {
        BitbucketRepository repository = BitbucketRepository.fromUrl(repositoryUrl).orElse(null);
        return repository == null ? notAddressable(repositoryUrl) : api.describe(repository, number, hidden(body));
    }

    /**
     * The text with its markers as Bitbucket hides them, each a paragraph of its own; what looked like a hidden one
     * before is broken, as it is no marker of the server's.
     */
    static String hidden(String text) {
        String own = text.replaceAll("\\[//](: # \\(/?tinfirm:)", "[/ /]$1");
        return MARKER.matcher(own).replaceAll("\n[//]: # ($1)\n");
    }

    /** The text with its markers as they were written. */
    static String shown(String text) {
        return HIDDEN.matcher(text.replace("\r\n", "\n")).replaceAll("<!-- $1 -->");
    }

    private CallResult<BitbucketPullRequest> read(String repositoryUrl, int number) {
        BitbucketRepository repository = BitbucketRepository.fromUrl(repositoryUrl).orElse(null);
        return repository == null ? notAddressable(repositoryUrl) : api.pullRequest(repository, number);
    }

    private static <T> CallResult<T> notAKey(String key) {
        return CallResult.failed(CallResult.Kind.INVALID, "`" + key + "` is not a pull request's key "
                + "owner/repo#number");
    }

    private static <T> CallResult<T> notAddressable(String url) {
        return CallResult.failed(CallResult.Kind.INVALID, "The URL " + url + " does not name a repository on "
                + "Bitbucket");
    }
}
