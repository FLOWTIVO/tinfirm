package com.flowtivo.tinfirm.agent;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.shared.api.model.Agent;
import com.flowtivo.tinfirm.shared.api.model.AgentHostInput;
import com.flowtivo.tinfirm.shared.api.model.AgentPage;
import com.flowtivo.tinfirm.shared.api.model.AgentReadiness;
import com.flowtivo.tinfirm.shared.api.model.AgentRepositoryInput;
import com.flowtivo.tinfirm.shared.api.model.AgentSkillInput;
import com.flowtivo.tinfirm.shared.api.model.AgentSystemInput;

/**
 * The agent module's public reads as the current user (the package 6 contract, §2.2, §5.7): the REST API's
 * {@code GET /agents}, {@code GET /agents/{agentId}} and {@code GET /agents/{agentId}/readiness}, which the app's
 * controller and the MCP endpoint share. Each authorises the caller for the company first, in a transaction of its
 * own, and answers the REST API's DTOs; an agent the caller does not see is {@code 404}.
 */
public interface AgentReads {

    /** {@code GET /agents}: with {@code usable}, only the agents the caller may start a conversation with. */
    AgentPage list(UUID companyId, @Nullable Boolean usable, @Nullable Integer limit, @Nullable String cursor);

    /** {@code GET /agents/{agentId}}. */
    Agent get(UUID companyId, UUID agentId);

    /**
     * {@code GET /agents/{agentId}/readiness} ({@code Agents.readiness}, the package 6 contract, §2.2): before a
     * conversation, and storing nothing, the caller's settings in effect, who would pay, how each system would bind
     * and whether a runner host could run it.
     */
    AgentReadiness readiness(UUID companyId, UUID agentId);

    /** The live agent with the handle ({@code dev} or {@code @dev}, ignoring case) that the caller sees. */
    Optional<UUID> idOfHandle(UUID companyId, String handle);

    /**
     * Whether the agent's editor would take the name, systems, repositories and hosts, by the rules of its Save,
     * storing nothing: a draft is checked with it (ADR-0132), so that whoever drafts hears of a name that is taken, a
     * tool a system does not serve or a repository whose code host is missing, not the person who applies it. A
     * refusal is the operation's own.
     *
     * @param agentId      the agent that would change, or null for a new agent
     * @param name         null: as the agent has it
     * @param systems      null: as the agent has them
     * @param repositories null: as the agent has them
     * @param hosts        null: as the agent has them
     */
    void checkDefinition(UUID companyId, @Nullable UUID agentId, @Nullable String name,
            @Nullable List<AgentSystemInput> systems, @Nullable List<AgentRepositoryInput> repositories,
            @Nullable List<AgentHostInput> hosts);

    /**
     * Whether the agent, or a new one without {@code agentId}, would take the skills by the rules of
     * {@code PUT /agents/{agentId}/skills}, storing nothing: each is one the caller sees in the library, at a version
     * it has. A refusal is the operation's own.
     */
    void checkSkills(UUID companyId, @Nullable UUID agentId, List<AgentSkillInput> skills);
}
