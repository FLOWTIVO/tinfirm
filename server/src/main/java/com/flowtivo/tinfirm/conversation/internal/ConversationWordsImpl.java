package com.flowtivo.tinfirm.conversation.internal;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import com.flowtivo.tinfirm.agent.AgentInfo;
import com.flowtivo.tinfirm.agent.Agents;
import com.flowtivo.tinfirm.agent.EffectiveSettings;
import com.flowtivo.tinfirm.agent.Settings;
import com.flowtivo.tinfirm.conversation.ConversationInfo;
import com.flowtivo.tinfirm.conversation.ConversationWords;
import com.flowtivo.tinfirm.conversation.Conversations;
import com.flowtivo.tinfirm.conversation.TriggerAudience;
import com.flowtivo.tinfirm.shared.text.Texts;
import com.flowtivo.tinfirm.system.RepositoryInfo;
import com.flowtivo.tinfirm.system.Systems;

/** {@link ConversationWords}, from the conversation's messages, its agent's settings and its trigger (ADR-0142). */
@Component
class ConversationWordsImpl implements ConversationWords {

    private final Conversations conversations;

    private final ConversationStore store;

    private final DecisionStore decisions;

    private final Agents agents;

    private final Settings settings;

    private final TriggerPorts triggers;

    private final Systems systems;

    ConversationWordsImpl(Conversations conversations, ConversationStore store, DecisionStore decisions, Agents agents,
            Settings settings, TriggerPorts triggers, Systems systems) {
        this.conversations = conversations;
        this.store = store;
        this.decisions = decisions;
        this.agents = agents;
        this.settings = settings;
        this.triggers = triggers;
        this.systems = systems;
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public Optional<Words> of(UUID companyId, UUID conversationId) {
        return conversations.find(companyId, conversationId).map(this::words);
    }

    private Words words(ConversationInfo conversation) {
        UUID companyId = conversation.companyId();
        AgentInfo agent = agents.find(companyId, conversation.agentId()).orElse(null);
        String instructions = agent != null ? agent.instructions() : null;
        String added = null;
        EffectiveSettings effective = agent != null && agent.deletedAt() == null ? effective(conversation) : null;
        if (effective != null) {
            instructions = effective.agent().instructions();
            added = effective.instructions();
        }
        List<Said> said = new ArrayList<>();
        List<ConversationStore.MessageRow> newest = store.recentMessages(companyId, conversation.id(), NEWEST);
        // What the person asked for first is what the conversation is about, however long it became.
        store.firstOfPerson(companyId, conversation.id())
            .filter(first -> newest.stream().noneMatch(message -> message.id().equals(first.id())))
            .ifPresent(first -> add(said, first));
        newest.forEach(message -> add(said, message));
        return new Words(conversation, agent != null ? agent.name() : null, cut(instructions), cut(added),
                cut(triggers.trigger(companyId, conversation.triggerId())
                    .map(TriggerAudience.TriggerView::instruction)
                    .orElse(null)), said);
    }

    /** The settings its turns use; null when there are none any more (its trigger's went, a member left). */
    private @Nullable EffectiveSettings effective(ConversationInfo conversation) {
        try {
            return settings.effective(conversation.companyId(), conversation.agentId(), conversation.settingsOwner());
        }
        catch (IllegalArgumentException ex) {
            return null;
        }
    }

    private static void add(List<Said> said, ConversationStore.MessageRow message) {
        if (message.purgedAt() != null) {
            return;
        }
        Speaker by = switch (message.kind()) {
            case "PERSON" -> Speaker.PERSON;
            case "AGENT" -> Speaker.AGENT;
            case "EXTERNAL" -> Speaker.OUTSIDE;
            default -> null;
        };
        if (by != null) {
            said.add(new Said(by, Texts.ellipsis(message.body(), MAX_MESSAGE)));
        }
    }

    private static @Nullable String cut(@Nullable String text) {
        return Texts.ellipsis(Texts.stripToNull(text), MAX_INSTRUCTIONS);
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public List<AccessRequest> accessRequests(UUID companyId, UUID runId) {
        return decisions.accessRequestsOf(companyId, runId).stream()
            .filter(row -> row.subject() != null)
            .map(row -> new AccessRequest(row.requireSubject().host(), repository(companyId,
                    row.requireSubject().repositoryId()), row.reason()))
            .toList();
    }

    private @Nullable String repository(UUID companyId, @Nullable UUID repositoryId) {
        return repositoryId == null ? null : systems.repository(companyId, repositoryId)
            .map(RepositoryInfo::name)
            .orElse("a removed repository");
    }
}
