package com.flowtivo.tinfirm.system.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.nullableInstant;
import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.system.internal.http.Json;
import com.flowtivo.tinfirm.vault.RevealedSecret;
import com.flowtivo.tinfirm.vault.SecretWriter;
import com.flowtivo.tinfirm.vault.VaultService;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * The token or password a {@code FEED} system's reads send (ADR-0129, decision 11): a managed company secret of the
 * system, which an admin stores and removes on the system's page and nobody reads back. How it is sent is in the
 * system's settings ({@code feedAuth}: {@code scheme}, {@code header}, {@code username}), with the {@code origin} (the
 * scheme, host and port) of the feed's URL when it was stored: no other origin is ever sent it, whatever the URL became.
 */
@Component
class FeedTokens {

    /** The settings' field. */
    static final String SETTING = "feedAuth";

    private final JdbcClient jdbc;

    private final SecretWriter secrets;

    private final VaultService vault;

    private final TimeSource time;

    FeedTokens(JdbcClient jdbc, SecretWriter secrets, VaultService vault, TimeSource time) {
        this.jdbc = jdbc;
        this.secrets = secrets;
        this.vault = vault;
        this.time = time;
    }

    /** How a feed's token is sent. */
    enum Scheme {
        /** {@code Authorization: Bearer <token>}. */
        BEARER,
        /** {@code Authorization: Basic}, the username and the token as its password. */
        BASIC,
        /** A header of its own, such as {@code PRIVATE-TOKEN}, whose value is the token. */
        HEADER
    }

    /**
     * How the token is sent.
     *
     * @param header   {@code HEADER} only: the header's name
     * @param username {@code BASIC} only: the user
     */
    record Way(Scheme scheme, @Nullable String header, @Nullable String username) {
    }

    /** A system's token as its page shows it: how it is sent and when it was stored, never the token. */
    record Kept(Way way, Instant setAt) {
    }

    /** The header a read of a feed sends. */
    record Authorization(String header, String value) {

        @Override
        public String toString() {
            return "Authorization[" + header + "]";
        }
    }

    private record Row(UUID secretId, Way way, @Nullable String origin, Instant setAt, JsonNode settings) {
    }

    /** The system's token, for its page; empty for a public feed, and for any other system. */
    Optional<Kept> kept(UUID companyId, UUID systemId) {
        return row(companyId, systemId).map(row -> new Kept(row.way(), row.setAt()));
    }

    /**
     * What a read of the feed at the URL sends, in the caller's transaction; null for a public feed, and for a URL of
     * another origin than the one the token was given for.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public @Nullable Authorization authorization(UUID companyId, UUID systemId, String url, String purpose) {
        Row row = row(companyId, systemId).orElse(null);
        if (row == null || row.origin() == null || !row.origin().equals(origin(url))) {
            return null;
        }
        try (RevealedSecret secret = vault.reveal(companyId, row.secretId(), purpose)) {
            return header(row.way(), secret.asString());
        }
    }

    /** The header that carries the token. */
    static Authorization header(Way way, String token) {
        return switch (way.scheme()) {
            case BEARER -> new Authorization("Authorization", "Bearer " + token);
            case BASIC -> new Authorization("Authorization", "Basic " + Base64.getEncoder()
                .encodeToString((way.username() + ":" + token).getBytes(StandardCharsets.UTF_8)));
            case HEADER -> new Authorization(Objects.requireNonNull(way.header()), token);
        };
    }

    /** Stores the feed's token in place of the one it has, in the caller's transaction, the system locked. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void store(SystemStore.SystemRow system, Way way, String token) {
        UUID current = row(system.companyId(), system.id()).map(Row::secretId).orElse(null);
        UUID secretId = current != null && secrets.replace(system.companyId(), current, token) ? current
                : secrets.create(system.companyId(), secretName(system.handle()), "What the reads of the feed "
                        + system.handle() + " send", token);
        ObjectNode settings = settings(system.settings());
        ObjectNode auth = (ObjectNode) Json.tree(Map.of());
        auth.put("scheme", way.scheme().name());
        if (way.header() != null) {
            auth.put("header", way.header());
        }
        if (way.username() != null) {
            auth.put("username", way.username());
        }
        auth.put("origin", origin(Objects.requireNonNull(system.baseUrl())));
        settings.set(SETTING, auth);
        update(system, settings, secretId, time.now());
    }

    /** Removes the feed's token, in the caller's transaction, the system locked; false when it has none. */
    @Transactional(propagation = Propagation.MANDATORY)
    public boolean remove(SystemStore.SystemRow system) {
        Row row = row(system.companyId(), system.id()).orElse(null);
        if (row == null) {
            return false;
        }
        ObjectNode settings = settings(row.settings());
        settings.remove(SETTING);
        update(system, settings, null, null);
        secrets.delete(system.companyId(), row.secretId());
        return true;
    }

    /** Whether the feed's token would still be sent to the URL: it is of the origin the token was given for. */
    boolean follows(UUID companyId, UUID systemId, String url) {
        return row(companyId, systemId).map(row -> row.origin() != null && row.origin().equals(origin(url))).orElse(true);
    }

    /** The feed whose token the secret is, for {@link SystemSecretKeeper}. */
    Optional<String> keeperOf(UUID companyId, UUID secretId) {
        return jdbc.sql("SELECT name FROM external_system WHERE company_id = ? AND feed_secret_id = ?")
            .params(companyId, secretId)
            .query(String.class)
            .optional();
    }

    /** The scheme, host and port of an http(s) URL, the default port left out; null for none. */
    static @Nullable String origin(String url) {
        try {
            URI uri = URI.create(url);
            if (uri.getScheme() == null || uri.getHost() == null) {
                return null;
            }
            String scheme = uri.getScheme().toLowerCase(Locale.ROOT);
            int port = uri.getPort() == (scheme.equals("https") ? 443 : 80) ? -1 : uri.getPort();
            return scheme + "://" + uri.getHost().toLowerCase(Locale.ROOT) + (port >= 0 ? ":" + port : "");
        }
        catch (IllegalArgumentException ex) {
            return null;
        }
    }

    /** {@code FEED_TOKEN_{HANDLE}}: a handle has at most 20 characters, so a suffix fits. */
    static String secretName(String handle) {
        return "FEED_TOKEN_" + handle.toUpperCase(Locale.ROOT).replaceAll("[^A-Z0-9_]", "_");
    }

    private Optional<Row> row(UUID companyId, UUID systemId) {
        return jdbc.sql("""
                SELECT feed_secret_id, feed_secret_set_at, settings FROM external_system
                 WHERE company_id = ? AND id = ? AND feed_secret_id IS NOT NULL""")
            .params(companyId, systemId)
            .query((rs, n) -> {
                JsonNode settings = Json.parse(rs.getString("settings"));
                JsonNode auth = settings.path(SETTING);
                String scheme = Json.text(auth, "scheme");
                Instant setAt = nullableInstant(rs, "feed_secret_set_at");
                return new Row(rs.getObject("feed_secret_id", UUID.class), new Way(scheme != null
                        ? Scheme.valueOf(scheme) : Scheme.BEARER, Json.text(auth, "header"), Json.text(auth,
                                "username")), Json.text(auth, "origin"), setAt != null ? setAt : Instant.EPOCH, settings);
            })
            .optional();
    }

    private void update(SystemStore.SystemRow system, ObjectNode settings, @Nullable UUID secretId,
            @Nullable Instant setAt) {
        jdbc.sql("""
                UPDATE external_system
                   SET settings = ?::jsonb, feed_secret_id = ?, feed_secret_set_at = ?, updated_at = ?
                 WHERE company_id = ? AND id = ?""")
            .params(Json.write(settings), secretId, setAt != null ? ts(setAt) : null, ts(time.now()),
                    system.companyId(), system.id())
            .update();
    }

    private static ObjectNode settings(JsonNode settings) {
        return settings.deepCopy() instanceof ObjectNode object ? object : (ObjectNode) Json.tree(Map.of());
    }
}
