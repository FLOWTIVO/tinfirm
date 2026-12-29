package com.flowtivo.tinfirm.notification.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;

import com.flowtivo.tinfirm.support.ApiResponse;
import com.flowtivo.tinfirm.support.FakeBotFramework;
import com.flowtivo.tinfirm.support.TestConversations;

import tools.jackson.databind.JsonNode;

/**
 * Notifications by the Tinfirm bots of the company's Slack and Teams (ADR-0133), to the chat user the person linked: in
 * their direct message with the bot, as plain text, once an admin switched the chat on; a reply to one starts no
 * conversation; what one person blocked stops nobody else, and a bot without a working token sends them once it has one.
 */
class ChatNotificationsTest extends NotificationBench {

    private static String test(Bench bench, String channel) {
        ApiResponse test = bench.person().post(bench.path("/me/notifications/test"), Map.of("channel", channel));
        return test.status() != 200 ? test.problemCode() : test.json().get("delivered").asBoolean() ? "delivered"
                : test.json().get("problem").asString();
    }

    private static JsonNode settings(Bench bench, String chat) {
        return bench.admin().get(bench.path("/notifications/settings")).json().get(chat);
    }

    @Test
    void slackGetsItInThePersonsDirectMessageWithTheBot() {
        Bench bench = bench();
        // Not before a Slack with a bot is connected.
        assertThat(settings(bench, "slack").get("chats")).isEmpty();
        ApiResponse early = bench.admin().put(bench.path("/notifications/settings"), Map.of("slackEnabled", true));
        assertThat(early.status()).as("%s", early).isEqualTo(409);
        assertThat(early.problemCode()).isEqualTo("BOT_NOT_SET");
        Slack slack = slack(chats(bench));
        assertThat(settings(bench, "slack").get("chats")).hasSize(1);
        assertThat(mine(bench.person(), bench).get("slack").get("offered").asBoolean()).isFalse();
        switchOn(bench, "slackEnabled");
        assertThat(auditEvents(bench.owner(), bench.company(), "notification_settings.changed")).singleElement()
            .satisfies(event -> assertThat(event.get("details").get("slackEnabled").asBoolean()).isTrue());

        // Nothing to write to until the person links their Slack user.
        Talk talk = talk(bench);
        JsonNode unlinked = mine(bench.person(), bench).get("slack");
        assertThat(unlinked.get("offered").asBoolean()).isTrue();
        assertThat(unlinked.get("linked").asBoolean()).isFalse();
        assertThat(said(notify(talk, Map.of("message", "Early.")))).endsWith("was notified in Tinfirm's inbox.");
        assertThat(test(bench, "SLACK")).isEqualTo("NOTIFICATION_CHANNEL_OFF");
        assertThat(settings(bench, "slack").get("members").asInt()).isZero();

        String user = linkSlackUser(bench, slack, "Alice Slack");
        JsonNode linked = mine(bench.person(), bench).get("slack");
        assertThat(linked.get("linked").asBoolean()).isTrue();
        assertThat(linked.get("account").asString()).isEqualTo("Alice Slack");
        assertThat(linked.get("chat").asString()).startsWith("Slack");
        assertThat(settings(bench, "slack").get("members").asInt()).isEqualTo(1);

        assertThat(said(notify(talk, Map.of("title", "Release", "message", "<!channel> *all* 12 passed.\n\nSee it."))))
            .endsWith("was notified in Tinfirm's inbox, and by Slack.");
        deliveries.sendDue();
        assertThat(states(bench)).containsExactly("SLACK SENT 1");
        List<JsonNode> posts = slack.workspace().posts("D" + user);
        JsonNode sent = posts.getLast();
        assertThat(sent.get("username").asString()).isEqualTo(bench.agentName() + " (Tinfirm agent)");
        assertThat(sent.get("text").asString()).contains("&lt;!channel&gt;").doesNotContain("<!channel>");
        assertThat(sent.path("thread_ts").isString()).isFalse();
        assertThat(sent.get("blocks").toString()).doesNotContain("mrkdwn")
            .contains("Release", "<!channel> *all* 12 passed.", "See it.", "an AI agent of ", "Open in Tinfirm",
                    "/conversations/" + talk.id());

        // A reply in its thread starts no conversation: the bot says where to answer.
        String ts = String.valueOf(rows(bench.id(), "SELECT external_id FROM chat_post WHERE purpose = 'NOTIFY'")
            .getFirst().get("external_id"));
        Map<String, Object> reply = slack.workspace().directMessage(user, "thanks", ts);
        assertThat(slack.workspace().deliver(port, slack.systemId(), reply).status()).isEqualTo(200);
        assertThat(awaitEvent(bench.id(), slack.systemId(), (String) reply.get("event_id"), "IGNORED"))
            .containsEntry("reason", "NOT_ADDRESSED");
        assertThat(said(slack.workspace().posts("D" + user)))
            .contains("The agent does not read replies here. Answer in Tinfirm: ");
        assertThat(rows(bench.id(), "SELECT id FROM conversation WHERE place = 'CHAT_THREAD'")).isEmpty();

        assertThat(test(bench, "SLACK")).isEqualTo("delivered");
        assertThat(slack.workspace().posts("D" + user).getLast().get("text").asString())
            .contains("this is a test");
        // The person switches it off.
        assertThat(bench.person().put(bench.path("/me/notifications/slack"), Map.of("enabled", false)).json()
            .get("slack").get("enabled").asBoolean()).isFalse();
        assertThat(said(notify(talk, Map.of("message", "Quiet.")))).endsWith("was notified in Tinfirm's inbox.");
        assertThat(settings(bench, "slack").get("members").asInt()).isZero();
        assertThat(test(bench, "SLACK")).isEqualTo("NOTIFICATION_CHANNEL_OFF");
    }

    @Test
    void teamsGetsItAsACardAndOneWhoBlockedTheAppStopsNothing() {
        Bench bench = bench();
        Teams teams = teams(chats(bench));
        switchOn(bench, "teamsEnabled");
        FakeBotFramework.TeamsUser user = linkTeamsUser(bench, teams, "Tom Teams");
        String chat = "a:dm-" + user.id();
        assertThat(mine(bench.person(), bench).get("teams").get("account").asString()).isEqualTo("Tom Teams");
        Talk talk = talk(bench);
        assertThat(said(notify(talk, Map.of("title", "Release", "message",
                "All *12* passed.\n\n[See it](https://evil.example)")))).endsWith("and by Teams.");
        deliveries.sendDue();
        assertThat(states(bench)).containsExactly("TEAMS SENT 1");
        JsonNode sent = teams.tenant().posts(chat).getLast();
        assertThat(sent.get("summary").asString()).startsWith(bench.agentName()
                + ": Release: All *12* passed.");
        assertThat(sent.has("text")).isFalse();
        JsonNode card = sent.get("attachments").get(0).get("content");
        assertThat(card.get("body").valueStream()).allSatisfy(line -> assertThat(line.get("type").asString())
            .isEqualTo("RichTextBlock"));
        assertThat(card.toString()).contains("All *12* passed.", "[See it] (https://evil.example)", "an AI agent of ")
            .doesNotContain("](");
        assertThat(card.get("actions").get(0).get("url").asString()).endsWith("/conversations/" + talk.id());

        // They removed the app: that one is given up, the bot goes on, and the next arrives once they have it again.
        teams.tenant().blocks(user);
        said(notify(talk, Map.of("message", "Anyone?")));
        deliveries.sendDue();
        assertThat(states(bench)).last().isEqualTo(
                "TEAMS FAILED 1 Teams does not let the bot write there: the app was removed or blocked");
        assertThat(settings(bench, "teams").get("lastFailure").get("reason").asString()).contains("blocked");
        assertThat(rows(bench.id(), "SELECT status FROM account WHERE system_id = ? AND kind <> 'LINK'",
                teams.systemId())).allSatisfy(row -> assertThat(row.get("status")).isEqualTo("OK"));
        teams.tenant().unblocks(user);
        assertThat(said(notify(talk, Map.of("message", "Back.")))).endsWith("and by Teams.");
        deliveries.sendDue();
        assertThat(states(bench)).last().isEqualTo("TEAMS SENT 1");
    }

    @Test
    void waitsForAWorkingBotAndSendsNothingToAPausedOneOrAGuest() {
        Bench bench = bench();
        Slack slack = slack(chats(bench));
        switchOn(bench, "slackEnabled");
        String user = linkSlackUser(bench, slack, "Alice");
        Talk talk = talk(bench);
        // Slack refuses the bot's token: later, not never, also for those that come meanwhile.
        Runnable accepted = slack.workspace().refusesPosts();
        assertThat(said(notify(talk, Map.of("message", "Later.")))).endsWith("and by Slack.");
        deliveries.sendDue();
        assertThat(states(bench)).singleElement().asString().startsWith("SLACK PENDING 1 The chat's bot cannot be used");
        assertThat(said(notify(talk, Map.of("message", "Too.")))).endsWith("and by Slack.");
        deliveries.sendDue();
        assertThat(states(bench)).hasSize(2).last().asString().startsWith("SLACK PENDING 1");
        accepted.run();
        ApiResponse renewed = bench.owner().put(bench.path("/systems/" + slack.systemId() + "/bot"),
                Map.of("principalId", slack.botPrincipal().toString(), "token", slack.workspace().botToken));
        assertThat(renewed.status()).as("%s", renewed).isEqualTo(200);
        dueNow(bench);
        deliveries.sendDue();
        assertThat(states(bench)).containsExactly("SLACK SENT 2", "SLACK SENT 2");

        // Slack forgot the channel: refused, once.
        slack.workspace().channelGone("D" + user);
        said(notify(talk, Map.of("message", "Gone.")));
        deliveries.sendDue();
        assertThat(states(bench)).last().asString().startsWith("SLACK FAILED 1");

        // No member of the workspace any more, or the system paused: only the inbox.
        update(bench.id(), "UPDATE chat_user SET audience = 'GUEST' WHERE system_id = ?", slack.systemId());
        assertThat(said(notify(talk, Map.of("message", "Guest.")))).endsWith("was notified in Tinfirm's inbox.");
        update(bench.id(), "UPDATE chat_user SET audience = 'MEMBER' WHERE system_id = ?", slack.systemId());
        ApiResponse paused = bench.admin().post(bench.path("/systems/" + slack.systemId() + "/pause"),
                Map.of("reason", "Maintenance"));
        assertThat(paused.status()).as("%s", paused).isBetween(200, 204);
        assertThat(said(notify(talk, Map.of("message", "Paused.")))).endsWith("was notified in Tinfirm's inbox.");
        assertThat(mine(bench.person(), bench).get("slack").get("offered").asBoolean()).isFalse();
    }

    @Test
    void aboveStandardOnlyThatAMessageWaitsReachesTheChats() {
        Bench bench = bench();
        Slack slack = slack(chats(bench));
        Teams teams = teams(chats(bench));
        switchOn(bench, "slackEnabled");
        switchOn(bench, "teamsEnabled");
        String slackUser = linkSlackUser(bench, slack, "Alice");
        FakeBotFramework.TeamsUser teamsUser = linkTeamsUser(bench, teams, "Alice");
        Talk talk = talk(bench);
        TestConversations.securityLevel(bench.id(), talk.id(), "CONFIDENTIAL");
        assertThat(said(notify(talk, Map.of("title", "Payroll", "message", "Jane earns more."))))
            .contains("a link without your text");
        deliveries.sendDue();
        assertThat(states(bench)).containsExactly("SLACK SENT 1", "TEAMS SENT 1");
        assertThat(List.of(slack.workspace().posts("D" + slackUser).getLast(),
                teams.tenant().posts("a:dm-" + teamsUser.id()).getLast()))
            .allSatisfy(post -> assertThat(post.toString()).contains("Confidential")
                .doesNotContain("Payroll", "Jane", talk.key()));
    }
}
