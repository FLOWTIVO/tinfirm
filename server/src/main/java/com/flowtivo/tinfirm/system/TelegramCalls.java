package com.flowtivo.tinfirm.system;

import java.time.Duration;
import java.util.List;

import org.jspecify.annotations.Nullable;

/**
 * Tinfirm's calls to Telegram's Bot API (ADR-0133), for the {@code notification} module: with the token of the company's
 * own bot, through the outbound client and its guard, to Telegram's fixed endpoint only. Each runs outside any database
 * transaction ({@link IllegalStateException} inside one) and answers a value, never an exception. The token is part of
 * the request's path there, so that no failure, log line or exception names the URL.
 */
public interface TelegramCalls {

    /** Whether the text has the form of a bot's token; what has not is never sent. */
    static boolean isToken(String token) {
        return token.matches("[0-9]{5,20}:[A-Za-z0-9_-]{30,100}");
    }

    /** Whose token it is; {@code UNAUTHORIZED} for a token Telegram does not know. */
    CallResult<Bot> bot(String token);

    /**
     * The messages people sent the bot in private since {@code from}, which Telegram then forgets, and the update to ask
     * for next. {@code OTHER} while another program reads the bot's messages.
     *
     * @param from the {@code next} of the last reading; 0 for the first
     * @param wait how long Telegram holds the answer back while there is no message
     */
    CallResult<Updates> updates(String token, long from, Duration wait);

    /**
     * Sends a plain text to the private chat, without a preview of its links. {@code FORBIDDEN} when it can never arrive
     * there: the person blocked the bot, or their account is gone.
     *
     * @param text at most {@value #MAX_TEXT} characters
     */
    CallResult<Boolean> send(String token, long chatId, String text);

    /** The longest text of a message. */
    int MAX_TEXT = 4096;

    /**
     * A bot.
     *
     * @param username its name without the {@code @}
     * @param webhook  whether its messages go to another program's webhook, so that Tinfirm cannot read them
     */
    record Bot(long id, String username, boolean webhook) {
    }

    /** What the bot received, and the {@code from} of the next reading. */
    record Updates(List<Message> messages, long next) {

        public Updates {
            messages = List.copyOf(messages);
        }
    }

    /**
     * A person's message to the bot in their private chat with it.
     *
     * @param username their name without the {@code @}, if they have one
     */
    record Message(long chatId, @Nullable String username, @Nullable String firstName, String text) {
    }
}
