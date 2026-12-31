package com.flowtivo.tinfirm.system.internal.linear;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import org.jspecify.annotations.Nullable;

import tools.jackson.databind.JsonNode;

import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.internal.http.Json;
import com.flowtivo.tinfirm.system.internal.http.OutboundHttp;
import com.flowtivo.tinfirm.system.internal.tools.MarkdownLabels;
import com.flowtivo.tinfirm.system.internal.tools.Subject;
import com.flowtivo.tinfirm.system.internal.tools.Tracker;

/**
 * A Linear workspace for the tools (ADR-0137), a client for one call over {@link LinearApi}. An issue is read by its
 * identifier, {@code ENG-123}; its texts are Markdown on both sides. A workflow transition is Linear's change of the
 * issue's state to another of its team. Labels are the team's, its parent teams' and the workspace's: a label that
 * none of them has is refused, not created. An attachment of Linear is a link, which is how the conversation is linked
 * to the issue; Linear takes one per URL and issue.
 */
public final class LinearTracker implements Tracker {

    /** An issue's identifier, which the tools take as its key. */
    public static final Pattern KEY = LinearIssue.IDENTIFIER;

    /** Labels and states read of a team, at most. */
    private static final int NAMES = 250;

    private static final String GET = "query Issue($id: String!, $comments: Int!) { issue(id: $id) { "
            + LinearIssue.FIELDS + " comments(first: $comments, orderBy: createdAt) { pageInfo { hasNextPage } nodes "
            + "{ id body createdAt user " + LinearIssue.USER + " externalUser " + LinearIssue.USER
            + " botActor { id name userDisplayName } } } } }";

    private static final String FILTER = "query Issues($filter: IssueFilter, $first: Int!) { "
            + "issues(filter: $filter, first: $first, orderBy: updatedAt) { nodes { " + LinearIssue.SUMMARY + " } } }";

    private static final String SEARCH = "query Search($term: String!, $filter: IssueFilter, $first: Int!) { "
            + "searchIssues(term: $term, includeComments: true, filter: $filter, first: $first) { nodes { "
            + LinearIssue.SUMMARY + " } } }";

    private static final String COMMENT = "mutation Comment($input: CommentCreateInput!) { "
            + "commentCreate(input: $input) { success comment { id url } } }";

    private static final String STATES = "query States($id: String!) { issue(id: $id) { team { states(first: " + NAMES
            + ") { nodes { id name position } } } } }";

    private static final String UPDATE = "mutation Update($id: String!, $input: IssueUpdateInput!) { "
            + "issueUpdate(id: $id, input: $input) { success } }";

    /** The team's parents, whose labels its issues take too: Linear nests teams at most five deep. */
    private static final String TEAMS = "query Teams($id: String!) { issue(id: $id) { team { id key parent { id parent "
            + "{ id parent { id parent { id } } } } } } }";

    private static final String LABELS = "query Labels($filter: IssueLabelFilter) { issueLabels(filter: $filter, "
            + "first: " + NAMES + ") { nodes { id name isGroup team { id } } } }";

    private static final String OWN_LABELS = "query OwnLabels($id: String!) { issue(id: $id) { labels(first: "
            + NAMES + ") { nodes { id name } } } }";

    private static final String LINK = "mutation Link($input: AttachmentCreateInput!) { "
            + "attachmentCreate(input: $input) { success attachment { id } } }";

    private final LinearApi api;

    /**
     * @param workspaceUrl the system's base URL, {@code https://linear.app/{workspace}}
     * @param oauth        whether the token is an OAuth access token, else a member's API key
     */
    public LinearTracker(OutboundHttp http, String workspaceUrl, String token, boolean oauth) {
        this.api = LinearApi.of(http, workspaceUrl, token, oauth);
    }

    @Override
    public String name() {
        return LinearApi.name();
    }

    // ---- Reads -----------------------------------------------------------------------------------------------------

    /** The issue with its newest comments; of more than were asked for, only that there are more is known. */
    @Override
    public CallResult<Subject> get(String key, int comments) {
        return api.call(GET, Map.of("id", key, "comments", comments), data -> {
            LinearIssue issue = LinearIssue.parse(data.get("issue"));
            if (issue == null) {
                return CallResult.failed(CallResult.Kind.INVALID, name() + " returned no usable issue");
            }
            JsonNode connection = data.get("issue").get("comments");
            List<Subject.Comment> read = LinearIssue.comments(connection).stream()
                .map(comment -> new Subject.Comment(comment.id(), user(comment.author()), comment.body(),
                        comment.created()))
                .toList();
            boolean more = connection != null && Json.flag(connection.get("pageInfo"), "hasNextPage");
            return CallResult.ok(subject(issue, read, more ? read.size() + 1 : read.size()));
        });
    }

    /** Linear's search for the words, best match first; without words, the filter alone, newest change first. */
    @Override
    public CallResult<List<Subject>> search(String query, int limit) {
        LinearQuery asked;
        try {
            asked = LinearQuery.parse(query);
        }
        catch (IllegalArgumentException ex) {
            return CallResult.failed(CallResult.Kind.INVALID, ex.getMessage());
        }
        boolean words = !asked.words().isEmpty();
        Map<String, Object> variables = new HashMap<>();
        variables.put("first", limit);
        if (asked.filter() != null) {
            variables.put("filter", asked.filter());
        }
        if (words) {
            variables.put("term", asked.words());
        }
        return api.call(words ? SEARCH : FILTER, variables, data -> CallResult.ok(LinearIssue.nodes(data.get(
                words ? "searchIssues" : "issues"))
            .stream()
            .map(LinearIssue::parse)
            .filter(Objects::nonNull)
            .limit(limit)
            .map(issue -> subject(issue, List.of(), 0))
            .toList()));
    }

    // ---- Writes ----------------------------------------------------------------------------------------------------

    @Override
    public CallResult<Subject.Posted> comment(String key, String markdown, @Nullable String label) {
        String body = label != null ? MarkdownLabels.withLabel(label, markdown) : markdown;
        return api.call(COMMENT, Map.of("input", Map.of("issueId", key, "body", body)), data -> {
            JsonNode comment = data.path("commentCreate").get("comment");
            String id = Json.text(comment, "id");
            return id != null ? CallResult.ok(new Subject.Posted(id, LinearIssue.page(Json.text(comment, "url"))))
                    : CallResult.failed(CallResult.Kind.INVALID, name() + " returned no comment id");
        });
    }

    /** The states of the issue's team, in the order of its workflow: an issue may move from any to any. */
    @Override
    public CallResult<List<Subject.Transition>> transitions(String key) {
        return api.call(STATES, Map.of("id", key), data -> CallResult.ok(LinearIssue.nodes(data.path("issue")
            .path("team")
            .get("states"))
            .stream()
            .filter(state -> Json.text(state, "id") != null && Json.text(state, "name") != null)
            .sorted(Comparator.comparingDouble(state -> state.path("position").asDouble(0)))
            .map(state -> new Subject.Transition(Objects.requireNonNull(Json.text(state, "id")),
                    Objects.requireNonNull(Json.text(state, "name")), Json.text(state, "name")))
            .toList()));
    }

    @Override
    public CallResult<Boolean> transition(String key, String transitionId) {
        return update(key, Map.of("stateId", transitionId));
    }

    /**
     * Adds labels by their names, ignoring case. All are looked up first, so that a name nobody made a label of adds
     * none of them.
     */
    @Override
    public CallResult<Boolean> addLabels(String key, List<String> labels) {
        CallResult<List<String>> teams = api.call(TEAMS, Map.of("id", key), data -> {
            List<String> chain = new ArrayList<>();
            JsonNode team = data.path("issue").get("team");
            while (team != null && team.isObject()) {
                String id = Json.text(team, "id");
                if (id != null) {
                    chain.add(id);
                }
                team = team.get("parent");
            }
            return CallResult.ok(chain);
        });
        if (teams.value() == null) {
            return teams.failedAs();
        }
        List<String> chain = teams.value();
        Map<String, Object> filter = Map.of("and", List.of(
                Map.of("or", labels.stream().map(label -> Map.of("name", Map.of("eqIgnoreCase", label))).toList()),
                Map.of("team", Map.of("or", List.of(Map.of("null", true), Map.of("id", Map.of("in", chain)))))));
        CallResult<List<String>> ids = api.call(LABELS, Map.of("filter", filter), data -> {
            List<JsonNode> known = LinearIssue.nodes(data.get("issueLabels"))
                .stream()
                .filter(label -> !Json.flag(label, "isGroup"))
                .sorted(Comparator.comparingInt(label -> nearness(chain, label)))
                .toList();
            List<String> found = new ArrayList<>();
            List<String> unknown = new ArrayList<>();
            for (String label : labels) {
                String id = known.stream()
                    .filter(candidate -> label.equalsIgnoreCase(Json.text(candidate, "name")))
                    .map(candidate -> Json.text(candidate, "id"))
                    .filter(Objects::nonNull)
                    .findFirst()
                    .orElse(null);
                if (id != null) {
                    found.add(id);
                }
                else {
                    unknown.add("`" + label + "`");
                }
            }
            return unknown.isEmpty() ? CallResult.ok(found)
                    : CallResult.failed(CallResult.Kind.INVALID, "Neither the issue's team nor the workspace has the "
                            + "label " + String.join(", ", unknown) + ", and Tinfirm creates none in Linear");
        });
        return ids.value() != null ? update(key, Map.of("addedLabelIds", ids.value())) : ids.failedAs();
    }

    /** How near a label's team is to the issue's: its own before a parent team's, the workspace's last. */
    private static int nearness(List<String> chain, JsonNode label) {
        String team = Json.text(label.get("team"), "id");
        int at = team != null ? chain.indexOf(team) : -1;
        return at >= 0 ? at : chain.size();
    }

    @Override
    public CallResult<Boolean> removeLabel(String key, String label) {
        CallResult<Set<String>> own = api.call(OWN_LABELS, Map.of("id", key), data -> CallResult.ok(LinearIssue.nodes(
                data.path("issue").get("labels"))
            .stream()
            .filter(node -> label.toLowerCase(Locale.ROOT).equals(String.valueOf(Json.text(node, "name"))
                .toLowerCase(Locale.ROOT)))
            .map(node -> Json.text(node, "id"))
            .filter(Objects::nonNull)
            .collect(Collectors.toSet())));
        if (own.value() == null) {
            return own.failedAs();
        }
        return own.value().isEmpty() ? CallResult.ok(false)
                : update(key, Map.of("removedLabelIds", List.copyOf(own.value())));
    }

    /** An attachment with the URL: a second one with the same URL on the same issue updates the first. */
    @Override
    public CallResult<String> remoteLink(String key, String url, String title) {
        return api.call(LINK, Map.of("input", Map.of("issueId", key, "url", url, "title", title)), data -> {
            String id = Json.text(data.path("attachmentCreate").get("attachment"), "id");
            return CallResult.ok(id != null ? id : "");
        });
    }

    private CallResult<Boolean> update(String key, Map<String, ?> input) {
        return api.call(UPDATE, Map.of("id", key, "input", input),
                data -> Json.flag(data.get("issueUpdate"), "success") ? CallResult.ok(true)
                        : CallResult.failed(CallResult.Kind.INVALID, name() + " did not change " + key));
    }

    @Override
    public @Nullable String toMarkdown(@Nullable String text) {
        return text == null || text.isBlank() ? null : text;
    }

    // ---- Reading ---------------------------------------------------------------------------------------------------

    private static Subject subject(LinearIssue issue, List<Subject.Comment> comments, int total) {
        return new Subject(false, issue.identifier(), issue.page(), issue.title(), issue.description(),
                issue.status(), null, !issue.open(), issue.assignees().stream().map(LinearTracker::user)
                    .filter(Objects::nonNull).toList(), issue.labels(), issue.created(), issue.updated(), comments,
                total, user(issue.author()));
    }

    /** A user by the display name, which is what a mention takes; an application or another service's by its name. */
    private static Subject.@Nullable User user(LinearIssue.@Nullable User user) {
        if (user == null) {
            return null;
        }
        String name = user.displayName() != null ? user.displayName() : user.name() != null ? user.name() : user.id();
        return name != null ? new Subject.User(name, user.name()) : null;
    }
}
