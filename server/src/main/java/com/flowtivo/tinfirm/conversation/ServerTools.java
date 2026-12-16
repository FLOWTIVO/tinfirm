package com.flowtivo.tinfirm.conversation;

import java.util.List;
import java.util.UUID;

import com.flowtivo.tinfirm.agent.EffectiveSettings;
import com.flowtivo.tinfirm.run.ActiveRun;
import com.flowtivo.tinfirm.runner.RunnerMessages;

import tools.jackson.databind.JsonNode;

/**
 * Tools that Tinfirm answers itself in a conversation's run, which another module offers (ADR-0127: the Setup
 * assistant's), as the memory tools are answered (ADR-0063): listed in {@code run.assign.tools} after the memory
 * tools and before the systems' tools, and called through the run's platform requests. Their names have no
 * underscore, so no system's tool ({@code {handle}_{tool}}) is named like them, and none is a memory tool's.
 */
public interface ServerTools {

    /**
     * The tools the conversation's turn lists; empty when the module offers none to it. In the caller's transaction,
     * in the conversation's company.
     */
    List<RunnerMessages.ToolSpec> specs(ConversationInfo conversation, EffectiveSettings settings);

    /** Whether the name is one of the module's tools. */
    boolean handles(String name);

    /**
     * A call of one of the module's tools, outside any transaction: its answer. The arguments are a JSON object. A
     * request sent again (by its run and request id) does nothing twice: a write answers what its first request did,
     * and a read may read again, as the memory tools' {@code recall} does (ADR-0063).
     */
    RunnerMessages.RunRequestAck call(ActiveRun run, UUID requestId, String name, JsonNode arguments);
}
