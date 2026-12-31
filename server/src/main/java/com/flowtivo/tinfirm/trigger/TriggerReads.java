package com.flowtivo.tinfirm.trigger;

import java.util.UUID;

import org.jspecify.annotations.Nullable;

import com.flowtivo.tinfirm.shared.api.model.AgentSettings;
import com.flowtivo.tinfirm.shared.api.model.Trigger;
import com.flowtivo.tinfirm.shared.api.model.TriggerChoices;
import com.flowtivo.tinfirm.shared.api.model.TriggerFiringPage;
import com.flowtivo.tinfirm.shared.api.model.TriggerPage;
import com.flowtivo.tinfirm.shared.api.model.TriggerPreview;
import com.flowtivo.tinfirm.shared.api.model.TriggerPreviewRequest;

/**
 * Triggers for the caller's AI client (the MCP endpoint, ADR-0045): the reads of the Triggers API, with its inputs,
 * its DTOs and its rules, through the same service (T15): the caller sees the triggers whose author or team they are,
 * and OWNER and ADMIN every trigger; anyone else gets 404 for a trigger, never 403. Nothing here creates, changes,
 * pauses or runs a trigger: a client proposes a change as a draft (ADR-0132).
 */
public interface TriggerReads {

    /** {@code listTriggers}: the triggers the caller sees, by name, filtered, a page. */
    TriggerPage list(UUID companyId, Filter filter, @Nullable Integer limit, @Nullable String cursor);

    /** {@code getTrigger}: the trigger in full, as the caller sees it. */
    Trigger get(UUID companyId, UUID triggerId);

    /** {@code getTriggerSettings}: the trigger's settings of its agent (its model access among them). */
    AgentSettings settings(UUID companyId, UUID triggerId);

    /**
     * {@code getTriggerChoices}: whose accounts and budget a trigger of the agent, with this source system, may use:
     * the caller and the service identities they may use, each with its account on every system the trigger needs, and
     * its budget. {@code 403 AGENT_NOT_USABLE} for an agent the caller may not use.
     */
    TriggerChoices choices(UUID companyId, UUID agentId, @Nullable UUID systemId);

    /**
     * {@code previewTrigger}: what the save of the trigger, new or changed, would make, and its refusals; stores
     * nothing. A {@code CHANNEL} trigger's channels are looked up at the chat system, outside any transaction.
     */
    TriggerPreview preview(UUID companyId, TriggerPreviewRequest request);

    /** {@code listTriggerFirings}: its firings, newest first, a page. */
    TriggerFiringPage firings(UUID companyId, UUID triggerId, @Nullable Integer limit, @Nullable String cursor);

    /**
     * The filters of {@code listTriggers}.
     *
     * @param accountHolderPrincipalId the triggers whose accounts' table holds an account of that principal
     */
    record Filter(@Nullable UUID systemId, @Nullable UUID agentId, @Nullable UUID authorId,
            @Nullable UUID teamGroupId, @Nullable TriggerStatus status, @Nullable UUID accountHolderPrincipalId) {
    }
}
