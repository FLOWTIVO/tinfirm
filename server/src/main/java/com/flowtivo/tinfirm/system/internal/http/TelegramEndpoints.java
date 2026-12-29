package com.flowtivo.tinfirm.system.internal.http;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Telegram's fixed endpoint for the agents' notifications (ADR-0133). Not configured in production: the property exists
 * so that the tests reach a stub on {@code localhost} ({@code tinfirm.telegram.endpoints.*}, no variables), and the
 * server refuses to start with it changed outside the {@code test} and {@code e2e} profiles ({@link FixedEndpoints}).
 *
 * @param api the Bot API's root
 */
@ConfigurationProperties("tinfirm.telegram.endpoints")
public record TelegramEndpoints(@DefaultValue("https://api.telegram.org") String api) {
}
