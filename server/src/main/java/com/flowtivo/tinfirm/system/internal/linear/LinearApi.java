package com.flowtivo.tinfirm.system.internal.linear;

import java.net.URI;
import java.net.http.HttpRequest;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.function.Function;

import org.jspecify.annotations.Nullable;

import tools.jackson.databind.JsonNode;

import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.SystemPolls;
import com.flowtivo.tinfirm.system.internal.http.Json;
import com.flowtivo.tinfirm.system.internal.http.OutboundHttp;
import com.flowtivo.tinfirm.system.internal.tools.Failures;

/**
 * Linear's GraphQL API with one credential (ADR-0137). A Linear system's base URL is its workspace,
 * {@code https://linear.app/{workspace}}, where people open its issues; the API of every workspace is
 * {@code https://api.linear.app/graphql}, and the credential decides whose data it answers ({@link #apiBase}).
 * A member's API key is sent as {@code Authorization: {key}}, an OAuth access token as a bearer token.
 * <p>
 * GraphQL answers its errors in the body, with a status of {@code 200} or {@code 400}: {@link #call} reads them, so a
 * failure is a {@link CallResult.Failure} as for every other tracker, with the words Linear wrote for people. Linear
 * counts requests (2 500 an hour for a user's API keys, 5 000 for an OAuth application's user) and points for what a
 * query reads; {@link #rate} is the limit of the two that is nearer to its end.
 */
public final class LinearApi {

    /** The host of Linear's web app, whose API has a host of its own. */
    static final String WEB_HOST = "linear.app";

    /** Where the API of Linear's cloud is. */
    public static final String API = "https://api.linear.app";

    private static final String NAME = "Linear";

    private static final String VIEWER = "query Viewer { viewer { id displayName } organization { urlKey } }";

    /** A wait longer than this is not believed. */
    private static final Duration MAX_WAIT = Duration.ofHours(1);

    private final OutboundHttp http;

    private final String apiBase;

    private final String authorization;

    private SystemPolls.@Nullable RateLimit rate;

    private LinearApi(OutboundHttp http, String apiBase, String authorization) {
        this.http = http;
        this.apiBase = apiBase;
        this.authorization = authorization;
    }

    /** The API of the workspace with a member's API key, or with an OAuth access token. */
    public static LinearApi of(OutboundHttp http, String workspaceUrl, String token, boolean oauth) {
        return new LinearApi(http, apiBase(workspaceUrl), oauth ? "Bearer " + token.strip() : token.strip());
    }

    /**
     * Where the API of a workspace is: {@link #API} for a workspace on {@code linear.app}; for any other host, which
     * only a test's stub has, the workspace URL's own origin.
     */
    public static String apiBase(String workspaceUrl) {
        URI url = URI.create(workspaceUrl);
        return WEB_HOST.equalsIgnoreCase(url.getHost()) ? API : url.getScheme() + "://" + url.getRawAuthority();
    }

    /** The workspace a base URL names: the one segment of its path; null when it has none or more than one. */
    public static @Nullable String workspace(String baseUrl) {
        String path = Objects.toString(URI.create(baseUrl).getRawPath(), "");
        String name = path.replaceAll("^/+|/+$", "");
        return name.matches("[A-Za-z0-9][A-Za-z0-9_-]{0,99}") ? name : null;
    }

    /**
     * Whether a URL is a workspace's: {@code https://linear.app/{workspace}} and nothing more. Over {@code http},
     * which only a deployment for tests allows, the host may be a stub's.
     */
    public static boolean workspaceUrl(String baseUrl) {
        URI url = URI.create(baseUrl);
        return workspace(baseUrl) != null && url.getRawQuery() == null && url.getRawFragment() == null
                && (WEB_HOST.equalsIgnoreCase(url.getRawAuthority()) || "http".equalsIgnoreCase(url.getScheme()));
    }

    static String name() {
        return NAME;
    }

    /** The rate limit as Linear last said it; null before its first answer. */
    SystemPolls.@Nullable RateLimit rate() {
        return rate;
    }

    /**
     * Whose a credential is.
     *
     * @param displayName the user's unique name in the workspace, which mentions use
     * @param workspace   the workspace's name in URLs
     */
    public record Viewer(String id, String displayName, String workspace) {
    }

    /** The user of the credential, and the workspace it is of. */
    public CallResult<Viewer> viewer() {
        return call(VIEWER, Map.of(), data -> {
            LinearIssue.User user = LinearIssue.user(data.get("viewer"));
            String workspace = Json.text(data.get("organization"), "urlKey");
            return user != null && user.id() != null && user.displayName() != null && workspace != null
                    ? CallResult.ok(new Viewer(user.id(), user.displayName(), workspace))
                    : CallResult.failed(CallResult.Kind.INVALID, NAME + " named no user or workspace for the "
                            + "credential");
        });
    }

    /** Runs one GraphQL document; the handler reads the {@code data} of an answer without errors. */
    public <T> CallResult<T> call(String document, Map<String, ?> variables,
            Function<JsonNode, CallResult<T>> handler) {
        HttpRequest request = http.request(apiBase + "/graphql")
            .header("Accept", "application/json")
            .header("Content-Type", "application/json")
            .header("Authorization", authorization)
            .POST(HttpRequest.BodyPublishers.ofString(Json.write(Map.of("query", document, "variables", variables))))
            .build();
        CallResult<OutboundHttp.Response> sent = http.send(apiBase, request);
        OutboundHttp.Response response = sent.value();
        if (response == null) {
            return sent.failedAs();
        }
        SystemPolls.RateLimit said = rate(response);
        if (said != null) {
            rate = said;
        }
        JsonNode body = Json.parse(response.body());
        JsonNode errors = body != null ? body.get("errors") : null;
        if (errors != null && errors.isArray() && !errors.isEmpty()) {
            return CallResult.failed(failure(response, errors));
        }
        if (!response.success()) {
            return CallResult.failed(Failures.of(NAME, response, List.of(), false, null));
        }
        JsonNode data = body != null ? body.get("data") : null;
        if (data == null || !data.isObject()) {
            return CallResult.failed(CallResult.Kind.INVALID, NAME + " answered " + response.status()
                    + " without data");
        }
        return handler.apply(data);
    }

    // ---- Errors ----------------------------------------------------------------------------------------------------

    /**
     * The failure of GraphQL errors: the first error decides the kind, by its {@code extensions.code} and
     * {@code extensions.type}, and what each error says to people is the message.
     */
    static CallResult.Failure failure(OutboundHttp.Response response, JsonNode errors) {
        List<String> messages = new ArrayList<>();
        for (JsonNode error : errors) {
            String message = words(error);
            if (message != null && !messages.contains(message)) {
                messages.add(message);
            }
        }
        CallResult.Kind kind = kind(response, errors.get(0));
        if (kind == CallResult.Kind.RATE_LIMITED) {
            return Failures.of(NAME, response, List.of(), true, wait(response));
        }
        String said = messages.isEmpty() ? NAME + " answered " + response.status() + " with an error it does not name"
                : NAME + " answered: " + String.join("; ", messages);
        return new CallResult.Failure(kind, Json.cut(said, Failures.MAX_MESSAGE_LENGTH), null);
    }

    private static CallResult.Kind kind(OutboundHttp.Response response, JsonNode error) {
        JsonNode extensions = error.get("extensions");
        String code = lower(Json.text(extensions, "code"));
        String type = lower(Json.text(extensions, "type"));
        String message = lower(Json.text(error, "message"));
        if (code.equals("ratelimited") || type.equals("ratelimited") || response.status() == 429) {
            return CallResult.Kind.RATE_LIMITED;
        }
        if (code.equals("authentication_error") || type.equals("authentication error") || response.status() == 401) {
            return CallResult.Kind.UNAUTHORIZED;
        }
        if (message.startsWith("entity not found") || code.equals("not_found")) {
            return CallResult.Kind.NOT_FOUND;
        }
        return switch (type) {
            case "forbidden", "feature not accessible", "usage limit exceeded" -> CallResult.Kind.FORBIDDEN;
            case "internal error", "lock timeout", "network error", "bootstrap error" -> CallResult.Kind.UNAVAILABLE;
            default -> code.equals("forbidden") || response.status() == 403 ? CallResult.Kind.FORBIDDEN
                    : response.status() >= 500 ? CallResult.Kind.UNAVAILABLE : CallResult.Kind.INVALID;
        };
    }

    /** What an error says: Linear's words for people, and its technical message where they are missing. */
    private static @Nullable String words(JsonNode error) {
        String forPeople = Json.text(error.get("extensions"), "userPresentableMessage");
        String message = forPeople != null && !forPeople.isBlank() ? forPeople : Json.text(error, "message");
        return message != null && !message.isBlank() ? message.strip() : null;
    }

    private static String lower(@Nullable String value) {
        return value != null ? value.toLowerCase(Locale.ROOT).strip() : "";
    }

    // ---- The rate limit --------------------------------------------------------------------------------------------

    /** The limit the answer names, of requests or of a query's points: the one of which less is left. */
    static SystemPolls.@Nullable RateLimit rate(OutboundHttp.Response response) {
        SystemPolls.RateLimit requests = rate(response, "x-ratelimit-requests-");
        SystemPolls.RateLimit points = rate(response, "x-ratelimit-complexity-");
        if (requests == null || points == null) {
            return requests != null ? requests : points;
        }
        return left(points) < left(requests) ? points : requests;
    }

    private static SystemPolls.@Nullable RateLimit rate(OutboundHttp.Response response, String prefix) {
        Long limit = number(response.header(prefix + "limit"));
        Long remaining = number(response.header(prefix + "remaining"));
        Long reset = number(response.header(prefix + "reset"));
        if (limit == null || remaining == null) {
            return null;
        }
        return new SystemPolls.RateLimit(Math.toIntExact(Math.min(limit, Integer.MAX_VALUE)),
                Math.toIntExact(Math.min(remaining, Integer.MAX_VALUE)), reset != null ? Instant.ofEpochMilli(reset)
                        : null);
    }

    private static double left(SystemPolls.RateLimit rate) {
        return rate.limit() == null || rate.limit() == 0 || rate.remaining() == null ? 1
                : (double) rate.remaining() / rate.limit();
    }

    /** How long to wait after a refusal: its {@code Retry-After}, else until the limit that ran out is full again. */
    private static @Nullable Duration wait(OutboundHttp.Response response) {
        Duration wait = response.header("Retry-After").map(OutboundHttp::retryAfter).orElse(null);
        if (wait == null) {
            SystemPolls.RateLimit rate = rate(response);
            wait = rate != null && rate.resetsAt() != null ? Duration.between(Instant.now(), rate.resetsAt()) : null;
        }
        if (wait == null) {
            return null;
        }
        return wait.isNegative() ? Duration.ZERO : wait.compareTo(MAX_WAIT) > 0 ? MAX_WAIT : wait;
    }

    private static @Nullable Long number(Optional<String> value) {
        return value.map(String::strip).filter(text -> text.matches("[0-9]{1,15}")).map(Long::parseLong).orElse(null);
    }
}
