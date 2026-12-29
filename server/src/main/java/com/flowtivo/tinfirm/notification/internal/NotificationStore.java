package com.flowtivo.tinfirm.notification.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.instant;
import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import com.flowtivo.tinfirm.shared.id.Ids;

/** SQL access to {@code notification} and {@code notification_delivery} (V106), under row-level security. */
@Repository
class NotificationStore {

    /** What an agent told one member; the trigger is its conversation's, null in a personal one. */
    record Row(UUID id, UUID conversationId, @Nullable UUID triggerId, UUID principalId, UUID runId, UUID requestId,
            @Nullable String title, String message, Instant createdAt) {
    }

    /** A notification on its way out on one channel. */
    record Delivery(UUID id, UUID notificationId, ChannelKind channel, int attempts, Instant createdAt) {
    }

    /** A delivery that is due, before any company context. */
    record Due(UUID deliveryId, UUID companyId) {
    }

    /** How a delivery ended: it arrived, it was given up, or nobody takes it any more. */
    enum End {
        SENT, FAILED, SKIPPED
    }

    record Failure(Instant at, String reason) {
    }

    private final JdbcClient jdbc;

    NotificationStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    // ---- notifications ---------------------------------------------------------------------------------------------

    /** Holds the conversation's notifications until the transaction ends, on every replica: their hourly count. */
    void lockConversation(UUID conversationId) {
        jdbc.sql("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))")
            .param("notification:" + conversationId)
            .query((rs, row) -> 1)
            .list();
    }

    void insert(UUID companyId, Row row, Set<ChannelKind> channels) {
        jdbc.sql("""
                INSERT INTO notification (id, company_id, conversation_id, trigger_id, principal_id, run_id, request_id,
                                          title, message, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""")
            .params(row.id(), companyId, row.conversationId(), row.triggerId(), row.principalId(), row.runId(),
                    row.requestId(), row.title(), row.message(), ts(row.createdAt()))
            .update();
        for (ChannelKind channel : channels) {
            jdbc.sql("""
                    INSERT INTO notification_delivery (id, company_id, notification_id, channel, next_attempt_at,
                                                       created_at)
                    VALUES (?, ?, ?, ?, ?, ?)""")
                .params(Ids.newId(), companyId, row.id(), channel.name(), ts(row.createdAt()), ts(row.createdAt()))
                .update();
        }
    }

    /** Whether the run's request notified people already. */
    boolean sent(UUID companyId, UUID runId, UUID requestId) {
        return jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM notification WHERE company_id = ? AND run_id = ? AND request_id = ?)""")
            .params(companyId, runId, requestId)
            .query(Boolean.class)
            .single();
    }

    /** The notifications of the run's request, each with the channels it leaves on. */
    List<SentTo> sentTo(UUID companyId, UUID runId, UUID requestId) {
        return jdbc.sql("""
                SELECT n.principal_id, array_remove(array_agg(d.channel ORDER BY d.channel), NULL) AS channels
                  FROM notification n LEFT JOIN notification_delivery d ON d.notification_id = n.id
                 WHERE n.company_id = ? AND n.run_id = ? AND n.request_id = ?
                 GROUP BY n.principal_id""")
            .params(companyId, runId, requestId)
            .query((rs, n) -> new SentTo(rs.getObject("principal_id", UUID.class),
                    java.util.Arrays.stream((String[]) rs.getArray("channels").getArray())
                        .map(ChannelKind::valueOf)
                        .toList()))
            .list();
    }

    /** A member whom a request notified, and the channels their notification leaves on. */
    record SentTo(UUID principalId, List<ChannelKind> channels) {

        SentTo {
            channels = List.copyOf(channels);
        }
    }

    /** How many times the conversation's agent notified since. */
    int countInConversation(UUID companyId, UUID conversationId, Instant since) {
        return jdbc.sql("""
                SELECT count(DISTINCT (run_id, request_id)) FROM notification
                 WHERE company_id = ? AND conversation_id = ? AND created_at > ?""")
            .params(companyId, conversationId, ts(since))
            .query(Integer.class)
            .single();
    }

    /** How many notifications the member got since. */
    int countTo(UUID companyId, UUID principalId, Instant since) {
        return jdbc.sql("""
                SELECT count(*) FROM notification WHERE company_id = ? AND principal_id = ? AND created_at > ?""")
            .params(companyId, principalId, ts(since))
            .query(Integer.class)
            .single();
    }

    Optional<Row> find(UUID companyId, UUID id) {
        return jdbc.sql("SELECT * FROM notification WHERE company_id = ? AND id = ?")
            .params(companyId, id)
            .query(NotificationStore::row)
            .optional();
    }

    /** The triggers whose conversations notified the member since. */
    List<UUID> triggersOf(UUID companyId, UUID principalId, Instant since) {
        return jdbc.sql("""
                SELECT DISTINCT trigger_id FROM notification
                 WHERE company_id = ? AND principal_id = ? AND created_at > ? AND trigger_id IS NOT NULL""")
            .params(companyId, principalId, ts(since))
            .query(UUID.class)
            .list();
    }

    /** The member's notifications since from personal conversations and those of the triggers, the newest first. */
    List<Row> to(UUID companyId, UUID principalId, Instant since, Collection<UUID> triggerIds, int limit) {
        return jdbc.sql("""
                SELECT * FROM notification WHERE company_id = ? AND principal_id = ? AND created_at > ?
                   AND (trigger_id IS NULL OR trigger_id = ANY (?))
                 ORDER BY created_at DESC, id LIMIT ?""")
            .params(companyId, principalId, ts(since), triggerIds.toArray(UUID[]::new), limit)
            .query(NotificationStore::row)
            .list();
    }

    int deleteTo(UUID companyId, UUID principalId) {
        return jdbc.sql("DELETE FROM notification WHERE company_id = ? AND principal_id = ?")
            .params(companyId, principalId)
            .update();
    }

    int countOf(UUID companyId, UUID principalId) {
        return jdbc.sql("SELECT count(*) FROM notification WHERE company_id = ? AND principal_id = ?")
            .params(companyId, principalId)
            .query(Integer.class)
            .single();
    }

    // ---- deliveries --------------------------------------------------------------------------------------------------

    /** The deliveries due now, across companies (V106's {@code notification_delivery_due}), before any company context. */
    List<Due> due(Instant now, int limit) {
        return jdbc.sql("SELECT delivery_id, company_id FROM notification_delivery_due(?, ?)")
            .params(ts(now), limit)
            .query((rs, n) -> new Due(rs.getObject("delivery_id", UUID.class), rs.getObject("company_id", UUID.class)))
            .list();
    }

    /** Takes the delivery's next try until {@code until}; empty when it is no longer due or another replica has it. */
    Optional<Delivery> claim(UUID companyId, UUID id, Instant now, Instant until) {
        return jdbc.sql("""
                UPDATE notification_delivery SET lease_until = ?, attempts = attempts + 1
                 WHERE company_id = ? AND id = ? AND state = 'PENDING' AND next_attempt_at <= ?
                   AND (lease_until IS NULL OR lease_until < ?)
                RETURNING id, notification_id, channel, attempts, created_at""")
            .params(ts(until), companyId, id, ts(now), ts(now))
            .query((rs, n) -> new Delivery(rs.getObject("id", UUID.class),
                    rs.getObject("notification_id", UUID.class), ChannelKind.valueOf(rs.getString("channel")),
                    rs.getInt("attempts"), instant(rs, "created_at")))
            .optional();
    }

    void end(UUID companyId, UUID id, End end, @Nullable String error, Instant at) {
        jdbc.sql("""
                UPDATE notification_delivery
                   SET state = ?, finished_at = ?, lease_until = NULL, last_error = ?, last_error_at = ?
                 WHERE company_id = ? AND id = ? AND state = 'PENDING'""")
            .params(end.name(), ts(at), error, error != null ? ts(at) : null, companyId, id)
            .update();
    }

    void retry(UUID companyId, UUID id, String error, Instant next, Instant at) {
        jdbc.sql("""
                UPDATE notification_delivery
                   SET next_attempt_at = ?, lease_until = NULL, last_error = ?, last_error_at = ?
                 WHERE company_id = ? AND id = ? AND state = 'PENDING'""")
            .params(ts(next), error, ts(at), companyId, id)
            .update();
    }

    /** The channel's latest failure since, unless a delivery arrived after it. */
    Optional<Failure> lastFailure(UUID companyId, ChannelKind channel, Instant since) {
        return jdbc.sql("""
                SELECT d.last_error_at, d.last_error FROM notification_delivery d
                 WHERE d.company_id = ? AND d.channel = ? AND d.state IN ('PENDING', 'FAILED') AND d.last_error_at > ?
                   AND NOT EXISTS (SELECT 1 FROM notification_delivery s
                                    WHERE s.company_id = d.company_id AND s.channel = d.channel AND s.state = 'SENT'
                                      AND s.finished_at > d.last_error_at)
                 ORDER BY d.last_error_at DESC LIMIT 1""")
            .params(companyId, channel.name(), ts(since))
            .query((rs, n) -> new Failure(instant(rs, "last_error_at"),
                    rs.getString("last_error")))
            .optional();
    }

    // ---- the sweep ---------------------------------------------------------------------------------------------------

    /** The companies the sweep visits (V106's {@code notification_companies}), before any company context. */
    List<UUID> companies() {
        return jdbc.sql("SELECT company_id FROM notification_companies()").query(UUID.class).list();
    }

    /** Deletes the notifications from before, and those of conversations whose content was purged or erased. */
    int sweep(UUID companyId, Instant before) {
        return jdbc.sql("""
                DELETE FROM notification n
                 WHERE n.company_id = ?
                   AND (n.created_at < ?
                        OR EXISTS (SELECT 1 FROM conversation c
                                    WHERE c.company_id = n.company_id AND c.id = n.conversation_id
                                      AND (c.content_purged_at IS NOT NULL OR c.erased_at IS NOT NULL)))""")
            .params(companyId, ts(before))
            .update();
    }

    private static Row row(ResultSet rs, int n) throws SQLException {
        return new Row(rs.getObject("id", UUID.class), rs.getObject("conversation_id", UUID.class),
                rs.getObject("trigger_id", UUID.class), rs.getObject("principal_id", UUID.class),
                rs.getObject("run_id", UUID.class), rs.getObject("request_id", UUID.class), rs.getString("title"),
                rs.getString("message"), instant(rs, "created_at"));
    }
}
