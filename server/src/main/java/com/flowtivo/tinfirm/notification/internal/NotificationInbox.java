package com.flowtivo.tinfirm.notification.internal;

import java.time.Duration;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;

import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import com.flowtivo.tinfirm.agent.AgentInfo;
import com.flowtivo.tinfirm.agent.Agents;
import com.flowtivo.tinfirm.conversation.ConversationInfo;
import com.flowtivo.tinfirm.conversation.Conversations;
import com.flowtivo.tinfirm.conversation.InboxItems;
import com.flowtivo.tinfirm.conversation.TriggerAudience;
import com.flowtivo.tinfirm.shared.api.model.InboxConversation;
import com.flowtivo.tinfirm.shared.api.model.InboxItem;
import com.flowtivo.tinfirm.shared.api.model.InboxItemKind;
import com.flowtivo.tinfirm.shared.api.model.InboxNotification;
import com.flowtivo.tinfirm.shared.time.TimeSource;

/**
 * The inbox's {@code NOTIFICATION} items (ADR-0133): what agents told the caller in the last {@value #DAYS} days, each
 * with its conversation, until the caller dismisses it. One whose conversation the caller no longer sees, out of the
 * trigger's team since, is left out.
 */
@Component
class NotificationInbox implements InboxItems {

    static final int DAYS = 30;

    private final NotificationStore store;

    private final Conversations conversations;

    private final TriggerAudience triggers;

    private final Agents agents;

    private final TimeSource time;

    NotificationInbox(NotificationStore store, Conversations conversations, TriggerAudience triggers, Agents agents,
            TimeSource time) {
        this.store = store;
        this.conversations = conversations;
        this.triggers = triggers;
        this.agents = agents;
        this.time = time;
    }

    @Override
    @Transactional(readOnly = true)
    public List<Item> itemsFor(Caller caller, int limit) {
        if (caller.principalId() == null) {
            return List.of();
        }
        return store.to(caller.companyId(), caller.principalId(), time.now().minus(Duration.ofDays(DAYS)), limit)
            .stream()
            .map(row -> item(caller, row))
            .flatMap(Optional::stream)
            .toList();
    }

    private Optional<Item> item(Caller caller, NotificationStore.Row row) {
        return conversations.find(caller.companyId(), row.conversationId())
            .filter(conversation -> conversation.triggerId() != null
                    ? triggers.acts(caller.companyId(), caller.userId(), conversation.triggerId())
                    : caller.principalId() != null && caller.principalId().equals(conversation.personPrincipalId()))
            .map(conversation -> new Item(row.createdAt(), new InboxItem(InboxItemKind.NOTIFICATION,
                    row.createdAt().atOffset(ZoneOffset.UTC))
                .conversation(conversation(conversation))
                .notification(new InboxNotification(row.id(), row.message()).title(row.title()))
                .noticeKey(InboxItems.key(InboxItemKind.NOTIFICATION, row.id()))
                .dismissible(true)));
    }

    private InboxConversation conversation(ConversationInfo conversation) {
        return new InboxConversation(conversation.id(), conversation.key(), conversation.title(),
                conversation.agentId())
            .agentName(agents.find(conversation.companyId(), conversation.agentId()).map(AgentInfo::name).orElse(null))
            .shadow(conversation.shadow())
            .securityLevel(conversation.securityLevel().api());
    }
}
