package com.flowtivo.tinfirm.system.internal;

import java.net.http.HttpRequest;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Objects;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.shared.text.Texts;
import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.TelegramCalls;
import com.flowtivo.tinfirm.system.internal.http.OutboundHttp;
import com.flowtivo.tinfirm.system.internal.http.TelegramEndpoints;

import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;

/**
 * {@link TelegramCalls} over the Bot API ({@code <root>/bot<token>/<method>}, {@link TelegramEndpoints}). Every method
 * is a {@code POST}, which the outbound client sends once. Telegram's own words for a refusal ({@code description}) are
 * kept, cut; the URL, which holds the token, never is.
 */
@Component
class TelegramCallsImpl implements TelegramCalls {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    /** The largest answer read: a hundred messages of at most 4096 characters, with what surrounds them. */
    private static final int MAX_ANSWER = 4 * 1024 * 1024;

    private final OutboundHttp http;

    private final String api;

    TelegramCallsImpl(OutboundHttp http, TelegramEndpoints endpoints) {
        this.http = http;
        this.api = endpoints.api();
    }

    @Override
    public CallResult<Bot> bot(String token) {
        CallResult<JsonNode> me = call(token, "getMe", JsonNodeFactory.instance.objectNode());
        if (me.failure() != null) {
            return me.failedAs();
        }
        JsonNode bot = Objects.requireNonNull(me.value());
        String username = bot.path("username").asString("");
        if (!bot.path("id").canConvertToLong() || !username.matches("[A-Za-z0-9_]{1,64}")) {
            return CallResult.failed(CallResult.Kind.INVALID, "Telegram did not say which bot this is");
        }
        CallResult<JsonNode> webhook = call(token, "getWebhookInfo", JsonNodeFactory.instance.objectNode());
        if (webhook.failure() != null) {
            return webhook.failedAs();
        }
        return CallResult.ok(new Bot(bot.path("id").asLong(), username,
                !Objects.requireNonNull(webhook.value()).path("url").asString("").isBlank()));
    }

    @Override
    public CallResult<Updates> updates(String token, long from, Duration wait) {
        ObjectNode body = JsonNodeFactory.instance.objectNode().put("timeout", wait.toSeconds()).put("limit", 100);
        if (from > 0) {
            body.put("offset", from);
        }
        body.putArray("allowed_updates").add("message");
        CallResult<JsonNode> answer = call(token, "getUpdates", body);
        if (answer.failure() != null) {
            return answer.failedAs();
        }
        List<Message> messages = new ArrayList<>();
        long next = from;
        for (JsonNode update : Objects.requireNonNull(answer.value())) {
            next = Math.max(next, update.path("update_id").asLong(0) + 1);
            JsonNode message = update.path("message");
            JsonNode chat = message.path("chat");
            // A person's own chat with the bot only: never a group, a channel or another bot.
            if ("private".equals(chat.path("type").asString("")) && chat.path("id").asLong(0) > 0
                    && !message.path("from").path("is_bot").asBoolean(true) && message.path("text").isString()) {
                messages.add(new Message(chat.path("id").asLong(), text(chat, "username"), text(chat, "first_name"),
                        message.path("text").asString()));
            }
        }
        return CallResult.ok(new Updates(messages, next));
    }

    @Override
    public CallResult<Boolean> send(String token, long chatId, String text) {
        ObjectNode body = JsonNodeFactory.instance.objectNode()
            .put("chat_id", chatId)
            .put("text", Texts.cut(text, MAX_TEXT));
        body.putObject("link_preview_options").put("is_disabled", true);
        return call(token, "sendMessage", body).map(sent -> Boolean.TRUE);
    }

    /** The method's {@code result}, or why there is none. */
    private CallResult<JsonNode> call(String token, String method, ObjectNode body) {
        if (!TelegramCalls.isToken(token)) {
            return CallResult.failed(CallResult.Kind.UNAUTHORIZED, "This is not a Telegram bot's token");
        }
        HttpRequest request = http.request(api + "/bot" + token + "/" + method)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json")
            .POST(HttpRequest.BodyPublishers.ofString(body.toString()))
            .build();
        CallResult<OutboundHttp.Response> sent = http.send(api, request, MAX_ANSWER);
        if (sent.failure() != null) {
            return sent.failedAs();
        }
        OutboundHttp.Response response = Objects.requireNonNull(sent.value());
        JsonNode answer = parsed(response.body());
        if (response.success() && answer.path("ok").asBoolean(false)) {
            return CallResult.ok(answer.path("result"));
        }
        return CallResult.failed(failure(response.status(), answer));
    }

    private static CallResult.Failure failure(int status, JsonNode answer) {
        String said = Objects.requireNonNull(Texts.cut(answer.path("description").asString("").strip(), 200));
        String lower = said.toLowerCase(Locale.ROOT);
        String message = "Telegram answered " + status + (said.isEmpty() ? "" : ": " + said);
        if (status == 401 || status == 404) {
            // A token it does not know is a path it does not know.
            return CallResult.Failure.of(CallResult.Kind.UNAUTHORIZED, "Telegram does not know this bot's token");
        }
        if (status == 403 || status == 400 && (lower.contains("chat not found") || lower.contains("deactivated"))) {
            return CallResult.Failure.of(CallResult.Kind.FORBIDDEN, message);
        }
        if (status == 409) {
            return CallResult.Failure.of(CallResult.Kind.OTHER, message);
        }
        if (status == 429) {
            int seconds = answer.path("parameters").path("retry_after").asInt(0);
            return new CallResult.Failure(CallResult.Kind.RATE_LIMITED, message,
                    seconds > 0 ? Duration.ofSeconds(seconds) : null);
        }
        return CallResult.Failure.of(OutboundHttp.kindOf(status), message);
    }

    private static JsonNode parsed(String body) {
        try {
            return JSON.readTree(body);
        }
        catch (JacksonException ex) {
            return JsonNodeFactory.instance.objectNode();
        }
    }

    private static @Nullable String text(JsonNode node, String field) {
        return Texts.stripToNull(node.path(field).asString(""));
    }
}
