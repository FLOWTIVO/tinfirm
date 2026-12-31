package com.flowtivo.tinfirm.company;

import java.util.UUID;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.shared.api.model.GroupPage;

/**
 * The company's groups for the caller's AI client (the MCP endpoint, ADR-0132): the Groups API's list, with its rules
 * and its DTO, through the same service. It names the groups an agent is shared with and a trigger's team.
 */
public interface GroupReads {

    /** {@code listGroups}: the company's groups by name, each with how many members it has, a page. */
    GroupPage list(UUID companyId, @Nullable Integer limit, @Nullable String cursor);
}
