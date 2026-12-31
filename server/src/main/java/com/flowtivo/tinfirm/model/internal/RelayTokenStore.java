package com.flowtivo.tinfirm.model.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.nullableInstant;
import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;

import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import com.flowtivo.tinfirm.model.ModelRelay;
import com.flowtivo.tinfirm.shared.level.SecurityLevel;
import com.flowtivo.tinfirm.shared.security.BearerHeader;
import com.flowtivo.tinfirm.shared.security.RandomTokens;
import com.flowtivo.tinfirm.shared.security.Sha256;

/**
 * SQL access to {@code run_model_token} (V002), under row-level security, the cross-company lookup of a token's
 * company ({@code run_model_token_company}), and the tokens themselves: {@code tfm_} and 32 random bytes in base64url
 * (47 characters), of which only {@code hex(sha256(token))} is stored.
 */
@Repository
class RelayTokenStore {

    private static final String PREFIX = "tfm_";

    private static final Pattern FORMAT = Pattern.compile("^tfm_[A-Za-z0-9_-]{43}$");

    private static final String COLUMNS = """
            token_hash, company_id, run_id, epoch, runner_host_id, paying_principal_id, format, conversation_id,
            agent_id, revoked_at, security_level""";

    private final JdbcClient jdbc;

    RelayTokenStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** The relay's two formats, as the token's root. */
    enum RelayFormat {
        ANTHROPIC, OPENAI
    }

    /** A token's row. */
    record TokenRow(String tokenHash, UUID companyId, UUID runId, long epoch, UUID runnerHostId,
            UUID payingPrincipalId, RelayFormat format, @Nullable UUID conversationId, @Nullable UUID agentId,
            @Nullable Instant revokedAt, SecurityLevel securityLevel) {

        /** A token of the level {@code STANDARD}. */
        TokenRow(String tokenHash, UUID companyId, UUID runId, long epoch, UUID runnerHostId,
                UUID payingPrincipalId, RelayFormat format, @Nullable UUID conversationId, @Nullable UUID agentId,
                @Nullable Instant revokedAt) {
            this(tokenHash, companyId, runId, epoch, runnerHostId, payingPrincipalId, format, conversationId, agentId,
                    revokedAt, SecurityLevel.STANDARD);
        }
    }

    static String generate() {
        return PREFIX + RandomTokens.next();
    }

    static String hash(String token) {
        return Sha256.hex(token);
    }

    /** The token of an {@code Authorization: Bearer} header, if it has the token's format. */
    static Optional<String> fromAuthorization(@Nullable String header) {
        return BearerHeader.token(header).filter(token -> FORMAT.matcher(token).matches());
    }

    void insert(String tokenHash, ModelRelay.RelayedRun run, RelayFormat format, Instant now) {
        jdbc.sql("""
                INSERT INTO run_model_token (token_hash, company_id, run_id, epoch, runner_host_id,
                                             paying_principal_id, format, conversation_id, agent_id, created_at,
                                             security_level)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""")
            .params(tokenHash, run.companyId(), run.runId(), run.epoch(), run.runnerHostId(),
                    run.payingPrincipalId(), format.name(), run.conversationId(), run.agentId(), ts(now),
                    run.securityLevel().name())
            .update();
    }

    /** Revokes the run's tokens that are not revoked yet. */
    int revokeRun(UUID companyId, UUID runId, Instant now) {
        return jdbc.sql("""
                UPDATE run_model_token SET revoked_at = ?
                 WHERE company_id = ? AND run_id = ? AND revoked_at IS NULL""")
            .params(ts(now), companyId, runId)
            .update();
    }

    /** Revokes the run's tokens of this epoch and of earlier ones that are not revoked yet; a later epoch's stay. */
    int revokeUpTo(UUID companyId, UUID runId, long epoch, Instant now) {
        return jdbc.sql("""
                UPDATE run_model_token SET revoked_at = ?
                 WHERE company_id = ? AND run_id = ? AND epoch <= ? AND revoked_at IS NULL""")
            .params(ts(now), companyId, runId, epoch)
            .update();
    }

    /** Revokes the run's tokens of this epoch that are not revoked yet. */
    int revokeEpoch(UUID companyId, UUID runId, long epoch, Instant now) {
        return jdbc.sql("""
                UPDATE run_model_token SET revoked_at = ?
                 WHERE company_id = ? AND run_id = ? AND epoch = ? AND revoked_at IS NULL""")
            .params(ts(now), companyId, runId, epoch)
            .update();
    }

    /** The company of a token, across companies (its id only); runs without a company context. */
    Optional<UUID> companyOf(String tokenHash) {
        return jdbc.sql("SELECT company_id FROM run_model_token_company(?)")
            .param(tokenHash)
            .query(UUID.class)
            .optional();
    }

    Optional<TokenRow> find(UUID companyId, String tokenHash) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM run_model_token WHERE company_id = ? AND token_hash = ?")
            .params(companyId, tokenHash)
            .query(RelayTokenStore::row)
            .optional();
    }

    /** Notes a request admitted with the token, before it is forwarded; {@link #count} notes its end. */
    void admitted(UUID companyId, String tokenHash) {
        jdbc.sql("UPDATE run_model_token SET admitted_count = admitted_count + 1 WHERE company_id = ? AND token_hash = ?")
            .params(companyId, tokenHash)
            .update();
    }

    /** Adds a relayed request to the token's counters. */
    void count(UUID companyId, String tokenHash, long requestBytes, long responseBytes) {
        jdbc.sql("""
                UPDATE run_model_token
                   SET request_count = request_count + 1, request_bytes = request_bytes + ?,
                       response_bytes = response_bytes + ?
                 WHERE company_id = ? AND token_hash = ?""")
            .params(requestBytes, responseBytes, companyId, tokenHash)
            .update();
    }

    /** Notes the model the gateway answered it does not serve, for a request with the token. */
    void notServed(UUID companyId, String tokenHash, String model) {
        jdbc.sql("UPDATE run_model_token SET model_not_served = ? WHERE company_id = ? AND token_hash = ?")
            .params(model, companyId, tokenHash)
            .update();
    }

    /** Raises the level of the run's tokens that are not revoked, never lowering one (ADR-0131). */
    int raiseSecurityLevel(UUID companyId, UUID runId, SecurityLevel level) {
        return jdbc.sql("""
                UPDATE run_model_token SET security_level = ?
                 WHERE company_id = ? AND run_id = ? AND revoked_at IS NULL AND security_level = ANY (?)""")
            .params(level.name(), companyId, runId, level.below())
            .update();
    }

    /** Notes the model the relay refused for its hosting (ADR-0131), for a request with the token. */
    void hostingRefused(UUID companyId, String tokenHash, String model) {
        jdbc.sql("UPDATE run_model_token SET model_hosting_refused = ? WHERE company_id = ? AND token_hash = ?")
            .params(model, companyId, tokenHash)
            .update();
    }

    /** The model the relay last refused for its hosting for the run's epoch, over its tokens, the newest first. */
    Optional<String> modelHostingRefused(UUID companyId, UUID runId, long epoch) {
        return jdbc.sql("""
                SELECT model_hosting_refused FROM run_model_token
                 WHERE company_id = ? AND run_id = ? AND epoch = ? AND model_hosting_refused IS NOT NULL
                 ORDER BY created_at DESC LIMIT 1""")
            .params(companyId, runId, epoch)
            .query(String.class)
            .optional();
    }

    /** Notes the model the relay refused because the gateway has no price for it (ADR-0135). */
    void withoutPrice(UUID companyId, String tokenHash, String model) {
        jdbc.sql("UPDATE run_model_token SET model_without_price = ? WHERE company_id = ? AND token_hash = ?")
            .params(model, companyId, tokenHash)
            .update();
    }

    /** The model the relay last refused for its missing price for the run's epoch, over its tokens, newest first. */
    Optional<String> modelWithoutPrice(UUID companyId, UUID runId, long epoch) {
        return jdbc.sql("""
                SELECT model_without_price FROM run_model_token
                 WHERE company_id = ? AND run_id = ? AND epoch = ? AND model_without_price IS NOT NULL
                 ORDER BY created_at DESC LIMIT 1""")
            .params(companyId, runId, epoch)
            .query(String.class)
            .optional();
    }

    /** The model the gateway last answered it does not serve for the run's epoch, over its tokens, the newest first. */
    Optional<String> modelNotServed(UUID companyId, UUID runId, long epoch) {
        return jdbc.sql("""
                SELECT model_not_served FROM run_model_token
                 WHERE company_id = ? AND run_id = ? AND epoch = ? AND model_not_served IS NOT NULL
                 ORDER BY created_at DESC LIMIT 1""")
            .params(companyId, runId, epoch)
            .query(String.class)
            .optional();
    }

    ModelRelay.RelayUsage usage(UUID companyId, UUID runId) {
        return jdbc.sql("""
                SELECT coalesce(sum(request_count), 0) AS requests, coalesce(sum(request_bytes), 0) AS request_bytes,
                       coalesce(sum(response_bytes), 0) AS response_bytes
                  FROM run_model_token WHERE company_id = ? AND run_id = ?""")
            .params(companyId, runId)
            .query((rs, row) -> new ModelRelay.RelayUsage(rs.getLong("requests"), rs.getLong("request_bytes"),
                    rs.getLong("response_bytes")))
            .single();
    }

    /**
     * The run's requests admitted and not yet counted, over its tokens: their answers are under way. A token from
     * before the admission count (requests counted, none admitted) counts none.
     */
    long answersUnderWay(UUID companyId, UUID runId) {
        return jdbc.sql("""
                SELECT coalesce(sum(greatest(admitted_count - request_count, 0)), 0)
                  FROM run_model_token WHERE company_id = ? AND run_id = ?""")
            .params(companyId, runId)
            .query(Long.class)
            .single();
    }

    /** Deletes the company's tokens revoked before {@code before}. */
    int sweep(UUID companyId, Instant before) {
        return jdbc.sql("DELETE FROM run_model_token WHERE company_id = ? AND revoked_at < ?")
            .params(companyId, ts(before))
            .update();
    }

    private static TokenRow row(ResultSet rs, int row) throws SQLException {
        return new TokenRow(rs.getString("token_hash"), rs.getObject("company_id", UUID.class),
                rs.getObject("run_id", UUID.class), rs.getLong("epoch"), rs.getObject("runner_host_id", UUID.class),
                rs.getObject("paying_principal_id", UUID.class), RelayFormat.valueOf(rs.getString("format")),
                rs.getObject("conversation_id", UUID.class), rs.getObject("agent_id", UUID.class),
                nullableInstant(rs, "revoked_at"), SecurityLevel.valueOf(rs.getString("security_level")));
    }
}
