package com.flowtivo.tinfirm.agent.internal;

import java.util.Map;
import java.util.Set;
import java.util.UUID;

import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.system.SystemAgents;

/** Tells the system module how many agents each of its systems is set up for. */
@Component
@RequiredArgsConstructor
class AgentsOfSystems implements SystemAgents {

    private final AgentStore store;

    @Override
    public Map<UUID, Integer> count(UUID companyId, Set<UUID> systemIds) {
        return store.countBySystem(companyId, systemIds);
    }
}
