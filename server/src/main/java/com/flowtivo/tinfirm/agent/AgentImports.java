package com.flowtivo.tinfirm.agent;

import java.util.List;
import java.util.UUID;

import com.flowtivo.tinfirm.shared.api.model.AgentCreateRequest;
import com.flowtivo.tinfirm.shared.api.model.AgentDefinitionRequest;

/**
 * An agent's file (ADR-0139) as a request of this company, for whoever stores it as a draft: what the file names is
 * found among what the caller sees here. Each reads as the caller, in the caller's transaction, and stores nothing. A
 * text that is no agent's file is {@code 400 VALIDATION_FAILED} with the reason.
 */
public interface AgentImports {

    /**
     * A new agent, under a name that is free.
     *
     * @param notes what was left out or changed, and what the file asks its reader to do, a sentence each
     */
    record NewAgent(AgentCreateRequest request, List<String> notes) {
    }

    /**
     * A change of an agent of the caller's: the parts that the file holds, but its name and handle.
     *
     * @param notes as {@link NewAgent#notes}
     */
    record Change(AgentDefinitionRequest request, List<String> notes) {
    }

    NewAgent newAgent(UUID companyId, String text);

    /** The agent is one that the caller sees; whoever stores the draft checks that they may edit it. */
    Change change(UUID companyId, UUID agentId, String text);
}
