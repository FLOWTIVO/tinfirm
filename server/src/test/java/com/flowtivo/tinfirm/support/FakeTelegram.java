package com.flowtivo.tinfirm.support;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.matchingJsonPath;
import static com.github.tomakehurst.wiremock.client.WireMock.post;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;

import com.github.tomakehurst.wiremock.WireMockServer;
import com.github.tomakehurst.wiremock.client.ResponseDefinitionBuilder;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Telegram's Bot API for the agents' notifications (TEST FIXTURE ONLY, ADR-0133): one WireMock server that knows only
 * the bots of the tests, each with a token of its own, the messages people sent it and those it sent. Every token is a
 * test value.
 */
public final class FakeTelegram {

    private static final WireMockServer SERVER = new WireMockServer(StubServers.options().dynamicPort());

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private static final AtomicLong IDS = new AtomicLong(7_000_000_000L);

    /** The update after the last message of each bot's token. */
    private static final Map<String, Long> NEXT = new ConcurrentHashMap<>();

    static {
        SERVER.start();
    }

    private FakeTelegram() {
    }

    public static WireMockServer server() {
        return SERVER;
    }

    public static String url() {
        return "http://localhost:" + SERVER.port();
    }

    /** A new bot, whose messages nobody else reads. */
    public static Bot bot() {
        long id = IDS.incrementAndGet();
        Bot bot = new Bot(id, "tinfirm_test_" + id + "_bot", token(id));
        bot.known(bot.token());
        return bot;
    }

    private static String token(long id) {
        return id + ":AA" + UUID.randomUUID().toString().replace("-", "") + "x";
    }

    /** A person's account in Telegram, whose private chat with a bot has the account's id. */
    public static long account() {
        return IDS.incrementAndGet();
    }

    private static ResponseDefinitionBuilder ok(Object result) {
        return answer(200, Map.of("ok", true, "result", result));
    }

    private static ResponseDefinitionBuilder error(int status, String description) {
        return answer(status, Map.of("ok", false, "error_code", status, "description", description));
    }

    private static ResponseDefinitionBuilder answer(int status, Object body) {
        return aResponse().withStatus(status)
            .withHeader("Content-Type", "application/json")
            .withBody(JSON.writeValueAsString(body));
    }

    /** A bot of a test. */
    public record Bot(long id, String username, String token) {

        /** Another token of the same bot, as {@code /revoke} at @BotFather gives. */
        public String anotherToken() {
            String another = FakeTelegram.token(id);
            known(another);
            return another;
        }

        private void known(String token) {
            stub(token, "getMe", ok(Map.of("id", id, "is_bot", true, "first_name", "Tinfirm", "username", username)));
            stub(token, "getWebhookInfo", ok(Map.of("url", "", "pending_update_count", 0)));
            stub(token, "getUpdates", ok(List.of()));
            stub(token, "sendMessage", ok(Map.of("message_id", 1)));
        }

        /** Its messages go to another program's webhook. */
        public Bot withWebhook() {
            stub(token, "getWebhookInfo", ok(Map.of("url", "https://bots.example.test/hook")));
            return this;
        }

        /** The account sent this in its private chat: the next reading gets it, and the ones after it do not. */
        public void receives(long account, String accountName, String text) {
            long update = IDS.incrementAndGet();
            ResponseDefinitionBuilder received = ok(List.of(message(update, account, "private", accountName, text)));
            SERVER.stubFor(post(urlEqualTo(path(token, "getUpdates"))).atPriority(2).willReturn(received));
            // A reader that has all the messages before this one gets it too; one that has it gets nothing more.
            Long before = NEXT.put(token, update + 1);
            if (before != null) {
                from(before, received);
            }
            from(update + 1, ok(List.of()));
        }

        private void from(long offset, ResponseDefinitionBuilder answer) {
            SERVER.stubFor(post(urlEqualTo(path(token, "getUpdates"))).atPriority(1)
                .withRequestBody(matchingJsonPath("$.offset", equalTo(Long.toString(offset))))
                .willReturn(answer));
        }

        /** The same words in a group that somebody added the bot to. */
        public void receivesInGroup(long account, String accountName, String text) {
            SERVER.stubFor(post(urlEqualTo(path(token, "getUpdates"))).atPriority(2)
                .willReturn(ok(List.of(message(IDS.incrementAndGet(), account, "group", accountName, text)))));
        }

        private static Map<String, Object> message(long update, long account, String chat, String name, String text) {
            return Map.of("update_id", update, "message", Map.of("message_id", 5, "from", Map.of("id", account,
                    "is_bot", false, "first_name", name), "chat", Map.of("id", account, "type", chat, "first_name",
                            name, "username", name.toLowerCase()), "text", text));
        }

        /** The method fails from now on, as Telegram says it. */
        public void fails(String method, int status, String description) {
            SERVER.stubFor(post(urlEqualTo(path(token, method))).atPriority(1)
                .willReturn(error(status, description)));
        }

        /** It takes no more messages for this long. */
        public void limited(int seconds) {
            SERVER.stubFor(post(urlEqualTo(path(token, "sendMessage"))).atPriority(1)
                .willReturn(answer(429, Map.of("ok", false, "error_code", 429, "description", "Too Many Requests: "
                        + "retry after " + seconds, "parameters", Map.of("retry_after", seconds)))));
        }

        /** The messages it sent, oldest first. */
        public List<JsonNode> sent() {
            return sentWith(token);
        }

        public List<JsonNode> sentWith(String token) {
            return SERVER.findAll(postRequestedFor(urlEqualTo(path(token, "sendMessage"))))
                .stream()
                .map(request -> JSON.readTree(request.getBodyAsString()))
                .toList();
        }

        private static void stub(String token, String method, ResponseDefinitionBuilder answer) {
            SERVER.stubFor(post(urlEqualTo(path(token, method))).willReturn(answer));
        }

        private static String path(String token, String method) {
            return "/bot" + token + "/" + method;
        }
    }
}
