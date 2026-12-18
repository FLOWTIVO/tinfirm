package com.flowtivo.tinfirm.conversation;

import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

import org.jspecify.annotations.Nullable;

/**
 * Shadow conversations for the {@code trigger} module (ADR-0126; CONVENTIONS §15.34): a trigger in shadow mode starts
 * conversations that write nothing outside Tinfirm. What they would have written is recorded as proposals, which are
 * part of their conversation: read by whoever reads it, and gone with its content at a purge or an erasure. Every
 * method runs in the caller's transaction (a mandatory one) and tenant context; one that writes locks the conversation
 * first (CONVENTIONS §10).
 */
public interface ShadowConversations {

    /**
     * The trigger entered shadow mode: its open conversations become shadow conversations, for the rest of their
     * lives (decision 1). Answers how many it marked.
     */
    int enter(UUID companyId, UUID triggerId);

    /**
     * A write of the trigger's own that the gate held ({@code BindingUse.Held} with {@code Hold.SHADOW}): recorded as
     * a proposal of origin {@code WRITE_BACK}, once per {@code sourceKey}, and audited as {@code proposal.recorded}.
     * A conversation the gate held for its trigger's setting alone (one that ended before the switch, with write-back
     * still to deliver) becomes a shadow conversation with it. Answers whether it was recorded now.
     */
    boolean propose(UUID companyId, UUID conversationId, HeldWrite write);

    /**
     * What a tracker trigger's poll saw happen to the subject of the conversation, beside people's comments, which
     * are its messages already (decision 8). Stored for a shadow conversation only; nothing otherwise.
     */
    void observed(UUID companyId, UUID conversationId, List<Observation> observations);

    /** The proposals of the trigger's conversations and people's marks: its record in shadow mode (decision 9). */
    Counts counts(UUID companyId, UUID triggerId);

    /**
     * A write-back the gate held.
     *
     * @param sourceKey what was held, once per conversation, e.g. {@code OUTBOX:{outboxId}}
     * @param kind      the kind of write, as the outbox names it: {@code COMMENT}, {@code TRANSITION}, …
     * @param target    where it would have been written, e.g. an issue's key
     * @param summary   the write in words
     * @param body      a comment's Markdown
     * @param value     a transition's or a label's name, a link's title
     * @param url       a link's target
     * @param bindingId the binding that would have written it
     */
    record HeldWrite(String sourceKey, @Nullable UUID runId, UUID systemId, String kind, @Nullable String target,
            @Nullable String summary, @Nullable String body, @Nullable String value, @Nullable String url,
            @Nullable UUID bindingId) {

        public HeldWrite {
            Objects.requireNonNull(sourceKey, "sourceKey");
            Objects.requireNonNull(systemId, "systemId");
            Objects.requireNonNull(kind, "kind");
        }
    }

    /**
     * An edge a poll detected on a subject.
     *
     * No name of who did it: a person's words and name on the subject are the conversation's {@code EXTERNAL}
     * messages only, which an erasure of that person reaches.
     *
     * @param event the event's name (ADR-0043): {@code STATUS_ENTERED}, {@code LABEL_ADDED}, {@code CLOSED}, …
     * @param value the status entered, the label
     */
    record Observation(String event, @Nullable String value, Instant changedAt) {
    }

    /** {@code matched} of {@code marked} proposals matched what people did; {@code total} counts the unmarked too. */
    record Counts(int total, int marked, int matched) {

        public static final Counts NONE = new Counts(0, 0, 0);
    }
}
