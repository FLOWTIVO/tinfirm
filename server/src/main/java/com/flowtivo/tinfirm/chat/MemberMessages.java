package com.flowtivo.tinfirm.chat;

import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.system.CallResult;

/**
 * What Tinfirm's bots write to a member first, in their own direct message with the bot (ADR-0133), for the
 * notification module. A bot writes only to the chat user the member linked themselves (the package 5 contract, §5.4),
 * so a member is reached by nothing else than that link: never by an email or a name.
 */
public interface MemberMessages {

    /** The kind of a chat. */
    enum Platform {
        SLACK, TEAMS
    }

    /**
     * A member whom the bot of a chat can write to.
     *
     * @param chat    the chat system's name
     * @param account the linked chat user as the chat names them, never proof; null when it said none
     */
    record Recipient(UUID companyId, UUID systemId, UUID principalId, String chat, @Nullable String account) {
    }

    /**
     * A message in plain text: nothing in it is markup, a mention or a link on either platform.
     *
     * @param agent          the agent it is from; null for Tinfirm's own words
     * @param subject        one line above the body
     * @param signature      who wrote it, below the body
     * @param url            the page its button opens
     * @param conversationId the conversation it is about, so that a reply to it on Slack is told where to answer; null
     *                       for none
     */
    record Message(@Nullable String agent, String subject, String body, String signature, String url,
            @Nullable UUID conversationId) {
    }

    /**
     * The names of the company's chats of the platform whose bot writes, by name: those with a bot, unless an admin
     * paused the system. In the caller's transaction and tenant context.
     */
    List<String> chats(UUID companyId, Platform platform);

    /**
     * Whom a bot of the platform can write to: of these principals, or of every member for null. A member linked in
     * several chats is reached in the one whose bot works and where they wrote to it last. In the caller's transaction
     * and tenant context.
     */
    Map<UUID, Recipient> recipients(UUID companyId, Platform platform, @Nullable Collection<UUID> principalIds);

    /**
     * Writes the message, once and outside any transaction: whether the platform took it, else why not.
     * {@code UNAUTHORIZED} when the chat has no bot that can be used now, {@code NOT_FOUND} when the member's link is
     * gone, {@code FORBIDDEN} when their chat user is no member of the workspace any more or removed the app.
     */
    CallResult<Boolean> send(Recipient recipient, Message message);
}
