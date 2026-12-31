package com.flowtivo.tinfirm.trigger.internal;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.function.Function;

import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import com.flowtivo.tinfirm.conversation.ConversationInfo;
import com.flowtivo.tinfirm.conversation.Conversations;
import com.flowtivo.tinfirm.conversation.ShadowConversations;
import com.flowtivo.tinfirm.conversation.TriggerConversations;
import com.flowtivo.tinfirm.run.ConversationLock;
import com.flowtivo.tinfirm.system.SystemPolls;
import com.flowtivo.tinfirm.trigger.TriggerEvent;
import com.flowtivo.tinfirm.trigger.TriggerInfo;
import com.flowtivo.tinfirm.trigger.TriggerRepeat;

/**
 * One subject of a poll's pass, in a transaction of its own (the package 4 contract, §5.4 step 4, §5.5, §5.6 and
 * §5.8): its snapshot row locked (inserted when the poll had none), Tinfirm's own writes looked up, the events detected,
 * the triggers evaluated, their rows locked in the order of their ids and evaluated again as locked (the pass read them
 * when it started: a definition changed since, or a trigger armed again, as the lift of the company's stop arms them,
 * is what fires, so that a change older than its arming never does), the conversations open on the subject locked by
 * id, the firings fired, the new comments stored as {@code EXTERNAL} messages of the open conversations (the first one
 * answering their open questions, §11 point 4), the conversations of a closed subject ended, and the snapshot updated.
 * A failure rolls back this subject only.
 * <p>
 * What another trigger's agent did (ADR-0140) reaches the triggers that hear that one in two ways: as an event of their
 * own list, as a person's would, and, for a comment on a change request that the trigger's conversation opened, as that
 * conversation's next turn, whichever poll reads the change request. The opening trigger may be another account's, so
 * its row is locked with the others', in the same order.
 */
@Component
class SubjectHandling {

    private static final Logger log = LoggerFactory.getLogger(SubjectHandling.class);

    private final PollStore store;

    private final TriggerLocks locks;

    private final Firings firings;

    private final TriggerConversations conversations;

    private final Conversations allConversations;

    private final ConversationLock conversationLock;

    private final ShadowConversations shadows;

    /** The edges stored as a shadow conversation's observations; a comment is its message already (§5.8). */
    private static final Set<TriggerEvent> OBSERVED = Set.of(TriggerEvent.UPDATED, TriggerEvent.STATUS_ENTERED,
            TriggerEvent.LABEL_ADDED, TriggerEvent.LABEL_REMOVED, TriggerEvent.ASSIGNED,
            TriggerEvent.CHANGE_REQUEST_OPENED, TriggerEvent.CHANGE_REQUEST_UPDATED, TriggerEvent.CLOSED);

    SubjectHandling(PollStore store, TriggerLocks locks, Firings firings, TriggerConversations conversations,
            Conversations allConversations, ConversationLock conversationLock, ShadowConversations shadows) {
        this.shadows = shadows;
        this.store = store;
        this.locks = locks;
        this.firings = firings;
        this.conversations = conversations;
        this.allConversations = allConversations;
        this.conversationLock = conversationLock;
    }

    /**
     * What a pass knows when it handles a subject.
     *
     * @param triggers  the poll's triggers that may fire, in the order of their names
     * @param bound     the window's lower bound
     * @param readAt    when the page holding the subject was read
     * @param account   the poll's account as people know it (its login), for the requests
     */
    record Pass(UUID companyId, UUID pollId, UUID systemId, List<TriggerInfo> triggers,
            EventDetector.Identity identity, @Nullable String account, Instant bound, Instant readAt, Instant now,
            Duration catchUp, Duration overlap) {

        Pass {
            triggers = List.copyOf(triggers);
        }
    }

    /** What handling the subject did. */
    record Handled(int events, int fired, boolean changed) {
    }

    @Transactional(propagation = Propagation.MANDATORY)
    Handled handle(Pass pass, SystemPolls.Subject subject) {
        UUID companyId = pass.companyId();
        Optional<PollStore.Creator> creator = store.creator(pass.systemId(), subject.key());
        SubjectSnapshot read = SubjectSnapshot.of(subject, null, creator.map(PollStore.Creator::depth).orElse(null),
                pass.readAt());
        SubjectSnapshot previous = store.lockOrInsert(companyId, pass.pollId(), read).orElse(null);
        if (previous != null && previous.sourceUpdatedAt() != null
                && !subject.updated().isAfter(previous.sourceUpdatedAt())) {
            // Read before a later read handled it, or unchanged: no edge.
            return new Handled(0, 0, false);
        }
        Instant writesSince = (previous != null ? previous.seenAt() : pass.bound()).minus(pass.overlap());
        EventDetector.OwnWrites own = store.ownWrites(pass.systemId(), subject.key(), subject.headSha(), writesSince);
        EventDetector.Detection detection = EventDetector.detect(subject, previous, pass.bound(), pass.identity(), own);
        boolean createdByTinfirm = creator.isPresent()
                || previous != null && previous.createdByTinfirmDepth() != null;
        TriggerEvaluator.Facts facts = TriggerEvaluator.Facts.of(subject, createdByTinfirm);
        Set<UUID> onceIds = new LinkedHashSet<>();
        pass.triggers().stream().filter(trigger -> trigger.repeat() == TriggerRepeat.ONCE)
            .forEach(trigger -> onceIds.add(trigger.id()));
        Optional<ConversationInfo> opener = opener(companyId, creator, detection);
        UUID openerTrigger = opener.map(ConversationInfo::triggerId).orElse(null);
        // The trigger whose conversation opened the subject hears there (below), and not as an event of its own.
        Function<TriggerInfo, List<EventDetector.Event>> heard = trigger -> trigger.id().equals(openerTrigger)
                ? List.of() : detection.heardBy(trigger);
        TriggerEvaluator.Outcome outcome = TriggerEvaluator.evaluate(pass.triggers(), subject, detection.events(),
                heard, facts, store.onceFired(onceIds, subject.id()), pass.now(), pass.catchUp());

        // The lock order: the snapshot (held), the triggers by id, their conversations on the subject by id.
        Set<UUID> touched = new TreeSet<>();
        outcome.fires().forEach(match -> touched.add(match.trigger().id()));
        outcome.missed().forEach(trigger -> touched.add(trigger.id()));
        boolean closed = !subject.open() && previous != null && previous.open();
        boolean commented = !detection.newComments().isEmpty();
        if (closed || commented) {
            pass.triggers().forEach(trigger -> touched.add(trigger.id()));
        }
        pass.triggers().stream().filter(trigger -> !heard.apply(trigger).isEmpty())
            .forEach(trigger -> touched.add(trigger.id()));
        // ADR-0126, decision 8: what else happened to the subject is stored in the open conversations of the triggers
        // in shadow mode, whether or not it fires them.
        List<ShadowConversations.Observation> observations = detection.events().stream()
            .filter(event -> OBSERVED.contains(event.event()))
            .map(event -> new ShadowConversations.Observation(event.event().name(), event.value(),
                    event.changedAt()))
            .toList();
        if (!observations.isEmpty()) {
            pass.triggers().stream().filter(TriggerInfo::shadow)
                .forEach(trigger -> touched.add(trigger.id()));
        }
        Set<UUID> toLock = new TreeSet<>(touched);
        if (openerTrigger != null) {
            toLock.add(openerTrigger);
        }
        Map<UUID, TriggerInfo> locked = new LinkedHashMap<>();
        for (UUID triggerId : toLock) {
            locks.lock(companyId, triggerId).filter(TriggerInfo::live).ifPresent(trigger -> locked.put(triggerId,
                    trigger));
        }
        TriggerInfo opened = openerTrigger != null ? locked.get(openerTrigger) : null;
        if (openerTrigger != null && !touched.contains(openerTrigger)) {
            locked.remove(openerTrigger);
        }
        // The matches again, of the triggers as locked, in the pass's order: only what holds now fires or is missed.
        List<TriggerInfo> current = pass.triggers().stream()
            .map(trigger -> locked.get(trigger.id()))
            .filter(Objects::nonNull)
            .toList();
        Set<UUID> currentOnce = new LinkedHashSet<>();
        current.stream().filter(trigger -> trigger.repeat() == TriggerRepeat.ONCE)
            .forEach(trigger -> currentOnce.add(trigger.id()));
        outcome = TriggerEvaluator.evaluate(current, subject, detection.events(), heard, facts,
                store.onceFired(currentOnce, subject.id()), pass.now(), pass.catchUp());
        Set<UUID> conversationIds = new TreeSet<>();
        Map<UUID, UUID> openOf = new LinkedHashMap<>();
        for (TriggerInfo trigger : locked.values()) {
            conversations.openOnSubject(companyId, trigger.id(), subject.id()).ifPresent(conversation -> {
                conversationIds.add(conversation.id());
                openOf.put(trigger.id(), conversation.id());
            });
        }
        int depth = detection.firstRead() && creator.isPresent() ? creator.get().depth() + 1 : 0;
        if (depth > Firings.MAX_CHAIN && creator.get().conversationId() != null && !outcome.fires().isEmpty()) {
            conversationIds.add(creator.get().conversationId());
        }
        if (opened != null) {
            conversationIds.add(opener.orElseThrow().id());
        }
        conversationIds.forEach(id -> conversationLock.lock(companyId, id));

        for (TriggerInfo trigger : outcome.missed()) {
            if (locked.containsKey(trigger.id())) {
                store.countMissed(trigger.id(), 1);
            }
        }
        int fired = 0;
        boolean chainStopped = false;
        Set<UUID> firedByClose = new LinkedHashSet<>();
        for (TriggerEvaluator.Match match : outcome.fires()) {
            TriggerInfo trigger = locked.get(match.trigger().id());
            if (trigger == null) {
                continue;
            }
            Firings.Fired result = firings.fire(new Firings.SubjectEvent(trigger, pass.systemId(), subject,
                    match.event(), depth, pass.account(), null, null, null));
            if (result.outcome() != null) {
                fired++;
                chainStopped |= result.outcome() == com.flowtivo.tinfirm.trigger.FiringOutcome.SKIPPED_CHAIN;
                if (match.event().event() == TriggerEvent.CLOSED && result.conversationId() != null) {
                    firedByClose.add(result.conversationId());
                }
            }
            else {
                log.debug("Trigger {} did not fire on {}: {}", trigger.id(), subject.key(), result.stopped());
            }
        }
        if (opened != null && heardByOpener(pass, subject, opened, opener.orElseThrow().id(), detection)) {
            fired++;
        }
        if (chainStopped && creator.isPresent() && creator.get().conversationId() != null) {
            conversations.post(companyId, creator.get().conversationId(), subject.key() + " was created by this "
                    + "conversation at the end of a chain of " + Firings.MAX_CHAIN + " triggered conversations, so it "
                    + "started no trigger.");
        }
        if (commented || !detection.heard().isEmpty()) {
            // The new comments in every trigger conversation open on the subject, oldest first: while questions are
            // open, the first answers them all (§5.8, §11 point 4). What another agent wrote answers none.
            for (TriggerInfo trigger : locked.values()) {
                Optional<ConversationInfo> open = conversations.openOnSubject(companyId, trigger.id(), subject.id());
                if (open.isEmpty()) {
                    continue;
                }
                List<SystemPolls.Comment> comments = new ArrayList<>(detection.newComments());
                Set<String> agents = new LinkedHashSet<>();
                heard.apply(trigger).stream().map(EventDetector.Event::comment).filter(Objects::nonNull)
                    .forEach(comment -> {
                        comments.add(comment);
                        agents.add(comment.id());
                    });
                comments.sort(Comparator.comparingLong(SystemPolls.Comment::order));
                for (SystemPolls.Comment comment : comments) {
                    conversations.external(companyId, open.get().id(), Firings.external(comment,
                            !agents.contains(comment.id())));
                }
            }
        }
        // Beside people's comments, in the shadow conversations open on the subject before this pass, so that their
        // proposals stand beside what people did; before a close ends them.
        if (!observations.isEmpty()) {
            for (UUID conversationId : new TreeSet<>(openOf.values())) {
                shadows.observed(companyId, conversationId, observations);
            }
        }
        if (closed) {
            // §5.6: the conversations the close did not fire end now; those it fired end once their turn ended.
            for (TriggerInfo trigger : locked.values()) {
                conversations.openOnSubject(companyId, trigger.id(), subject.id())
                    .filter(conversation -> !firedByClose.contains(conversation.id()))
                    .ifPresent(conversation -> conversations.end(companyId, conversation.id(),
                            ConversationInfo.EndedReason.SUBJECT_CLOSED, null));
            }
        }
        if (previous != null) {
            store.updateSnapshot(pass.pollId(), SubjectSnapshot.of(subject, previous,
                    creator.map(PollStore.Creator::depth).orElse(null), pass.readAt()));
        }
        return new Handled(detection.events().size(), fired, true);
    }

    /**
     * The open conversation of a trigger that opened the change request, when another trigger's agent did something to
     * it; empty else.
     */
    private Optional<ConversationInfo> opener(UUID companyId, Optional<PollStore.Creator> creator,
            EventDetector.Detection detection) {
        if (detection.heard().isEmpty()) {
            return Optional.empty();
        }
        return creator.map(PollStore.Creator::conversationId)
            .flatMap(conversationId -> allConversations.find(companyId, conversationId))
            .filter(conversation -> conversation.open() && conversation.triggerId() != null);
    }

    /**
     * Other agents' new comments on the change request, for the conversation that opened it (ADR-0140): the last one is
     * its next turn, and those before it are stored for that turn. Nothing for a trigger that does not hear their
     * triggers, that was armed after them, or that heard them through another poll. Answers whether it fired.
     */
    private boolean heardByOpener(Pass pass, SystemPolls.Subject subject, TriggerInfo trigger, UUID conversationId,
            EventDetector.Detection detection) {
        List<EventDetector.Event> comments = detection.heardBy(trigger).stream()
            .filter(event -> event.comment() != null && !event.changedAt().isBefore(trigger.armedAt())
                    && !store.heardSince(trigger.id(), subject.id(), event.changedAt()))
            .toList();
        if (comments.isEmpty()) {
            return false;
        }
        EventDetector.Event last = comments.getLast();
        if (last.changedAt().isBefore(pass.now().minus(pass.catchUp()))) {
            store.countMissed(trigger.id(), 1);
            return false;
        }
        Firings.Fired result = firings.fire(new Firings.SubjectEvent(trigger, pass.systemId(), subject, last, 0,
                pass.account(), null, null, conversationId));
        if (result.outcome() == null) {
            log.debug("Trigger {} did not take a comment on {}: {}", trigger.id(), subject.key(), result.stopped());
            return false;
        }
        for (EventDetector.Event event : comments.subList(0, comments.size() - 1)) {
            conversations.external(pass.companyId(), conversationId, Firings.external(
                    Objects.requireNonNull(event.comment()), false));
        }
        return true;
    }
}
