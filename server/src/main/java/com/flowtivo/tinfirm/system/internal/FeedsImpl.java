package com.flowtivo.tinfirm.system.internal;

import java.net.URI;
import java.net.URISyntaxException;
import java.net.http.HttpRequest;
import java.time.Duration;
import java.util.Locale;
import java.util.Objects;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import com.flowtivo.tinfirm.shared.tx.AfterTransaction;
import com.flowtivo.tinfirm.shared.tx.NoTransaction;
import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.Feeds;
import com.flowtivo.tinfirm.system.SystemKind;
import com.flowtivo.tinfirm.system.internal.feed.FeedParser;
import com.flowtivo.tinfirm.system.internal.http.OutboundHttp;

/**
 * {@link Feeds}: a {@code FEED} system read at its URL, its base URL (ADR-0129), through
 * the system's outbound client, with a {@code GET} that names the feed formats in {@code Accept} and sends the last
 * read's validators, and the feed's token when an admin stored one ({@link FeedTokens}); the document at most
 * {@link Feeds#MAX_BYTES}, read by {@link FeedParser}. The system's row is read, and its token revealed, in a short
 * transaction of its own; the call runs outside any.
 */
@Component
class FeedsImpl implements Feeds {

    /** The formats a read asks for, the feeds' own first. */
    static final String ACCEPT = "application/rss+xml, application/atom+xml, application/feed+json, "
            + "application/rdf+xml;q=0.9, application/xml;q=0.8, text/xml;q=0.8, application/json;q=0.7, */*;q=0.5";

    /** The longest feed URL: a system's base URL's (ADR-0129). */
    static final int MAX_URL = 500;

    private final SystemStore systems;

    private final SystemClients clients;

    private final FeedTokens tokens;

    private final TransactionTemplate transactions;

    FeedsImpl(SystemStore systems, SystemClients clients, FeedTokens tokens,
            PlatformTransactionManager transactionManager) {
        this.systems = systems;
        this.tokens = tokens;
        this.clients = clients;
        this.transactions = new TransactionTemplate(transactionManager);
        this.transactions.setName(AfterTransaction.BOOKKEEPING);
    }

    @Override
    public CallResult<Read> read(UUID companyId, UUID systemId, @Nullable String etag, @Nullable String lastModified) {
        NoTransaction.require("A read of a feed");
        // The token's reveal marks it read and records it: the transaction writes.
        Asked asked = transactions.execute(status -> systems.find(companyId, systemId)
            .map(system -> new Asked(system, feedUrl(system) == null || system.paused() ? null
                    : authorization(system, "feed-read:" + systemId)))
            .orElse(null));
        SystemStore.SystemRow system = asked != null ? asked.system() : null;
        String url = system != null ? feedUrl(system) : null;
        if (asked == null || system == null || url == null) {
            return CallResult.failed(CallResult.Kind.INVALID, "The system does not exist, or is no feed");
        }
        if (system.paused()) {
            // The package 6 contract, §5.4: a paused system is called for nothing.
            return CallResult.failed(CallResult.Kind.OTHER, system.name() + " is paused by an admin");
        }
        return read(clients.http(system), url, asked.authorization(), etag, lastModified);
    }

    /** The feed as a read found it, and what the read sends. */
    private record Asked(SystemStore.SystemRow system, FeedTokens.@Nullable Authorization authorization) {
    }

    /** What a read of the feed sends (ADR-0129, decision 11), in the caller's transaction; null for a public feed. */
    FeedTokens.@Nullable Authorization authorization(SystemStore.SystemRow system, String purpose) {
        String url = feedUrl(system);
        return url == null ? null : tokens.authorization(system.companyId(), system.id(), url, purpose);
    }

    /** A {@code FEED} system's URL, its base URL; null for any other system. */
    static @Nullable String feedUrl(SystemStore.SystemRow system) {
        return system.kind() == SystemKind.FEED ? system.baseUrl() : null;
    }

    /** Reads the feed at the URL with the client, outside any transaction. */
    static CallResult<Read> read(OutboundHttp http, String url, FeedTokens.@Nullable Authorization authorization,
            @Nullable String etag, @Nullable String lastModified) {
        String problem = problem(http, url);
        if (problem != null) {
            return CallResult.failed(CallResult.Kind.INVALID, "The feed's URL is not read: " + problem);
        }
        HttpRequest.Builder request = http.request(url).GET().header("Accept", ACCEPT);
        if (etag != null && !etag.isBlank()) {
            request.header("If-None-Match", etag);
        }
        if (lastModified != null && !lastModified.isBlank()) {
            request.header("If-Modified-Since", lastModified);
        }
        if (authorization != null) {
            request.header(authorization.header(), authorization.value());
        }
        HttpRequest built;
        try {
            built = request.build();
        }
        catch (IllegalArgumentException ex) {
            return CallResult.failed(CallResult.Kind.INVALID, "The feed's URL is not usable");
        }
        CallResult<OutboundHttp.BytesResponse> sent = http.sendForBytes(url, built, MAX_BYTES);
        if (!sent.succeeded()) {
            CallResult.Failure failure = Objects.requireNonNull(sent.failure());
            // OTHER is a paused system's alone (Feeds): a failure the client could not place may pass.
            CallResult.Kind kind = failure.kind() == CallResult.Kind.OTHER ? CallResult.Kind.UNAVAILABLE
                    : failure.kind();
            return CallResult.failed(new CallResult.Failure(kind, failure.message().startsWith("The file is"
                    + " larger") ? "The feed is larger than " + MAX_BYTES / (1024 * 1024) + " MiB" : failure.message(),
                    failure.retryAfter()));
        }
        OutboundHttp.BytesResponse response = Objects.requireNonNull(sent.value());
        int status = response.status();
        if (status == 304) {
            return CallResult.ok(new Read.NotModified(url));
        }
        if (status >= 300 && status < 400) {
            String location = response.headers().firstValue("Location").map(FeedsImpl::cutText).orElse("elsewhere");
            return CallResult.failed(CallResult.Kind.INVALID, "The feed answered " + status + ": it moved to "
                    + location + ". Tinfirm follows no redirect: give the feed's new URL");
        }
        if (status < 200 || status > 299) {
            Duration retryAfter = status == 429 || status == 503 ? response.headers().firstValue("Retry-After")
                .map(OutboundHttp::retryAfter).orElse(null) : null;
            CallResult.Kind kind = status == 401 || status == 403 ? CallResult.Kind.FORBIDDEN
                    : OutboundHttp.kindOf(status);
            if (kind == CallResult.Kind.OTHER) {
                // 410 Gone, 406 and the like: the feed's address is wrong, not the system paused.
                kind = CallResult.Kind.INVALID;
            }
            return CallResult.failed(new CallResult.Failure(kind, "The feed answered " + status
                    + (status != 401 && status != 403 ? "" : authorization != null
                            ? ": it does not accept the token stored on the system's page"
                            : ": it is not public. An admin can store its token on the system's page"), retryAfter));
        }
        try {
            Feed feed = FeedParser.parse(response.body(), url);
            return CallResult.ok(new Read.Changed(url, feed, response.headers().firstValue("ETag")
                .filter(value -> value.length() <= 500).orElse(null), response.headers().firstValue("Last-Modified")
                    .filter(value -> value.length() <= 100).orElse(null)));
        }
        catch (FeedParser.NotAFeed ex) {
            return CallResult.failed(CallResult.Kind.INVALID, ex.getMessage());
        }
    }

    /**
     * Why the URL may not be a feed's, or null when it may: at most {@value #MAX_URL} characters without whitespace, an
     * absolute https URL (http where the operator allows it) with a host, without credentials or a fragment, whose host
     * the outbound guard lets the client reach. A query is a feed's own and stays.
     */
    static @Nullable String problem(OutboundHttp http, String url) {
        if (url.length() > MAX_URL || url.chars().anyMatch(c -> Character.isWhitespace(c) || Character.isISOControl(c))) {
            return "it must be at most " + MAX_URL + " characters without whitespace";
        }
        URI uri;
        try {
            uri = new URI(url);
        }
        catch (URISyntaxException ex) {
            return "it is not a valid URL";
        }
        String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : null;
        if (scheme == null || !(scheme.equals("https") || scheme.equals("http")) || uri.getRawAuthority() == null
                || uri.getHost() == null || uri.getHost().isBlank()) {
            return "it must be an absolute https URL with a host, e.g. https://example.com/feed.xml";
        }
        if (uri.getRawUserInfo() != null || uri.getRawAuthority().contains("@")) {
            return "it must not contain credentials: store the feed's token on the system's page";
        }
        if (uri.getRawFragment() != null) {
            return "it must not contain a fragment";
        }
        return http.urlProblem(scheme + "://" + uri.getRawAuthority());
    }

    private static String cutText(String text) {
        String value = text.strip();
        return value.length() <= 300 ? value : value.substring(0, 300) + "…";
    }

    /** What a read found, in a sentence for a test or the deliveries' page. */
    static String said(Feed feed) {
        int count = feed.items().size();
        return "Read " + count + (count == 1 ? " item" : " items") + " of " + (feed.title() != null
                ? "\"" + feed.title() + "\"" : "the feed") + " (" + feed.format() + ")";
    }
}
