package com.flowtivo.tinfirm.trigger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.flywaydb.core.Flyway;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.support.TestDatabase;

/**
 * V117 over the data of V116: what a purge or an erasure before the upgrade left of a conversation in the trigger
 * module's tables goes, as the schema owner, who reads and writes them under their row-level security; what a
 * conversation still says keeps its copies. A fresh database of its own, migrated to V116, seeded as the superuser with
 * the foreign keys' triggers off, then migrated on.
 */
class CopiesMigrationTest {

    private final UUID company = UUID.randomUUID();

    private final UUID trigger = UUID.randomUUID();

    @Test
    void theCopiesOfWordsThatWentGoAndTheOthersStay() throws SQLException {
        String url = TestDatabase.createDatabase("v117");
        migrate(url, "116");
        UUID webhook;
        UUID chat;
        UUID open;
        UUID kept;
        UUID said = UUID.randomUUID();
        UUID erased = UUID.randomUUID();
        try (Connection sql = TestDatabase.connectAsSuperuser(url)) {
            sql.setAutoCommit(false);
            update(sql, "SET LOCAL session_replication_role = replica");
            // Purged in full; a chat's ended thread whose words alone went; an open issue; an ended one, all kept.
            webhook = conversation(sql, "WEBHOOK", "\"deliveryId\": \"d-1\", \"subjectKey\": \"A-1\","
                    + " \"subjectTitle\": \"Words\"", true, true);
            chat = conversation(sql, "CHAT_THREAD",
                    "\"kind\": \"CHANNEL\", \"channelId\": \"C1\", \"threadId\": \"1\", \"askerName\": \"Ann\"", true,
                    false);
            open = conversation(sql, "TRACKER_ISSUE", "\"subjectId\": \"1\", \"key\": \"SHOP-1\"", false, false);
            kept = conversation(sql, "TRACKER_ISSUE", "\"subjectId\": \"2\", \"key\": \"SHOP-2\"", true, false);
            message(sql, webhook, UUID.randomUUID(), true);
            message(sql, chat, UUID.randomUUID(), true);
            message(sql, open, erased, true);
            message(sql, open, said, false);
            message(sql, kept, UUID.randomUUID(), false);
            for (UUID conversation : List.of(webhook, chat, open, kept)) {
                firing(sql, conversation);
            }
            firing(sql, null);
            written(sql, webhook, 1, "COMMENT", "Words", null, null);
            written(sql, webhook, 2, "ATTACHMENT", null, "Words.md", null);
            written(sql, webhook, 3, "LABEL_ADD", null, "done", null);
            written(sql, chat, 1, "CHAT_POST", "Words", null, null);
            held(sql, written(sql, chat, 2, "CHAT_POST", "Words", null, null));
            held(sql, written(sql, kept, 2, "COMMENT", "Words", null, null));
            written(sql, open, 1, "COMMENT", "Words", null, erased);
            written(sql, open, 2, "COMMENT", "Words", null, said);
            written(sql, kept, 1, "COMMENT", "Words", null, null);
            sql.commit();
        }

        migrate(url, "117");

        try (Connection sql = TestDatabase.connectAsSuperuser(url)) {
            assertThat(rows(sql, """
                    SELECT conversation_id, seq, status, body, value, body_purged_at IS NOT NULL FROM outbox"""))
                .containsExactlyInAnyOrder(
                        Arrays.asList(webhook, 1, "DELIVERED", null, null, true),
                        Arrays.asList(webhook, 2, "DELIVERED", null, null, true),
                        Arrays.asList(webhook, 3, "DELIVERED", null, "done", false),
                        Arrays.asList(chat, 1, "DELIVERED", null, null, true),
                        Arrays.asList(chat, 2, "DROPPED", null, null, true),
                        Arrays.asList(open, 1, "DELIVERED", null, null, true),
                        Arrays.asList(open, 2, "DELIVERED", "Words", null, false),
                        Arrays.asList(kept, 1, "DELIVERED", "Words", null, false),
                        Arrays.asList(kept, 2, "HELD", "Words", null, false));
            // A row keeps what it wrote and where: only its removal, with its time, may change that.
            for (String change : List.of("body = 'Other'", "body = NULL", "value = 'other'", "url = 'https://a.test/'")) {
                assertThatThrownBy(() -> update(sql, "UPDATE outbox SET " + change + " WHERE conversation_id = ?", kept))
                    .as(change)
                    .hasMessageContaining("is fixed");
            }
            assertThat(rows(sql, """
                    SELECT conversation_id, request, subject_summary, actor ->> 'name', subject_key
                      FROM trigger_firing"""))
                .containsExactlyInAnyOrder(
                        Arrays.asList(webhook, null, null, null, "SHOP-1"),
                        Arrays.asList(chat, null, null, null, "SHOP-1"),
                        Arrays.asList(null, null, null, null, "SHOP-1"),
                        Arrays.asList(open, "Words", "Words", "Ann", "SHOP-1"),
                        Arrays.asList(kept, "Words", "Words", "Ann", "SHOP-1"));
            assertThat(rows(sql, "SELECT place_ref ->> 'subjectTitle', place_ref ->> 'subjectKey' FROM conversation"
                    + " WHERE place = 'WEBHOOK'")).containsExactly(Arrays.asList(null, "A-1"));
            // Row-level security is forced again on every table the migration read or wrote.
            assertThat(rows(sql, """
                    SELECT relname FROM pg_class
                     WHERE relname IN ('conversation', 'message', 'decision', 'outbox', 'trigger_firing')
                       AND NOT (relrowsecurity AND relforcerowsecurity)""")).isEmpty();
        }
    }

    private UUID conversation(Connection sql, String place, String placeRef, boolean ended, boolean purged)
            throws SQLException {
        UUID id = UUID.randomUUID();
        update(sql, """
                INSERT INTO conversation (id, company_id, agent_id, key, title, place, place_ref, origin, trigger_id,
                                          author_principal_id, subject_key, runtime, payer_principal_id, model_access,
                                          state, ended_reason, ended_at, content_purged_at, title_purged_at,
                                          created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, CAST(? AS jsonb), 'TRIGGER', ?, ?, 'SHOP-1', 'CLAUDE_CODE', ?, 'BUDGET', ?, ?,
                        CASE WHEN ? THEN now() END, CASE WHEN ? THEN now() END, CASE WHEN ? THEN now() END, now(),
                        now())""", id, company, UUID.randomUUID(), "k-" + id, purged ? null : "Words", place,
                "{\"systemId\": \"" + UUID.randomUUID() + "\", " + placeRef + "}", trigger, UUID.randomUUID(), UUID.randomUUID(), ended ? "ENDED" : "OPEN", ended ? "USER" : null, ended,
                purged, purged);
        return id;
    }

    private void message(Connection sql, UUID conversation, UUID id, boolean purged) throws SQLException {
        update(sql, """
                INSERT INTO message (id, company_id, conversation_id, kind, body, purged_at, created_at)
                VALUES (?, ?, ?, 'AGENT', ?, CASE WHEN ? THEN now() END, now())""", id, company, conversation,
                purged ? null : "Words", purged);
    }

    private void firing(Connection sql, @Nullable UUID conversation) throws SQLException {
        update(sql, """
                INSERT INTO trigger_firing (id, company_id, trigger_id, subject_id, subject_key, event, actor, outcome,
                                            request, subject_summary, conversation_id, created_at)
                VALUES (?, ?, ?, '1', 'SHOP-1', 'COMMENTED', '{"id": "u-1", "name": "Ann"}'::jsonb, ?, 'Words',
                        'Words', ?, now())""", UUID.randomUUID(), company, trigger,
                conversation == null ? "SKIPPED_OPEN" : "CONTINUED", conversation);
    }

    private static void held(Connection sql, UUID id) throws SQLException {
        update(sql, "UPDATE outbox SET status = 'HELD', delivered_at = NULL WHERE id = ?", id);
    }

    private UUID written(Connection sql, UUID conversation, int seq, String kind, @Nullable String body,
            @Nullable String value, @Nullable UUID message) throws SQLException {
        UUID id = UUID.randomUUID();
        boolean chat = kind.startsWith("CHAT_");
        update(sql, """
                INSERT INTO outbox (id, company_id, conversation_id, system_id, writer, binding_id, subject_key, seq,
                                    kind, cause, cause_key, message_id, body, value, status, delivered_at, created_at,
                                    updated_at)
                VALUES (?, ?, ?, ?, ?, ?, 'SHOP-1', ?, ?, 'RESULT', ?, ?, ?, ?, 'DELIVERED', now(), now(), now())""",
                id, company, conversation, UUID.randomUUID(), chat ? "BOT" : "BINDING",
                chat ? null : UUID.randomUUID(), seq, kind, "RESULT:" + seq, message, body, value);
        return id;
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

    private static void update(Connection sql, String statement, @Nullable Object... params) throws SQLException {
        try (PreparedStatement prepared = sql.prepareStatement(statement)) {
            for (int i = 0; i < params.length; i++) {
                prepared.setObject(i + 1, params[i]);
            }
            prepared.execute();
        }
    }

    private static List<List<@Nullable Object>> rows(Connection sql, String query) throws SQLException {
        List<List<@Nullable Object>> rows = new ArrayList<>();
        try (PreparedStatement prepared = sql.prepareStatement(query); ResultSet result = prepared.executeQuery()) {
            int columns = result.getMetaData().getColumnCount();
            while (result.next()) {
                List<@Nullable Object> values = new ArrayList<>();
                for (int column = 1; column <= columns; column++) {
                    values.add(result.getObject(column));
                }
                rows.add(values);
            }
        }
        return rows;
    }
}
