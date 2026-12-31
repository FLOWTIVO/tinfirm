package com.flowtivo.tinfirm.conversation.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.util.List;

import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import com.flowtivo.tinfirm.conversation.InboxItems;
import com.flowtivo.tinfirm.shared.api.model.InboxItem;
import com.flowtivo.tinfirm.shared.api.model.InboxItemKind;
import com.flowtivo.tinfirm.shared.api.model.InboxToolsChanged;
import com.flowtivo.tinfirm.system.ChangedTools;
import com.flowtivo.tinfirm.system.Systems;

/**
 * The inbox's {@code TOOLS_CHANGED} items (ADR-0134, CONVENTIONS §15.40), computed when the inbox is read: one for each
 * MCP server with confirmed tools that changed on the server, for whoever confirms them again, which is an OWNER or
 * ADMIN for a company's server and its owner for a personal one. The reader is the one to act, so it is not
 * dismissible: it leaves once each of the tools is confirmed again, switched off, or gone from the server. The system
 * module raises them; it is below this one, so the port is implemented here.
 */
@Component
class ChangedToolsInbox implements InboxItems {

    private final Systems systems;

    ChangedToolsInbox(Systems systems) {
        this.systems = systems;
    }

    @Override
    @Transactional(readOnly = true)
    public List<Item> itemsFor(Caller caller, int limit) {
        return systems.changedTools(caller.companyId(), caller.admin(), caller.principalId(), limit)
            .stream()
            .map(ChangedToolsInbox::item)
            .toList();
    }

    private static Item item(ChangedTools changed) {
        return new Item(changed.since(), new InboxItem(InboxItemKind.TOOLS_CHANGED, ts(changed.since()))
            .toolsChanged(new InboxToolsChanged(changed.systemId(), changed.systemName(), changed.personal(),
                    changed.count(), changed.names()))
            .noticeKey(InboxItems.key(InboxItemKind.TOOLS_CHANGED, changed.systemId(), changed.since()))
            .dismissible(false));
    }
}
