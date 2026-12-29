package com.flowtivo.tinfirm.notification.internal;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.chat.MemberMessages;
import com.flowtivo.tinfirm.shared.api.model.NotificationChannel;

/** A way out of Tinfirm to one member (ADR-0133); the inbox is none, it shows every notification. */
enum ChannelKind {

    EMAIL("email"), PUSH("push"), SLACK("Slack"), TEAMS("Teams"), TELEGRAM("Telegram");

    private final String label;

    ChannelKind(String label) {
        this.label = label;
    }

    /** The channel in a sentence. */
    String label() {
        return label;
    }

    /** The chat whose bot writes to the member; null for the other channels. */
    MemberMessages.@Nullable Platform chat() {
        return switch (this) {
            case SLACK -> MemberMessages.Platform.SLACK;
            case TEAMS -> MemberMessages.Platform.TEAMS;
            case EMAIL, PUSH, TELEGRAM -> null;
        };
    }

    static ChannelKind of(NotificationChannel channel) {
        return valueOf(channel.getValue());
    }
}
