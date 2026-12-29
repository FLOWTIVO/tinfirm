package com.flowtivo.tinfirm.notification.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import com.flowtivo.tinfirm.chat.MemberMessages;

/** SQL access to {@code notification_settings} (V106), under row-level security. */
@Repository
class NotificationSettingsStore {

    /** The company's bot: the vault's internal secret with its token, and who it is. */
    record Bot(UUID secretId, long id, String username) {
    }

    /** The company's key pair for push notifications: the public key, and the internal secret that holds both. */
    record PushKey(UUID secretId, String publicKey) {
    }

    /**
     * A company's channels; without a row, none.
     *
     * @param pushKey    made when push is first switched on, and kept while it is off
     * @param nextUpdate the bot's next message to read
     * @param readError  why its messages could not be read the last time; null when they could
     */
    record Row(boolean emailEnabled, boolean pushEnabled, @Nullable PushKey pushKey, boolean slackEnabled,
            boolean teamsEnabled, @Nullable Bot bot, long nextUpdate, @Nullable String readError) {

        static final Row NONE = new Row(false, false, null, false, false, null, 0, null);

        /** Whether an admin switched the chat's channel on. */
        boolean enabled(MemberMessages.Platform chat) {
            return switch (chat) {
                case SLACK -> slackEnabled;
                case TEAMS -> teamsEnabled;
            };
        }
    }

    private final JdbcClient jdbc;

    NotificationSettingsStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    Row find(UUID companyId) {
        return read(companyId, "");
    }

    /** The company's row, made if there is none, held until the transaction ends. */
    Row lock(UUID companyId, Instant now) {
        jdbc.sql("""
                INSERT INTO notification_settings (company_id, updated_at) VALUES (?, ?)
                ON CONFLICT (company_id) DO NOTHING""")
            .params(companyId, ts(now))
            .update();
        return read(companyId, " FOR UPDATE");
    }

    private Row read(UUID companyId, String lock) {
        return jdbc.sql("""
                SELECT email_enabled, push_enabled, push_secret_id, push_public_key, slack_enabled, teams_enabled,
                       telegram_secret_id, telegram_bot_id, telegram_bot_username, telegram_next_update,
                       telegram_read_error
                  FROM notification_settings WHERE company_id = ?""" + lock)
            .param(companyId)
            .query((rs, n) -> {
                UUID secretId = rs.getObject("telegram_secret_id", UUID.class);
                UUID pushSecretId = rs.getObject("push_secret_id", UUID.class);
                return new Row(rs.getBoolean("email_enabled"), rs.getBoolean("push_enabled"),
                        pushSecretId == null ? null : new PushKey(pushSecretId, rs.getString("push_public_key")),
                        rs.getBoolean("slack_enabled"), rs.getBoolean("teams_enabled"), secretId == null ? null
                        : new Bot(secretId, rs.getLong("telegram_bot_id"), rs.getString("telegram_bot_username")),
                        rs.getLong("telegram_next_update"), rs.getString("telegram_read_error"));
            })
            .optional()
            .orElse(Row.NONE);
    }

    void saveEmail(UUID companyId, boolean enabled, Instant at, UUID by) {
        jdbc.sql("UPDATE notification_settings SET email_enabled = ?, updated_at = ?, updated_by = ? WHERE company_id = ?")
            .params(enabled, ts(at), by, companyId)
            .update();
    }

    void saveChat(UUID companyId, MemberMessages.Platform chat, boolean enabled, Instant at, UUID by) {
        String column = switch (chat) {
            case SLACK -> "slack_enabled";
            case TEAMS -> "teams_enabled";
        };
        jdbc.sql("UPDATE notification_settings SET " + column + " = ?, updated_at = ?, updated_by = ? WHERE company_id = ?")
            .params(enabled, ts(at), by, companyId)
            .update();
    }

    void savePush(UUID companyId, boolean enabled, @Nullable PushKey key, Instant at, UUID by) {
        jdbc.sql("""
                UPDATE notification_settings
                   SET push_enabled = ?, push_secret_id = ?, push_public_key = ?, updated_at = ?, updated_by = ?
                 WHERE company_id = ?""")
            .params(enabled, key != null ? key.secretId() : null, key != null ? key.publicKey() : null, ts(at), by,
                    companyId)
            .update();
    }

    /** The company's bot from now on, or none. What it read of another bot's messages means nothing for this one. */
    void saveBot(UUID companyId, @Nullable Bot bot, boolean sameBot, Instant at, UUID by) {
        jdbc.sql("""
                UPDATE notification_settings
                   SET telegram_secret_id = ?, telegram_bot_id = ?, telegram_bot_username = ?,
                       telegram_next_update = CASE WHEN ? THEN telegram_next_update ELSE 0 END,
                       telegram_lease_until = NULL, telegram_read_error = NULL, updated_at = ?, updated_by = ?
                 WHERE company_id = ?""")
            .params(bot != null ? bot.secretId() : null, bot != null ? bot.id() : null,
                    bot != null ? bot.username() : null, sameBot, ts(at), by, companyId)
            .update();
    }

    /** The companies whose bot's messages wait to be read (V106's {@code notification_links_waiting}), in no company. */
    List<UUID> waiting(Instant now) {
        return jdbc.sql("SELECT company_id FROM notification_links_waiting(?)").param(ts(now)).query(UUID.class).list();
    }

    /** Takes the reading of the bot's messages until {@code until}; false while another replica holds it. */
    boolean claimReading(UUID companyId, Instant now, Instant until) {
        return jdbc.sql("""
                UPDATE notification_settings SET telegram_lease_until = ?
                 WHERE company_id = ? AND telegram_secret_id IS NOT NULL
                   AND (telegram_lease_until IS NULL OR telegram_lease_until < ?)""")
            .params(ts(until), companyId, ts(now))
            .update() == 1;
    }

    /** Where the reading of this bot got to; the lease ends at {@code until}, or now for null. */
    void read(UUID companyId, UUID secretId, long next, @Nullable String error, @Nullable Instant until) {
        jdbc.sql("""
                UPDATE notification_settings
                   SET telegram_next_update = greatest(telegram_next_update, ?), telegram_read_error = ?,
                       telegram_lease_until = ?
                 WHERE company_id = ? AND telegram_secret_id = ?""")
            .params(next, error, until != null ? ts(until) : null, companyId, secretId)
            .update();
    }

    /** How many live agents may notify people. */
    int agents(UUID companyId) {
        return jdbc.sql("SELECT count(*) FROM agent WHERE company_id = ? AND deleted_at IS NULL AND notifications_allowed")
            .param(companyId)
            .query(Integer.class)
            .single();
    }
}
