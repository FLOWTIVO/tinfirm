package com.flowtivo.tinfirm.conversation;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;

/**
 * What an agent was told in a conversation: what it is for, and what was said (ADR-0142). For Tinfirm's own check of what
 * the agent does, never for a reader: no access is checked here, and nothing of it is shown to anyone. Read in the
 * caller's transaction and tenant context. Words that retention or an erasure removed are absent.
 */
public interface ConversationWords {

    /** The conversation's words; empty for one the company does not have. */
    Optional<Words> of(UUID companyId, UUID conversationId);

    /** The network hosts and repositories that the run asked for, in order. */
    List<AccessRequest> accessRequests(UUID companyId, UUID runId);

    /**
     * What the agent of a conversation was told.
     *
     * @param agentName    the agent's name; null once it is unknown
     * @param instructions the agent's instructions as the conversation's turns use them; null when they are unknown
     * @param added        what the conversation's person, or its trigger, adds to them; null for nothing
     * @param trigger      the instruction of the conversation's trigger; null for a personal conversation
     * @param said         the first message of a person and the newest messages, oldest first
     */
    record Words(ConversationInfo conversation, @Nullable String agentName, @Nullable String instructions,
            @Nullable String added, @Nullable String trigger, List<Said> said) {

        public Words {
            said = List.copyOf(said);
        }
    }

    enum Speaker {
        /** A member, in Tinfirm. */
        PERSON,
        /** The agent. */
        AGENT,
        /** Whoever may write in the conversation's place: a comment on its issue, a message in its chat thread. */
        OUTSIDE
    }

    /** One message, cut to {@link #MAX_MESSAGE} characters. */
    record Said(Speaker by, String text) {
    }

    /**
     * One request for access.
     *
     * @param host       the network host asked for; null for a repository
     * @param repository the repository's name; null for a host
     * @param reason     why, in the agent's words; null for none
     */
    record AccessRequest(@Nullable String host, @Nullable String repository, @Nullable String reason) {
    }

    /** How many of the newest messages the words hold. */
    int NEWEST = 20;

    /** How much of a message the words hold. */
    int MAX_MESSAGE = 4_000;

    /** How much of the instructions the words hold, each. */
    int MAX_INSTRUCTIONS = 12_000;
}
