package com.flowtivo.tinfirm.trigger.internal;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.conversation.ConversationCopies;

/**
 * {@link ConversationCopies} for what triggers and the write-back keep of a conversation's words (V117): a firing's
 * {@code request}, {@code subject_summary} and {@code actor}, which only its own turn reads, and the texts of the
 * {@code outbox}. What stays is the history: which event fired, on which subject, when, with what outcome, and what was
 * written where, with its id at the system.
 * <p>
 * A row that still waits (its trigger is paused, its account to be bound) is dropped first, with the reason: words that
 * were removed are not written anywhere any more.
 */
@Component
class TriggerCopies implements ConversationCopies {

    /** Why a waiting row is dropped. */
    static final String REMOVED = "its text was removed from Tinfirm";

    private final TriggerStore triggers;

    private final OutboxStore outbox;

    private final OutboxQueue queue;

    TriggerCopies(TriggerStore triggers, OutboxStore outbox, OutboxQueue queue) {
        this.triggers = triggers;
        this.outbox = outbox;
        this.queue = queue;
    }

    @Override
    public void clear(UUID conversationId, Instant at) {
        triggers.forgetFiringsOf(conversationId);
        drop(outbox.waiting(conversationId));
        outbox.purgeTexts(conversationId, at);
    }

    @Override
    public void clearOf(Collection<UUID> messageIds, Collection<UUID> decisionIds, Instant at) {
        if (messageIds.isEmpty() && decisionIds.isEmpty()) {
            return;
        }
        drop(outbox.waitingOf(messageIds, decisionIds));
        outbox.purgeTextsOf(messageIds, decisionIds, at);
    }

    @Override
    public void clearAskedBy(UUID principalId, @Nullable UUID userId) {
        triggers.forgetFiringsAskedBy(principalId, userId);
    }

    @Override
    public Set<UUID> askedIn(UUID principalId, @Nullable UUID userId) {
        return triggers.conversationsAskedBy(principalId, userId);
    }

    private void drop(List<OutboxStore.Stored> waiting) {
        if (!waiting.isEmpty()) {
            queue.drop(waiting, REMOVED);
        }
    }
}
