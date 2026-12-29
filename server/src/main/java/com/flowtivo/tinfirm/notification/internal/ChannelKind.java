package com.flowtivo.tinfirm.notification.internal;

import com.flowtivo.tinfirm.shared.api.model.NotificationChannel;

/** A way out of Tinfirm to one member (ADR-0133); the inbox is none, it shows every notification. */
enum ChannelKind {

    EMAIL("email"), PUSH("push"), TELEGRAM("Telegram");

    private final String label;

    ChannelKind(String label) {
        this.label = label;
    }

    /** The channel in a sentence. */
    String label() {
        return label;
    }

    static ChannelKind of(NotificationChannel channel) {
        return valueOf(channel.getValue());
    }
}
