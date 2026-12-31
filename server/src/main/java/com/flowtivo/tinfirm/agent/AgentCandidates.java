package com.flowtivo.tinfirm.agent;

import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.shared.api.model.AgentTestChange;

/**
 * What the tests of an agent run (ADR-0138; CONVENTIONS §15.44): the agent as it is, or with a change that nobody
 * saved, by the rules of the editor's Save, kept beside the agent's versions and never one of them. The turns of a
 * test's conversation use it through {@link SettingsOwner.Candidate}. For the conversation module, which keeps the test
 * cases. Runs in the caller's transaction and tenant context, as the current user.
 */
public interface AgentCandidates {

    /**
     * The live agent, for a caller who may edit it: {@code 404} to whoever does not see it, {@code 403
     * AGENT_NOT_EDITABLE} to whoever only sees it, and for a built-in agent, which nobody edits.
     */
    AgentInfo requireEditable(UUID companyId, UUID agentId);

    /**
     * Keeps the agent as it is now with the change over it, for the caller who may edit it ({@link #requireEditable}).
     * The refusals are those of the operations that would save each part ({@code updateAgent}, {@code
     * replaceAgentSystems}, …). The agent stays as it is: no version, no widening, nothing to accept.
     *
     * @param change null, or the parts to change; an absent part is the agent's
     */
    Candidate make(UUID companyId, UUID agentId, @Nullable AgentTestChange change);

    Optional<Candidate> find(UUID companyId, UUID candidateId);

    /** {@link #find} of several, in no order. */
    List<Candidate> findAll(UUID companyId, List<UUID> candidateIds);

    /** A part of an agent that a change may touch. */
    enum Part {
        INSTRUCTIONS, SYSTEMS, REPOSITORIES, HOSTS, SKILLS
    }

    /**
     * What a start of tests ran.
     *
     * @param baseVersion the agent's version then
     * @param changed     the parts that differ from it; empty for the agent as it was
     */
    record Candidate(UUID id, UUID agentId, int baseVersion, List<Part> changed, Instant createdAt) {

        public Candidate {
            Objects.requireNonNull(id, "id");
            changed = List.copyOf(changed);
        }
    }
}
