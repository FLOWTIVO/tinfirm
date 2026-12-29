package com.flowtivo.tinfirm.notification.internal;

import java.util.Objects;

import com.flowtivo.tinfirm.chat.MemberMessages;
import com.flowtivo.tinfirm.system.CallResult;

/**
 * Notifications by the Tinfirm bot of the company's Slack or Teams (ADR-0133), to the chat user the member linked
 * themselves, in their direct message with the bot ({@link MemberMessages}). A member who removed the app is asked
 * again with the next notification: neither platform says when they took it back.
 */
class ChatChannel implements Channel {

    private final ChannelKind kind;

    private final MemberMessages messages;

    ChatChannel(ChannelKind kind, MemberMessages messages) {
        this.kind = kind;
        this.messages = messages;
    }

    @Override
    public ChannelKind kind() {
        return kind;
    }

    @Override
    public Sent send(Target target, Outgoing outgoing) {
        CallResult<Boolean> sent = messages.send(Objects.requireNonNull(target.chat()),
                new MemberMessages.Message(outgoing.conversationId() != null ? outgoing.agent() : null,
                        outgoing.subject(), outgoing.body(), outgoing.signature(), outgoing.url(),
                        outgoing.conversationId()));
        CallResult.Failure failure = sent.failure();
        if (failure == null) {
            return Sent.arrived();
        }
        return switch (failure.kind()) {
            case RATE_LIMITED, UNAVAILABLE -> Sent.later(failure.message(), failure.retryAfter());
            // An admin gives the bot a new token or resumes the system: until then nothing arrives, and later it may.
            case UNAUTHORIZED -> Sent.later(failure.message(), null);
            default -> Sent.refused(failure.message());
        };
    }
}
