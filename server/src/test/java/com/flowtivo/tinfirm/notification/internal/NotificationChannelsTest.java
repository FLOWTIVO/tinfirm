package com.flowtivo.tinfirm.notification.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import java.util.Map;

import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.support.ApiClient;
import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.FakeMailServer;
import com.flowtivo.tinfirm.support.FakeTelegram;

import tools.jackson.databind.JsonNode;

/**
 * The channels of a company and of its members (ADR-0133): email and the bot are the admins', the bot's token checked
 * with Telegram, kept in the vault and never answered; a member's own email and Telegram account are theirs, a Viewer's
 * too; a link works once and for its own member, from a private chat only.
 */
class NotificationChannelsTest extends NotificationBench {

    @Test
    void adminsChooseTheChannelsAndNoAnswerHoldsTheToken() {
        Bench bench = bench();
        JsonNode before = bench.admin().get(bench.path("/notifications/settings")).json();
        assertThat(before.get("email").get("configured").asBoolean()).isTrue();
        assertThat(before.get("email").get("enabled").asBoolean()).isFalse();
        assertThat(before.get("email").get("from").asString()).isEqualTo("agents@tinfirm.test");
        assertThat(before.get("telegram").get("connected").asBoolean()).isFalse();
        assertThat(before.get("agents").asInt()).isEqualTo(1);
        // A member reads and changes nothing of it.
        assertThat(bench.person().get(bench.path("/notifications/settings")).status()).isEqualTo(403);
        assertThat(bench.person().put(bench.path("/notifications/settings"), Map.of("emailEnabled", true)).status())
            .isEqualTo(403);
        assertThat(bench.person().put(bench.path("/notifications/settings/telegram"),
                Map.of("token", FakeTelegram.bot().token())).status()).isEqualTo(403);

        emailOn(bench);
        FakeTelegram.Bot bot = botOn(bench);
        ApiResponse after = bench.admin().get(bench.path("/notifications/settings"));
        assertThat(after.json().get("email").get("members").asInt()).isEqualTo(3);
        assertThat(after.json().get("telegram").get("botUsername").asString()).isEqualTo(bot.username());
        assertThat(after.body()).doesNotContain(bot.token());
        // An internal secret: not on the vault's page.
        assertThat(bench.owner().get(bench.path("/secrets")).body()).doesNotContain("TELEGRAM");
        assertThat(auditEvents(bench.owner(), bench.company(), "notification_settings.changed")).hasSize(2)
            .allSatisfy(event -> assertThat(event.toString()).doesNotContain(bot.token()));
        assertThat(auditEvents(bench.owner(), bench.company(), "notification_settings.changed").getFirst()
            .get("details").get("telegramBot").asString()).isEqualTo(bot.username());

        // What is no token, one Telegram does not know, and a bot another program reads.
        ApiResponse shape = bench.admin().put(bench.path("/notifications/settings/telegram"),
                Map.of("token", "not-a-token-at-all"));
        assertThat(shape.status()).as("%s", shape).isEqualTo(400);
        FakeTelegram.Bot revoked = FakeTelegram.bot();
        revoked.fails("getMe", 401, "Unauthorized");
        ApiResponse unknown = bench.admin().put(bench.path("/notifications/settings/telegram"),
                Map.of("token", revoked.token()));
        assertThat(unknown.problemCode()).as("%s", unknown).isEqualTo("TELEGRAM_TOKEN_REFUSED");
        assertThat(unknown.body()).doesNotContain(revoked.token());
        assertThat(bench.admin().put(bench.path("/notifications/settings/telegram"),
                Map.of("token", FakeTelegram.bot().withWebhook().token())).problemCode())
            .isEqualTo("TELEGRAM_BOT_BUSY");
        FakeTelegram.Bot down = FakeTelegram.bot();
        down.fails("getMe", 502, "Bad Gateway");
        assertThat(bench.admin().put(bench.path("/notifications/settings/telegram"), Map.of("token", down.token()))
            .status()).isEqualTo(502);
        assertThat(bench.admin().get(bench.path("/notifications/settings")).json().get("telegram").get("botUsername")
            .asString()).isEqualTo(bot.username());
    }

    @Test
    void aMemberConnectsTheirAccountWithALinkThatWorksOnce() {
        Bench bench = bench();
        assertThat(mine(bench.person(), bench).get("telegram").get("offered").asBoolean()).isFalse();
        assertThat(bench.person().post(bench.path("/me/notifications/telegram"), null).problemCode())
            .isEqualTo("NOTIFICATION_CHANNEL_OFF");
        FakeTelegram.Bot bot = botOn(bench);
        String code = linkCode(bench.person(), bench);
        assertThat(mine(bench.person(), bench).get("telegram").path("linkExpiresAt").isString()).isTrue();
        // Kept as a hash only.
        assertThat(rows(bench.id(), "SELECT code_hash FROM notification_link").getFirst().get("code_hash"))
            .isNotEqualTo(code);

        // In a group, and with another code: nothing connects.
        bot.receivesInGroup(FakeTelegram.account(), "Eve", "/start " + code);
        links.tick();
        await().atMost(WAIT).until(() -> reading(bench) != null);
        long eve = FakeTelegram.account();
        bot.receives(eve, "Eve", "/start " + "x".repeat(43));
        await().atMost(WAIT).until(() -> bot.sent().stream().anyMatch(sent -> sent.get("chat_id").asLong() == eve));
        assertThat(bot.sent()).singleElement()
            .satisfies(sent -> assertThat(sent.get("text").asString()).startsWith("This link has ended"));
        assertThat(mine(bench.person(), bench).get("telegram").get("connected").asBoolean()).isFalse();

        // From the person's own chat: connected, and the bot says to whom it belongs.
        long alice = FakeTelegram.account();
        bot.receives(alice, "Alice", "/start " + code);
        await().atMost(WAIT).until(() -> mine(bench.person(), bench).get("telegram").get("connected").asBoolean());
        await().atMost(WAIT).until(() -> bot.sent().size() == 2);
        assertThat(bot.sent().getLast().get("chat_id").asLong()).isEqualTo(alice);
        assertThat(bot.sent().getLast().get("text").asString()).startsWith("Connected. The AI agents of ")
            .contains("/c/" + bench.id() + "/notifications");
        assertThat(mine(bench.person(), bench).get("telegram").get("account").asString()).isEqualTo("@alice");
        assertThat(mine(bench.person(), bench).get("telegram").path("linkExpiresAt").isString()).isFalse();
        // Nobody waits any more: the bot is read no longer.
        await().atMost(WAIT).until(() -> reading(bench) == null);
        assertThat(auditEvents(bench.owner(), bench.company(), "notification_channel.connected")).singleElement()
            .satisfies(event -> {
                assertThat(event.get("details").get("principalId").asString())
                    .isEqualTo(bench.personPrincipal().toString());
                assertThat(event.toString()).doesNotContain("alice", Long.toString(alice));
            });

        // The same link again, for another account.
        linkCode(bench.admin(), bench);
        long mallory = FakeTelegram.account();
        bot.receives(mallory, "Mallory", "/start " + code);
        links.tick();
        await().atMost(WAIT).until(() -> bot.sent().stream()
            .anyMatch(sent -> sent.get("chat_id").asLong() == mallory));
        assertThat(bot.sent().getLast().get("text").asString()).startsWith("This link has ended");
        assertThat(mine(bench.person(), bench).get("telegram").get("account").asString()).isEqualTo("@alice");

        // Disconnected by the person.
        assertThat(bench.person().delete(bench.path("/me/notifications/telegram")).status()).isEqualTo(204);
        assertThat(mine(bench.person(), bench).get("telegram").get("connected").asBoolean()).isFalse();
        assertThat(auditEvents(bench.owner(), bench.company(), "notification_channel.disconnected")).hasSize(1);
    }

    @Test
    void anotherProgramOnTheBotIsShownToWhoeverWaits() {
        Bench bench = bench();
        FakeTelegram.Bot bot = botOn(bench);
        bot.fails("getUpdates", 409, "Conflict: terminated by other getUpdates request");
        linkCode(bench.person(), bench);
        links.tick();
        await().atMost(WAIT).until(() -> mine(bench.person(), bench).get("telegram").path("linkProblem").isString());
        assertThat(mine(bench.person(), bench).get("telegram").get("linkProblem").asString()).contains("409");
    }

    @Test
    void aNewTokenOfTheSameBotKeepsTheMembersAndAnotherBotDoesNot() {
        Bench bench = bench();
        FakeTelegram.Bot bot = botOn(bench);
        connectTelegram(bench.person(), bench, bot, "Alice");
        String another = bot.anotherToken();
        ApiResponse again = bench.admin().put(bench.path("/notifications/settings/telegram"), Map.of("token", another));
        assertThat(again.json().get("telegram").get("members").asInt()).isEqualTo(1);
        said(notify(talk(bench), Map.of("message", "With the new token.")));
        deliveries.sendDue();
        assertThat(bot.sentWith(another)).hasSize(1);
        // The old token left the vault.
        assertThat(rows(bench.id(), "SELECT id FROM secret WHERE name LIKE 'TELEGRAM%'")).hasSize(1);

        FakeTelegram.Bot other = botOn(bench);
        assertThat(mine(bench.person(), bench).get("telegram").get("connected").asBoolean()).isFalse();
        connectTelegram(bench.person(), bench, other, "Alice");
        assertThat(bench.admin().delete(bench.path("/notifications/settings/telegram")).status()).isEqualTo(204);
        assertThat(mine(bench.person(), bench).get("telegram").get("offered").asBoolean()).isFalse();
        assertThat(rows(bench.id(), "SELECT id FROM notification_channel")).isEmpty();
        assertThat(rows(bench.id(), "SELECT id FROM secret WHERE name LIKE 'TELEGRAM%'")).isEmpty();
        assertThat(bench.admin().delete(bench.path("/notifications/settings/telegram")).status()).isEqualTo(204);
    }

    @Test
    void aViewerManagesTheirOwnChannels() {
        Bench bench = bench();
        emailOn(bench);
        String email = uniqueEmail("viewer");
        createUser(admin(), email, false);
        addMember(bench.owner(), bench.id(), email, "VIEWER");
        ApiClient viewer = loginAs(email);
        assertThat(mine(viewer, bench).get("email").get("address").asString()).isEqualTo(email);
        assertThat(viewer.put(bench.path("/me/notifications/email"), Map.of("enabled", false)).json().get("email")
            .get("enabled").asBoolean()).isFalse();
        assertThat(viewer.put(bench.path("/notifications/settings"), Map.of("emailEnabled", false)).status())
            .isEqualTo(403);
    }

    @Test
    void aTestTellsAtOnceWhetherItArrived() throws Exception {
        Bench bench = bench();
        String address = bench.company().email("MEMBER");
        String path = bench.path("/me/notifications/test");
        assertThat(bench.person().post(path, Map.of("channel", "EMAIL")).problemCode())
            .isEqualTo("NOTIFICATION_CHANNEL_OFF");
        emailOn(bench);
        assertThat(bench.person().post(path, Map.of("channel", "EMAIL")).json().get("delivered").asBoolean()).isTrue();
        assertThat(FakeMailServer.to(address)).singleElement()
            .satisfies(email -> assertThat(email.getSubject()).isEqualTo("Tinfirm: this is a test"));
        FakeMailServer.refuse(address, "550 5.7.1 Not from you, " + address);
        JsonNode refused = bench.person().post(path, Map.of("channel", "EMAIL")).json();
        assertThat(refused.get("delivered").asBoolean()).isFalse();
        assertThat(refused.get("problem").asString()).isEqualTo("The mail server refused the email (550)");
        FakeMailServer.refuse(address, null);
        // Five a minute.
        for (int i = 0; i < 2; i++) {
            assertThat(bench.person().post(path, Map.of("channel", "EMAIL")).status()).isEqualTo(200);
        }
        ApiResponse tooMany = bench.person().post(path, Map.of("channel", "EMAIL"));
        assertThat(tooMany.status()).as("%s", tooMany).isEqualTo(429);

        // The inbox gets no test, and nothing is recorded.
        assertThat(notices(bench.person(), bench)).isEmpty();
        assertThat(rows(bench.id(), "SELECT id FROM notification")).isEmpty();
    }
}
