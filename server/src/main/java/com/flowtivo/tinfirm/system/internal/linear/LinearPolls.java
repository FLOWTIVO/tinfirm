package com.flowtivo.tinfirm.system.internal.linear;

import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.jspecify.annotations.Nullable;

import tools.jackson.databind.JsonNode;

import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.SystemKind;
import com.flowtivo.tinfirm.system.SystemPolls;
import com.flowtivo.tinfirm.system.internal.http.Json;
import com.flowtivo.tinfirm.system.internal.http.OutboundHttp;

/**
 * A Linear workspace's reads for a poll (ADR-0137, the package 4 contract, §5.4), over {@link LinearApi}. A poll reads
 * two listings, since a new comment need not count as a change of its issue ({@code updatedAt} moves on "meaningful"
 * updates):
 * <ul>
 * <li>the issues by their last change ({@link SystemPolls.Listing.Kind#LINEAR});</li>
 * <li>the comments by when they were written ({@link SystemPolls.Listing.Kind#LINEAR_COMMENTS}), each as its issue,
 * changed when the comment was written.</li>
 * </ul>
 * Both are read oldest first with {@code last}, and a page goes on from the instant of the last entry read, leaving
 * out those already seen at it ({@link Place}): Linear's own cursors need the listing to stay as it was, and a listing
 * by the last change does not. Neither listing carries comments; {@link #complete} reads an issue's newest.
 */
public final class LinearPolls implements SystemPolls.Session {

    /** The most entries Linear answers per page. */
    static final int MAX_ASKED = 250;

    /** A team's key. */
    static final Pattern TEAM_KEY = Pattern.compile("^[A-Z0-9]{1,20}$");

    /** {@code @name}, not inside a word, an address or a path; a display name may have letters of any script. */
    private static final Pattern AT_MENTION = Pattern.compile("(?<![\\p{L}\\p{N}_./@-])@([\\p{L}\\p{N}]"
            + "(?:[\\p{L}\\p{N}_.-]*[\\p{L}\\p{N}_])?)");

    /** A link to a user's profile, which Linear shows as a mention of that user. */
    private static final Pattern PROFILE = Pattern.compile("https?://[^\\s/]+/[^\\s/]+/profiles/([^\\s/?#)\\]>]+)",
            Pattern.CASE_INSENSITIVE);

    private static final String COMMENT_FIELDS = "id body createdAt user " + LinearIssue.USER + " externalUser "
            + LinearIssue.USER + " botActor { id name userDisplayName }";

    private static final String ISSUES = "query Issues($filter: IssueFilter, $last: Int!, $teams: TeamFilter, "
            + "$scoped: Boolean!) { issues(filter: $filter, last: $last, orderBy: updatedAt) { nodes { "
            + LinearIssue.FIELDS + " } } teams(filter: $teams, first: 100) @include(if: $scoped) { nodes { key } } }";

    private static final String COMMENTS = "query Comments($filter: CommentFilter, $last: Int!) { "
            + "comments(filter: $filter, last: $last, orderBy: createdAt) { nodes { id createdAt issue { "
            + LinearIssue.FIELDS + " } } } }";

    private static final String NEWEST = "query Newest($filter: CommentFilter, $first: Int!) { "
            + "viewer { id displayName } comments(filter: $filter, first: $first, orderBy: createdAt) { "
            + "pageInfo { hasNextPage } nodes { " + COMMENT_FIELDS + " } } }";

    private static final String READ = "query Read($id: String!) { issue(id: $id) { " + LinearIssue.FIELDS + " } }";

    private static final String SEARCH = "query Find($filter: IssueFilter, $first: Int!) { "
            + "issues(filter: $filter, first: $first, orderBy: updatedAt) { nodes { " + LinearIssue.SUMMARY + " } } }";

    private final LinearApi api;

    public LinearPolls(OutboundHttp http, String workspaceUrl, String token, boolean oauth) {
        this.api = LinearApi.of(http, workspaceUrl, token, oauth);
    }

    @Override
    public SystemKind kind() {
        return SystemKind.LINEAR;
    }

    @Override
    public SystemPolls.@Nullable RateLimit rate() {
        return api.rate();
    }

    @Override
    public Instant precision(Instant instant) {
        return instant.truncatedTo(ChronoUnit.MILLIS);
    }

    // ---- The listings ----------------------------------------------------------------------------------------------

    @Override
    public CallResult<SystemPolls.Page> list(SystemPolls.Listing listing, Instant since, SystemPolls.Position from,
            int limit, @Nullable String etag) {
        List<String> teams = listing.scopes().stream().map(LinearPolls::team).toList();
        for (String team : teams) {
            if (!TEAM_KEY.matcher(team).matches()) {
                return CallResult.failed(CallResult.Kind.INVALID, "Not the key of a Linear team: " + team);
            }
        }
        int max = Math.clamp(limit, 1, SystemPolls.PAGE_SIZE);
        Place place = Place.of(from.cursor(), since);
        int asked = Math.min(MAX_ASKED, max + place.seen().size());
        Map<String, Object> bound = Map.of("gte", place.at().toString());
        Map<String, Object> inTeams = Map.of("team", Map.of("key", Map.of("in", teams)));
        if (listing.kind() == SystemPolls.Listing.Kind.LINEAR_COMMENTS) {
            Map<String, Object> filter = Map.of("createdAt", bound, "issue",
                    teams.isEmpty() ? Map.of("null", false) : inTeams);
            return api.call(COMMENTS, Map.of("filter", filter, "last", asked), data -> {
                Entries read = entries(data.get("comments"), place, max, asked, "createdAt",
                        node -> LinearIssue.parse(node.get("issue")));
                return CallResult.ok(page(from, read, firstAndLast(read.fresh())));
            });
        }
        List<Object> clauses = new ArrayList<>(List.of(Map.of("updatedAt", bound)));
        if (!teams.isEmpty()) {
            clauses.add(inTeams);
        }
        if (listing.assignedOnly()) {
            clauses.add(LinearQuery.assignedToMe());
        }
        Map<String, Object> variables = new HashMap<>(Map.of("filter", Map.of("and", clauses), "last", asked,
                "scoped", !teams.isEmpty()));
        if (!teams.isEmpty()) {
            variables.put("teams", Map.of("key", Map.of("in", teams)));
        }
        return api.call(ISSUES, variables, data -> {
            // A team the account may not see is no error of the filter: it only finds nothing.
            Set<String> visible = new LinkedHashSet<>();
            LinearIssue.nodes(data.get("teams")).forEach(team -> visible.add(Json.text(team, "key")));
            for (String team : teams) {
                if (!visible.contains(team)) {
                    return CallResult.failed(CallResult.Kind.NOT_FOUND, "Linear has no team " + team
                            + ", or the account may not see it");
                }
            }
            Entries read = entries(data.get("issues"), place, max, asked, "updatedAt", LinearIssue::parse);
            return CallResult.ok(page(from, read, read.fresh()));
        });
    }

    private static String team(String scope) {
        return scope.strip().toUpperCase(Locale.ROOT);
    }

    private static SystemPolls.Page page(SystemPolls.Position from, Entries read, List<Entry> used) {
        List<SystemPolls.Subject> subjects = used.stream()
            .filter(entry -> entry.issue() != null)
            .map(entry -> subject(Objects.requireNonNull(entry.issue()), entry.at(), List.of(), 0))
            .toList();
        int count = read.fresh().size();
        return new SystemPolls.Page(subjects, count, count > 0 && read.more(), new SystemPolls.Position(
                from.offset() + count, read.next().encode()), false, null);
    }

    /**
     * An entry of a listing: an issue, or a comment's.
     *
     * @param at when the issue changed, or the comment was written
     */
    private record Entry(String id, Instant at, @Nullable LinearIssue issue) {
    }

    /** What a page added to the listing, oldest first, whether more follows, and where. */
    private record Entries(List<Entry> fresh, boolean more, Place next) {
    }

    private static Entries entries(@Nullable JsonNode connection, Place place, int max, int asked, String time,
            Function<JsonNode, @Nullable LinearIssue> issue) {
        List<JsonNode> nodes = LinearIssue.nodes(connection);
        List<Entry> fresh = new ArrayList<>();
        for (JsonNode node : nodes) {
            String id = Json.text(node, "id");
            Instant at = Json.time(Json.text(node, time));
            if (id != null && at != null && !place.saw(id, at)) {
                fresh.add(new Entry(id, at, issue.apply(node)));
            }
        }
        fresh.sort(Comparator.comparing(Entry::at));
        boolean more = nodes.size() >= asked || fresh.size() > max;
        List<Entry> taken = List.copyOf(fresh.size() > max ? fresh.subList(0, max) : fresh);
        return new Entries(taken, more, place.after(taken));
    }

    /**
     * Of the comments read, each issue's first and last: handling an issue reads all its new comments. The last one
     * may be too new for this pass, which leaves it for the next; the first is then handled now.
     */
    private static List<Entry> firstAndLast(List<Entry> comments) {
        Map<String, Entry> first = new LinkedHashMap<>();
        Map<String, Entry> last = new LinkedHashMap<>();
        for (Entry entry : comments) {
            if (entry.issue() != null) {
                first.putIfAbsent(entry.issue().id(), entry);
                last.put(entry.issue().id(), entry);
            }
        }
        Set<Entry> kept = new LinkedHashSet<>(first.values());
        kept.addAll(last.values());
        return kept.stream().sorted(Comparator.comparing(Entry::at)).toList();
    }

    /**
     * Where a listing goes on: from an instant, without the entries already seen at it. As a cursor it is
     * {@code {epoch milliseconds}|{ids}}, each id by its first {@value #ID} characters.
     */
    record Place(Instant at, Set<String> seen) {

        /** The characters of an id that a cursor keeps. */
        static final int ID = 8;

        /**
         * The most entries of one millisecond a cursor names; those beyond them are not read. Linear answers at most 250
         * at once and changes at most 50 issues in one transaction, so none are expected.
         */
        static final int MAX_SEEN = 200;

        private static final Pattern CURSOR = Pattern.compile("^([0-9]{1,15})\\|([0-9a-z,-]*)$");

        Place {
            seen = Set.copyOf(seen);
        }

        static Place of(@Nullable String cursor, Instant since) {
            Matcher matcher = CURSOR.matcher(cursor != null ? cursor : "");
            if (!matcher.matches()) {
                return new Place(since.truncatedTo(ChronoUnit.MILLIS), Set.of());
            }
            Set<String> seen = new LinkedHashSet<>(List.of(matcher.group(2).split(",")));
            seen.remove("");
            return new Place(Instant.ofEpochMilli(Long.parseLong(matcher.group(1))), seen);
        }

        boolean saw(String id, Instant instant) {
            return instant.truncatedTo(ChronoUnit.MILLIS).equals(at) && seen.contains(shortened(id));
        }

        /** The place after these entries, oldest first. */
        Place after(List<Entry> read) {
            if (read.isEmpty()) {
                return this;
            }
            Instant last = read.getLast().at().truncatedTo(ChronoUnit.MILLIS);
            Set<String> there = new LinkedHashSet<>(last.equals(at) ? seen : Set.of());
            read.stream()
                .filter(entry -> entry.at().truncatedTo(ChronoUnit.MILLIS).equals(last))
                .forEach(entry -> there.add(shortened(entry.id())));
            return there.size() > MAX_SEEN ? new Place(last.plusMillis(1), Set.of()) : new Place(last, there);
        }

        String encode() {
            return at.toEpochMilli() + "|" + String.join(",", seen);
        }

        private static String shortened(String id) {
            String plain = id.toLowerCase(Locale.ROOT).replaceAll("[^0-9a-z-]", "-");
            return plain.length() > ID ? plain.substring(0, ID) : plain;
        }
    }

    // ---- One issue -------------------------------------------------------------------------------------------------

    @Override
    public CallResult<SystemPolls.Subject> complete(SystemPolls.Subject subject, @Nullable Instant commentsSince) {
        Map<String, Object> filter = new HashMap<>(Map.of("issue", Map.of("id", Map.of("eq", subject.id()))));
        if (commentsSince != null) {
            filter.put("createdAt", Map.of("gte", commentsSince.truncatedTo(ChronoUnit.MILLIS).toString()));
        }
        return api.call(NEWEST, Map.of("filter", filter, "first", SystemPolls.COMMENTS), data -> {
            LinearIssue.User viewer = LinearIssue.user(data.get("viewer"));
            List<SystemPolls.Comment> comments = LinearIssue.comments(data.get("comments"))
                .stream()
                .map(comment -> new SystemPolls.Comment(comment.id(), comment.created().toEpochMilli(),
                        user(comment.author()), comment.body(), comment.created(), mentions(comment.body(), viewer)))
                .toList();
            return CallResult.ok(subject.withComments(comments));
        });
    }

    @Override
    public CallResult<SystemPolls.Subject> read(String key) {
        String identifier = key.strip().toUpperCase(Locale.ROOT);
        if (!LinearIssue.IDENTIFIER.matcher(identifier).matches()) {
            return CallResult.failed(CallResult.Kind.NOT_FOUND, "`" + key + "` is not the identifier of a Linear "
                    + "issue");
        }
        CallResult<SystemPolls.Subject> read = api.call(READ, Map.of("id", identifier), data -> {
            LinearIssue issue = LinearIssue.parse(data.get("issue"));
            return issue != null ? CallResult.ok(subject(issue, issue.updated(), List.of(), 0))
                    : CallResult.failed(CallResult.Kind.INVALID, "Linear returned no usable issue");
        });
        return read.value() != null ? complete(read.value(), null) : read;
    }

    @Override
    public CallResult<List<SystemPolls.Subject>> search(@Nullable String scope, @Nullable String query, int limit) {
        String words = query != null ? query.strip() : "";
        String team = scope != null && !scope.isBlank() ? team(scope) : null;
        if (team != null && !TEAM_KEY.matcher(team).matches()) {
            return CallResult.failed(CallResult.Kind.INVALID, "Not the key of a Linear team: " + scope);
        }
        if (LinearIssue.IDENTIFIER.matcher(words.toUpperCase(Locale.ROOT)).matches()) {
            CallResult<SystemPolls.Subject> one = api.call(READ, Map.of("id", words.toUpperCase(Locale.ROOT)),
                    data -> {
                        LinearIssue issue = LinearIssue.parse(data.get("issue"));
                        return issue != null ? CallResult.ok(subject(issue, issue.updated(), List.of(), 0))
                                : CallResult.failed(CallResult.Kind.NOT_FOUND, "Linear has no such issue");
                    });
            if (one.value() != null) {
                return CallResult.ok(SystemPolls.inScope(one.value(), team) ? List.of(one.value()) : List.of());
            }
            return Objects.requireNonNull(one.failure()).kind() == CallResult.Kind.NOT_FOUND
                    ? CallResult.ok(List.of()) : one.failedAs();
        }
        List<Object> clauses = new ArrayList<>();
        if (team != null) {
            clauses.add(Map.of("team", Map.of("key", Map.of("eq", team))));
        }
        for (String word : words.split("\\s+")) {
            if (!word.isEmpty()) {
                clauses.add(Map.of("title", Map.of("containsIgnoreCase", word)));
            }
        }
        int max = Math.clamp(limit, 1, SystemPolls.PAGE_SIZE);
        return api.call(SEARCH, Map.of("filter", clauses.isEmpty() ? Map.of() : Map.of("and", clauses), "first", max),
                data -> CallResult.ok(LinearIssue.nodes(data.get("issues"))
                    .stream()
                    .map(LinearIssue::parse)
                    .filter(Objects::nonNull)
                    .limit(max)
                    .map(issue -> subject(issue, issue.updated(), List.of(), 0))
                    .toList()));
    }

    // ---- Reading ---------------------------------------------------------------------------------------------------

    private static SystemPolls.Subject subject(LinearIssue issue, Instant updated, List<SystemPolls.Comment> comments,
            int total) {
        return new SystemPolls.Subject(issue.id(), issue.identifier(), SystemPolls.SubjectKind.ISSUE, issue.team(),
                issue.page(), issue.title(), issue.description(), issue.status(), null, issue.open(),
                issue.assignees().stream().map(LinearPolls::user).filter(Objects::nonNull).toList(), issue.labels(),
                issue.created(), updated, comments, total, user(issue.author()), null);
    }

    private static SystemPolls.@Nullable User user(LinearIssue.@Nullable User user) {
        return user != null ? new SystemPolls.User(user.id(), user.displayName(), user.name()) : null;
    }

    /**
     * Who a comment mentions, lower case: every {@code @name} and every linked profile, and the account of the
     * credential by its id when its display name stands after an {@code @}, since that name may have spaces.
     */
    static Set<String> mentions(String body, LinearIssue.@Nullable User viewer) {
        Set<String> mentions = new LinkedHashSet<>();
        Matcher at = AT_MENTION.matcher(body);
        while (at.find()) {
            mentions.add(at.group(1).toLowerCase(Locale.ROOT));
        }
        Matcher profile = PROFILE.matcher(body);
        while (profile.find()) {
            mentions.add(decoded(profile.group(1)).toLowerCase(Locale.ROOT));
        }
        if (viewer != null && viewer.id() != null && viewer.displayName() != null && !viewer.displayName().isBlank()) {
            String name = viewer.displayName();
            Pattern named = Pattern.compile("(?<![\\p{L}\\p{N}_./@-])@" + Pattern.quote(name) + "(?![\\p{L}\\p{N}_])",
                    Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
            if (mentions.contains(name.toLowerCase(Locale.ROOT)) || named.matcher(body).find()) {
                mentions.add(viewer.id().toLowerCase(Locale.ROOT));
            }
        }
        return mentions;
    }

    private static String decoded(String segment) {
        try {
            return URLDecoder.decode(segment.replace("+", "%2B"), StandardCharsets.UTF_8);
        }
        catch (IllegalArgumentException ex) {
            return segment;
        }
    }
}
