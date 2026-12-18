package com.flowtivo.tinfirm.run.internal;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.event.TransactionalEventListener;

import com.flowtivo.tinfirm.company.CompanyRunsDependents;
import com.flowtivo.tinfirm.model.ModelRelay;
import com.flowtivo.tinfirm.principal.PrincipalEvents;
import com.flowtivo.tinfirm.principal.PrincipalSwitches;
import com.flowtivo.tinfirm.run.RunCancellations;
import com.flowtivo.tinfirm.run.RunGitRevocations;
import com.flowtivo.tinfirm.run.RunStatus;
import com.flowtivo.tinfirm.runner.RunnerProperties;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;

/**
 * The run module's part of the kill switches (the package 6 contract, §5.4): it cancels what a switch stops
 * ({@link RunCancellations}), what the company's stop stops ({@link CompanyRunsDependents}: the dispatcher's step 0
 * holds the rest), and, after the commit of a principal's suspension, the turns it acts for or pays, in a transaction
 * of its own on the module's workers, as SYSTEM.
 */
@Component
class RunSwitches implements RunCancellations, CompanyRunsDependents {

    private static final Logger log = LoggerFactory.getLogger(RunSwitches.class);

    private final RunStore runs;

    private final RunLocks locks;

    private final TurnStarter starter;

    private final RunWorkers workers;

    private final SystemTransactions transactions;

    private final RunGitRevocations revocations;

    private final RunPorts ports;

    private final PrincipalSwitches principals;

    private final ModelRelay relay;

    private final RunnerProperties runnerProperties;

    private final TimeSource time;

    RunSwitches(RunStore runs, RunLocks locks, TurnStarter starter, RunWorkers workers,
            SystemTransactions transactions, RunGitRevocations revocations, RunPorts ports,
            PrincipalSwitches principals, ModelRelay relay, RunnerProperties runnerProperties, TimeSource time) {
        this.principals = principals;
        this.relay = relay;
        this.runnerProperties = runnerProperties;
        this.time = time;
        this.revocations = revocations;
        this.ports = ports;
        this.runs = runs;
        this.locks = locks;
        this.starter = starter;
        this.workers = workers;
        this.transactions = transactions;
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public List<UUID> cancelOfPrincipal(UUID companyId, UUID principalId) {
        List<RunStore.RunRow> active = runs.activeOfPrincipal(principalId);
        // ADR-0116: the suspension also makes the bindings that act through the principal's accounts wait, which
        // revokes their runs' git tokens. A cancelled run pushes its work, so the revocation goes first: in this
        // transaction, before the cancels, its frames registered after the commit before theirs. The bindings' own
        // change, after the commit, then finds those repositories revoked already.
        List<UUID> held = ports.source().map(source -> source.bindingsHeldBy(companyId, principalId))
            .orElse(List.of());
        Set<UUID> conversations = new HashSet<>();
        active.forEach(run -> conversations.add(run.conversationId()));
        held.forEach(binding -> conversations.addAll(revocations.conversationsOfBinding(companyId, binding)));
        locks.lockConversations(companyId, conversations);
        String why = BindingSuspended.why(principals.suspendedFor(companyId, principalId).orElse(null));
        held.forEach(binding -> revocations.ofBinding(companyId, binding, BindingSuspended.REASON, why));
        return cancel(active, PRINCIPAL_SUSPENDED);
    }

    /**
     * The reason and the words of a binding whose holder was suspended, as the conversation module writes them: a
     * deactivation says so, since it is why the run's commits are not pushed (ADR-0116, decision 2).
     */
    static final class BindingSuspended {

        static final String REASON = "SUSPENDED";

        private BindingSuspended() {
        }

        static String why(PrincipalSwitches.@Nullable Cause cause) {
            return "the account's holder was suspended" + (cause != null ? cause.because() : "");
        }
    }

    /**
     * The company's stop: what runs is cancelled, and a run lost by lease expiry whose host may still bring it back is
     * never resumed (its cause becomes {@link LostCause#COMPANY_STOPPED}, and its model token is revoked as the end of
     * its resume window would revoke it). The runs are read in one statement and then locked, each after its
     * conversation, so that a resumption that commits meanwhile ({@link RunResumption}, under the same locks) is seen
     * as RUNNING and cancelled.
     */
    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public List<UUID> cancelRunningOfCompany(UUID companyId) {
        // A minute more than the window, so that a resumption decided at its last moment is read too.
        Instant lostSince = time.now().minus(runnerProperties.lostResumeWindow()).minus(Duration.ofMinutes(1));
        List<RunStore.RunRow> found = runs.stoppableOfCompany(companyId, lostSince);
        locks.lockConversations(found);
        List<UUID> cancelled = new ArrayList<>();
        for (RunStore.RunRow each : found) {
            RunStore.RunRow run = runs.lock(each.id()).orElse(null);
            if (run == null) {
                continue;
            }
            if (run.status().active()) {
                if (starter.cancel(run, COMPANY_STOPPED)) {
                    cancelled.add(run.id());
                }
            }
            else if (run.status() == RunStatus.LOST && run.lostCause() == LostCause.LEASE_EXPIRED) {
                runs.recordLoss(run.id(), LostCause.COMPANY_STOPPED);
                relay.revoke(run.companyId(), run.id());
                log.info("Run {} of conversation {} was lost and is not resumed: the company's runs were stopped",
                        run.id(), run.conversationKey());
                cancelled.add(run.id());
            }
        }
        return cancelled;
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public List<UUID> cancelRunningOfConversations(UUID companyId, Collection<UUID> conversationIds) {
        return cancel(runs.runningOfConversations(companyId, conversationIds), SYSTEM_PAUSED);
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public List<UUID> runsStopping(UUID companyId) {
        return cancelRunningOfCompany(companyId);
    }

    /** A principal was suspended (G6): its running turns are cancelled after the commit, as SYSTEM. */
    @TransactionalEventListener
    void principalSuspended(PrincipalEvents.PrincipalSuspended event) {
        workers.execute("cancel of suspended principal " + event.principalId(), () -> {
            try {
                List<UUID> cancelled = transactions.inCompany(event.companyId(),
                        () -> cancelOfPrincipal(event.companyId(), event.principalId()));
                if (!cancelled.isEmpty()) {
                    log.info("Principal {} was suspended: {} runs cancelled", event.principalId(), cancelled.size());
                }
            }
            catch (RuntimeException ex) {
                log.warn("The runs of suspended principal {} could not be cancelled", event.principalId(), ex);
            }
        });
    }

    private List<UUID> cancel(List<RunStore.RunRow> active, String cause) {
        locks.lockConversations(active);
        List<UUID> cancelled = new ArrayList<>();
        for (RunStore.RunRow found : active) {
            RunStore.RunRow run = runs.lock(found.id()).orElse(null);
            if (run != null && starter.cancel(run, cause)) {
                cancelled.add(run.id());
            }
        }
        return cancelled;
    }
}
