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
     * The live agents that reach something and whose review is due now, the longest overdue first, at most
     * {@code limit}: those the principal owns, and with {@code unowned} those without an owner, which are the admins'.
     *
     * @param ownerPrincipalId the owner; null for none (an instance admin who is not a member)
     */
    List<Due> due(UUID companyId, @Nullable UUID ownerPrincipalId, boolean unowned, int limit);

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
