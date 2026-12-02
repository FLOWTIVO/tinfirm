package com.flowtivo.tinfirm.run;

import java.util.Collection;
import java.util.Map;
import java.util.UUID;

import com.flowtivo.tinfirm.shared.api.model.RunCost;

/**
 * Port: what runs cost, as the caller sees spend (ADR-0121; the package 6 contract, §5.2, G1), which the Runs API shows
 * as {@code Run.cost}: a settled run's spend; until it settles, for a run paid by a budget, an estimate the server
 * calculates, the relay's count so far at the gateway's prices; never the runtime's own figure. Looked up when used, so
 * that the run module depends on none of its implementations; the governance module serves it, in the scope in which
 * it serves {@code Conversation.cost}. Runs in the caller's tenant context and transaction, for the request's user;
 * without one it answers nothing.
 */
public interface RunCosts {

    /**
     * The cost of each of the runs, all of one company, by the run's id. A run whose spend the caller does not see is
     * absent, and so is a run paid by a budget that the relay passed no request of yet.
     */
    Map<UUID, RunCost> of(UUID companyId, Collection<RunInfo> runs);
}
