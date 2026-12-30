package com.flowtivo.tinfirm.system.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.instant;
import static com.flowtivo.tinfirm.shared.time.Timestamps.nullableInstant;
import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import com.flowtivo.tinfirm.system.internal.http.Json;

/**
 * SQL access to {@code catalogue_read} (V107, ADR-0134), under row-level security, in the caller's transaction: when an
 * MCP server's catalogue was read, with what, and when Tinfirm reads it next by itself. A server without a row was
 * never read, and is due. A transaction that locks the system's row too locks it first (CONVENTIONS §10).
 */
@Repository
class CatalogueReadStore {

    private static final String COLUMNS = "system_id, company_id, next_read_at, lease_until, read_at, read_with,"
            + " credential_id, credential_required, last_error, last_error_at, failures";

    private final JdbcClient jdbc;

    CatalogueReadStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** What a catalogue was read with. */
    enum With {
        /** Nothing: the server listed its tools without a credential. */
        NONE,
        /** A credential of the system. */
        CREDENTIAL,
        /** A member's own account. */
        OWN
    }

    /**
     * A catalogue's reads.
     *
     * @param with               what the last read that answered went with; null before one, and once the server moved
     * @param credentialId       the system's credential of that read, perhaps gone since
     * @param credentialRequired whether the server refused the last read without a credential
     * @param error              why Tinfirm's last read by itself failed; null once one answered
     */
    record Read(UUID systemId, UUID companyId, Instant nextReadAt, @Nullable Instant leaseUntil,
            @Nullable Instant readAt, @Nullable With with, @Nullable UUID credentialId, boolean credentialRequired,
            @Nullable String error, @Nullable Instant errorAt, int failures) {
    }

    /** A server whose catalogue is due. */
    record Due(UUID companyId, UUID systemId) {
    }

    /** The servers due across companies, those never read first; in a transaction without a company. */
    List<Due> due(Instant now, int limit) {
        return jdbc.sql("SELECT system_id, company_id FROM catalogue_read_due(?, ?)")
            .params(ts(now), limit)
            .query((rs, row) -> new Due(rs.getObject("company_id", UUID.class),
                    rs.getObject("system_id", UUID.class)))
            .list();
    }

    Optional<Read> find(UUID companyId, UUID systemId) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM catalogue_read WHERE company_id = ? AND system_id = ?")
            .params(companyId, systemId)
            .query(CatalogueReadStore::read)
            .optional();
    }

    /**
     * Claims the server's catalogue for a read, its row made now at its first: due and not held by another read
     * ({@code FOR UPDATE SKIP LOCKED}, then the lease); empty otherwise, and for a system that is gone.
     */
    Optional<Read> claim(UUID companyId, UUID systemId, Instant now, Instant leaseUntil) {
        // The system first, as the new row's foreign key locks it: a transaction that holds it may write the row too.
        boolean gone = jdbc.sql("SELECT id FROM external_system WHERE company_id = ? AND id = ? FOR KEY SHARE")
            .params(companyId, systemId)
            .query(UUID.class)
            .optional()
            .isEmpty();
        if (gone) {
            return Optional.empty();
        }
        insert(companyId, systemId, now);
        Optional<Read> locked = jdbc.sql("SELECT " + COLUMNS + " FROM catalogue_read WHERE company_id = ?"
                + " AND system_id = ? FOR UPDATE SKIP LOCKED")
            .params(companyId, systemId)
            .query(CatalogueReadStore::read)
            .optional()
            .filter(read -> !read.nextReadAt().isAfter(now))
            .filter(read -> read.leaseUntil() == null || read.leaseUntil().isBefore(now));
        locked.ifPresent(read -> jdbc.sql("UPDATE catalogue_read SET lease_until = ? WHERE company_id = ?"
                + " AND system_id = ?")
            .params(ts(leaseUntil), companyId, systemId)
            .update());
        return locked;
    }

    /**
     * The server listed its tools: when, and with what.
     *
     * @param next when they are read next; null at a read of Tinfirm's own, which says so when it ends
     *             ({@link #released})
     */
    void answered(UUID companyId, UUID systemId, Instant at, With with, @Nullable UUID credentialId,
            @Nullable Instant next) {
        insert(companyId, systemId, next != null ? next : at);
        jdbc.sql("""
                UPDATE catalogue_read
                   SET read_at = ?, read_with = ?, credential_id = ?, credential_required = credential_required AND ?,
                       next_read_at = coalesce(?, next_read_at), last_error = NULL, last_error_at = NULL, failures = 0
                 WHERE company_id = ? AND system_id = ?""")
            .params(ts(at), with.name(), credentialId, with != With.NONE, ts(next), companyId, systemId)
            .update();
    }

    /** The server asked for a credential when none was sent: it is sent nothing again until it has one. */
    void asked(UUID companyId, UUID systemId, Instant at) {
        insert(companyId, systemId, at);
        jdbc.sql("UPDATE catalogue_read SET credential_required = true, last_error = NULL, last_error_at = NULL,"
                + " failures = 0 WHERE company_id = ? AND system_id = ?")
            .params(companyId, systemId)
            .update();
    }

    /** A read of Tinfirm's own failed: said, and counted. */
    void failed(UUID companyId, UUID systemId, Instant at, String error) {
        jdbc.sql("""
                UPDATE catalogue_read SET last_error = ?, last_error_at = ?, failures = failures + 1
                 WHERE company_id = ? AND system_id = ?""")
            .params(Json.cut(error, 500), ts(at), companyId, systemId)
            .update();
    }

    /**
     * A read of Tinfirm's own ended: its lease goes, and the next one is at {@code next}, unless that was set while it
     * ran: by {@link #due(UUID, UUID, Instant)}, and the server is read again at once, or by a refresh.
     *
     * @param claimed the read as {@link #claim} found it
     */
    void released(Read claimed, Instant next) {
        jdbc.sql("""
                UPDATE catalogue_read
                   SET lease_until = NULL,
                       next_read_at = CASE WHEN next_read_at = ? THEN ? ELSE next_read_at END
                 WHERE company_id = ? AND system_id = ?""")
            .params(ts(claimed.nextReadAt()), ts(next), claimed.companyId(), claimed.systemId())
            .update();
    }

    /** The server's catalogue is read as soon as may be; one without a row is due already. */
    void due(UUID companyId, UUID systemId, Instant now) {
        jdbc.sql("UPDATE catalogue_read SET next_read_at = ?, failures = 0 WHERE company_id = ? AND system_id = ?")
            .params(ts(now), companyId, systemId)
            .update();
    }

    /**
     * The server moved to another endpoint (ADR-0079): what its catalogue was read with and why a read failed were the
     * old one's, and it is read again as soon as may be.
     */
    void moved(UUID companyId, UUID systemId, Instant now) {
        jdbc.sql("""
                UPDATE catalogue_read
                   SET next_read_at = ?, read_with = NULL, credential_id = NULL, credential_required = false,
                       last_error = NULL, last_error_at = NULL, failures = 0
                 WHERE company_id = ? AND system_id = ?""")
            .params(ts(now), companyId, systemId)
            .update();
    }

    private void insert(UUID companyId, UUID systemId, Instant next) {
        jdbc.sql("""
                INSERT INTO catalogue_read (system_id, company_id, next_read_at) VALUES (?, ?, ?)
                ON CONFLICT (system_id) DO NOTHING""")
            .params(systemId, companyId, ts(next))
            .update();
    }

    private static Read read(ResultSet rs, int row) throws SQLException {
        String with = rs.getString("read_with");
        return new Read(rs.getObject("system_id", UUID.class), rs.getObject("company_id", UUID.class),
                instant(rs, "next_read_at"), nullableInstant(rs, "lease_until"), nullableInstant(rs, "read_at"),
                with != null ? With.valueOf(with) : null, rs.getObject("credential_id", UUID.class),
                rs.getBoolean("credential_required"), rs.getString("last_error"),
                nullableInstant(rs, "last_error_at"), rs.getInt("failures"));
    }
}
