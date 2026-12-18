package com.flowtivo.tinfirm.trigger.internal;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Collection;
import java.util.HashSet;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * The feeds' polls and the items they read (ADR-0129, V101), under row-level security, in the caller's transaction:
 * {@code feed_poll} (when a feed is read next, its lease, the URL and validators of its last read, when it was last
 * seeded, its failures) and {@code feed_item} (each item a feed system read, once).
 */
@Component
class FeedStore {

    private static final String COLUMNS = "system_id, company_id, next_read_at, lease_until, feed_url, seeded_at, etag,"
            + " last_modified, last_read_at, last_error, last_error_at, failures";

    private final JdbcClient jdbc;

    FeedStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * A feed's poll.
     *
     * @param feedUrl  the URL its last read read; another URL on the system is another feed
     * @param seededAt when a read last recorded the feed's items without delivering them; null: the next read does
     */
    record Poll(UUID systemId, UUID companyId, Instant nextReadAt, @Nullable Instant leaseUntil,
            @Nullable String feedUrl, @Nullable Instant seededAt, @Nullable String etag, @Nullable String lastModified,
            @Nullable Instant lastReadAt, @Nullable String lastError, @Nullable Instant lastErrorAt, int failures) {
    }

    Optional<Poll> find(UUID companyId, UUID systemId) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM feed_poll WHERE company_id = ? AND system_id = ?")
            .params(companyId, systemId)
            .query(FeedStore::poll)
            .optional();
    }

    /**
     * Claims the feed's poll for a pass, made now on its first read: due (or {@code force}), not held by another pass
     * ({@code FOR UPDATE SKIP LOCKED}, then the lease). Empty when another pass holds it or it is not due.
     */
    Optional<Poll> claim(UUID companyId, UUID systemId, Instant now, Instant leaseUntil, boolean force) {
        jdbc.sql("""
                INSERT INTO feed_poll (system_id, company_id, next_read_at) VALUES (?, ?, ?)
                ON CONFLICT (system_id) DO NOTHING""")
            .params(systemId, companyId, ts(now))
            .update();
        Optional<Poll> locked = jdbc.sql("SELECT " + COLUMNS + " FROM feed_poll WHERE company_id = ? AND system_id = ?"
                + " FOR UPDATE SKIP LOCKED")
            .params(companyId, systemId)
            .query(FeedStore::poll)
            .optional();
        if (locked.isEmpty()) {
            return Optional.empty();
        }
        Poll poll = locked.get();
        if (poll.leaseUntil() != null && !poll.leaseUntil().isBefore(now)
                || !force && poll.nextReadAt().isAfter(now)) {
            return Optional.empty();
        }
        jdbc.sql("UPDATE feed_poll SET lease_until = ? WHERE company_id = ? AND system_id = ?")
            .params(ts(leaseUntil), companyId, systemId)
            .update();
        return Optional.of(poll);
    }

    /** A read the feed answered: its validators kept, its failures forgotten, the lease released. */
    void read(UUID companyId, UUID systemId, Instant readAt, Instant next, String feedUrl, @Nullable Instant seededAt,
            @Nullable String etag, @Nullable String lastModified) {
        jdbc.sql("""
                UPDATE feed_poll
                   SET lease_until = NULL, next_read_at = ?, last_read_at = ?, feed_url = ?, seeded_at = ?, etag = ?,
                       last_modified = ?, last_error = NULL, last_error_at = NULL, failures = 0
                 WHERE company_id = ? AND system_id = ?""")
            .params(ts(next), ts(readAt), feedUrl, ts(seededAt), etag, lastModified, companyId, systemId)
            .update();
    }

    /** A read that failed: counted, said, and the lease released. */
    void failed(UUID companyId, UUID systemId, Instant at, Instant next, String error) {
        jdbc.sql("""
                UPDATE feed_poll
                   SET lease_until = NULL, next_read_at = ?, last_error = ?, last_error_at = ?, failures = failures + 1
                 WHERE company_id = ? AND system_id = ?""")
            .params(ts(next), FiringTexts.cut(error, 500), ts(at), companyId, systemId)
            .update();
    }

    /**
     * A pass that read nothing: its system paused, or no trigger on it active. The seeding is forgotten, so that the
     * next read records what the feed holds then without delivering it: what appeared meanwhile never fires.
     */
    void idle(UUID companyId, UUID systemId, Instant next) {
        jdbc.sql("""
                UPDATE feed_poll
                   SET lease_until = NULL, next_read_at = ?, seeded_at = NULL, etag = NULL, last_modified = NULL
                 WHERE company_id = ? AND system_id = ?""")
            .params(ts(next), companyId, systemId)
            .update();
    }

    /** The ids among these that the feed system read before. */
    Set<String> known(UUID companyId, UUID systemId, Collection<String> itemIds) {
        if (itemIds.isEmpty()) {
            return Set.of();
        }
        return new HashSet<>(jdbc.sql("SELECT item_id FROM feed_item WHERE company_id = ? AND system_id = ?"
                + " AND item_id = ANY(?)")
            .params(companyId, systemId, itemIds.toArray(String[]::new))
            .query(String.class)
            .list());
    }

    /** Records an item once; whether this was its first record (false: another pass recorded it meanwhile). */
    boolean record(UUID companyId, UUID systemId, String itemId, Instant at, boolean delivered) {
        return jdbc.sql("""
                INSERT INTO feed_item (system_id, company_id, item_id, first_seen_at, last_seen_at, delivered)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT (system_id, item_id) DO NOTHING
                RETURNING item_id""")
            .params(systemId, companyId, itemId, ts(at), ts(at), delivered)
            .query(String.class)
            .optional()
            .isPresent();
    }

    /** The items still in the feed: seen now. */
    void touch(UUID companyId, UUID systemId, Collection<String> itemIds, Instant at) {
        if (itemIds.isEmpty()) {
            return;
        }
        jdbc.sql("UPDATE feed_item SET last_seen_at = greatest(last_seen_at, ?) WHERE company_id = ? AND system_id = ?"
                + " AND item_id = ANY(?)")
            .params(ts(at), companyId, systemId, itemIds.toArray(String[]::new))
            .update();
    }

    /** Forgets the items last in the feed before the time; answers how many. */
    int forget(UUID companyId, UUID systemId, Instant before) {
        return jdbc.sql("DELETE FROM feed_item WHERE company_id = ? AND system_id = ? AND last_seen_at < ?")
            .params(companyId, systemId, ts(before))
            .update();
    }

    /** The items the feed system remembers. */
    int items(UUID companyId, UUID systemId) {
        return jdbc.sql("SELECT count(*) FROM feed_item WHERE company_id = ? AND system_id = ?")
            .params(companyId, systemId)
            .query(Integer.class)
            .single();
    }

    private static Poll poll(ResultSet rs, int row) throws SQLException {
        return new Poll(rs.getObject("system_id", UUID.class), rs.getObject("company_id", UUID.class),
                java.util.Objects.requireNonNull(instant(rs, "next_read_at")), instant(rs, "lease_until"),
                rs.getString("feed_url"), instant(rs, "seeded_at"), rs.getString("etag"), rs.getString("last_modified"),
                instant(rs, "last_read_at"), rs.getString("last_error"), instant(rs, "last_error_at"),
                rs.getInt("failures"));
    }

    private static @Nullable Instant instant(ResultSet rs, String column) throws SQLException {
        OffsetDateTime value = rs.getObject(column, OffsetDateTime.class);
        return value != null ? value.toInstant() : null;
    }

    private static @Nullable OffsetDateTime ts(@Nullable Instant instant) {
        return TriggerStore.ts(instant);
    }
}
