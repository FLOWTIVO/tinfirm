package com.flowtivo.tinfirm.assistant.internal;

import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import com.flowtivo.tinfirm.conversation.ConversationInfo;
import com.flowtivo.tinfirm.conversation.Conversations;
import com.flowtivo.tinfirm.conversation.InboxItems;
import com.flowtivo.tinfirm.shared.api.model.DraftSource;
import com.flowtivo.tinfirm.shared.api.model.InboxDrafts;
import com.flowtivo.tinfirm.shared.api.model.InboxItem;
import com.flowtivo.tinfirm.shared.api.model.InboxItemKind;

/**
 * The inbox's {@code DRAFTS} items (ADR-0132, CONVENTIONS §15.38), computed when the inbox is read: the drafts that
 * wait for the caller, one item for each AI client that proposed some, each conversation with the Setup assistant and
 * the files they imported, since its oldest. The caller is the one to act, so it is not dismissible: it leaves once each draft is applied or
 * discarded, or was swept.
 */
@Component
class DraftInbox implements InboxItems {

    private static final int TITLES = 3;

    private final DraftStore store;

    private final Conversations conversations;

    DraftInbox(DraftStore store, Conversations conversations) {
        this.store = store;
        this.conversations = conversations;
    }

    @Override
    @Transactional(readOnly = true)
    public List<Item> itemsFor(Caller caller, int limit) {
        if (caller.principalId() == null) {
            return List.of();
        }
        Map<Object, List<DraftStore.Row>> bySource = new LinkedHashMap<>();
        for (DraftStore.Row row : store.waitingFor(caller.companyId(), caller.principalId())) {
            // A UUID, a source and a name never equal one another, so they never share a group.
            Object source = row.conversationId() != null ? row.conversationId()
                    : row.imported() ? DraftSource.IMPORT : String.valueOf(row.clientName());
            bySource.computeIfAbsent(source, key -> new ArrayList<>()).add(row);
        }
        return bySource.values().stream().limit(limit).map(rows -> item(caller.companyId(), rows)).toList();
    }

    private Item item(UUID companyId, List<DraftStore.Row> rows) {
        DraftStore.Row oldest = rows.getFirst();
        InboxDrafts drafts = new InboxDrafts(DraftService.source(oldest), rows.size(),
                rows.stream().limit(TITLES).map(DraftStore.Row::title).toList(), oldest.id())
            .clientName(oldest.clientName())
            .conversationId(oldest.conversationId())
            .conversationTitle(oldest.conversationId() == null ? null
                    : conversations.find(companyId, oldest.conversationId()).map(ConversationInfo::title).orElse(null));
        return new Item(oldest.createdAt(), new InboxItem(InboxItemKind.DRAFTS,
                oldest.createdAt().atOffset(ZoneOffset.UTC))
            .drafts(drafts)
            .noticeKey(InboxItems.key(InboxItemKind.DRAFTS, oldest.id()))
            .dismissible(false));
    }
}
