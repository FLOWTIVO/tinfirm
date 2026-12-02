package com.flowtivo.tinfirm.governance.internal;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.conversation.ConversationInfo;
import com.flowtivo.tinfirm.conversation.Conversations;
import com.flowtivo.tinfirm.model.ModelAccessChoice;
import com.flowtivo.tinfirm.model.ModelRelay;
import com.flowtivo.tinfirm.model.SpendLogs;
import com.flowtivo.tinfirm.run.RunCosts;
import com.flowtivo.tinfirm.run.RunInfo;
import com.flowtivo.tinfirm.shared.api.model.RunCost;
import com.flowtivo.tinfirm.shared.api.model.RunCostSource;
import com.flowtivo.tinfirm.shared.security.CurrentActor;

/**
 * The run module's port {@link RunCosts} (ADR-0121). A settled run's cost is its {@code run_spend}, its
 * {@code GATEWAY} and {@code RELAY} rows' cost, as {@link ConversationSpend} counts a conversation's. Until it settles,
 * a run paid by a budget has an estimate: the relay's count so far ({@link ModelRelay#usageByModel}) at the gateway's
 * prices, each model's tiers of prompt at their tier's prices, a model without a price adding nothing, as
 * {@link SpendSync} would settle the run from the relay's count now. The prices are the copy this replica keeps
 * ({@link SpendLogs#cachedPrices}), never a call to the gateway: without one the estimate has no amount. A
 * subscription's run costs nothing. The runtime's own figure is never read. In the caller's scope (G1), the scope of
 * {@code Conversation.cost}, for runs settled or not, and in the caller's transaction; nothing without a user.
 */
@Component
class RunSpend implements RunCosts {

    private final SpendQueryService queries;

    private final Conversations conversations;

    private final TriggerSpend triggers;

    private final ModelRelay relay;

    private final SpendLogs logs;

    RunSpend(SpendQueryService queries, Conversations conversations, TriggerSpend triggers, ModelRelay relay,
            SpendLogs logs) {
        this.queries = queries;
        this.conversations = conversations;
        this.triggers = triggers;
        this.relay = relay;
        this.logs = logs;
    }

    /** What {@code run_spend} copies of a run's conversation, which the scope goes by. */
    private record Seen(@Nullable UUID triggerId, boolean personal) {
    }

    @Override
    public Map<UUID, RunCost> of(UUID companyId, Collection<RunInfo> runs) {
        if (runs.isEmpty() || CurrentActor.user().isEmpty()) {
            return Map.of();
        }
        SpendQueryService.RunScope scope = queries.runScope(companyId);
        Map<UUID, Seen> seen = new HashMap<>();
        List<RunInfo> visible = new ArrayList<>();
        for (RunInfo run : runs) {
            // One conversation's runs share its trigger and whether it is personal, as their spend rows copy them.
            Seen of = seen.computeIfAbsent(run.conversationId(), ignored -> seen(companyId, run));
            if (scope.sees(run.payerPrincipalId(), of.triggerId(), of.personal(), run.actingPrincipalId())) {
                visible.add(run);
            }
        }
        if (visible.isEmpty()) {
            return Map.of();
        }
        Map<UUID, SpendQueryService.SettledRun> settled = queries.settledRuns(companyId,
                visible.stream().map(RunInfo::id).toList());
        List<UUID> estimated = visible.stream()
            .filter(run -> budget(run) && !settled.containsKey(run.id()))
            .map(RunInfo::id)
            .toList();
        Map<UUID, List<ModelRelay.ModelUsage>> usage = estimated.isEmpty() ? Map.of()
                : relay.usageByModel(companyId, estimated);
        Optional<Map<String, SpendLogs.Price>> prices = usage.isEmpty() ? Optional.empty()
                : logs.cachedPrices(companyId);
        Map<UUID, RunCost> costs = new HashMap<>();
        for (RunInfo run : visible) {
            RunCost cost = cost(!budget(run), settled.get(run.id()), usage.getOrDefault(run.id(), List.of()), prices);
            if (cost != null) {
                costs.put(run.id(), cost);
            }
        }
        return costs;
    }

    private Seen seen(UUID companyId, RunInfo run) {
        ConversationInfo conversation = conversations.find(companyId, run.conversationId()).orElse(null);
        boolean personal = conversation == null || conversation.origin() != ConversationInfo.Origin.TRIGGER;
        return new Seen(triggers.triggerOf(companyId, run.id()), personal);
    }

    /** Paid by a budget; a subscription's, also one whose host was removed (no model access left). */
    private static boolean budget(RunInfo run) {
        return run.modelAccess() instanceof ModelAccessChoice.Budget;
    }

    /**
     * A run's cost from what is known of it. Its settled spend, when it has one: the cost of its {@code GATEWAY} and
     * {@code RELAY} rows, none for a subscription's. Else a subscription's run costs nothing, and a run paid by a budget
     * is estimated from the relay's count at the prices: no amount without prices, or when none of its models has one.
     *
     * @param prices the gateway's prices as this replica keeps them; empty when it keeps none
     * @return null for a run paid by a budget that the relay passed nothing of
     */
    static @Nullable RunCost cost(boolean subscription, SpendQueryService.@Nullable SettledRun settled,
            List<ModelRelay.ModelUsage> usage, Optional<Map<String, SpendLogs.Price>> prices) {
        if (settled != null) {
            RunCostSource source = RunCostSource.fromValue(settled.source());
            BigDecimal cost = source == RunCostSource.SUBSCRIPTION ? null : settled.costUsd();
            return new RunCost(source, true).costUsd(cost != null ? scale(cost) : null);
        }
        if (subscription) {
            return new RunCost(RunCostSource.SUBSCRIPTION, false);
        }
        if (usage.isEmpty()) {
            return null;
        }
        BigDecimal total = null;
        if (prices.isPresent()) {
            for (ModelRelay.ModelUsage counted : usage) {
                SpendLogs.Price price = prices.get().get(counted.model());
                if (price != null) {
                    total = (total != null ? total : BigDecimal.ZERO).add(price.cost(counted));
                }
            }
        }
        return new RunCost(RunCostSource.ESTIMATE, false).costUsd(total != null ? scale(total) : null);
    }

    /** As the spend views give an amount: six decimals, without trailing zeros. */
    private static BigDecimal scale(BigDecimal value) {
        return value.setScale(6, RoundingMode.HALF_UP).stripTrailingZeros();
    }
}
