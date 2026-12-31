package com.flowtivo.tinfirm.agent.internal;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import com.flowtivo.tinfirm.agent.AgentCandidates;
import com.flowtivo.tinfirm.agent.AgentInfo;
import com.flowtivo.tinfirm.shared.api.model.AgentTestChange;

/** {@link AgentCandidates} over the agent's own rules ({@link AgentService#candidate}) and their store. */
@Component
class AgentCandidatesImpl implements AgentCandidates {

    private final AgentService agents;

    private final CandidateStore store;

    AgentCandidatesImpl(AgentService agents, CandidateStore store) {
        this.agents = agents;
        this.store = store;
    }

    @Override
    public AgentInfo requireEditable(UUID companyId, UUID agentId) {
        return agents.requireEditor(companyId, agentId);
    }

    @Override
    public Candidate make(UUID companyId, UUID agentId, @Nullable AgentTestChange change) {
        return agents.candidate(companyId, agentId, change);
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<Candidate> find(UUID companyId, UUID candidateId) {
        return store.find(companyId, candidateId).map(CandidateStore.Row::candidate);
    }

    @Override
    @Transactional(readOnly = true)
    public List<Candidate> findAll(UUID companyId, List<UUID> candidateIds) {
        return store.findAll(companyId, candidateIds).stream().map(CandidateStore.Row::candidate).toList();
    }
}
