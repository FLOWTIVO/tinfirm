package com.flowtivo.tinfirm.governance.internal;

import java.time.ZoneOffset;
import java.util.List;

import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import com.flowtivo.tinfirm.agent.AccessReviews;
import com.flowtivo.tinfirm.conversation.InboxItems;
import com.flowtivo.tinfirm.shared.api.model.InboxAccessReview;
import com.flowtivo.tinfirm.shared.api.model.InboxItem;
import com.flowtivo.tinfirm.shared.api.model.InboxItemKind;

/**
 * The inbox's {@code ACCESS_REVIEW} items (ADR-0122, CONVENTIONS §15.30), computed when the inbox is read: an agent
 * whose access review is due, for its owner while they can act, and for OWNER and ADMIN when they cannot: an agent
 * without an owner (its owner left), or whose owner is suspended or a Viewer. The caller is the one to act, so it is
 * not dismissible: it leaves once someone who may edit the agent marks it reviewed.
 */
@Component
class AccessReviewInbox implements InboxItems {

    private final AccessReviews reviews;

    AccessReviewInbox(AccessReviews reviews) {
        this.reviews = reviews;
    }

    @Override
    @Transactional(readOnly = true)
    public List<Item> itemsFor(Caller caller, int limit) {
        return reviews.due(caller.companyId(), caller.principalId(), caller.admin(), limit)
            .stream()
            .map(due -> new Item(due.dueAt(), new InboxItem(InboxItemKind.ACCESS_REVIEW,
                    due.dueAt().atOffset(ZoneOffset.UTC))
                .accessReview(new InboxAccessReview(due.agentId(), due.name(), due.dueAt().atOffset(ZoneOffset.UTC))
                    .lastReviewedAt(due.lastReviewedAt() != null ? due.lastReviewedAt().atOffset(ZoneOffset.UTC)
                            : null))
                .noticeKey(InboxItems.key(InboxItemKind.ACCESS_REVIEW, due.agentId(), due.dueAt()))
                .dismissible(false)))
            .toList();
    }
}
