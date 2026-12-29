package com.flowtivo.tinfirm.shared.retention;

import java.util.UUID;

/**
 * What a module keeps for one person of a company outside their conversations (ADR-0132): the port through which the
 * governance module deletes it when an OWNER erases that person ({@link IdentityContent} is the same for the words of
 * someone outside Tinfirm). A module never depends on the governance module. Runs in the caller's transaction and
 * tenant context, after the conversations were locked (CONVENTIONS §10, the lock order).
 */
public interface PersonContent {

    /** The kind, as the erasure's counts name it ({@code drafts}). */
    String kind();

    /** Deletes what the module keeps for the person; answers how much it was. */
    long erase(UUID companyId, UUID principalId);

    /** What {@link #erase} would delete now, changing nothing: for the erasure's preview. */
    long count(UUID companyId, UUID principalId);
}
