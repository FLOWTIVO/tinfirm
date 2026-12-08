package com.flowtivo.tinfirm.agent;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.support.TestDatabase;

/**
 * V092 over the data of V091 (ADR-0122): the usage of an agent is filled from the events its company's chain holds,
 * {@code tool.called} per tool and day and {@code run.finished} per pushed repository, as the schema owner, who reads
 * the chains under their row-level security; an event whose agent or repository is gone, or whose details are not what
 * they should be, is left out and stops nothing; and an agent from before the upgrade starts its review's interval at
 * the upgrade, never reviewed. A fresh database of its own, migrated to V091, seeded as the superuser with the foreign
 * keys' triggers off, then migrated on.
 */
class AccessReviewMigrationTest {

    @Test
    void theUsageIsFilledFromTheChainAndAnAgentFromBeforeStartsItsIntervalAtTheUpgrade() throws SQLException {
        String url = TestDatabase.createDatabase("v092");
        migrate(url, "91");
        UUID company = UUID.randomUUID();
        UUID other = UUID.randomUUID();
        UUID agent = UUID.randomUUID();
        UUID gone = UUID.randomUUID();
        UUID system = UUID.randomUUID();
        UUID shop = UUID.randomUUID();
        UUID removed = UUID.randomUUID();
        Instant yearAgo = Instant.now().minus(365, ChronoUnit.DAYS).truncatedTo(ChronoUnit.SECONDS);
        Instant yesterday = Instant.now().minus(1, ChronoUnit.DAYS).truncatedTo(ChronoUnit.SECONDS);
        try (Connection sql = TestDatabase.connectAsSuperuser(url)) {
            sql.setAutoCommit(false);
            update(sql, "SET LOCAL session_replication_role = replica");
            update(sql, """
                    INSERT INTO agent (id, company_id, name, handle, runtimes, created_at, updated_at)
                    VALUES (?, ?, 'Analyst', 'analyst', '{CLAUDE_CODE}', ?, ?)""", agent, company,
                    Timestamp.from(yearAgo), Timestamp.from(yearAgo));
            update(sql, """
                    INSERT INTO external_system (id, company_id, name, handle, kind, base_url, created_at, updated_at)
                    VALUES (?, ?, 'Git', 'git', 'GIT', NULL, now(), now())""", system, company);
            update(sql, """
                    INSERT INTO system_repository (id, company_id, system_id, url, name, default_branch, created_at)
                    VALUES (?, ?, ?, 'https://git.example.test/acme/shop', 'acme/shop', 'main', now())""", shop,
                    company, system);
            long seq = 0;
            // get: twice a year ago, once yesterday. search: once yesterday.
            event(sql, company, ++seq, yearAgo, agent, "tool.called", tool(system, "get"));
            event(sql, company, ++seq, yearAgo.plusSeconds(60), agent, "tool.called", tool(system, "get"));
            event(sql, company, ++seq, yesterday, agent, "tool.called", tool(system, "get"));
            event(sql, company, ++seq, yesterday, agent, "tool.called", tool(system, "search"));
            // Left out: an agent that is gone, details that name no system, another company's event of the same agent.
            event(sql, company, ++seq, yesterday, gone, "tool.called", tool(system, "get"));
            event(sql, company, ++seq, yesterday, agent, "tool.called", "{\"tool\": \"get\", \"systemId\": \"x\"}");
            event(sql, other, 1, yesterday, agent, "tool.called", tool(system, "get"));
            // A push to shop and to a repository removed since; a run that pushed nothing; details that hold no list.
            event(sql, company, ++seq, yesterday, null, "run.finished", "{\"agentId\": \"" + agent
                    + "\", \"pushedRepositoryIds\": [\"" + shop + "\", \"" + removed + "\"]}");
            event(sql, company, ++seq, yesterday, null, "run.finished", "{\"agentId\": \"" + agent
                    + "\", \"pushedRepositoryIds\": []}");
            event(sql, company, ++seq, yesterday, null, "run.finished", "{\"agentId\": \"" + agent
                    + "\", \"pushedRepositoryIds\": null}");
            event(sql, company, ++seq, yesterday, null, "run.finished", "{\"pushedRepositoryIds\": \"" + shop + "\"}");
            sql.commit();
        }

        Instant before = Instant.now().minusSeconds(5);
        migrate(url, "92");

        try (Connection sql = TestDatabase.connectAsSuperuser(url)) {
            assertThat(rows(sql, """
                    SELECT company_id, agent_id, kind, system_id, item, used_on, uses, last_used_at
                      FROM agent_access_usage ORDER BY kind, item, used_on"""))
                .containsExactly(
                        List.of(company, agent, "REPOSITORY", system, shop.toString(), day(yesterday), 1,
                                Timestamp.from(yesterday)),
                        List.of(company, agent, "TOOL", system, "get", day(yearAgo), 2,
                                Timestamp.from(yearAgo.plusSeconds(60))),
                        List.of(company, agent, "TOOL", system, "get", day(yesterday), 1, Timestamp.from(yesterday)),
                        List.of(company, agent, "TOOL", system, "search", day(yesterday), 1,
                                Timestamp.from(yesterday)));
            // Created a year ago, due an interval after the upgrade, never reviewed.
            List<Object> review = rows(sql, """
                    SELECT access_review_from, access_reviewed_at, access_reviewed_by FROM agent""").getFirst();
            assertThat(((Timestamp) review.get(0)).toInstant()).isAfter(before);
            assertThat(review.get(1)).isNull();
            assertThat(review.get(2)).isNull();
            // Row-level security is forced again on every table the migration read or wrote.
            assertThat(rows(sql, """
                    SELECT relname FROM pg_class
                     WHERE relname IN ('agent', 'system_repository', 'audit_event', 'agent_access_usage',
                                       'access_review_settings')
                       AND NOT (relrowsecurity AND relforcerowsecurity)""")).isEmpty();
        }
    }

    private static String tool(UUID system, String tool) {
        return "{\"systemId\": \"" + system + "\", \"tool\": \"" + tool + "\", \"ok\": true}";
    }

    /** An event of a chain; its hashes are not read by the migration. */
    private static void event(Connection sql, UUID company, long seq, Instant at, UUID agent, String action,
            String details) throws SQLException {
        update(sql, """
                INSERT INTO audit_event (id, company_id, seq, occurred_at, actor_type, actor_id, action, details,
                                         prev_hash, hash)
                VALUES (?, ?, ?, ?, ?, ?, ?, CAST(? AS jsonb), ?, ?)""", UUID.randomUUID(), company, seq,
                Timestamp.from(at), agent != null ? "AGENT" : "SYSTEM", agent, action, details, "0".repeat(64),
                "1".repeat(64));
    }

    private static java.sql.Date day(Instant instant) {
        return java.sql.Date.valueOf(LocalDate.ofInstant(instant, java.time.ZoneOffset.UTC));
    }

    private static void migrate(String url, String target) {
        Flyway.configure()
            .dataSource(url, TestDatabase.OWNER, TestDatabase.OWNER_PASSWORD)
            .locations("classpath:db/migration")
            .placeholders(Map.of("app_role", TestDatabase.APP))
            .target(target)
            .load()
            .migrate();
    }

    private static void update(Connection sql, String statement, Object... params) throws SQLException {
        try (PreparedStatement prepared = sql.prepareStatement(statement)) {
            for (int i = 0; i < params.length; i++) {
                prepared.setObject(i + 1, params[i]);
            }
            prepared.execute();
        }
    }

    private static List<List<Object>> rows(Connection sql, String query) throws SQLException {
        List<List<Object>> rows = new ArrayList<>();
        try (PreparedStatement prepared = sql.prepareStatement(query); ResultSet result = prepared.executeQuery()) {
            int columns = result.getMetaData().getColumnCount();
            while (result.next()) {
                List<Object> values = new ArrayList<>();
                for (int column = 1; column <= columns; column++) {
                    values.add(result.getObject(column));
                }
                rows.add(values);
            }
        }
        return rows;
    }
}
