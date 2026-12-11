package com.flowtivo.tinfirm.agent;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import org.jspecify.annotations.Nullable;

/**
 * The access reviews that are due (ADR-0122, CONVENTIONS §15.30), for the inbox. In the caller's transaction and
 * tenant context.
 */
public interface AccessReviews {

    /**
     * The live agents that reach something and whose review is due now, for one reader of the inbox, the longest
     * overdue first, at most {@code limit}: those the reader owns, while they can act (an active member who is no
     * Viewer); and for an admin those whose owner cannot: an agent without an owner, or whose owner is suspended or a
     * Viewer.
     *
     * @param principalId the reader's principal; null for none (an instance admin who is not a member)
     * @param admin       OWNER, ADMIN, or an instance admin acting in the company
     */
    List<Due> due(UUID companyId, @Nullable UUID principalId, boolean admin, int limit);

    /**
     * An agent whose review is due.
     *
     * @param dueAt          since when
     * @param lastReviewedAt the last review; null for none
     */
    record Due(UUID agentId, String name, @Nullable UUID ownerPrincipalId, Instant dueAt,
            @Nullable Instant lastReviewedAt) {
    }
}
