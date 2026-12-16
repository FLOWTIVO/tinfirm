package com.flowtivo.tinfirm.conversation;

import java.util.UUID;

/**
 * A check another module makes before a person's message reaches an agent (ADR-0127: the Setup assistant's switch, its
 * daily cap and its refusal of a credential): at a conversation's start and at each message of its person, after the
 * conversation module's own checks, in the caller's transaction and tenant context. A refusal throws the app's problem
 * ({@code ApiException}), and nothing is stored.
 */
public interface ConversationAdmission {

    /**
     * Refuses the message, or lets it through.
     *
     * @param agentId     the conversation's agent
     * @param principalId the member who writes
     * @param message     the message, stripped
     */
    void admit(UUID companyId, UUID agentId, UUID principalId, String message);
}
