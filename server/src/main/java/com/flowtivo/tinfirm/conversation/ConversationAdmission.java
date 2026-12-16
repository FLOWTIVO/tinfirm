package com.flowtivo.tinfirm.conversation;

import java.util.UUID;

import org.jspecify.annotations.Nullable;

/**
 * A check another module makes before a person's message reaches an agent (ADR-0127: the Setup assistant's switch, its
 * daily cap, its one turn at a time and its refusal of a credential): at a personal conversation's start, at each
 * message of its person and at its retry, after the conversation module's own checks and the conversation's lock, in
 * the caller's transaction and tenant context. A refusal throws the app's problem ({@code ApiException}), and nothing
 * is stored.
 */
public interface ConversationAdmission {

    /**
     * Refuses the message, or lets it through.
     *
     * @param agentId        the conversation's agent
     * @param principalId    the member who writes, the conversation's person
     * @param conversationId the conversation; null at its start, before it exists
     * @param message        the message, stripped; empty for a retry, which sends none
     */
    void admit(UUID companyId, UUID agentId, UUID principalId, @Nullable UUID conversationId, String message);
}
