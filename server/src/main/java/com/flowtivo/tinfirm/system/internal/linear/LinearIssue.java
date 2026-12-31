package com.flowtivo.tinfirm.system.internal.linear;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

import org.jspecify.annotations.Nullable;

import tools.jackson.databind.JsonNode;

import com.flowtivo.tinfirm.system.internal.http.Json;

/**
 * A Linear issue as its API answers it, for the tools and the polls. Its texts are Markdown already.
 *
 * @param id         its UUID, which it keeps when it moves to another team
 * @param identifier what people call it: {@code ENG-123}
 * @param team       the key of its team, {@code ENG}: what a trigger's scope names
 * @param status     the name of its workflow state
 * @param open       false once its state is completed, canceled or a duplicate, or it is in the trash
 * @param assignees  the person it is assigned to, and the agent it is delegated to: an application is never the
 *                   assignee in Linear, an issue is delegated to it
 * @param author     who created it: a user, a person of a connected service, or an application
 */
record LinearIssue(String id, String identifier, String team, String url, String title, @Nullable String description,
        @Nullable String status, boolean open, List<User> assignees, List<String> labels, Instant created,
        Instant updated, @Nullable User author) {

    /** The most labels read of an issue. */
    static final int LABELS = 20;

    /** Who someone is, in a query: a user, whose display name is unique in the workspace. */
    static final String USER = "{ id name displayName }";

    /** What a query asks of an issue without its description: about 40 points each. */
    static final String SUMMARY = "id identifier url title createdAt updatedAt completedAt canceledAt trashed "
            + "state { name type } team { key } assignee " + USER + " delegate " + USER + " creator " + USER
            + " botActor { id name userDisplayName } externalUserCreator " + USER
            + " labels(first: " + LABELS + ") { nodes { name } }";

    /** What a query asks of an issue. */
    static final String FIELDS = SUMMARY + " description";

    /** An issue's identifier, {@code ENG-123}, in upper case. */
    static final Pattern IDENTIFIER = Pattern.compile("^[A-Z0-9]{1,20}-[0-9]{1,10}$");

    /** The states of a closed issue; {@code triage}, {@code backlog}, {@code unstarted} and {@code started} are open. */
    static final Set<String> CLOSED = Set.of("completed", "canceled", "duplicate");

    /**
     * An account of Linear.
     *
     * @param displayName its unique name in the workspace, which mentions use; null for an application's or another
     *                    service's
     */
    record User(@Nullable String id, @Nullable String displayName, @Nullable String name) {
    }

    /**
     * A comment on an issue.
     *
     * @param id its UUID
     */
    record Comment(String id, @Nullable User author, String body, Instant created) {
    }

    LinearIssue {
        assignees = List.copyOf(assignees);
        labels = List.copyOf(labels);
    }

    /** The issue; null without an id, an identifier or its times. */
    static @Nullable LinearIssue parse(@Nullable JsonNode node) {
        String id = Json.text(node, "id");
        String identifier = Json.text(node, "identifier");
        Instant updated = Json.time(Json.text(node, "updatedAt"));
        if (node == null || id == null || identifier == null || updated == null) {
            return null;
        }
        Instant created = Json.time(Json.text(node, "createdAt"));
        String team = Json.text(node.get("team"), "key");
        String title = Json.text(node, "title");
        List<User> assignees = new ArrayList<>();
        for (String field : List.of("assignee", "delegate")) {
            User user = user(node.get(field));
            if (user != null) {
                assignees.add(user);
            }
        }
        List<String> labels = new ArrayList<>();
        for (JsonNode label : nodes(node.get("labels"))) {
            String name = Json.text(label, "name");
            if (name != null && !name.isBlank()) {
                labels.add(name);
            }
        }
        boolean closed = CLOSED.contains(String.valueOf(Json.text(node.get("state"), "type")))
                || Json.text(node, "completedAt") != null || Json.text(node, "canceledAt") != null
                || Json.flag(node, "trashed");
        String url = Json.text(node, "url");
        return new LinearIssue(id, identifier, team != null ? team : identifier.substring(0,
                Math.max(0, identifier.lastIndexOf('-'))), url != null ? url : "",
                title != null && !title.isBlank() ? title : identifier, Json.text(node, "description"),
                Json.text(node.get("state"), "name"), !closed, assignees, labels, created != null ? created : updated,
                updated, author(node, "creator", "externalUserCreator"));
    }

    /** The page of the issue, when it is a plain URL of at most 500 characters. */
    @Nullable String page() {
        return page(url);
    }

    static @Nullable String page(@Nullable String url) {
        return url != null && url.length() <= 500 && url.matches("^https?://\\S+$") ? url : null;
    }

    /** The comments of a connection, oldest first; one without an id or a time is left out. */
    static List<Comment> comments(@Nullable JsonNode connection) {
        List<Comment> comments = new ArrayList<>();
        for (JsonNode node : nodes(connection)) {
            Comment comment = comment(node);
            if (comment != null) {
                comments.add(comment);
            }
        }
        comments.sort(Comparator.comparing(Comment::created));
        return comments;
    }

    static @Nullable Comment comment(JsonNode node) {
        String id = Json.text(node, "id");
        Instant created = Json.time(Json.text(node, "createdAt"));
        if (id == null || created == null) {
            return null;
        }
        String body = Json.text(node, "body");
        return new Comment(id, author(node, "user", "externalUser"), body != null ? body : "", created);
    }

    /** The nodes of a connection; empty when there is none. */
    static List<JsonNode> nodes(@Nullable JsonNode connection) {
        JsonNode nodes = connection != null ? connection.get("nodes") : null;
        List<JsonNode> list = new ArrayList<>();
        if (nodes != null && nodes.isArray()) {
            nodes.forEach(list::add);
        }
        return list;
    }

    /** Who did it: a user, a person of a connected service (Slack, say), or an integration. */
    private static @Nullable User author(JsonNode node, String userField, String externalField) {
        User user = user(node.get(userField));
        if (user != null) {
            return user;
        }
        JsonNode external = node.get(externalField);
        if (external != null && external.isObject()) {
            String name = Json.text(external, "displayName");
            return new User(Json.text(external, "id"), null, name != null ? name : Json.text(external, "name"));
        }
        JsonNode bot = node.get("botActor");
        if (bot != null && bot.isObject()) {
            String person = Json.text(bot, "userDisplayName");
            return new User(Json.text(bot, "id"), null, person != null ? person : Json.text(bot, "name"));
        }
        return null;
    }

    static @Nullable User user(@Nullable JsonNode node) {
        String id = Json.text(node, "id");
        return id != null ? new User(id, Json.text(node, "displayName"), Json.text(node, "name")) : null;
    }
}
