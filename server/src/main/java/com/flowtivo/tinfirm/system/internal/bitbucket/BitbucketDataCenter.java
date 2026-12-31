package com.flowtivo.tinfirm.system.internal.bitbucket;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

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
import com.flowtivo.tinfirm.system.internal.tools.PollSupport;

import tools.jackson.databind.JsonNode;

/**
 * Bitbucket Data Center's REST API at the instance's {@code /rest/api/latest} (ADR-0141). It differs from Cloud's in
 * what a poll needs: a listing cannot be filtered by when a pull request changed, and a comment does not move its
 * {@code updatedDate}. So a poll reads the open pull requests with how many comments each has, compares the counts with
 * those of the poll before, and asks for the newest comment only where a count rose. One that was open then and is not
 * any more is read by itself.
 */
final class BitbucketDataCenter extends BitbucketApi {

    private static final int PAGE = 100;

    /** Pages of open pull requests a poll reads: a thousand of them. */
    private static final int MAX_OPEN_PAGES = 10;

    /** Pages of pull requests in any state a poll reads for those that closed. */
    private static final int MAX_CHANGED_PAGES = 5;

    /** Pages of activities read for a pull request's comments: a reply stands inside the comment it answers. */
    private static final int MAX_ACTIVITY_PAGES = 5;

    /** At a poll's first read, which knows no counts yet, the newest comment is asked of this many. */
    private static final int MAX_FIRST_COMMENTS = 50;

    private static final String BRANCH = "refs/heads/";

    /** {@code @name}, or {@code @"a name"} for one with other characters. */
    private static final Pattern QUOTED_MENTION = Pattern.compile("(?<![A-Za-z0-9_./@-])@\"([^\"\\n]{1,255})\"");

    private final String web;

    private final String api;

    private @Nullable Changes changes;

    BitbucketDataCenter(OutboundHttp http, String baseUrl, String token) {
        super(http, baseUrl, token);
        this.web = baseUrl;
        this.api = baseUrl + "/rest/api/latest";
    }

    @Override
    SystemKind kind() {
        return SystemKind.BITBUCKET_DC;
    }

    // ---- One pull request ------------------------------------------------------------------------------------------

    @Override
    CallResult<BitbucketPullRequest> pullRequest(BitbucketRepository repository, long number) {
        return get(pullRequests(repository) + "/" + number, BitbucketDataCenter::one);
    }

    /** {@code GET …/activities}: the comments among them, with their replies. */
    @Override
    CallResult<List<Comment>> comments(BitbucketRepository repository, long number, int max) {
        Map<Long, Comment> read = new TreeMap<>();
        int start = 0;
        for (int page = 0; page < MAX_ACTIVITY_PAGES; page++) {
            CallResult<Values> activities = values(pullRequests(repository) + "/" + number + "/activities?limit=" + PAGE
                    + "&start=" + start);
            Values values = activities.value();
            if (values == null) {
                return activities.failedAs();
            }
            values.items().forEach(activity -> collect(activity, read));
            if (values.next() == null) {
                break;
            }
            start = values.next();
        }
        List<Comment> comments = List.copyOf(read.values());
        return CallResult.ok(comments.subList(Math.max(0, comments.size() - Math.clamp(max, 1, MAX_COMMENTS)),
                comments.size()));
    }

    @Override
    CallResult<Written> comment(BitbucketRepository repository, long number, String markdown) {
        return send("POST", pullRequests(repository) + "/" + number + "/comments", Map.of("text", markdown), body -> {
            Long id = Json.longValue(body, "id");
            return id != null ? CallResult.ok(new Written(id, web + "/projects/" + path(repository)
                    + "/pull-requests/" + number + "/overview?commentId=" + id)) : unusable("comment id");
        });
    }

    /** {@code POST …/decline?version=}: the version it has now, so that a change in between is not overlooked. */
    @Override
    CallResult<Boolean> decline(BitbucketRepository repository, long number) {
        CallResult<BitbucketPullRequest> read = pullRequest(repository, number);
        return read.value() == null ? read.failedAs() : send("POST", pullRequests(repository) + "/" + number
                + "/decline?version=" + read.value().version(), Map.of(), body -> CallResult.ok(true));
    }

    /** {@code PUT}: the reviewers are sent as they are, since Bitbucket takes them away otherwise. */
    @Override
    CallResult<Boolean> describe(BitbucketRepository repository, long number, String description) {
        CallResult<BitbucketPullRequest> read = pullRequest(repository, number);
        BitbucketPullRequest pullRequest = read.value();
        if (pullRequest == null) {
            return read.failedAs();
        }
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("version", pullRequest.version());
        body.put("title", pullRequest.title());
        body.put("description", description);
        body.put("reviewers", pullRequest.reviewers().stream().filter(reviewer -> reviewer.login() != null)
            .map(reviewer -> Map.of("user", Map.of("name", Objects.requireNonNull(reviewer.login())))).toList());
        if (pullRequest.state() == ChangeRequests.State.DRAFT) {
            body.put("draft", true);
        }
        return send("PUT", pullRequests(repository) + "/" + number, body, answer -> CallResult.ok(true));
    }

    @Override
    CallResult<Optional<String>> fullCommit(BitbucketRepository repository, String sha) {
        return CallResult.ok(Optional.of(sha));
    }

    // ---- A repository's --------------------------------------------------------------------------------------------

    @Override
    CallResult<BitbucketPullRequest> create(BitbucketRepository repository, String title, String head,
            @Nullable String base, String description) {
        String into = base;
        if (into == null) {
            CallResult<String> named = defaultBranch(repository);
            if (named.value() == null) {
                return named.failedAs();
            }
            into = named.value();
        }
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("title", title);
        body.put("description", description);
        body.put("fromRef", ref(repository, BRANCH + head));
        body.put("toRef", ref(repository, into.startsWith(BRANCH) ? into : BRANCH + into));
        return send("POST", pullRequests(repository), body, BitbucketDataCenter::one);
    }

    /** {@code GET …/default-branch}, which before 7.5 was {@code …/branches/default}. */
    private CallResult<String> defaultBranch(BitbucketRepository repository) {
        CallResult<String> named = branch(repository(repository) + "/default-branch");
        return named.failure() != null && named.failure().kind() == CallResult.Kind.NOT_FOUND
                ? branch(repository(repository) + "/branches/default") : named;
    }

    private CallResult<String> branch(String url) {
        return get(url, body -> {
            String id = Json.text(body, "id");
            return id != null && !id.isBlank() ? CallResult.ok(id) : unusable("default branch");
        });
    }

    private static Map<String, Object> ref(BitbucketRepository repository, String id) {
        return Map.of("id", id, "repository", Map.of("slug", repository.slug(), "project", Map.of("key",
                repository.owner())));
    }

    /** {@code GET …/pull-requests?at={branch}&direction=OUTGOING}: those from the branch, whatever repository into. */
    @Override
    CallResult<BitbucketPullRequest> openOf(BitbucketRepository repository, String head) {
        CallResult<Values> read = values(pullRequests(repository) + "?state=OPEN&direction=OUTGOING&at="
                + Json.encode(BRANCH + head) + "&limit=" + PAGE);
        Values values = read.value();
        if (values == null) {
            return read.failedAs();
        }
        for (JsonNode item : values.items()) {
            BitbucketPullRequest pullRequest = parse(item);
            if (pullRequest != null && head.equals(pullRequest.headBranch())
                    && pullRequest.repository().toString().equalsIgnoreCase(repository.toString())) {
                return CallResult.ok(pullRequest);
            }
        }
        return CallResult.failed(CallResult.Kind.NOT_FOUND, "No open pull request of " + head + " in " + repository);
    }

    /** The closed ones are the merged and the declined, which Data Center lists apart. */
    @Override
    CallResult<List<BitbucketPullRequest>> search(BitbucketQuery query, int limit) {
        List<String> states = query.open() == null ? List.of("ALL") : query.open() ? List.of("OPEN")
                : List.of("MERGED", "DECLINED");
        String words = query.words().isEmpty() ? "" : "&filterText=" + Json.encode(query.words());
        List<BitbucketPullRequest> found = new ArrayList<>();
        for (String state : states) {
            CallResult<Values> read = values(pullRequests(query.repository()) + "?state=" + state
                    + "&order=NEWEST&limit=" + Math.clamp(limit, 1, SystemPolls.PAGE_SIZE) + words);
            if (read.value() == null) {
                return read.failedAs();
            }
            read.value().items().stream().map(BitbucketDataCenter::parse).filter(Objects::nonNull).forEach(found::add);
        }
        found.sort(Comparator.comparing(BitbucketPullRequest::updated).reversed());
        return CallResult.ok(List.copyOf(found.subList(0, Math.min(found.size(), limit))));
    }

    // ---- What changed ----------------------------------------------------------------------------------------------

    /**
     * What a poll found in one pass, whose pages it answers from here.
     *
     * @param seen the open ones and how many comments each has, for the next poll
     */
    private record Changes(BitbucketRepository repository, Instant since, List<BitbucketPullRequest> items,
            String seen) {
    }

    @Override
    CallResult<SystemPolls.Page> changed(BitbucketRepository repository, Instant since, int offset, int limit,
            @Nullable String seen) {
        Changes read = changes;
        if (read == null || offset == 0 || !read.repository().equals(repository) || !read.since().equals(since)) {
            CallResult<Changes> now = changes(repository, since, seen);
            if (now.value() == null) {
                return now.failedAs();
            }
            read = now.value();
            changes = read;
        }
        int from = Math.min(offset, read.items().size());
        int end = Math.min(read.items().size(), from + Math.clamp(limit, 1, SystemPolls.PAGE_SIZE));
        return CallResult.ok(new SystemPolls.Page(read.items().subList(from, end).stream()
            .map(BitbucketPullRequest::polled)
            .toList(), end - from, end < read.items().size(), new SystemPolls.Position(end, null), false,
                read.seen()));
    }

    private CallResult<Changes> changes(BitbucketRepository repository, Instant since, @Nullable String seen) {
        Map<Long, BitbucketPullRequest> open = new LinkedHashMap<>();
        CallResult<Boolean> listed = list(repository, "OPEN", MAX_OPEN_PAGES, null, open);
        if (listed.value() == null) {
            return listed.failedAs();
        }
        Map<Long, BitbucketPullRequest> changed = new LinkedHashMap<>();
        CallResult<Boolean> any = list(repository, "ALL", MAX_CHANGED_PAGES, since, changed);
        if (any.value() == null) {
            return any.failedAs();
        }
        changed.values().removeIf(item -> item.open() && !open.containsKey(item.number()));
        changed.putAll(open);
        Map<Long, Integer> before = seen != null ? counts(seen) : null;
        if (before != null) {
            for (long number : before.keySet()) {
                if (changed.containsKey(number)) {
                    continue;
                }
                CallResult<BitbucketPullRequest> closed = pullRequest(repository, number);
                if (closed.value() != null) {
                    changed.put(number, closed.value());
                }
                else if (closed.failure() == null || closed.failure().kind() != CallResult.Kind.NOT_FOUND) {
                    return closed.failedAs();
                }
            }
        }
        List<BitbucketPullRequest> items = new ArrayList<>();
        int asked = 0;
        for (BitbucketPullRequest item : changed.values()) {
            BitbucketPullRequest at = item;
            int known = before != null ? before.getOrDefault(item.number(), 0) : 0;
            if (item.open() && item.comments() > known && (before != null || asked++ < MAX_FIRST_COMMENTS)) {
                CallResult<List<Comment>> newest = comments(repository, item.number(), 1);
                if (newest.value() == null) {
                    return newest.failedAs();
                }
                at = item.commented(newest.value());
            }
            if (!at.updated().isBefore(since)) {
                items.add(at);
            }
        }
        items.sort(Comparator.comparing(BitbucketPullRequest::updated).thenComparing(BitbucketPullRequest::number));
        return CallResult.ok(new Changes(repository, since, items, seen(open.values())));
    }

    /**
     * Reads the repository's pull requests of the state, page by page, the newest first; with {@code since}, until a
     * page of them changed before it.
     */
    private CallResult<Boolean> list(BitbucketRepository repository, String state, int pages, @Nullable Instant since,
            Map<Long, BitbucketPullRequest> into) {
        int start = 0;
        for (int page = 0; page < pages; page++) {
            CallResult<Values> read = values(pullRequests(repository) + "?state=" + state + "&order=NEWEST&limit="
                    + PAGE + "&start=" + start);
            Values values = read.value();
            if (values == null) {
                return read.failedAs();
            }
            boolean recent = false;
            for (JsonNode item : values.items()) {
                BitbucketPullRequest pullRequest = parse(item);
                if (pullRequest != null && (since == null || !pullRequest.updated().isBefore(since))) {
                    into.put(pullRequest.number(), pullRequest);
                    recent = true;
                }
            }
            if (values.next() == null || since != null && !recent) {
                break;
            }
            start = values.next();
        }
        return CallResult.ok(true);
    }

    /** {@code 12:3,15:0}: the open pull requests, each with how many comments it has. */
    static String seen(Collection<BitbucketPullRequest> open) {
        return open.stream()
            .map(item -> item.number() + ":" + item.comments())
            .collect(Collectors.joining(","));
    }

    static Map<Long, Integer> counts(String seen) {
        Map<Long, Integer> counts = new LinkedHashMap<>();
        for (String entry : seen.split(",")) {
            if (entry.matches("[0-9]{1,18}:[0-9]{1,9}")) {
                int colon = entry.indexOf(':');
                counts.put(Long.parseLong(entry.substring(0, colon)), Integer.parseInt(entry.substring(colon + 1)));
            }
        }
        return counts;
    }

    // ---- HTTP ------------------------------------------------------------------------------------------------------

    /** The entries of a page, and where the next one starts, or null for the last. */
    private record Values(List<JsonNode> items, @Nullable Integer next) {
    }

    private CallResult<Values> values(String url) {
        return get(url, body -> {
            JsonNode values = body.get("values");
            if (values == null || !values.isArray()) {
                return unusable("list");
            }
            List<JsonNode> items = new ArrayList<>();
            values.forEach(items::add);
            int next = Json.integer(body, "nextPageStart", -1);
            return CallResult.ok(new Values(items, Json.flag(body, "isLastPage") || next < 0 ? null : next));
        });
    }

    private String repository(BitbucketRepository repository) {
        return api + "/projects/" + path(repository);
    }

    private String pullRequests(BitbucketRepository repository) {
        return repository(repository) + "/pull-requests";
    }

    private static String path(BitbucketRepository repository) {
        return Json.encode(repository.owner()) + "/repos/" + Json.encode(repository.slug());
    }

    // ---- Parsing ---------------------------------------------------------------------------------------------------

    private static CallResult<BitbucketPullRequest> one(JsonNode body) {
        BitbucketPullRequest pullRequest = parse(body);
        return pullRequest != null ? CallResult.ok(pullRequest) : unusable("pull request");
    }

    /** The pull request; null when a field it needs is missing. */
    static @Nullable BitbucketPullRequest parse(JsonNode node) {
        Long number = Json.longValue(node, "id");
        Instant updated = time(node, "updatedDate");
        JsonNode into = node.get("toRef");
        JsonNode target = into != null ? into.get("repository") : null;
        String project = Json.text(target != null ? target.get("project") : null, "key");
        String slug = Json.text(target, "slug");
        BitbucketRepository repository = project != null && slug != null
                ? BitbucketRepository.parse(project + "/" + slug).orElse(null) : null;
        ChangeRequests.State state = switch (String.valueOf(Json.text(node, "state"))) {
            case "OPEN" -> Json.flag(node, "draft") ? ChangeRequests.State.DRAFT : ChangeRequests.State.OPEN;
            case "MERGED" -> ChangeRequests.State.MERGED;
            case "DECLINED" -> ChangeRequests.State.CLOSED;
            default -> null;
        };
        if (number == null || number < 1 || updated == null || repository == null || state == null) {
            return null;
        }
        Long id = Json.longValue(target, "id");
        String title = Json.text(node, "title");
        String description = Json.text(node, "description");
        List<Person> reviewers = new ArrayList<>();
        JsonNode asked = node.get("reviewers");
        if (asked != null && asked.isArray()) {
            asked.forEach(reviewer -> {
                Person person = person(reviewer.get("user"));
                if (person != null) {
                    reviewers.add(person);
                }
            });
        }
        Instant created = time(node, "createdDate");
        JsonNode from = node.get("fromRef");
        String branch = Json.text(from, "id");
        JsonNode author = node.get("author");
        JsonNode self = node.get("links") != null ? node.get("links").get("self") : null;
        return new BitbucketPullRequest((id != null ? id.toString() : repository.toString()) + "#" + number,
                repository, number, BitbucketPullRequest.page(Json.text(self != null ? self.get(0) : null, "href")),
                title != null && !title.isBlank() ? title : repository.key(number),
                description != null && !description.isBlank() ? description : null, state, reviewers,
                created != null ? created : updated, updated, Json.integer(node.get("properties"), "commentCount", 0),
                person(author != null ? author.get("user") : null),
                branch != null && branch.startsWith(BRANCH) ? branch.substring(BRANCH.length()) : branch,
                Json.text(from, "latestCommit"), Objects.requireNonNullElse(Json.longValue(node, "version"), 0L));
    }

    static @Nullable Person person(@Nullable JsonNode node) {
        String login = Json.text(node, "name");
        String id = Json.textOrNumber(node, "id");
        return login == null && id == null ? null : new Person(id, login, Json.text(node, "displayName"));
    }

    private static @Nullable Instant time(JsonNode node, String field) {
        Long millis = Json.longValue(node, field);
        return millis != null ? Instant.ofEpochMilli(millis) : null;
    }

    /** The comment of an activity and its replies, by id; a deleted one is left out, and one still pending. */
    private static void collect(JsonNode activity, Map<Long, Comment> into) {
        if ("COMMENTED".equals(Json.text(activity, "action"))
                && !"DELETED".equals(Json.text(activity, "commentAction"))) {
            collect(activity.get("comment"), place(activity.get("commentAnchor")), into);
        }
    }

    private static void collect(@Nullable JsonNode node, @Nullable String place, Map<Long, Comment> into) {
        if (node == null) {
            return;
        }
        Long id = Json.longValue(node, "id");
        Instant created = time(node, "createdDate");
        if (id != null && created != null && !"PENDING".equals(Json.text(node, "state"))) {
            String text = Json.text(node, "text");
            into.put(id, new Comment(id, person(node.get("author")), text != null ? text : "", place, created,
                    mentions(text)));
        }
        JsonNode replies = node.get("comments");
        if (replies != null && replies.isArray()) {
            replies.forEach(reply -> collect(reply, place, into));
        }
    }

    /** The file and the line; the path is a text, or its parts. */
    private static @Nullable String place(@Nullable JsonNode anchor) {
        String path = Json.text(anchor, "path");
        JsonNode parts = anchor != null && anchor.get("path") != null ? anchor.get("path").get("components") : null;
        if (path == null && parts != null && parts.isArray()) {
            List<String> names = new ArrayList<>();
            parts.forEach(part -> {
                if (part.isString()) {
                    names.add(part.stringValue());
                }
            });
            path = String.join("/", names);
        }
        return Comment.place(path, Json.integer(anchor, "line", 0));
    }

    static Set<String> mentions(@Nullable String text) {
        Set<String> mentions = PollSupport.atMentions(text);
        Matcher matcher = QUOTED_MENTION.matcher(text != null ? text : "");
        while (matcher.find()) {
            mentions.add(matcher.group(1).toLowerCase(Locale.ROOT));
        }
        return mentions;
    }

    /**
     * {@code {"errors": [{"message": …, "exceptionName": …}]}}. Data Center answers {@code 401} also to an account it
     * knows and does not let do this: that is no refused credential.
     */
    @Override
    CallResult.Failure failure(OutboundHttp.Response response, @Nullable JsonNode body) {
        List<String> messages = new ArrayList<>();
        boolean known = response.header("X-AUSERNAME").isPresent();
        JsonNode errors = body != null ? body.get("errors") : null;
        if (errors != null && errors.isArray()) {
            for (JsonNode error : errors) {
                String text = Json.text(error, "message");
                if (text != null) {
                    messages.add(text);
                }
                known |= String.valueOf(Json.text(error, "exceptionName")).endsWith(".AuthorisationException");
            }
        }
        CallResult.Failure failure = Failures.of("Bitbucket", response, messages, false, null);
        return known && failure.kind() == CallResult.Kind.UNAUTHORIZED
                ? new CallResult.Failure(CallResult.Kind.FORBIDDEN, failure.message(), null) : failure;
    }
}
