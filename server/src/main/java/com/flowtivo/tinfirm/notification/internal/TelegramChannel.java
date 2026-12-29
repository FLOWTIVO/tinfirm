package com.flowtivo.tinfirm.notification.internal;

import java.util.Objects;

import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.shared.text.Texts;
import com.flowtivo.tinfirm.system.CallResult;
import com.flowtivo.tinfirm.system.TelegramCalls;

/** Notifications through the company's Telegram bot (ADR-0133), to the private chat the member started with it. */
@Component
class TelegramChannel implements Channel {

    private final TelegramCalls telegram;

    TelegramChannel(TelegramCalls telegram) {
        this.telegram = telegram;
    }

    @Override
    public ChannelKind kind() {
        return ChannelKind.TELEGRAM;
    }

    @Override
    public Sent send(Target target, Outgoing outgoing) {
        CallResult<Boolean> sent = telegram.send(Objects.requireNonNull(target.token()),
                Long.parseLong(target.address()), text(outgoing));
        CallResult.Failure failure = sent.failure();
        if (failure == null) {
            return Sent.arrived();
        }
        return switch (failure.kind()) {
            case FORBIDDEN -> Sent.gone("The bot was blocked in Telegram, or the account is gone");
            case RATE_LIMITED, UNAVAILABLE -> Sent.later(failure.message(), failure.retryAfter());
            // An admin gives the bot a new token: until then nothing arrives, and later it may.
            case UNAUTHORIZED -> Sent.later(failure.message(), null);
            default -> Sent.refused(failure.message());
        };
    }

    /** The message with who wrote it; the end of a long one is cut before the lines that follow it. */
    static String text(Outgoing outgoing) {
        String after = "\n\n" + outgoing.signature() + "\nAnswer in Tinfirm: " + outgoing.url();
        String before = outgoing.subject() + "\n\n" + outgoing.body();
        return Texts.ellipsis(before, Math.max(1, TelegramCalls.MAX_TEXT - after.length())) + after;
    }
}
