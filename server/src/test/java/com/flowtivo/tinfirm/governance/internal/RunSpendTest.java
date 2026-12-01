package com.flowtivo.tinfirm.governance.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;

import com.flowtivo.tinfirm.conversation.Conversations;
import com.flowtivo.tinfirm.model.ModelAccessChoice;
import com.flowtivo.tinfirm.model.ModelRelay;
import com.flowtivo.tinfirm.model.SpendLogs;
import com.flowtivo.tinfirm.run.RunInfo;
import com.flowtivo.tinfirm.run.RunStatus;
import com.flowtivo.tinfirm.run.TurnReason;
import com.flowtivo.tinfirm.runner.RuntimeKind;
import com.flowtivo.tinfirm.shared.api.model.RunCost;
import com.flowtivo.tinfirm.shared.api.model.RunCostSource;
import com.flowtivo.tinfirm.shared.security.ActorAuthentication;
import com.flowtivo.tinfirm.shared.security.AuthenticatedUser;

/**
 * A run's cost (ADR-0121), as the governance module serves the Runs API's {@code Run.cost}: a settled run's spend
 * (the gateway's, or the relay's count at the gateway's prices), else for a run paid by a budget an estimate from the
 * relay's count at the prices this replica keeps, each tier of prompt at its prices; no amount while it keeps none; a
 * subscription's run at no cost; nothing for a run the relay passed nothing of, for a run whose spend the caller does
 * not see (G1), and without a user. The runtime's own figure is never read.
 */
class RunSpendTest {

    private static final UUID COMPANY = UUID.randomUUID();

    private static final UUID PERSON = UUID.randomUUID();

    private static final String HAIKU = "claude-haiku-5-5";

    /** Haiku 5.5's prices, tiered above 100K tokens. */
    private static final SpendLogs.Price PRICE = new SpendLogs.Price(
            new SpendLogs.Rates(new BigDecimal("1e-07"), new BigDecimal("5e-07"), new BigDecimal("1e-08"),
                    new BigDecimal("1.25e-07"), new BigDecimal("2e-07")),
            List.of(new SpendLogs.Tier(100_000, new SpendLogs.Rates(new BigDecimal("5e-07"),
                    new BigDecimal("2.5e-06"), new BigDecimal("5e-08"), new BigDecimal("6.25e-07"),
                    new BigDecimal("1e-06")))),
            false, 1_000_000L);

    private final SpendQueryService queries = mock(SpendQueryService.class);

    private final Conversations conversations = mock(Conversations.class);

    private final TriggerSpend triggers = mock(TriggerSpend.class);

    private final ModelRelay relay = mock(ModelRelay.class);

    private final SpendLogs logs = mock(SpendLogs.class);

    private final RunSpend spend = new RunSpend(queries, conversations, triggers, relay, logs);

    private final SecurityContext previous = SecurityContextHolder.getContext();

    RunSpendTest() {
        SecurityContext acting = SecurityContextHolder.createEmptyContext();
        acting.setAuthentication(new ActorAuthentication(new AuthenticatedUser(UUID.randomUUID(), "m@example.test",
                "Member", false)));
        SecurityContextHolder.setContext(acting);
        when(queries.runScope(COMPANY)).thenReturn((payer, trigger, personal, actor) -> true);
        when(conversations.find(eq(COMPANY), any())).thenReturn(Optional.empty());
    }

    @AfterEach
    void restore() {
        SecurityContextHolder.setContext(previous);
    }

    private static RunInfo run(ModelAccessChoice access) {
        return new RunInfo(UUID.randomUUID(), COMPANY, UUID.randomUUID(), "doc-1", UUID.randomUUID(),
                RuntimeKind.CLAUDE_CODE, TurnReason.MESSAGE, 2, PERSON, PERSON, access, RunStatus.SUCCEEDED, null, null,
                null, null, null, null, null, null, null, 1, Instant.now(), Instant.now(), Instant.now());
    }

    private static ModelAccessChoice budget() {
        return new ModelAccessChoice.Budget();
    }

    @Test
    void aSettledRunCostsItsSpendWhateverTheRelayCounted() {
        RunInfo gateway = run(budget());
        RunInfo relayed = run(budget());
        RunInfo unpriced = run(budget());
        when(queries.settledRuns(eq(COMPANY), anyCollection())).thenReturn(Map.of(
                gateway.id(), new SpendQueryService.SettledRun(new BigDecimal("0.4200000"), "GATEWAY"),
                relayed.id(), new SpendQueryService.SettledRun(new BigDecimal("0.125"), "RELAY"),
                unpriced.id(), new SpendQueryService.SettledRun(null, "RELAY")));

        Map<UUID, RunCost> costs = spend.of(COMPANY, List.of(gateway, relayed, unpriced));

        assertThat(costs.get(gateway.id())).isEqualTo(new RunCost(RunCostSource.GATEWAY, true)
            .costUsd(new BigDecimal("0.42")));
        assertThat(costs.get(relayed.id())).isEqualTo(new RunCost(RunCostSource.RELAY, true)
            .costUsd(new BigDecimal("0.125")));
        assertThat(costs.get(unpriced.id())).isEqualTo(new RunCost(RunCostSource.RELAY, true));
        // Nothing left to estimate: the relay's count is not read.
        verify(relay, never()).usageByModel(eq(COMPANY), anyCollection());
    }

    @Test
    void anUnsettledRunIsEstimatedFromTheRelaysCountAtTheGatewaysTieredPrices() {
        RunInfo running = run(budget());
        when(queries.settledRuns(eq(COMPANY), anyCollection())).thenReturn(Map.of());
        when(relay.usageByModel(eq(COMPANY), anyCollection())).thenReturn(Map.of(running.id(), List.of(
                new ModelRelay.ModelUsage(HAIKU, "key", 1, 1000, 500, 40_000, 9_000, 4_000, 0),
                new ModelRelay.ModelUsage(HAIKU, "key", 2, 4000, 2000, 280_000, 16_000, 16_000, 100_000),
                // A model the gateway names no price for adds nothing.
                new ModelRelay.ModelUsage("self-hosted", "key", 5, 9000, 900, 0, 0))));
        when(logs.cachedPrices(COMPANY)).thenReturn(Optional.of(Map.of(HAIKU, PRICE)));

        RunCost cost = spend.of(COMPANY, List.of(running)).get(running.id());

        assertThat(cost.getSource()).isEqualTo(RunCostSource.ESTIMATE);
        assertThat(cost.getSettled()).isFalse();
        // 0.002175 below the threshold, 0.0185 for each answer above it.
        assertThat(cost.getCostUsd()).isEqualByComparingTo("0.039175");
    }

    @Test
    void anEstimateHasNoAmountWhileTheReplicaKeepsNoPrices() {
        RunInfo running = run(budget());
        when(queries.settledRuns(eq(COMPANY), anyCollection())).thenReturn(Map.of());
        when(relay.usageByModel(eq(COMPANY), anyCollection())).thenReturn(Map.of(running.id(), List.of(
                new ModelRelay.ModelUsage(HAIKU, "key", 1, 1000, 500, 0, 0))));
        when(logs.cachedPrices(COMPANY)).thenReturn(Optional.empty());

        assertThat(spend.of(COMPANY, List.of(running)).get(running.id()))
            .isEqualTo(new RunCost(RunCostSource.ESTIMATE, false));
    }

    @Test
    void aSubscriptionsRunCostsNothingAndARunThatRelayedNothingHasNoCost() {
        RunInfo subscription = run(new ModelAccessChoice.Subscription(UUID.randomUUID(), "Claude Max"));
        RunInfo removedHost = run(null);
        RunInfo queued = run(budget());
        when(queries.settledRuns(eq(COMPANY), anyCollection())).thenReturn(Map.of());
        when(relay.usageByModel(eq(COMPANY), anyCollection())).thenReturn(Map.of());

        Map<UUID, RunCost> costs = spend.of(COMPANY, List.of(subscription, removedHost, queued));

        assertThat(costs.get(subscription.id())).isEqualTo(new RunCost(RunCostSource.SUBSCRIPTION, false));
        assertThat(costs.get(removedHost.id())).isEqualTo(new RunCost(RunCostSource.SUBSCRIPTION, false));
        assertThat(costs).doesNotContainKey(queued.id());
        verify(logs, never()).cachedPrices(any());
    }

    @Test
    void aRunWhoseSpendTheCallerDoesNotSeeHasNoCostAndNoUserSeesNone() {
        RunInfo hidden = run(budget());
        when(queries.runScope(COMPANY)).thenReturn((payer, trigger, personal, acting) -> false);

        assertThat(spend.of(COMPANY, List.of(hidden))).isEmpty();
        verify(queries, never()).settledRuns(any(), anyCollection());

        SecurityContextHolder.clearContext();
        assertThat(spend.of(COMPANY, List.of(hidden))).isEmpty();
    }
}
