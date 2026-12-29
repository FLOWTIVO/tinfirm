package com.flowtivo.tinfirm.assistant.internal;

import java.util.UUID;

import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.principal.PrincipalDependents;
import com.flowtivo.tinfirm.shared.retention.PersonContent;

/**
 * The drafts a person's AI clients proposed (ADR-0132) go with the person: when they leave the company, and with their
 * erasure. The Setup assistant's go with their conversations ({@link DraftSweep}, V102's cascade).
 */
@Component
class DraftsOfPeople implements PrincipalDependents, PersonContent {

    private final DraftStore store;

    DraftsOfPeople(DraftStore store) {
        this.store = store;
    }

    @Override
    public void principalDeleting(UUID companyId, UUID principalId) {
        // A service identity has no AI client.
    }

    @Override
    public void memberLeaving(UUID companyId, UUID principalId, UUID userId) {
        store.deleteOfClients(companyId, principalId);
    }

    @Override
    public String kind() {
        return "drafts";
    }

    @Override
    public long erase(UUID companyId, UUID principalId) {
        return store.deleteOfClients(companyId, principalId);
    }

    @Override
    public long count(UUID companyId, UUID principalId) {
        return store.countOfClients(companyId, principalId);
    }
}
