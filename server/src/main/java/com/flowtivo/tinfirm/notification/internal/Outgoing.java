package com.flowtivo.tinfirm.notification.internal;

import java.time.Instant;
import java.util.UUID;

import org.jspecify.annotations.Nullable;

/**
 * A notification as it leaves Tinfirm (ADR-0133): in plain text, saying who wrote it and where the answer goes. The
 * agent's own words are left out when its conversation is above {@code STANDARD} (ADR-0131): then the person learns only
 * that a message waits in Tinfirm.
 *
 * @param id                the delivery's, the same for each try
 * @param agent             the agent's name
 * @param company           the company's name
 * @param conversationId    null for a test
 * @param conversationTitle null when the content is withheld, and for a test
 * @param title             null for none, and when the content is withheld
 * @param message           null when the content is withheld
 * @param level             the conversation's security level in words, when the content is withheld
 * @param url               where the person reads and answers it
 * @param settingsUrl       where the person switches the channel off
 * @param until             when it is too old to arrive
 */
record Outgoing(UUID id, String agent, String company, @Nullable UUID conversationId,
        @Nullable String conversationTitle, @Nullable String title, @Nullable String message, @Nullable String level,
        String url, String settingsUrl, Instant until) {

    /** A line for a subject or a first line: the agent, and what it is about. */
    String subject() {
        return message == null ? agent + " has a message for you"
                : title != null ? agent + ": " + title : "A message from " + agent;
    }

    /** What the agent said, or that it is withheld. */
    String body() {
        return message != null ? message
                : "The conversation is " + level + ", so its content stays in Tinfirm. Open it there to read the "
                        + "message.";
    }

    /** Who wrote it, and in which conversation: under the message, so that no text of an agent's passes for a person's. */
    String signature() {
        return agent + ", an AI agent of " + company + ", wrote this"
                + (conversationTitle != null ? " in the conversation \"" + conversationTitle + "\"" : "") + ".";
    }
}
