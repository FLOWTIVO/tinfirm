package com.flowtivo.tinfirm.notification.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.FakeMailServer;
import com.flowtivo.tinfirm.support.FakeTelegram;
import com.flowtivo.tinfirm.support.TestConversations;

import jakarta.mail.internet.InternetAddress;
import jakarta.mail.internet.MimeMessage;
import tools.jackson.databind.JsonNode;

/**
 * Notifications on their way out of Tinfirm (ADR-0133), to the mail server and Telegram of the stubs: once each, with
 * who wrote them and where to answer; tried again while the other side does not take them, and given up after a day;
 * without their content above Standard; nothing in shadow mode, past fifty a day, on a channel switched off meanwhile,
 * and while the company's runs are stopped.
 */
class DeliveriesTest extends NotificationBench {

    private static MimeMessage only(List<MimeMessage> messages) {
        assertThat(messages).hasSize(1);
        return messages.getFirst();
    }

    @Test
    void anEmailSaysWhoWroteItAndWhereToAnswer() throws Exception {
        Bench bench = bench();
        emailOn(bench);
        String address = bench.company().email("MEMBER");
        Talk talk = talk(bench);
        assertThat(said(notify(talk, Map.of("title", "Příprava vydání", "message", "Hotovo.\n.\nVše prošlo."))))
            .endsWith("was notified in Tinfirm's inbox, and by email.");
        assertThat(FakeMailServer.to(address)).isEmpty();
        deliveries.sendDue();

        MimeMessage email = only(FakeMailServer.to(address));
        assertThat(email.getSubject()).isEqualTo(bench.agentName() + ": Příprava vydání");
        assertThat(email.getFrom()).containsExactly(new InternetAddress("agents@tinfirm.test"));
        assertThat(email.getHeader("Auto-Submitted")).containsExactly("auto-generated");
        assertThat(email.getMessageID()).endsWith("@tinfirm.test>");
        assertThat(email.isMimeType("text/plain")).isTrue();
        String text = String.valueOf(email.getContent());
        assertThat(text).startsWith("Hotovo.\r\n.\r\nVše prošlo.")
            .contains("/c/" + bench.id() + "/conversations/" + talk.id())
            .contains(bench.agentName() + ", an AI agent of ")
            .contains("Switch these emails off: ")
            .contains("/c/" + bench.id() + "/notifications");
        assertThat(states(bench)).containsExactly("EMAIL SENT 1");
        deliveries.sendDue();
        assertThat(FakeMailServer.to(address)).hasSize(1);

        // The person switches email off: the next one stays in the inbox.
        assertThat(bench.person().put(bench.path("/me/notifications/email"), Map.of("enabled", false)).json()
            .get("email").get("enabled").asBoolean()).isFalse();
        assertThat(said(notify(talk, Map.of("message", "Quiet.")))).endsWith("was notified in Tinfirm's inbox.");
        deliveries.sendDue();
        assertThat(FakeMailServer.to(address)).hasSize(1);
        assertThat(notices(bench.person(), bench)).hasSize(2);
    }

    @Test
    void aServerThatDoesNotTakeAnEmailNowGetsItAgainAndOneThatRefusesItDoesNot() {
        Bench bench = bench();
        emailOn(bench);
        String address = bench.company().email("MEMBER");
        FakeMailServer.refuse(address, "451 4.3.0 Try later, " + address);
        said(notify(talk(bench), Map.of("message", "Later.")));
        deliveries.sendDue();
        assertThat(states(bench)).containsExactly("EMAIL PENDING 1 The mail server did not take the email (451)");
        assertThat((Boolean) rows(bench.id(), """
                SELECT next_attempt_at BETWEEN now() + interval '20 seconds' AND now() + interval '40 seconds' AS soon
                  FROM notification_delivery""").getFirst().get("soon")).isTrue();
        // Not before its time; then again, and it arrives.
        deliveries.sendDue();
        assertThat(states(bench)).allMatch(state -> state.startsWith("EMAIL PENDING 1"));
        JsonNode settings = bench.admin().get(bench.path("/notifications/settings")).json();
        assertThat(settings.get("email").get("lastFailure").get("reason").asString())
            .isEqualTo("The mail server did not take the email (451)");
        FakeMailServer.refuse(address, null);
        dueNow(bench);
        deliveries.sendDue();
        assertThat(states(bench)).containsExactly("EMAIL SENT 2");
        assertThat(FakeMailServer.to(address)).hasSize(1);
        assertThat(bench.admin().get(bench.path("/notifications/settings")).json().get("email").path("lastFailure")
            .isObject()).isFalse();

        // Refused for good: once.
        FakeMailServer.refuse(address, "550 5.1.1 No such user");
        said(notify(talk(bench), Map.of("message", "Nobody.")));
        deliveries.sendDue();
        assertThat(states(bench)).last().isEqualTo("EMAIL FAILED 1 The mail server refused the email (550)");

        // A day later the news is old: given up, unsent.
        FakeMailServer.refuse(address, null);
        said(notify(talk(bench), Map.of("message", "Old.")));
        update(bench.id(), """
                UPDATE notification_delivery SET created_at = now() - interval '25 hours' WHERE state = 'PENDING'""");
        deliveries.sendDue();
        assertThat(states(bench).stream().filter(state -> state.contains("within 24 hours"))).hasSize(1);
        assertThat(FakeMailServer.to(address)).hasSize(1);
    }

    @Test
    void telegramGetsItInThePersonsOwnChatWithTheCompanysBot() {
        Bench bench = bench();
        FakeTelegram.Bot bot = botOn(bench);
        long account = connectTelegram(bench.person(), bench, bot, "Alice");
        Talk talk = talk(bench);
        assertThat(said(notify(talk, Map.of("message", "Done: <b>all</b> 12 checks passed."))))
            .endsWith("was notified in Tinfirm's inbox, and by Telegram.");
        deliveries.sendDue();
        JsonNode sent = bot.sent().getLast();
        assertThat(sent.get("chat_id").asLong()).isEqualTo(account);
        assertThat(sent.has("parse_mode")).isFalse();
        assertThat(sent.get("text").asString()).startsWith("A message from " + bench.agentName() + "\n\n"
                + "Done: <b>all</b> 12 checks passed.\n\n" + bench.agentName() + ", an AI agent of ")
            .contains("Answer in Tinfirm: ")
            .contains("/conversations/" + talk.id());
        assertThat(states(bench)).containsExactly("TELEGRAM SENT 1");

        // Too many messages: as late as Telegram asks.
        bot.limited(300);
        said(notify(talk, Map.of("message", "Wait.")));
        deliveries.sendDue();
        assertThat(states(bench)).last().satisfies(state -> assertThat(state).startsWith("TELEGRAM PENDING 1")
            .contains("429"));
        assertThat((Boolean) rows(bench.id(), """
                SELECT next_attempt_at > now() + interval '4 minutes' AS late FROM notification_delivery
                 WHERE state = 'PENDING'""").getFirst().get("late")).isTrue();

        // The person blocked the bot: given up, and the channel says so until they connect it again.
        bot.fails("sendMessage", 403, "Forbidden: bot was blocked by the user");
        dueNow(bench);
        deliveries.sendDue();
        assertThat(states(bench)).last().satisfies(state -> assertThat(state).startsWith("TELEGRAM FAILED 2"));
        assertThat(mine(bench.person(), bench).get("telegram").get("problem").asString()).contains("blocked");
        assertThat(said(notify(talk, Map.of("message", "Anyone?")))).endsWith("was notified in Tinfirm's inbox.");
    }

    @Test
    void aboveStandardOnlyThatAMessageWaitsLeavesTinfirm() throws Exception {
        Bench bench = bench();
        emailOn(bench);
        FakeTelegram.Bot bot = botOn(bench);
        connectTelegram(bench.person(), bench, bot, "Alice");
        Talk talk = talk(bench);
        said(notify(talk, Map.of("title", "Payroll", "message", "Jane earns more.")));
        // The level rose between the call and its delivery: the later one decides.
        TestConversations.securityLevel(bench.id(), talk.id(), "CONFIDENTIAL");
        deliveries.sendDue();
        MimeMessage email = only(FakeMailServer.to(bench.company().email("MEMBER")));
        assertThat(email.getSubject()).isEqualTo(bench.agentName() + " has a message for you");
        String text = String.valueOf(email.getContent());
        assertThat(text).contains("The conversation is Confidential, so its content stays in Tinfirm.")
            .contains("/conversations/" + talk.id())
            .doesNotContain("Payroll", "Jane", talk.key());
        assertThat(bot.sent().getLast().get("text").asString()).contains("Confidential")
            .doesNotContain("Payroll", "Jane", talk.key());
        assertThat(said(notify(talk, Map.of("message", "And again.")))).contains("a link without your text");
        // In Tinfirm they read it, as they read the conversation.
        assertThat(notices(bench.person(), bench)).extracting(item -> item.get("notification").get("message")
            .asString()).containsExactlyInAnyOrder("Jane earns more.", "And again.");
    }

    @Test
    void shadowModeAndADaysFiftiethStayInTheInbox() {
        Bench bench = bench();
        emailOn(bench);
        Talk shadow = triggered(bench, null);
        update(bench.id(), "UPDATE trigger SET shadow = true WHERE id = (SELECT trigger_id FROM conversation "
                + "WHERE id = ?)", shadow.id());
        assertThat(said(notify(shadow, Map.of("message", "I would have answered.")))).contains("shadow mode");
        assertThat(states(bench)).isEmpty();
        assertThat(notices(bench.person(), bench)).hasSize(1);

        Talk talk = talk(bench);
        said(notify(talk, Map.of("message", "First.")));
        assertThat(states(bench)).hasSize(1);
        update(bench.id(), """
                INSERT INTO notification (id, company_id, conversation_id, principal_id, run_id, request_id, message,
                                          created_at)
                SELECT gen_random_uuid(), n.company_id, n.conversation_id, n.principal_id, n.run_id,
                       gen_random_uuid(), 'Filler', now() - interval '2 hours'
                  FROM notification n, generate_series(1, 48) WHERE n.message = 'First.'""");
        assertThat(said(notify(talk, Map.of("message", "Fifty-first.")))).endsWith("was notified in Tinfirm's inbox.");
        assertThat(states(bench)).hasSize(1);
    }

    @Test
    void aChannelSwitchedOffMeanwhileAndAStoppedCompanySendNothing() {
        Bench bench = bench();
        emailOn(bench);
        String address = bench.company().email("MEMBER");
        said(notify(talk(bench), Map.of("message", "One.")));
        bench.person().put(bench.path("/me/notifications/email"), Map.of("enabled", false));
        deliveries.sendDue();
        assertThat(states(bench)).containsExactly("EMAIL SKIPPED 1");

        bench.person().put(bench.path("/me/notifications/email"), Map.of("enabled", true));
        said(notify(talk(bench), Map.of("message", "Two.")));
        update(bench.id(), "UPDATE company SET runs_stopped_at = now() WHERE id = ?", bench.id());
        deliveries.sendDue();
        assertThat(states(bench)).last().isEqualTo("EMAIL PENDING 0");
        assertThat(FakeMailServer.to(address)).isEmpty();
        update(bench.id(), "UPDATE company SET runs_stopped_at = NULL WHERE id = ?", bench.id());
        deliveries.sendDue();
        assertThat(states(bench)).last().isEqualTo("EMAIL SENT 1");
        assertThat(FakeMailServer.to(address)).hasSize(1);
    }

    @Test
    void notificationsGoAfterThirtyDaysWithTheirConversationsContentAndWithTheirPerson() {
        Bench bench = bench();
        emailOn(bench);
        Talk old = talk(bench);
        Talk purged = talk(bench);
        Talk kept = talk(bench);
        said(notify(old, Map.of("message", "Old.")));
        said(notify(purged, Map.of("message", "Purged.")));
        said(notify(kept, Map.of("message", "Kept.")));
        update(bench.id(), "DELETE FROM notification_delivery");
        try (com.flowtivo.tinfirm.support.TenantSql sql = com.flowtivo.tinfirm.support.TenantSql.in(bench.id())) {
            // Written once: the runtime role may not move a notification back.
            assertThat(sql.refused("UPDATE notification SET created_at = now()")).contains("permission denied");
        }
        catch (java.sql.SQLException ex) {
            throw new IllegalStateException(ex);
        }
        backDate(bench, old);
        update(bench.id(), """
                UPDATE conversation SET content_purged_at = now(), title_purged_at = now(), title = NULL,
                                        state = 'ENDED', ended_reason = 'USER', ended_at = now()
                 WHERE id = ?""", purged.id());
        assertThat(sweep.sweep()).isGreaterThanOrEqualTo(2);
        assertThat(rows(bench.id(), "SELECT message FROM notification")).singleElement()
            .satisfies(row -> assertThat(row.get("message")).isEqualTo("Kept."));

        // The member leaves: their channels and what agents told them go.
        bench.person().put(bench.path("/me/notifications/email"), Map.of("enabled", true));
        assertThat(rows(bench.id(), "SELECT id FROM notification_channel")).hasSize(1);
        PushNotificationsTest.pushOn(bench);
        PushNotificationsTest.browser(bench.person(), bench, "Firefox on Linux");
        assertThat(rows(bench.id(), "SELECT id FROM notification_device")).hasSize(1);
        ApiResponse left = bench.owner().delete(bench.path("/members/" + bench.company().userId("MEMBER")));
        assertThat(left.status()).as("%s", left).isEqualTo(204);
        assertThat(rows(bench.id(), "SELECT id FROM notification")).isEmpty();
        assertThat(rows(bench.id(), "SELECT id FROM notification_channel")).isEmpty();
        assertThat(rows(bench.id(), "SELECT id FROM notification_device")).isEmpty();
    }

    /** The notification of the conversation as it would be 31 days old. */
    private static void backDate(Bench bench, Talk talk) {
        update(bench.id(), """
                WITH gone AS (DELETE FROM notification WHERE conversation_id = ? RETURNING *)
                INSERT INTO notification (id, company_id, conversation_id, principal_id, run_id, request_id, title,
                                          message, created_at)
                SELECT gen_random_uuid(), company_id, conversation_id, principal_id, run_id, gen_random_uuid(), title,
                       message, now() - make_interval(secs => ?) FROM gone""", talk.id(),
                (double) Duration.ofDays(31).toSeconds());
    }
}
