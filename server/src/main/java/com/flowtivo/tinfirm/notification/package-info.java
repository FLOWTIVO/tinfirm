/**
 * Notifications (ADR-0133): what an agent tells the people its conversations belong to, with the tool {@code notify}
 * that Tinfirm answers itself ({@link com.flowtivo.tinfirm.conversation.ServerTools}) while the agent's editor allows
 * it. An agent never names an address: a personal conversation notifies its person, a trigger's its author or team.
 * Every notification is a notice of the inbox ({@link com.flowtivo.tinfirm.conversation.InboxItems}); it also leaves
 * Tinfirm by email, by push to a person's browsers, by the Tinfirm bots of the company's Slack and Teams and by its
 * Telegram bot, to each person who has the channel on.
 * <p>
 * The module owns the V106 tables: {@code notification_settings} (the company's channels, OWNER's and ADMIN's),
 * {@code notification_channel}, {@code notification_device} and {@code notification_link} (a member's own),
 * {@code notification} and {@code notification_delivery}; the Notifications API; the deliveries, their retries and the
 * sweep. Email goes through the operator's mail server ({@code TINFIRM_MAIL_*}), push and Telegram through
 * {@code system.PushCalls} and {@code system.TelegramCalls}, Slack and Teams through {@code chat.MemberMessages}. No
 * module depends on this one.
 */
@org.springframework.modulith.ApplicationModule(displayName = "Notifications")
package com.flowtivo.tinfirm.notification;
