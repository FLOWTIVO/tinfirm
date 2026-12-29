package com.flowtivo.tinfirm.notification.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.instant;
import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import com.flowtivo.tinfirm.shared.security.Sha256;

/** {@code notification_device}, V106: the browsers on which members take push notifications (ADR-0133). */
@Repository
class DeviceStore {

    /** The most browsers of one member; the oldest goes. */
    static final int MAX = 10;

    /**
     * A browser's push subscription.
     *
     * @param endpoint  where its push service takes messages for it
     * @param publicKey its key, uncompressed P-256 in base64url ({@code p256dh})
     * @param auth      its authentication secret in base64url
     */
    record Row(UUID id, UUID principalId, String endpoint, String publicKey, String auth, String label,
            Instant createdAt) {

        @Override
        public String toString() {
            return "Row[" + id + "]";
        }
    }

    private final JdbcClient jdbc;

    DeviceStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** The member's browsers, the newest first. */
    List<Row> of(UUID companyId, UUID principalId) {
        return jdbc.sql("""
                SELECT * FROM notification_device WHERE company_id = ? AND principal_id = ?
                 ORDER BY created_at DESC, id""")
            .params(companyId, principalId)
            .query(DeviceStore::row)
            .list();
    }

    /** Those of the members who have a browser. */
    Set<UUID> members(UUID companyId, Collection<UUID> principalIds) {
        return new HashSet<>(jdbc.sql("""
                SELECT DISTINCT principal_id FROM notification_device
                 WHERE company_id = ? AND principal_id = ANY (?)""")
            .params(companyId, principalIds.toArray(UUID[]::new))
            .query(UUID.class)
            .list());
    }

    int members(UUID companyId) {
        return jdbc.sql("SELECT count(DISTINCT principal_id) FROM notification_device WHERE company_id = ?")
            .param(companyId)
            .query(Integer.class)
            .single();
    }

    /** Stores the browser as its member's, whoever used it before them. */
    void save(UUID companyId, Row row) {
        jdbc.sql("""
                INSERT INTO notification_device (id, company_id, principal_id, endpoint, endpoint_hash, public_key,
                                                 auth_secret, label, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (company_id, endpoint_hash) DO UPDATE
                   SET principal_id = EXCLUDED.principal_id, public_key = EXCLUDED.public_key,
                       auth_secret = EXCLUDED.auth_secret, label = EXCLUDED.label,
                       created_at = CASE WHEN notification_device.principal_id = EXCLUDED.principal_id
                                         THEN notification_device.created_at ELSE EXCLUDED.created_at END,
                       updated_at = EXCLUDED.updated_at""")
            .params(row.id(), companyId, row.principalId(), row.endpoint(), Sha256.hex(row.endpoint()),
                    row.publicKey(), row.auth(), row.label(), ts(row.createdAt()), ts(row.createdAt()))
            .update();
        jdbc.sql("""
                DELETE FROM notification_device
                 WHERE id IN (SELECT id FROM notification_device WHERE company_id = ? AND principal_id = ?
                               ORDER BY updated_at DESC, id OFFSET ?)""")
            .params(companyId, row.principalId(), MAX)
            .update();
    }

    void delete(UUID companyId, UUID principalId, UUID id) {
        jdbc.sql("DELETE FROM notification_device WHERE company_id = ? AND principal_id = ? AND id = ?")
            .params(companyId, principalId, id)
            .update();
    }

    /** The browser is gone. */
    void deleteEndpoint(UUID companyId, UUID id, String endpoint) {
        jdbc.sql("DELETE FROM notification_device WHERE company_id = ? AND id = ? AND endpoint_hash = ?")
            .params(companyId, id, Sha256.hex(endpoint))
            .update();
    }

    int deleteOf(UUID companyId, UUID principalId) {
        return jdbc.sql("DELETE FROM notification_device WHERE company_id = ? AND principal_id = ?")
            .params(companyId, principalId)
            .update();
    }

    int countOf(UUID companyId, UUID principalId) {
        return jdbc.sql("SELECT count(*) FROM notification_device WHERE company_id = ? AND principal_id = ?")
            .params(companyId, principalId)
            .query(Integer.class)
            .single();
    }

    private static Row row(ResultSet rs, int n) throws SQLException {
        return new Row(rs.getObject("id", UUID.class), rs.getObject("principal_id", UUID.class),
                rs.getString("endpoint"), rs.getString("public_key"), rs.getString("auth_secret"),
                rs.getString("label"), instant(rs, "created_at"));
    }
}
