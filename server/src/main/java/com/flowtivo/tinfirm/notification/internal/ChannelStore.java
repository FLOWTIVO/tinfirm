package com.flowtivo.tinfirm.notification.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.instant;
import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Collectors;

import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import com.flowtivo.tinfirm.shared.id.Ids;

/**
 * SQL access to {@code notification_channel} and {@code notification_link} (V106), under row-level security: a member's
 * own channels, and the code with which they connect their Telegram account.
 */
@Repository
class ChannelStore {

    /**
     * A member's channel. Email, Slack and Teams have a row once the member switched them off (or on again); Telegram
     * once connected.
     *
     * @param address      the private chat with the Telegram bot; null for the others
     * @param label        the Telegram account, as Telegram names it
     * @param brokenReason why nothing arrives there any more; null while it works
     */
    record Row(UUID principalId, ChannelKind kind, boolean enabled, @Nullable String address, @Nullable String label,
            @Nullable String brokenReason, Instant createdAt) {
    }

    private final JdbcClient jdbc;

    ChannelStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    // ---- channels ----------------------------------------------------------------------------------------------------

    Optional<Row> find(UUID companyId, UUID principalId, ChannelKind kind) {
        return jdbc.sql("""
                SELECT * FROM notification_channel WHERE company_id = ? AND principal_id = ? AND kind = ?""")
            .params(companyId, principalId, kind.name())
            .query(ChannelStore::row)
            .optional();
    }

    /** The channels of each of the members who has any. */
    Map<UUID, List<Row>> ofAll(UUID companyId, Collection<UUID> principalIds) {
        return jdbc.sql("SELECT * FROM notification_channel WHERE company_id = ? AND principal_id = ANY (?)")
            .params(companyId, principalIds.toArray(UUID[]::new))
            .query(ChannelStore::row)
            .list()
            .stream()
            .collect(Collectors.groupingBy(Row::principalId));
    }

    /** Switches email, Slack or Teams off or on for the member. */
    void set(UUID companyId, UUID principalId, ChannelKind kind, boolean enabled, Instant at) {
        jdbc.sql("""
                INSERT INTO notification_channel (id, company_id, principal_id, kind, enabled, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (principal_id, kind) DO UPDATE
                   SET enabled = EXCLUDED.enabled, updated_at = EXCLUDED.updated_at""")
            .params(Ids.newId(), companyId, principalId, kind.name(), enabled, ts(at), ts(at))
            .update();
    }

    /** Connects the Telegram account, in place of the one before. */
    void connectTelegram(UUID companyId, UUID principalId, long chatId, @Nullable String label, Instant at) {
        jdbc.sql("""
                INSERT INTO notification_channel (id, company_id, principal_id, kind, address, label, created_at,
                                                  updated_at)
                VALUES (?, ?, ?, 'TELEGRAM', ?, ?, ?, ?)
                ON CONFLICT (principal_id, kind) DO UPDATE
                   SET enabled = true, address = EXCLUDED.address, label = EXCLUDED.label, broken_reason = NULL,
                       created_at = EXCLUDED.created_at, updated_at = EXCLUDED.updated_at""")
            .params(Ids.newId(), companyId, principalId, Long.toString(chatId), label, ts(at), ts(at))
            .update();
    }

    /** Marks the channel as one nothing arrives at, unless the member connected another account meanwhile. */
    void broken(UUID companyId, UUID principalId, ChannelKind kind, String address, String reason, Instant at) {
        jdbc.sql("""
                UPDATE notification_channel SET broken_reason = ?, updated_at = ?
                 WHERE company_id = ? AND principal_id = ? AND kind = ? AND address = ?""")
            .params(reason, ts(at), companyId, principalId, kind.name(), address)
            .update();
    }

    boolean delete(UUID companyId, UUID principalId, ChannelKind kind) {
        return jdbc.sql("DELETE FROM notification_channel WHERE company_id = ? AND principal_id = ? AND kind = ?")
            .params(companyId, principalId, kind.name())
            .update() > 0;
    }

    int deleteOf(UUID companyId, UUID principalId) {
        return jdbc.sql("DELETE FROM notification_channel WHERE company_id = ? AND principal_id = ?")
            .params(companyId, principalId)
            .update();
    }

    int countOf(UUID companyId, UUID principalId) {
        return jdbc.sql("SELECT count(*) FROM notification_channel WHERE company_id = ? AND principal_id = ?")
            .params(companyId, principalId)
            .query(Integer.class)
            .single();
    }

    /** Every member's connection to the company's bot: another bot, or none, reaches none of them. */
    int deleteAllTelegram(UUID companyId) {
        return jdbc.sql("DELETE FROM notification_channel WHERE company_id = ? AND kind = 'TELEGRAM'")
            .param(companyId)
            .update();
    }

    /** The active members who did not switch email off. */
    int membersByEmail(UUID companyId) {
        return jdbc.sql("""
                SELECT count(*) FROM principal p
                 WHERE p.company_id = ? AND p.kind = 'MEMBER' AND p.status = 'ACTIVE'
                   AND NOT EXISTS (SELECT 1 FROM notification_channel c
                                    WHERE c.principal_id = p.id AND c.kind = 'EMAIL' AND NOT c.enabled)""")
            .param(companyId)
            .query(Integer.class)
            .single();
    }

    /** The members whose connected Telegram account works. */
    int membersByTelegram(UUID companyId) {
        return jdbc.sql("""
                SELECT count(*) FROM notification_channel
                 WHERE company_id = ? AND kind = 'TELEGRAM' AND broken_reason IS NULL""")
            .param(companyId)
            .query(Integer.class)
            .single();
    }

    // ---- the codes ---------------------------------------------------------------------------------------------------

    /** The member's one waiting code, in place of the one before. */
    void startLink(UUID companyId, UUID principalId, String codeHash, Instant at, Instant expiresAt) {
        jdbc.sql("""
                INSERT INTO notification_link (principal_id, company_id, code_hash, created_at, expires_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT (principal_id) DO UPDATE
                   SET code_hash = EXCLUDED.code_hash, created_at = EXCLUDED.created_at,
                       expires_at = EXCLUDED.expires_at""")
            .params(principalId, companyId, codeHash, ts(at), ts(expiresAt))
            .update();
    }

    /** Uses the code, once: whose it was. */
    Optional<UUID> takeLink(UUID companyId, String codeHash, Instant now) {
        return jdbc.sql("""
                DELETE FROM notification_link WHERE company_id = ? AND code_hash = ? AND expires_at > ?
                RETURNING principal_id""")
            .params(companyId, codeHash, ts(now))
            .query(UUID.class)
            .optional();
    }

    /** When the member's waiting code ends. */
    Optional<Instant> linkEnds(UUID companyId, UUID principalId, Instant now) {
        return jdbc.sql("""
                SELECT expires_at FROM notification_link WHERE company_id = ? AND principal_id = ? AND expires_at > ?""")
            .params(companyId, principalId, ts(now))
            .query((rs, n) -> instant(rs, "expires_at"))
            .optional();
    }

    /** Whether any member's code waits. */
    boolean linkWaits(UUID companyId, Instant now) {
        return jdbc.sql("SELECT EXISTS (SELECT 1 FROM notification_link WHERE company_id = ? AND expires_at > ?)")
            .params(companyId, ts(now))
            .query(Boolean.class)
            .single();
    }

    void deleteLink(UUID companyId, UUID principalId) {
        jdbc.sql("DELETE FROM notification_link WHERE company_id = ? AND principal_id = ?")
            .params(companyId, principalId)
            .update();
    }

    void deleteLinks(UUID companyId) {
        jdbc.sql("DELETE FROM notification_link WHERE company_id = ?").param(companyId).update();
    }

    void deleteEndedLinks(UUID companyId, Instant now) {
        jdbc.sql("DELETE FROM notification_link WHERE company_id = ? AND expires_at <= ?")
            .params(companyId, ts(now))
            .update();
    }

    private static Row row(ResultSet rs, int n) throws SQLException {
        return new Row(rs.getObject("principal_id", UUID.class), ChannelKind.valueOf(rs.getString("kind")),
                rs.getBoolean("enabled"), rs.getString("address"), rs.getString("label"),
                rs.getString("broken_reason"), instant(rs, "created_at"));
    }
}
