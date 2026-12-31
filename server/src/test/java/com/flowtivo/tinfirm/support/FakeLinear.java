package com.flowtivo.tinfirm.support;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.jspecify.annotations.Nullable;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Linear's GraphQL API for the tests (ADR-0137), as far as Tinfirm asks it: one server for the whole run, whose
 * workspaces are told apart by the credential, as Linear does it. It keeps issues, comments, states and labels, applies
 * the filters Tinfirm writes, lists with {@code first} and {@code last} in Linear's orders, and answers errors in
 * Linear's form. It is no GraphQL engine: a document is known by its name, and every answer has all the fields the
 * object has, asked for or not. TEST FIXTURE ONLY: every token is a test value.
 */
public final class FakeLinear {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private static final Pattern NAME = Pattern.compile("^(?:query|mutation) ([A-Za-z]+)");

    private static final HttpServer SERVER = start();

    /** The person or application of an {@code Authorization} header. */
    private static final Map<String, Account> ACCOUNTS = new ConcurrentHashMap<>();

    /** What the token endpoint answers a form that has this value: a code, a refresh token, a client id. */
    private static final Map<String, Map<String, Object>> TOKENS = new ConcurrentHashMap<>();

    private static final List<Map<String, String>> TOKEN_FORMS = new CopyOnWriteArrayList<>();

    private FakeLinear() {
    }

    private record Account(Workspace workspace, Map<String, Object> user) {
    }

    /** A request to the API: the document's name, its variables and the {@code Authorization} header. */
    public record Call(String operation, JsonNode variables, String authorization) {
    }

    private record Failure(int status, Map<String, Object> error, Map<String, String> headers) {
    }

    private static HttpServer start() {
        try {
            HttpServer server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
            server.setExecutor(Executors.newCachedThreadPool(Thread.ofPlatform().daemon().factory()));
            server.createContext("/graphql", FakeLinear::graphql);
            server.createContext("/oauth/token", FakeLinear::token);
            server.start();
            return server;
        }
        catch (IOException ex) {
            throw new UncheckedIOException(ex);
        }
    }

    /** The origin of the stub's web app and API, which Linear has at two hosts. */
    public static String origin() {
        return "http://localhost:" + SERVER.getAddress().getPort();
    }

    public static Workspace newWorkspace() {
        return new Workspace("acme-" + UUID.randomUUID().toString().substring(0, 8));
    }

    /** The token endpoint answers a form that has {@code value} (a code, a refresh token, a client id) with these. */
    public static void tokens(String value, String accessToken, @Nullable String refreshToken) {
        Map<String, Object> tokens = new LinkedHashMap<>(Map.of("access_token", accessToken, "token_type", "Bearer",
                "expires_in", 86_399, "scope", "read write"));
        if (refreshToken != null) {
            tokens.put("refresh_token", refreshToken);
        }
        TOKENS.put(value, tokens);
    }

    /** The forms sent to the token endpoint that have {@code value}. */
    public static List<Map<String, String>> tokenForms(String value) {
        return TOKEN_FORMS.stream().filter(form -> form.containsValue(value)).toList();
    }

    /** A time as Linear writes it. */
    public static String time(Instant at) {
        return at.truncatedTo(ChronoUnit.MILLIS).toString();
    }

    /** A workspace: its accounts, teams, issues and comments. */
    public static final class Workspace {

        private final String name;

        private final List<Map<String, Object>> teams = new CopyOnWriteArrayList<>();

        private final List<Map<String, Object>> labels = new CopyOnWriteArrayList<>();

        private final List<Map<String, Object>> issues = new CopyOnWriteArrayList<>();

        private final List<Map<String, Object>> comments = new CopyOnWriteArrayList<>();

        private final List<Call> calls = new CopyOnWriteArrayList<>();

        private final Map<String, Failure> failures = new ConcurrentHashMap<>();

        private final Map<String, String> headers = new ConcurrentHashMap<>();

        private Workspace(String name) {
            this.name = name;
        }

        public String name() {
            return name;
        }

        /** The base URL of the workspace's system. */
        public String url() {
            return origin() + "/" + name;
        }

        /** A person with an API key. */
        public Map<String, Object> user(String key, String displayName, String fullName) {
            Map<String, Object> user = person(displayName, fullName);
            ACCOUNTS.put(key, new Account(this, user));
            return user;
        }

        /** An application, or a person who signed in, with an access token. */
        public Map<String, Object> oauthUser(String accessToken, String displayName, String fullName) {
            Map<String, Object> user = person(displayName, fullName);
            ACCOUNTS.put("Bearer " + accessToken, new Account(this, user));
            return user;
        }

        /** Another access token of a user the workspace has. */
        public void accessToken(String accessToken, Map<String, Object> user) {
            ACCOUNTS.put("Bearer " + accessToken, new Account(this, user));
        }

        /** A member of the workspace whom no credential here belongs to. */
        public static Map<String, Object> person(String displayName, String fullName) {
            return new LinkedHashMap<>(Map.of("id", UUID.randomUUID().toString(), "displayName", displayName, "name",
                    fullName));
        }

        /** A team with a backlog, a started, a completed and a canceled state. */
        public Map<String, Object> team(String key, @Nullable Map<String, Object> parent) {
            Map<String, Object> team = new LinkedHashMap<>(Map.of("id", UUID.randomUUID().toString(), "key", key));
            team.put("states", nodes(List.of(state("Done", "completed", 3), state("Todo", "unstarted", 1),
                    state("In Progress", "started", 2), state("Canceled", "canceled", 4))));
            team.put("parent", parent);
            teams.add(team);
            return team;
        }

        private static Map<String, Object> state(String name, String type, double position) {
            return Map.of("id", UUID.randomUUID().toString(), "name", name, "type", type, "position", position);
        }

        /** A label of a team, or of the workspace. */
        public Map<String, Object> label(String name, @Nullable Map<String, Object> team) {
            Map<String, Object> label = new LinkedHashMap<>(Map.of("id", UUID.randomUUID().toString(), "name", name,
                    "isGroup", false));
            label.put("team", team);
            labels.add(label);
            return label;
        }

        /** An issue of the team in its state {@code Todo}, created and last changed at {@code at}. */
        public Map<String, Object> issue(Map<String, Object> team, int number, String title, Instant at) {
            Map<String, Object> issue = new LinkedHashMap<>();
            issue.put("id", UUID.randomUUID().toString());
            issue.put("identifier", team.get("key") + "-" + number);
            issue.put("url", "https://linear.app/" + name + "/issue/" + team.get("key") + "-" + number + "/title");
            issue.put("title", title);
            issue.put("description", "What to do about **" + title + "**.");
            issue.put("team", team);
            issue.put("state", stateOf(team, "Todo"));
            issue.put("labels", nodes(List.of()));
            issue.put("createdAt", time(at));
            issue.put("updatedAt", time(at));
            issues.add(issue);
            return issue;
        }

        public void enter(Map<String, Object> issue, String state, Instant at) {
            issue.put("state", stateOf(team(issue), state));
            issue.put("updatedAt", time(at));
        }

        public void wear(Map<String, Object> issue, List<Map<String, Object>> worn, Instant at) {
            issue.put("labels", nodes(List.copyOf(worn)));
            issue.put("updatedAt", time(at));
        }

        /** A comment, which does not count as a change of its issue. */
        public Map<String, Object> comment(Map<String, Object> issue, Map<String, Object> user, String body,
                Instant at) {
            Map<String, Object> comment = new LinkedHashMap<>(Map.of("id", UUID.randomUUID().toString(), "body", body,
                    "createdAt", time(at), "issue", issue, "user", user));
            comment.put("url", issue.get("url") + "#comment-" + comment.get("id").toString().substring(0, 8));
            comments.add(comment);
            return comment;
        }

        /** Calls of the document answer this error until {@link #works}. */
        public void fails(String operation, int status, String message, Map<String, Object> extensions,
                Map<String, String> answerHeaders) {
            failures.put(operation, new Failure(status, Map.of("message", message, "extensions", extensions),
                    answerHeaders));
        }

        public void works(String operation) {
            failures.remove(operation);
        }

        /** Every answer has the header. */
        public void answersWith(String header, String value) {
            headers.put(header, value);
        }

        /** The calls of the document so far. */
        public List<Call> calls(String operation) {
            return calls.stream().filter(call -> call.operation().equals(operation)).toList();
        }

        @SuppressWarnings("unchecked")
        private static Map<String, Object> team(Map<String, Object> issue) {
            return (Map<String, Object>) issue.get("team");
        }

        private static Map<String, Object> stateOf(Map<String, Object> team, String name) {
            return list(team.get("states")).stream().filter(state -> state.get("name").equals(name)).findFirst()
                .orElseThrow();
        }

        // ---- The documents -----------------------------------------------------------------------------------------

        private @Nullable Object answer(Account account, String operation, JsonNode variables) {
            Map<String, Object> me = account.user();
            return switch (operation) {
                case "Viewer" -> Map.of("viewer", me, "organization", Map.of("urlKey", name));
                case "Issue", "Read", "States", "Teams", "OwnLabels" -> {
                    Map<String, Object> issue = byKey(variables.get("id").asString());
                    if (issue == null) {
                        yield null;
                    }
                    Map<String, Object> shown = new LinkedHashMap<>(issue);
                    if (operation.equals("Issue")) {
                        shown.put("comments", page(comments.stream()
                            .filter(comment -> comment.get("issue") == issue)
                            .toList(), variables, "createdAt"));
                    }
                    yield Map.of("issue", shown);
                }
                case "Issues", "Find" -> {
                    Map<String, Object> data = new LinkedHashMap<>();
                    data.put("issues", page(matching(issues, variables.get("filter"), me), variables, "updatedAt"));
                    if (variables.path("scoped").asBoolean(false)) {
                        data.put("teams", nodes(matching(teams, variables.get("teams"), me)));
                    }
                    yield data;
                }
                case "Search" -> {
                    String term = variables.get("term").asString().toLowerCase(Locale.ROOT);
                    yield Map.of("searchIssues", page(matching(issues, variables.get("filter"), me).stream()
                        .filter(issue -> String.valueOf(issue.get("title")).toLowerCase(Locale.ROOT)
                            .contains(term))
                        .toList(), variables, "updatedAt"));
                }
                case "Comments" -> Map.of("comments", page(matching(comments, variables.get("filter"), me), variables,
                        "createdAt"));
                case "Newest" -> Map.of("viewer", me, "comments", page(matching(comments, variables.get("filter"), me),
                        variables, "createdAt"));
                case "Labels" -> Map.of("issueLabels", nodes(matching(labels, variables.get("filter"), me)));
                case "Comment" -> {
                    JsonNode input = variables.get("input");
                    Map<String, Object> issue = byKey(input.get("issueId").asString());
                    yield issue == null ? null : Map.of("commentCreate", Map.of("success", true, "comment",
                            comment(issue, me, input.get("body").asString(), Instant.now())));
                }
                case "Update" -> {
                    Map<String, Object> issue = byKey(variables.get("id").asString());
                    if (issue == null) {
                        yield null;
                    }
                    update(issue, variables.get("input"));
                    yield Map.of("issueUpdate", Map.of("success", true));
                }
                case "Link" -> Map.of("attachmentCreate", Map.of("success", true, "attachment", Map.of("id",
                        UUID.randomUUID().toString())));
                default -> throw new IllegalArgumentException("No such document in the tests' Linear: " + operation);
            };
        }

        private void update(Map<String, Object> issue, JsonNode input) {
            if (input.has("stateId")) {
                list(team(issue).get("states")).stream()
                    .filter(state -> state.get("id").equals(input.get("stateId").asString()))
                    .forEach(state -> issue.put("state", state));
            }
            List<Map<String, Object>> worn = new ArrayList<>(list(issue.get("labels")));
            input.path("addedLabelIds").forEach(id -> labels.stream()
                .filter(label -> label.get("id").equals(id.asString()) && !worn.contains(label))
                .forEach(worn::add));
            input.path("removedLabelIds").forEach(id -> worn.removeIf(label -> label.get("id").equals(id.asString())));
            wear(issue, worn, Instant.now());
        }

        private @Nullable Map<String, Object> byKey(String key) {
            return issues.stream()
                .filter(issue -> key.equals(issue.get("id")) || key.equals(issue.get("identifier")))
                .findFirst()
                .orElse(null);
        }
    }

    // ---- Connections and filters -----------------------------------------------------------------------------------

    private static Map<String, Object> nodes(List<Map<String, Object>> list) {
        return Map.of("nodes", list);
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> list(@Nullable Object connection) {
        return connection == null ? List.of() : (List<Map<String, Object>>) ((Map<String, Object>) connection)
            .get("nodes");
    }

    /** Newest first with {@code first}, oldest first with {@code last}, as Linear's {@code orderBy} has it. */
    private static Map<String, Object> page(List<Map<String, Object>> found, JsonNode variables, String order) {
        Comparator<Map<String, Object>> oldest = Comparator.comparing(node -> Instant.parse(String.valueOf(
                node.get(order))));
        boolean last = variables.has("last");
        JsonNode asked = variables.has("comments") ? variables.get("comments")
                : variables.get(last ? "last" : "first");
        int size = asked.asInt();
        if (size < 1 || size > 250) {
            throw new IllegalArgumentException("Linear lists 1 to 250, not " + size);
        }
        List<Map<String, Object>> sorted = found.stream().sorted(last ? oldest : oldest.reversed()).toList();
        return Map.of("nodes", sorted.stream().limit(size).toList(), "pageInfo", Map.of("hasNextPage",
                !last && sorted.size() > size));
    }

    private static List<Map<String, Object>> matching(List<Map<String, Object>> all, @Nullable JsonNode filter,
            Map<String, Object> me) {
        return all.stream().filter(node -> matches(node, filter, me)).toList();
    }

    /** Whether an object fits a filter: every field of it, each a comparison or a filter of a related object. */
    @SuppressWarnings("unchecked")
    private static boolean matches(@Nullable Object value, @Nullable JsonNode filter, Map<String, Object> me) {
        if (filter == null) {
            return true;
        }
        for (Map.Entry<String, JsonNode> part : filter.properties()) {
            JsonNode asked = part.getValue();
            boolean fits = switch (part.getKey()) {
                case "and" -> asked.valueStream().allMatch(clause -> matches(value, clause, me));
                case "or" -> asked.valueStream().anyMatch(clause -> matches(value, clause, me));
                case "null" -> (value == null) == asked.asBoolean();
                case "eq" -> Objects.equals(value, asked.asString());
                case "eqIgnoreCase" -> value != null && asked.asString().equalsIgnoreCase(String.valueOf(value));
                case "containsIgnoreCase" -> value != null && String.valueOf(value)
                    .toLowerCase(Locale.ROOT)
                    .contains(asked.asString().toLowerCase(Locale.ROOT));
                case "in" -> asked.valueStream().anyMatch(one -> one.asString().equals(value));
                case "nin" -> asked.valueStream().noneMatch(one -> one.asString().equals(value));
                case "gte" -> value != null && !Instant.parse(String.valueOf(value))
                    .isBefore(Instant.parse(asked.asString()));
                case "isMe" -> value != null && Objects.equals(((Map<String, Object>) value).get("id"), me.get("id"))
                    == asked.path("eq").asBoolean();
                case "some" -> list(value).stream().anyMatch(one -> matches(one, asked, me));
                default -> matches(value == null ? null : ((Map<String, Object>) value).get(part.getKey()), asked, me);
            };
            if (!fits) {
                return false;
            }
        }
        return true;
    }

    // ---- HTTP ------------------------------------------------------------------------------------------------------

    private static void graphql(HttpExchange exchange) throws IOException {
        String authorization = Objects.requireNonNullElse(exchange.getRequestHeaders().getFirst("Authorization"), "");
        JsonNode asked = JSON.readTree(exchange.getRequestBody().readAllBytes());
        Account account = ACCOUNTS.get(authorization);
        if (account == null) {
            answer(exchange, 401, Map.of("errors", List.of(Map.of("message", "Authentication required, not "
                    + "authenticated", "extensions", Map.of("type", "authentication error", "code",
                            "AUTHENTICATION_ERROR", "userPresentableMessage", "You need to authenticate to access "
                                    + "this operation.")))), Map.of());
            return;
        }
        Matcher name = NAME.matcher(asked.path("query").asString(""));
        String operation = name.find() ? name.group(1) : "";
        Workspace workspace = account.workspace();
        JsonNode variables = asked.path("variables");
        workspace.calls.add(new Call(operation, variables, authorization));
        Failure failure = workspace.failures.get(operation);
        if (failure != null) {
            answer(exchange, failure.status(), Map.of("errors", List.of(failure.error())), failure.headers());
            return;
        }
        try {
            Object data = workspace.answer(account, operation, variables);
            answer(exchange, 200, data != null ? Map.of("data", data)
                    : Map.of("errors", List.of(Map.of("message", "Entity not found: Issue", "extensions", Map.of("type",
                            "invalid input", "code", "INPUT_ERROR", "userPresentableMessage", "Could not find "
                                    + "referenced Issue.")))), workspace.headers);
        }
        catch (RuntimeException ex) {
            answer(exchange, 400, Map.of("errors", List.of(Map.of("message", String.valueOf(ex)))), Map.of());
        }
    }

    private static void token(HttpExchange exchange) throws IOException {
        Map<String, String> form = new LinkedHashMap<>();
        for (String pair : new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8).split("&")) {
            String[] parts = pair.split("=", 2);
            form.put(parts[0], parts.length > 1 ? URLDecoder.decode(parts[1], StandardCharsets.UTF_8) : "");
        }
        TOKEN_FORMS.add(form);
        Map<String, Object> tokens = form.values().stream().map(TOKENS::get).filter(Objects::nonNull).findFirst()
            .orElse(null);
        if (tokens != null) {
            answer(exchange, 200, tokens, Map.of());
        }
        else {
            answer(exchange, 400, Map.of("error", "invalid_client", "error_description", "No such client"), Map.of());
        }
    }

    private static void answer(HttpExchange exchange, int status, Object body, Map<String, String> headers)
            throws IOException {
        byte[] bytes = JSON.writeValueAsBytes(body);
        exchange.getResponseHeaders().add("Content-Type", "application/json");
        headers.forEach((header, value) -> exchange.getResponseHeaders().add(header, value));
        exchange.sendResponseHeaders(status, bytes.length);
        try (exchange) {
            exchange.getResponseBody().write(bytes);
        }
    }
}
