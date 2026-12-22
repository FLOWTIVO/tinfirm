package com.flowtivo.tinfirm.support;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.flywaydb.core.Flyway;

/**
 * What a test of one migration over old data does: a fresh database ({@link TestDatabase#createDatabase}) migrated to
 * the version before, seeded in plain SQL, migrated on and read again.
 */
public final class MigrationDatabase {

    private MigrationDatabase() {
    }

    /** Migrates the database to the version, as the schema owner. */
    public static void migrate(String url, String target) {
        Flyway.configure()
            .dataSource(url, TestDatabase.OWNER, TestDatabase.OWNER_PASSWORD)
            .locations("classpath:db/migration")
            .placeholders(Map.of("app_role", TestDatabase.APP))
            .target(target)
            .load()
            .migrate();
    }

    public static void update(Connection sql, String statement, Object... params) throws SQLException {
        try (PreparedStatement prepared = prepare(sql, statement, params)) {
            prepared.execute();
        }
    }

    /** Every row of the query, its columns by name. */
    private static List<Map<String, Object>> rows(Connection sql, String query, Object... params)
            throws SQLException {
        List<Map<String, Object>> rows = new ArrayList<>();
        try (PreparedStatement prepared = prepare(sql, query, params); ResultSet result = prepared.executeQuery()) {
            while (result.next()) {
                Map<String, Object> row = new LinkedHashMap<>();
                for (int column = 1; column <= result.getMetaData().getColumnCount(); column++) {
                    row.put(result.getMetaData().getColumnLabel(column), result.getObject(column));
                }
                rows.add(row);
            }
        }
        return rows;
    }

    /** Every row of the query, its columns in their order. */
    public static List<List<Object>> values(Connection sql, String query, Object... params) throws SQLException {
        List<List<Object>> rows = new ArrayList<>();
        try (PreparedStatement prepared = prepare(sql, query, params); ResultSet result = prepared.executeQuery()) {
            while (result.next()) {
                List<Object> row = new ArrayList<>();
                for (int column = 1; column <= result.getMetaData().getColumnCount(); column++) {
                    row.add(result.getObject(column));
                }
                rows.add(row);
            }
        }
        return rows;
    }

    /** The query's only row. */
    public static Map<String, Object> row(Connection sql, String query, Object... params) throws SQLException {
        List<Map<String, Object>> rows = rows(sql, query, params);
        assertThat(rows).as(query).hasSize(1);
        return rows.getFirst();
    }

    private static PreparedStatement prepare(Connection sql, String statement, Object... params)
            throws SQLException {
        PreparedStatement prepared = sql.prepareStatement(statement);
        for (int i = 0; i < params.length; i++) {
            prepared.setObject(i + 1, params[i]);
        }
        return prepared;
    }
}
