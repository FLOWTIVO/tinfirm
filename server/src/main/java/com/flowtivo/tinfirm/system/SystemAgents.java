package com.flowtivo.tinfirm.system;

import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** Port: the agents that may use a system, which the agent module holds and implements (ADR-0146). */
public interface SystemAgents {

    /**
     * How many of the company's agents each of the systems is set up for, by system; none for a system no agent uses.
     * In the company's tenant context.
     */
    Map<UUID, Integer> count(UUID companyId, Set<UUID> systemIds);
}
