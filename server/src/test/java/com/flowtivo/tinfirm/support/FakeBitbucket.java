package com.flowtivo.tinfirm.support;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import org.jspecify.annotations.Nullable;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Bitbucket for the tests (ADR-0141), Cloud's API 2.0 and Data Center's REST API, as far as Tinfirm asks them: one
 * server for the whole run, on which every {@link Site} has a base URL of its own. The two differ where the real ones
 * do: Cloud abbreviates commits, leaves the reviewers out of a listing and moves {@code updated_on} with a comment; Data
 * Center names the account in its answers' headers, counts comments and leaves {@code updatedDate} as it was, and takes
 * a change only with the version it has. TEST FIXTURE ONLY: every token is a test value.
 */
public final class FakeBitbucket {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private static final Pattern CLOUD_PULLS = Pattern.compile(
            "/2\\.0/repositories/([^/]+/[^/]+)/pullrequests(?:/([0-9]+)(/[a-z]+)?)?");

    private static final Pattern DC_PULLS = Pattern.compile(
            "/rest/api/latest/projects/([^/]+)/repos/([^/]+)/pull-requests(?:/([0-9]+)(/[a-z]+)?)?");

    private static final AtomicLong IDS = new AtomicLong(1_000);

    private static final Map<String, Site> SITES = new ConcurrentHashMap<>();

    private static final HttpServer SERVER = start();

    private FakeBitbucket() {
    }

    /** Someone with an account: the Atlassian account id or the numeric id, the user name and the name people read. */
    public record Account(String id, String login, String name) {
    }

    /** A request as it came: the path under the site's base URL, and its query, decoded. */
    public record Call(String method, String path, Map<String, List<String>> query, @Nullable JsonNode body,
            String authorization) {
    }

    private record Answer(int status, @Nullable Object body) {
    }

    private record Comment(long id, Account author, String text, @Nullable String file, int line, Instant created) {
    }

    private static HttpServer start() {
        try {
            HttpServer server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
            server.setExecutor(Executors.newCachedThreadPool(Thread.ofPlatform().daemon().factory()));
            server.createContext("/", FakeBitbucket::handle);
            server.start();
            return server;
        }
        catch (IOException ex) {
            throw new UncheckedIOException(ex);
        }
    }

    public static Site cloud() {
        return site(true);
    }

    public static Site dataCenter() {
        return site(false);
    }

    private static Site site(boolean cloud) {
        Site site = new Site(cloud, (cloud ? "cloud-" : "dc-") + UUID.randomUUID().toString().substring(0, 8));
        SITES.put(site.name, site);
        return site;
    }

    private static void handle(HttpExchange exchange) throws IOException {
        try (exchange) {
            String[] parts = exchange.getRequestURI().getRawPath().split("/", 3);
            Site site = SITES.get(parts[1]);
            byte[] sent = exchange.getRequestBody().readAllBytes();
            String authorization = exchange.getRequestHeaders().getFirst("Authorization");
            Call call = new Call(exchange.getRequestMethod(), "/" + (parts.length > 2 ? decode(parts[2]) : ""),
                    query(exchange.getRequestURI().getRawQuery()), sent.length > 0 ? JSON.readTree(sent) : null,
                    authorization != null ? authorization : "");
            Answer answer = site != null ? site.answer(call, exchange) : new Answer(404, null);
            byte[] body = answer.body() != null ? JSON.writeValueAsBytes(answer.body()) : new byte[0];
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(answer.status(), body.length > 0 ? body.length : -1);
            exchange.getResponseBody().write(body);
        }
    }

    private static String decode(String text) {
        return URLDecoder.decode(text, StandardCharsets.UTF_8);
    }

    private static Map<String, List<String>> query(@Nullable String raw) {
        Map<String, List<String>> query = new LinkedHashMap<>();
        for (String pair : raw != null ? raw.split("&") : new String[0]) {
            int equals = pair.indexOf('=');
            query.computeIfAbsent(decode(equals < 0 ? pair : pair.substring(0, equals)), name -> new ArrayList<>())
                .add(equals < 0 ? "" : decode(pair.substring(equals + 1)));
        }
        return query;
    }

    // ---- a site ----------------------------------------------------------------------------------------------------

    /** Cloud, or an instance of Data Center: its accounts by their tokens, and its repositories. */
    public static final class Site {

        private final boolean cloud;

        private final String name;

        private final Map<String, Account> accounts = new ConcurrentHashMap<>();

        private final Map<String, Repository> repositories = new ConcurrentHashMap<>();

        private final List<Call> calls = new CopyOnWriteArrayList<>();

        private final Map<String, Answer> failures = new ConcurrentHashMap<>();

        private Site(boolean cloud, String name) {
            this.cloud = cloud;
            this.name = name;
        }

        /** The base URL of the site's system. */
        public String url() {
            return "http://localhost:" + SERVER.getAddress().getPort() + "/" + name + (cloud ? "/2.0" : "");
        }

        /** An account that the token is of. */
        public Account account(String token, String login, String displayName) {
            Account account = person(login, displayName);
            accounts.put("Bearer " + token, account);
            return account;
        }

        public Account person(String login, String displayName) {
            return new Account(cloud ? "712020:" + UUID.nameUUIDFromBytes(login.getBytes(StandardCharsets.UTF_8))
                    : Long.toString(IDS.incrementAndGet()), login, displayName);
        }

        /** {@code acme/shop}, or {@code SHOP/web} on Data Center. */
        public Repository repository(String fullName) {
            return repositories.computeIfAbsent(fullName.toLowerCase(Locale.ROOT), key -> new Repository(this,
                    fullName));
        }

        /** Every call whose path contains the text is answered with this status and these words. */
        public void fail(String path, int status, String message, @Nullable String exception) {
            failures.put(path, new Answer(status, cloud ? Map.of("type", "error", "error", Map.of("message", message))
                    : Map.of("errors", List.of(exception != null ? Map.of("message", message, "exceptionName",
                            exception) : Map.of("message", message)))));
        }

        public void recover() {
            failures.clear();
        }

        public List<Call> calls() {
            return List.copyOf(calls);
        }

        /** The calls of the method whose path contains the text. */
        public List<Call> calls(String method, String path) {
            return calls.stream().filter(call -> call.method().equals(method) && call.path().contains(path)).toList();
        }

        private Answer answer(Call call, HttpExchange exchange) {
            calls.add(call);
            Account account = accounts.get(call.authorization());
            if (!cloud && account != null) {
                exchange.getResponseHeaders().set("X-AUSERNAME", account.login());
                exchange.getResponseHeaders().set("X-AUSERID", account.id());
            }
            for (Map.Entry<String, Answer> failure : failures.entrySet()) {
                if (call.path().contains(failure.getKey())) {
                    return failure.getValue();
                }
            }
            if (!cloud && call.path().equals("/rest/api/latest/application-properties")) {
                return new Answer(200, Map.of("version", "9.4.0", "displayName", "Bitbucket"));
            }
            if (account == null) {
                return refused(401, cloud ? "Token is invalid, expired, or not supported for this endpoint."
                        : "Authentication failed. Please check your credentials and try again.");
            }
            if (cloud && call.path().equals("/2.0/user")) {
                return new Answer(200, person(account));
            }
            return cloud ? cloud(call, account) : dataCenter(call, account);
        }

        private Answer refused(int status, String message) {
            return new Answer(status, cloud ? Map.of("type", "error", "error", Map.of("message", message))
                    : Map.of("errors", List.of(Map.of("message", message))));
        }

        private Map<String, Object> person(Account account) {
            return cloud ? Map.of("account_id", account.id(), "nickname", account.login(), "display_name",
                    account.name(), "type", "user")
                    : Map.of("id", Long.parseLong(account.id()), "name", account.login(), "displayName",
                            account.name());
        }

        // ---- Cloud -------------------------------------------------------------------------------------------------

        private Answer cloud(Call call, Account account) {
            Matcher commit = Pattern.compile("/2\\.0/repositories/([^/]+/[^/]+)/commit/([0-9a-f]+)")
                .matcher(call.path());
            if (commit.matches()) {
                return repositories.values()
                    .stream()
                    .flatMap(repository -> repository.pulls.stream())
                    .filter(pull -> pull.sha.startsWith(commit.group(2)))
                    .findFirst()
                    .map(pull -> new Answer(200, Map.of("hash", pull.sha)))
                    .orElseGet(() -> refused(404, "Commit not found"));
            }
            Matcher path = CLOUD_PULLS.matcher(call.path());
            Repository repository = path.matches() ? repositories.get(path.group(1).toLowerCase(Locale.ROOT)) : null;
            if (repository == null) {
                return refused(404, "Repository not found");
            }
            if (path.group(2) == null) {
                return call.method().equals("POST") ? opened(repository, account, call.body(), "source", "destination")
                        : cloudList(repository, call.query());
            }
            Pull pull = repository.find(Long.parseLong(path.group(2)));
            if (pull == null) {
                return refused(404, "Pull request not found");
            }
            return switch (call.method() + (path.group(3) != null ? path.group(3) : "")) {
                case "GET" -> new Answer(200, pull.cloud(true));
                case "PUT" -> {
                    pull.title = call.body().get("title").asString();
                    pull.description = call.body().get("description").asString();
                    pull.updated = Instant.now();
                    yield new Answer(200, pull.cloud(true));
                }
                case "POST/decline" -> pull.close("DECLINED");
                case "POST/comments" -> new Answer(201, pull.cloudComment(pull.comment(account, call.body()
                    .get("content")
                    .get("raw")
                    .asString(), Instant.now())));
                case "GET/comments" -> new Answer(200, Map.of("values", pull.comments.stream()
                    .sorted(Comparator.comparing(Comment::created).reversed())
                    .limit(number(call.query(), "pagelen", 10))
                    .map(pull::cloudComment)
                    .toList()));
                default -> refused(405, "Method not allowed");
            };
        }

        /** The filters Tinfirm writes: {@code updated_on >=}, a source branch, or words in title or description. */
        private Answer cloudList(Repository repository, Map<String, List<String>> query) {
            List<String> states = query.getOrDefault("state", List.of("OPEN"));
            String q = query.getOrDefault("q", List.of("")).getFirst();
            Stream<Pull> found = repository.pulls.stream().filter(pull -> states.contains(pull.state));
            Matcher since = Pattern.compile("updated_on >= (\\S+)").matcher(q);
            Matcher branch = Pattern.compile("source\\.branch\\.name=\"([^\"]*)\".*").matcher(q);
            Matcher words = Pattern.compile("title ~ \"([^\"]*)\" OR description ~ \"\\1\"").matcher(q);
            if (since.matches()) {
                Instant bound = Instant.parse(since.group(1));
                found = found.filter(pull -> !pull.updated.isBefore(bound));
            }
            else if (branch.matches()) {
                found = found.filter(pull -> pull.branch.equals(branch.group(1)));
            }
            else if (words.matches()) {
                found = found.filter(pull -> pull.has(words.group(1)));
            }
            else if (!q.isEmpty()) {
                return refused(400, "Invalid query: " + q);
            }
            Comparator<Pull> order = Comparator.comparing(pull -> pull.updated);
            List<Pull> all = found.sorted("-updated_on".equals(query.getOrDefault("sort", List.of("")).getFirst())
                    ? order.reversed() : order).toList();
            int size = number(query, "pagelen", 10);
            int start = (number(query, "page", 1) - 1) * size;
            boolean reviewers = query.getOrDefault("fields", List.of()).contains("+values.reviewers");
            Map<String, Object> page = new LinkedHashMap<>();
            page.put("values", all.stream().skip(start).limit(size).map(pull -> pull.cloud(reviewers)).toList());
            if (all.size() > start + size) {
                page.put("next", url() + "/next");
            }
            return new Answer(200, page);
        }

        // ---- Data Center -------------------------------------------------------------------------------------------

        private Answer dataCenter(Call call, Account account) {
            Matcher branch = Pattern.compile("/rest/api/latest/projects/([^/]+)/repos/([^/]+)/default-branch")
                .matcher(call.path());
            if (branch.matches()) {
                return new Answer(200, Map.of("id", "refs/heads/main", "displayId", "main"));
            }
            Matcher path = DC_PULLS.matcher(call.path());
            Repository repository = path.matches() ? repositories.get((path.group(1) + "/" + path.group(2))
                .toLowerCase(Locale.ROOT)) : null;
            if (repository == null) {
                return refused(404, "Repository does not exist.");
            }
            if (path.group(3) == null) {
                return call.method().equals("POST") ? opened(repository, account, call.body(), "fromRef", "toRef")
                        : dataCenterList(repository, call.query());
            }
            Pull pull = repository.find(Long.parseLong(path.group(3)));
            if (pull == null) {
                return refused(404, "Pull request does not exist.");
            }
            String operation = call.method() + (path.group(4) != null ? path.group(4) : "");
            boolean stale = operation.equals("PUT") && call.body().get("version").asLong() != pull.version
                    || operation.equals("POST/decline") && number(call.query(), "version", -1) != pull.version;
            if (stale) {
                return refused(409, "You are attempting to modify a pull request based on out-of-date information.");
            }
            return switch (operation) {
                case "GET" -> new Answer(200, pull.dataCenter());
                case "PUT" -> {
                    pull.title = call.body().get("title").asString();
                    pull.description = call.body().get("description").asString();
                    pull.reviewers.removeIf(reviewer -> !call.body().get("reviewers").toString()
                        .contains("\"" + reviewer.login() + "\""));
                    pull.updated = Instant.now();
                    pull.version++;
                    yield new Answer(200, pull.dataCenter());
                }
                case "POST/decline" -> pull.close("DECLINED");
                case "POST/comments" -> new Answer(201, pull.dataCenterComment(pull.comment(account, call.body()
                    .get("text")
                    .asString(), Instant.now())));
                case "GET/activities" -> page(pull.comments.reversed()
                    .stream()
                    .map(comment -> {
                        Map<String, Object> activity = new LinkedHashMap<>(Map.of("action", "COMMENTED",
                                "commentAction", "ADDED", "comment", pull.dataCenterComment(comment)));
                        if (comment.file() != null) {
                            activity.put("commentAnchor", Map.of("path", comment.file(), "line", comment.line()));
                        }
                        return activity;
                    })
                    .toList(), call.query());
                default -> refused(405, "Method not allowed");
            };
        }

        private Answer dataCenterList(Repository repository, Map<String, List<String>> query) {
            String state = query.getOrDefault("state", List.of("OPEN")).getFirst();
            String at = query.getOrDefault("at", List.of("")).getFirst();
            String words = query.getOrDefault("filterText", List.of("")).getFirst();
            return page(repository.pulls.stream()
                .filter(pull -> state.equals("ALL") || pull.state.equals(state))
                .filter(pull -> at.isEmpty() || ("refs/heads/" + pull.branch).equals(at))
                .filter(pull -> words.isEmpty() || pull.has(words))
                .sorted(Comparator.comparing((Pull pull) -> pull.updated).reversed())
                .map(Pull::dataCenter)
                .toList(), query);
        }

        private static Answer page(List<?> all, Map<String, List<String>> query) {
            int start = number(query, "start", 0);
            int limit = number(query, "limit", 25);
            Map<String, Object> page = new LinkedHashMap<>();
            page.put("values", all.stream().skip(start).limit(limit).toList());
            page.put("isLastPage", all.size() <= start + limit);
            page.put("nextPageStart", all.size() <= start + limit ? null : start + limit);
            return new Answer(200, page);
        }

        private Answer opened(Repository repository, Account account, JsonNode body, String from, String to) {
            String branch = cloud ? body.get(from).get("branch").get("name").asString()
                    : body.get(from).get("id").asString().substring("refs/heads/".length());
            Pull pull = repository.pull(body.get("title").asString(), branch, account, Instant.now());
            pull.description = body.get("description").asString();
            JsonNode into = body.get(to);
            pull.base = into == null ? "main" : cloud ? into.get("branch").get("name").asString()
                    : into.get("id").asString().substring("refs/heads/".length());
            return new Answer(201, cloud ? pull.cloud(true) : pull.dataCenter());
        }
    }

    private static int number(Map<String, List<String>> query, String name, int otherwise) {
        return query.containsKey(name) ? Integer.parseInt(query.get(name).getFirst()) : otherwise;
    }

    // ---- a repository and its pull requests ------------------------------------------------------------------------

    public static final class Repository {

        private final Site site;

        private final String fullName;

        private final String id;

        private final List<Pull> pulls = new CopyOnWriteArrayList<>();

        private Repository(Site site, String fullName) {
            this.site = site;
            this.fullName = fullName;
            this.id = site.cloud ? "{" + UUID.randomUUID() + "}" : Long.toString(IDS.incrementAndGet());
        }

        /** A pull request from the branch into {@code main}. */
        public Pull pull(String title, String branch, Account author, Instant at) {
            Pull pull = new Pull(this, pulls.size() + 1L, title, branch, author, at);
            pulls.add(pull);
            return pull;
        }

        public List<Pull> pulls() {
            return List.copyOf(pulls);
        }

        private @Nullable Pull find(long number) {
            return pulls.stream().filter(pull -> pull.number == number).findFirst().orElse(null);
        }
    }

    public static final class Pull {

        private final Repository repository;

        private final long number;

        private final String branch;

        private final Account author;

        private final Instant created;

        private final List<Account> reviewers = new CopyOnWriteArrayList<>();

        private final List<Comment> comments = new CopyOnWriteArrayList<>();

        private volatile String sha = UUID.randomUUID().toString().replace("-", "") + "0a1b2c3d";

        private volatile String title;

        private volatile String description = "";

        private volatile String base = "main";

        private volatile String state = "OPEN";

        private volatile boolean draft;

        private volatile Instant updated;

        private volatile long version;

        private Pull(Repository repository, long number, String title, String branch, Account author, Instant at) {
            this.repository = repository;
            this.number = number;
            this.title = title;
            this.branch = branch;
            this.author = author;
            this.created = at;
            this.updated = at;
        }

        /** Its key: {@code acme/shop#1}. */
        public String key() {
            return repository.fullName + "#" + number;
        }

        public String sha() {
            return sha;
        }

        public String state() {
            return state;
        }

        public String base() {
            return base;
        }

        public String description() {
            return description;
        }

        public List<Account> reviewers() {
            return List.copyOf(reviewers);
        }

        /** What people said in it, in order. */
        public List<String> texts() {
            return comments.stream().map(Comment::text).toList();
        }

        public Pull describe(String text) {
            description = text;
            return this;
        }

        public Pull draft() {
            draft = true;
            return this;
        }

        public Pull review(Account reviewer, Instant at) {
            reviewers.add(reviewer);
            return changed(at);
        }

        /** A push to its branch. */
        public Pull push(Instant at) {
            sha = UUID.randomUUID().toString().replace("-", "") + "0a1b2c3d";
            return changed(at);
        }

        public Pull merge(Instant at) {
            state = "MERGED";
            return changed(at);
        }

        private Pull changed(Instant at) {
            updated = at;
            version++;
            return this;
        }

        /** Someone's comment: on Cloud it moves when the pull request changed, on Data Center only its count. */
        public Comment comment(Account by, String text, Instant at) {
            return comment(by, text, null, 0, at);
        }

        public Comment comment(Account by, String text, @Nullable String file, int line, Instant at) {
            Comment comment = new Comment(IDS.incrementAndGet(), by, text, file, line, at);
            comments.add(comment);
            if (repository.site.cloud && at.isAfter(updated)) {
                updated = at;
            }
            return comment;
        }

        private Answer close(String into) {
            if (!state.equals("OPEN")) {
                return repository.site.refused(repository.site.cloud ? 400 : 409, "This pull request is already "
                        + "closed.");
            }
            state = into;
            changed(Instant.now());
            return new Answer(200, repository.site.cloud ? cloud(true) : dataCenter());
        }

        private boolean has(String words) {
            return (title + " " + description).toLowerCase(Locale.ROOT).contains(words.toLowerCase(Locale.ROOT));
        }

        private String page() {
            return "https://bitbucket.example/" + repository.fullName + "/pull-requests/" + number;
        }

        private static String time(Instant at) {
            return OffsetDateTime.ofInstant(at.truncatedTo(ChronoUnit.MICROS), ZoneOffset.UTC).toString()
                .replace("Z", "+00:00");
        }

        private Map<String, Object> cloud(boolean withReviewers) {
            Map<String, Object> node = new LinkedHashMap<>();
            Map<String, Object> repo = Map.of("full_name", repository.fullName, "uuid", repository.id);
            node.put("id", number);
            node.put("title", title);
            node.put("description", description);
            node.put("state", state);
            node.put("draft", draft);
            node.put("author", repository.site.person(author));
            node.put("source", Map.of("branch", Map.of("name", branch), "commit", Map.of("hash", sha.substring(0,
                    12)), "repository", repo));
            node.put("destination", Map.of("branch", Map.of("name", base), "repository", repo));
            node.put("comment_count", comments.size());
            node.put("created_on", time(created));
            node.put("updated_on", time(updated));
            node.put("links", Map.of("html", Map.of("href", page())));
            if (withReviewers) {
                node.put("reviewers", reviewers.stream().map(repository.site::person).toList());
            }
            return node;
        }

        private Map<String, Object> cloudComment(Comment comment) {
            Map<String, Object> node = new LinkedHashMap<>();
            node.put("id", comment.id());
            node.put("content", Map.of("raw", comment.text()));
            node.put("user", repository.site.person(comment.author()));
            node.put("created_on", time(comment.created()));
            node.put("deleted", false);
            node.put("links", Map.of("html", Map.of("href", page() + "#comment-" + comment.id())));
            if (comment.file() != null) {
                node.put("inline", Map.of("path", comment.file(), "to", comment.line()));
            }
            return node;
        }

        private Map<String, Object> dataCenter() {
            Map<String, Object> node = new LinkedHashMap<>();
            String[] name = repository.fullName.split("/");
            Map<String, Object> repo = Map.of("slug", name[1], "id", Long.parseLong(repository.id), "project",
                    Map.of("key", name[0]));
            node.put("id", number);
            node.put("version", version);
            node.put("title", title);
            node.put("description", description);
            node.put("state", state);
            node.put("draft", draft);
            node.put("createdDate", created.toEpochMilli());
            node.put("updatedDate", updated.toEpochMilli());
            node.put("author", Map.of("user", repository.site.person(author)));
            node.put("fromRef", Map.of("id", "refs/heads/" + branch, "latestCommit", sha, "repository", repo));
            node.put("toRef", Map.of("id", "refs/heads/" + base, "repository", repo));
            node.put("reviewers", reviewers.stream().map(reviewer -> Map.of("user", repository.site.person(reviewer),
                    "role", "REVIEWER")).toList());
            node.put("properties", Map.of("commentCount", comments.size()));
            node.put("links", Map.of("self", List.of(Map.of("href", page()))));
            return node;
        }

        private Map<String, Object> dataCenterComment(Comment comment) {
            return Map.of("id", comment.id(), "text", comment.text(), "author", repository.site.person(
                    comment.author()), "createdDate", comment.created().toEpochMilli(), "comments", List.of());
        }
    }
}
