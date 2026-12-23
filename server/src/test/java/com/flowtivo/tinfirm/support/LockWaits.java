package com.flowtivo.tinfirm.support;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;

/**
 * Which sessions of the test database wait for a lock, for the tests that let two transactions meet: one goes on once
 * the other waits where the test wants it. The runtime role's sessions, the server's and {@link TenantSql}'s.
 */
public final class LockWaits {

    private LockWaits() {
    }

    /** How many sessions wait for a lock. */
    public static long waitingForLock() {
        return waitingForLock("%");
    }

    /** How many sessions wait for a lock in a statement like the pattern, whatever its case. */
    public static long waitingForLock(String statement) {
        try (Connection connection = TestDatabase.connectAsApp();
                PreparedStatement select = connection.prepareStatement("""
                        SELECT count(*) FROM pg_stat_activity
                         WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE ?""")) {
            select.setString(1, statement);
            try (ResultSet row = select.executeQuery()) {
                row.next();
                return row.getLong(1);
            }
        }
        catch (SQLException ex) {
            throw new IllegalStateException(ex);
        }
    }
}
