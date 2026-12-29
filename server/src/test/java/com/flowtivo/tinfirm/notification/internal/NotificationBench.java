package com.flowtivo.tinfirm.notification.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import java.net.URI;
import java.sql.SQLException;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

import org.springframework.beans.factory.annotation.Autowired;

import com.flowtivo.tinfirm.run.ActiveRun;
import com.flowtivo.tinfirm.runner.RunnerMessages;
import com.flowtivo.tinfirm.shared.security.SystemContext;
import com.flowtivo.tinfirm.support.ApiClient;
import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.FakeTelegram;
import com.flowtivo.tinfirm.support.IntegrationTest;
import com.flowtivo.tinfirm.support.TenantSql;
import com.flowtivo.tinfirm.support.TestConversations;
import com.flowtivo.tinfirm.support.TestRuns;
import com.flowtivo.tinfirm.support.TestTriggers;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The bench of the notifications' integration tests (TEST FIXTURE ONLY, ADR-0133): a company with its OWNER, ADMIN and
 * MEMBER, whose agent may notify; conversations as rows with a running turn that calls {@code notify} as the
 * conversation module does; the mail server and Telegram of the stubs. The deliveries and the readings of the bot run on
 * demand.
 */
abstract class NotificationBench extends IntegrationTest {

    static final Duration WAIT = Duration.ofSeconds(20);

    static final JsonMapper JSON = JsonMapper.builder().build();

    @Autowired
    NotifyTool tool;

    @Autowired
    Deliveries deliveries;

    @Autowired
    TelegramLinks links;

    @Autowired
    NotificationSweep sweep;

    record Bench(TestCompany company, ApiClient owner, ApiClient admin, ApiClient person, UUID personPrincipal,
            UUID agentId, String agentName) {

        UUID id() {
            return company.id();
        }

        String path(String suffix) {
            return company.path(suffix);
        }

        String agentPath() {
            return company.path("/agents/" + agentId);
        }
    }

    /** A conversation with a running turn. */
    record Talk(Bench bench, UUID id, String key, ActiveRun run) {
    }

    Bench bench() {
        TestCompany company = companyWithRoles();
        ApiClient person = loginAs(company.email("MEMBER"));
        String name = unique("Reporter");
        ApiResponse agent = person.post(company.path("/agents"), Map.of("name", name, "runtimes",
                List.of("CLAUDE_CODE"), "notificationsAllowed", true));
        assertThat(agent.status()).as("%s", agent).isEqualTo(201);
        assertThat(agent.json().get("notificationsAllowed").asBoolean()).isTrue();
        return new Bench(company, loginAs(company.email("OWNER")), loginAs(company.email("ADMIN")), person,
                memberPrincipal(company, company.userId("MEMBER")),
                UUID.fromString(agent.json().get("id").asString()), name);
    }

    Talk talk(Bench bench) {
        UUID id = UUID.randomUUID();
        String key = "conv-" + id.toString().substring(0, 8);
        TestConversations.bare(bench.id(), id, key, bench.agentId(), bench.personPrincipal(), "CLAUDE_CODE");
        UUID runId = UUID.randomUUID();
        TestRuns.ofConversation(bench.id(), runId, id, key, bench.agentId(), bench.personPrincipal(), 1, "RUNNING");
        return new Talk(bench, id, key, new ActiveRun(bench.id(), runId, 1, UUID.randomUUID(), id, bench.agentId(),
                bench.personPrincipal(), bench.personPrincipal(), 1));
    }

    /** A conversation of a new trigger of the bench's person, with this team or none. */
    Talk triggered(Bench bench, @org.jspecify.annotations.Nullable UUID teamGroupId) {
        UUID author = bench.personPrincipal();
        UUID triggerId = TestTriggers.schedule(bench.id(), bench.agentId(), author, author);
        if (teamGroupId != null) {
            update(bench.id(), "UPDATE trigger SET team_group_id = ? WHERE id = ?", teamGroupId, triggerId);
        }
        UUID id = UUID.randomUUID();
        String key = "sched-" + id.toString().substring(0, 8);
        TestTriggers.conversation(bench.id(), id, key, triggerId, bench.agentId(), author, author);
        UUID runId = UUID.randomUUID();
        TestRuns.ofTrigger(bench.id(), runId, id, key, bench.agentId(), triggerId, author, author, "RUNNING");
        return new Talk(bench, id, key, new ActiveRun(bench.id(), runId, 1, UUID.randomUUID(), id, bench.agentId(),
                author, author, 1));
    }

    RunnerMessages.RunRequestAck notify(Talk talk, Map<String, Object> arguments) {
        return notify(talk, UUID.randomUUID(), arguments);
    }

    /** The tool's call, outside any transaction, as the run module makes it. */
    RunnerMessages.RunRequestAck notify(Talk talk, UUID requestId, Map<String, Object> arguments) {
        JsonNode body = JSON.valueToTree(arguments);
        return SystemContext.callInCompany(talk.bench().id(), () -> tool.call(talk.run(), requestId, NotifyTool.NAME,
                body));
    }

    /** What the agent reads of an answer that is not refused. */
    static String said(RunnerMessages.RunRequestAck ack) {
        assertThat(ack.status()).as("%s", ack).isEqualTo(RunnerMessages.RequestStatus.DONE);
        return Objects.requireNonNull(((RunnerMessages.ToolResult) Objects.requireNonNull(ack.payload())).content()
            .getFirst()
            .text());
    }

    static void emailOn(Bench bench) {
        ApiResponse on = bench.admin().put(bench.path("/notifications/settings"), Map.of("emailEnabled", true));
        assertThat(on.status()).as("%s", on).isEqualTo(200);
    }

    static FakeTelegram.Bot botOn(Bench bench) {
        FakeTelegram.Bot bot = FakeTelegram.bot();
        ApiResponse on = bench.admin().put(bench.path("/notifications/settings/telegram"),
                Map.of("token", bot.token()));
        assertThat(on.status()).as("%s", on).isEqualTo(200);
        return bot;
    }

    static JsonNode mine(ApiClient who, Bench bench) {
        ApiResponse mine = who.get(bench.path("/me/notifications"));
        assertThat(mine.status()).as("%s", mine).isEqualTo(200);
        return mine.json();
    }

    /** The code of a new link to the bot. */
    static String linkCode(ApiClient who, Bench bench) {
        ApiResponse link = who.post(bench.path("/me/notifications/telegram"), null);
        assertThat(link.status()).as("%s", link).isEqualTo(200);
        return URI.create(link.json().get("url").asString()).getQuery().substring("start=".length());
    }

    /** The person connects their Telegram account, as Telegram and the worker do it; answers the account's id. */
    long connectTelegram(ApiClient who, Bench bench, FakeTelegram.Bot bot, String name) {
        long account = FakeTelegram.account();
        bot.receives(account, name, "/start " + linkCode(who, bench));
        links.tick();
        await().atMost(WAIT).until(() -> mine(who, bench).get("telegram").get("connected").asBoolean());
        // The bot's answer is on its way until the reading ends.
        await().atMost(WAIT).until(() -> !bot.sent().isEmpty() && reading(bench) == null);
        return account;
    }

    /** Until when a replica reads the bot's messages; null when none does. */
    static @org.jspecify.annotations.Nullable Object reading(Bench bench) {
        return rows(bench.id(), "SELECT telegram_lease_until FROM notification_settings").getFirst()
            .get("telegram_lease_until");
    }

    /** The company's deliveries by channel: state, tries and why the last one failed. */
    static List<String> states(Bench bench) {
        return rows(bench.id(), """
                SELECT channel || ' ' || state || ' ' || attempts || coalesce(' ' || last_error, '') AS line
                  FROM notification_delivery ORDER BY created_at, channel""").stream()
            .map(row -> String.valueOf(row.get("line")))
            .toList();
    }

    /** The waits are over. */
    static void dueNow(Bench bench) {
        update(bench.id(), "UPDATE notification_delivery SET next_attempt_at = now() WHERE state = 'PENDING'");
    }

    static List<JsonNode> notices(ApiClient who, Bench bench) {
        ApiResponse inbox = who.get(bench.path("/inbox"));
        assertThat(inbox.status()).as("%s", inbox).isEqualTo(200);
        return inbox.json()
            .get("items")
            .valueStream()
            .filter(item -> item.get("kind").asString().equals("NOTIFICATION"))
            .toList();
    }

    static List<Map<String, Object>> rows(UUID companyId, String sql, Object... params) {
        try (TenantSql tenant = TenantSql.in(companyId)) {
            return tenant.rows(sql, params);
        }
        catch (SQLException ex) {
            throw new IllegalStateException(ex);
        }
    }

    static int update(UUID companyId, String sql, Object... params) {
        try (TenantSql tenant = TenantSql.in(companyId)) {
            int rows = tenant.update(sql, params);
            tenant.commit();
            return rows;
        }
        catch (SQLException ex) {
            throw new IllegalStateException(ex);
        }
    }
}
