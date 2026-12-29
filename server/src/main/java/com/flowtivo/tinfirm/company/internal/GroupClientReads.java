package com.flowtivo.tinfirm.company.internal;

import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.company.GroupReads;
import com.flowtivo.tinfirm.shared.api.model.GroupPage;

/** {@link GroupReads} over the service the REST controller calls. */
@Component
class GroupClientReads implements GroupReads {

    private final GroupService groups;

    GroupClientReads(GroupService groups) {
        this.groups = groups;
    }

    @Override
    public GroupPage list(UUID companyId, @Nullable Integer limit, @Nullable String cursor) {
        return groups.list(companyId, limit, cursor);
    }
}
