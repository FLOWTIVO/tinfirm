package com.flowtivo.tinfirm.agent;

import java.util.List;
import java.util.UUID;

import org.jspecify.annotations.Nullable;

/**
 * Port: the triggers that use an agent (ADR-0122), implemented by the trigger module, so that an access review shows
 * them before something is removed from the agent. In the caller's transaction and tenant context.
 */
public interface AgentTriggers {

    /** The live triggers whose agent this is, by name. */
    List<Use> using(UUID companyId, UUID agentId);

    /**
     * A trigger that uses the agent.
     *
     * @param authorPrincipalId its author, who sees it
     * @param teamGroupId       its team, whose members see it; null for the author alone
     */
    record Use(UUID id, String name, boolean paused, UUID authorPrincipalId, @Nullable UUID teamGroupId) {
    }
}
