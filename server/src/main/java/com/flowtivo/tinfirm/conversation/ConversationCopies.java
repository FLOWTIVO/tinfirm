package com.flowtivo.tinfirm.conversation;

import java.time.Instant;
import java.util.Collection;
import java.util.Set;
import java.util.UUID;

import org.jspecify.annotations.Nullable;

/**
 * Port: the copies another module keeps of a conversation's words, implemented by the {@code trigger} module (the issue
 * or the comment a firing was about, {@code trigger_firing}; the comments and chat posts of the write-back,
 * {@code outbox}). The purges and erasures of this module ({@link ConversationPurge}, the outside identities'
 * {@code IdentityContent}) call it for the words they remove, in their transaction, which locked the conversations, so
 * that no copy outlives what it copied. Looked up when used; without a bean there are no copies.
 * <p>
 * Nothing here is counted: a copy is no content of its own, and the counts of retention and erasure name what was
 * copied.
 */
public interface ConversationCopies {

    /** The conversation's content goes: every copy of its words goes with it. */
    void clear(UUID conversationId, Instant at);

    /** The copies of these messages, and of these decisions' texts, go. */
    void clearOf(Collection<UUID> messageIds, Collection<UUID> decisionIds, Instant at);

    /**
     * What a member who left asked of triggers goes, in conversations that stay: their mention in a chat's channel, and
     * their name in a firing they started by hand.
     *
     * @param userId the member's user; null for none
     */
    void clearAskedBy(UUID principalId, @Nullable UUID userId);

    /** The conversations {@link #clearAskedBy} would change: an erasure locks them, and a hold on one refuses it. */
    Set<UUID> askedIn(UUID principalId, @Nullable UUID userId);
}
