package com.flowtivo.tinfirm.system.internal.bitbucket;

import java.time.Instant;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.ChangeRequests;
import com.flowtivo.tinfirm.system.SystemKind;
import com.flowtivo.tinfirm.system.SystemPolls;
import com.flowtivo.tinfirm.system.internal.bitbucket.BitbucketPullRequest.Comment;
import com.flowtivo.tinfirm.system.internal.bitbucket.BitbucketPullRequest.Person;
import com.flowtivo.tinfirm.system.internal.http.Json;
import com.flowtivo.tinfirm.system.internal.http.OutboundHttp;
import com.flowtivo.tinfirm.system.internal.tools.Failures;

import tools.jackson.databind.JsonNode;

/**
 * Bitbucket Cloud's REST API 2.0 at {@code https://api.bitbucket.org/2.0} (ADR-0141). A pull request's
 * {@code updated_on} moves with its comments too, so one listing by it finds every change. An answer abbreviates a head
 * commit to 12 characters; the commit itself names it in full. A person is known by the Atlassian account id, which a
 * comment's mention names ({@code @{account id}}).
 */
final class BitbucketCloud extends BitbucketApi {

    private static final String STATES = "state=OPEN&state=MERGED&state=DECLINED&state=SUPERSEDED";

    /** A listing leaves the reviewers out unless they are asked for. */
    private static final String WITH_REVIEWERS = "&fields=%2Bvalues.reviewers";

    private static final Pattern MENTION = Pattern.compile("@\\{([^}\\s]{1,128})\\}");

    private static final Pattern FULL_COMMIT = Pattern.compile("^[0-9a-f]{40}([0-9a-f]{24})?$");

    private final String api;

    BitbucketCloud(OutboundHttp http, String baseUrl, String token) {
        super(http, baseUrl, token);
        this.api = api(baseUrl);
    }

    /** The API 2.0 of the base URL, or of its {@code /2.0}. */
    static String api(String baseUrl) {
        return baseUrl.endsWith("/2.0") ? baseUrl : baseUrl + "/2.0";
    }

    @Override
    SystemKind kind() {
        return SystemKind.BITBUCKET_CLOUD;
    }

    // ---- One pull request ------------------------------------------------------------------------------------------

    @Override
    CallResult<BitbucketPullRequest> pullRequest(BitbucketRepository repository, long number) {
        return get(pullRequests(repository) + "/" + number, BitbucketCloud::one);
    }

    /** {@code GET …/comments?sort=-created_on}, without the deleted ones; one still pending is its author's draft. */
    @Override
    CallResult<List<Comment>> comments(BitbucketRepository repository, long number, int max) {
        String url = pullRequests(repository) + "/" + number + "/comments?sort=-created_on&pagelen="
                + Math.clamp(max, 1, MAX_COMMENTS) + "&q=" + Json.encode("deleted=false");
        return get(url, body -> {
            List<JsonNode> values = values(body);
            return values != null ? CallResult.ok(comments(values)) : unusable("list of comments");
        });
    }

    @Override
    CallResult<Written> comment(BitbucketRepository repository, long number, String markdown) {
        return send("POST", pullRequests(repository) + "/" + number + "/comments", Map.of("content",
                Map.of("raw", markdown)), body -> {
                    Long id = Json.longValue(body, "id");
                    return id != null ? CallResult.ok(new Written(id, page(body))) : unusable("comment id");
                });
    }

    @Override
    CallResult<Boolean> decline(BitbucketRepository repository, long number) {
        return send("POST", pullRequests(repository) + "/" + number + "/decline", null, body -> CallResult.ok(true));
    }

    @Override
    CallResult<Boolean> describe(BitbucketRepository repository, long number, String description) {
        // The title is required in every change.
        CallResult<BitbucketPullRequest> read = pullRequest(repository, number);
        BitbucketPullRequest pullRequest = read.value();
        if (pullRequest == null) {
            return read.failedAs();
        }
        return send("PUT", pullRequests(repository) + "/" + number, Map.of("title", pullRequest.title(),
                "description", description), body -> CallResult.ok(true));
    }

    /** {@code GET /repositories/{repository}/commit/{abbreviated}}: its hash in full. */
    @Override
    CallResult<Optional<String>> fullCommit(BitbucketRepository repository, String sha) {
        if (FULL_COMMIT.matcher(sha).matches()) {
            return CallResult.ok(Optional.of(sha));
        }
        CallResult<Optional<String>> read = get(api + "/repositories/" + path(repository) + "/commit/"
                + Json.encode(sha) + "?fields=hash", body -> CallResult.ok(Optional.ofNullable(ChangeRequests.commit(
                        Json.text(body, "hash")))));
        return read.failure() != null && read.failure().kind() == CallResult.Kind.NOT_FOUND
                ? CallResult.ok(Optional.empty()) : read;
    }

    // ---- A repository's --------------------------------------------------------------------------------------------

    /** {@code POST …/pullrequests}; without a destination, Bitbucket takes the repository's main branch. */
    @Override
    CallResult<BitbucketPullRequest> create(BitbucketRepository repository, String title, String head,
            @Nullable String base, String description) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("title", title);
        body.put("description", description);
        body.put("source", branch(head));
        if (base != null) {
            body.put("destination", branch(base));
        }
        body.put("close_source_branch", false);
        return send("POST", pullRequests(repository), body, BitbucketCloud::one);
    }

    private static Map<String, Object> branch(String name) {
        return Map.of("branch", Map.of("name", name));
    }

    @Override
    CallResult<BitbucketPullRequest> openOf(BitbucketRepository repository, String head) {
        String query = "source.branch.name=" + quoted(head) + " AND source.repository.full_name="
                + quoted(repository.toString().toLowerCase(Locale.ROOT));
        return list(pullRequests(repository) + "?state=OPEN&pagelen=1&q=" + Json.encode(query), listed -> {
            BitbucketPullRequest first = listed.items().isEmpty() ? null : listed.items().getFirst();
            return first != null ? CallResult.ok(first) : CallResult.failed(CallResult.Kind.NOT_FOUND,
                    "No open pull request of " + head + " in " + repository);
        });
    }

    @Override
    CallResult<List<BitbucketPullRequest>> search(BitbucketQuery query, int limit) {
        String states = query.open() == null ? STATES : query.open() ? "state=OPEN"
                : "state=MERGED&state=DECLINED&state=SUPERSEDED";
        String words = query.words().isEmpty() ? "" : "&q=" + Json.encode("title ~ " + quoted(query.words())
                + " OR description ~ " + quoted(query.words()));
        return list(pullRequests(query.repository()) + "?" + states + "&sort=-updated_on&pagelen="
                + Math.clamp(limit, 1, SystemPolls.PAGE_SIZE) + words + WITH_REVIEWERS, listed -> CallResult.ok(
                        listed.items().stream().filter(item -> item != null).map(item -> item).toList()));
    }

    @Override
    CallResult<SystemPolls.Page> changed(BitbucketRepository repository, Instant since, int offset, int limit,
            @Nullable String seen) {
        int size = SystemPolls.PAGE_SIZE;
        int skip = offset % size;
        String query = "updated_on >= " + DateTimeFormatter.ISO_INSTANT.format(since.truncatedTo(ChronoUnit.SECONDS));
        return list(pullRequests(repository) + "?" + STATES + "&sort=updated_on&pagelen=" + size + "&page="
                + (offset / size + 1) + "&q=" + Json.encode(query) + WITH_REVIEWERS, listed -> {
                    int end = Math.min(listed.items().size(), skip + Math.clamp(limit, 1, size));
                    List<SystemPolls.Subject> subjects = new ArrayList<>();
                    for (int i = skip; i < end; i++) {
                        BitbucketPullRequest item = listed.items().get(i);
                        if (item != null) {
                            subjects.add(item.polled());
                        }
                    }
                    int count = Math.max(0, end - skip);
                    boolean more = end < listed.items().size() || listed.more() && !listed.items().isEmpty();
                    return CallResult.ok(new SystemPolls.Page(subjects, count, more, new SystemPolls.Position(
                            offset + count, null), false, null));
                });
    }

    /** A page of a list, its entries in order (null for an unusable one), and whether another follows. */
    private record Listed(List<@Nullable BitbucketPullRequest> items, boolean more) {
    }

    private <T> CallResult<T> list(String url, Function<Listed, CallResult<T>> handler) {
        return get(url, body -> {
            List<JsonNode> values = values(body);
            if (values == null) {
                return unusable("list of pull requests");
            }
            List<@Nullable BitbucketPullRequest> items = new ArrayList<>();
            values.forEach(value -> items.add(parse(value)));
            return handler.apply(new Listed(items, Json.text(body, "next") != null));
        });
    }

    private String pullRequests(BitbucketRepository repository) {
        return api + "/repositories/" + path(repository) + "/pullrequests";
    }

    private static String path(BitbucketRepository repository) {
        return Json.encode(repository.owner()) + "/" + Json.encode(repository.slug());
    }

    /** A string of Bitbucket's query language, with its quotes and backslashes escaped. */
    static String quoted(String text) {
        return "\"" + text.replace("\\", "\\\\").replace("\"", "\\\"") + "\"";
    }

    // ---- Parsing ---------------------------------------------------------------------------------------------------

    private static CallResult<BitbucketPullRequest> one(JsonNode body) {
        BitbucketPullRequest pullRequest = parse(body);
        return pullRequest != null ? CallResult.ok(pullRequest) : unusable("pull request");
    }

    private static @Nullable List<JsonNode> values(JsonNode body) {
        JsonNode values = body.get("values");
        if (values == null || !values.isArray()) {
            return null;
        }
        List<JsonNode> list = new ArrayList<>();
        values.forEach(list::add);
        return list;
    }

    /** The pull request; null when a field it needs is missing. */
    static @Nullable BitbucketPullRequest parse(JsonNode node) {
        Long number = Json.longValue(node, "id");
        Instant updated = Json.time(Json.text(node, "updated_on"));
        JsonNode destination = node.get("destination");
        JsonNode into = destination != null ? destination.get("repository") : null;
        String fullName = Json.text(into, "full_name");
        BitbucketRepository repository = fullName != null ? BitbucketRepository.parse(fullName).orElse(null) : null;
        ChangeRequests.State state = state(node);
        if (number == null || number < 1 || updated == null || repository == null || state == null) {
            return null;
        }
        String uuid = Json.text(into, "uuid");
        String title = Json.text(node, "title");
        String description = Json.text(node, "description");
        List<Person> reviewers = new ArrayList<>();
        JsonNode asked = node.get("reviewers");
        if (asked != null && asked.isArray()) {
            asked.forEach(reviewer -> {
                Person person = person(reviewer);
                if (person != null) {
                    reviewers.add(person);
                }
            });
        }
        Instant created = Json.time(Json.text(node, "created_on"));
        JsonNode source = node.get("source");
        return new BitbucketPullRequest((uuid != null ? uuid : repository.toString()) + "#" + number, repository,
                number, page(node), title != null && !title.isBlank() ? title : repository.key(number),
                description != null && !description.isBlank() ? description : null, state, reviewers,
                created != null ? created : updated, updated, Json.integer(node, "comment_count", 0),
                person(node.get("author")), Json.text(source != null ? source.get("branch") : null, "name"),
                Json.text(source != null ? source.get("commit") : null, "hash"), 0);
    }

    /** {@code SUPERSEDED} is closed: another pull request took its place. */
    private static ChangeRequests.@Nullable State state(JsonNode node) {
        return switch (String.valueOf(Json.text(node, "state"))) {
            case "OPEN" -> Json.flag(node, "draft") ? ChangeRequests.State.DRAFT : ChangeRequests.State.OPEN;
            case "MERGED" -> ChangeRequests.State.MERGED;
            case "DECLINED", "SUPERSEDED" -> ChangeRequests.State.CLOSED;
            default -> null;
        };
    }

    private static @Nullable String page(JsonNode node) {
        JsonNode links = node.get("links");
        return BitbucketPullRequest.page(Json.text(links != null ? links.get("html") : null, "href"));
    }

    static @Nullable Person person(@Nullable JsonNode node) {
        String account = Json.text(node, "account_id");
        String id = account != null ? account : Json.text(node, "uuid");
        String name = Json.text(node, "display_name");
        return id == null && name == null ? null : new Person(id, null, name);
    }

    /** The comments, oldest first; a deleted or pending one, and one without an id or a time, is left out. */
    static List<Comment> comments(List<JsonNode> values) {
        List<Comment> comments = new ArrayList<>();
        for (JsonNode value : values) {
            Long id = Json.longValue(value, "id");
            Instant created = Json.time(Json.text(value, "created_on"));
            if (id == null || created == null || Json.flag(value, "deleted") || Json.flag(value, "pending")) {
                continue;
            }
            String raw = Json.text(value.get("content"), "raw");
            JsonNode inline = value.get("inline");
            int line = Json.integer(inline, "to", 0);
            comments.add(new Comment(id, person(value.get("user")), raw != null ? raw : "",
                    Comment.place(Json.text(inline, "path"), line > 0 ? line : Json.integer(inline, "from", 0)),
                    created, mentions(raw)));
        }
        comments.sort(Comparator.comparingLong(Comment::id));
        return comments;
    }

    /** Whom a text mentions, {@code @{account id}}, lower case. */
    static Set<String> mentions(@Nullable String raw) {
        Set<String> mentions = new LinkedHashSet<>();
        Matcher matcher = MENTION.matcher(raw != null ? raw : "");
        while (matcher.find()) {
            mentions.add(matcher.group(1).toLowerCase(Locale.ROOT));
        }
        return mentions;
    }

    /** {@code {"error": {"message": …, "detail": …}}}. */
    @Override
    CallResult.Failure failure(OutboundHttp.Response response, @Nullable JsonNode body) {
        JsonNode error = body != null ? body.get("error") : null;
        List<String> messages = new ArrayList<>();
        for (String field : List.of("message", "detail")) {
            String text = Json.text(error, field);
            if (text != null) {
                messages.add(text);
            }
        }
        return Failures.of("Bitbucket", response, messages, false, null);
    }
}
