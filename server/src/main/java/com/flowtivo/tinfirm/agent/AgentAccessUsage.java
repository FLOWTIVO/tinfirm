package com.flowtivo.tinfirm.agent;

import java.util.UUID;

/**
 * What an agent used of what it can reach (ADR-0122, CONVENTIONS §15.30): the small aggregate of the audit log's
 * {@code tool.called} and {@code run.finished} events that an agent's access review reads, so that no page scans the
 * chain. Each method is called beside the audit record it counts, in its transaction and tenant context, and counts
 * one use on the current UTC day. The counts are written when the transaction commits, after every other row it locks
 * but the audit chain's head, and in one fixed order, so that two transactions never wait on each other's usage rows.
 */
public interface AgentAccessUsage {

    /** A tool call of the agent that reached its system: beside {@code tool.called}. */
    void toolCalled(UUID companyId, UUID agentId, UUID systemId, String tool);

    /** A run of the agent that pushed to the repository: beside {@code run.finished}. */
    void pushed(UUID companyId, UUID agentId, UUID systemId, UUID repositoryId);
}
