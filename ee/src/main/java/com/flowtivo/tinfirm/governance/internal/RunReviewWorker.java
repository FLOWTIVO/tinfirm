package com.flowtivo.tinfirm.governance.internal;

import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicBoolean;

import jakarta.annotation.PreDestroy;

import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import com.flowtivo.tinfirm.audit.AuditRunEvents;
import com.flowtivo.tinfirm.audit.AuditRunEvents.Event;
import com.flowtivo.tinfirm.shared.config.TinfirmProperties;
import com.flowtivo.tinfirm.shared.licence.Feature;
import com.flowtivo.tinfirm.shared.licence.Licensing;
import com.flowtivo.tinfirm.shared.time.TimeSource;
import com.flowtivo.tinfirm.shared.tx.SystemTransactions;

/**
 * The security review's worker (ADR-0125, decisions 5 and 7), on replicas with the {@code worker} role, every
 * {@code TINFIRM_RUN_REVIEW_TICK}, while the licence holds {@code RUN_REVIEW}. Nothing of it runs in a run's own
 * transaction, nor on the scheduler's thread, which the run dispatcher shares: it follows each company's audit chain
 * from a cursor, on a thread of its own, so a slow or failing rule never delays or fails a run.
 * <ul>
 * <li>A pass takes a company's review under a lease ({@code run_review_cursor.claimed_until}), so that one replica at
 * a time evaluates it; a replica that stops leaves the lease to run out. The lease's end is the pass's token: it
 * moves the cursor, records a job's progress and frees the review only while the row still carries it, so a pass
 * that stalled past its lease writes nothing over the replica that took the review since.</li>
 * <li>It reads the {@code run.finished} events after the cursor, {@value #BATCH} at a time, and evaluates every rule
 * for each, as SYSTEM in the company's tenant context, each run in a transaction of its own: a run whose evaluation
 * fails is logged and passed over. A company's first pass starts at its chain's head.</li>
 * <li>Then it goes on with the company's job over past runs, if it has one: the same batches over the period's
 * events, with the job's one rule, from the job's own cursor.</li>
 * </ul>
 * A tick ends after {@link #BUDGET}; what is left waits for the next.
 */
@Component
class RunReviewWorker {

    private static final Logger log = LoggerFactory.getLogger(RunReviewWorker.class);

    /** The ends of runs read at a time. */
    static final int BATCH = 200;

    /** How long a pass holds a company's review at most, unless it ends first. */
    static final Duration LEASE = Duration.ofMinutes(5);

    /** How long a tick works before it leaves the rest to the next. */
    static final Duration BUDGET = Duration.ofSeconds(45);

    private final RunReviewStore store;

    private final RunReviewEvaluator evaluator;

    private final RunRules rules;

    private final ObjectProvider<AuditRunEvents> events;

    private final SystemTransactions transactions;

    private final Licensing licensing;

    private final TimeSource time;

    private final boolean worker;

    /** Whether a tick's pass is under way: the next tick starts none beside it. */
    private final AtomicBoolean passing = new AtomicBoolean();

    private final ExecutorService executor = Executors
        .newSingleThreadExecutor(Thread.ofVirtual().name("run-review-", 0).factory());

    RunReviewWorker(RunReviewStore store, RunReviewEvaluator evaluator, RunRules rules,
            ObjectProvider<AuditRunEvents> events, SystemTransactions transactions, Licensing licensing,
            TimeSource time, TinfirmProperties tinfirm) {
        this.store = store;
        this.evaluator = evaluator;
        this.rules = rules;
        this.events = events;
        this.transactions = transactions;
        this.licensing = licensing;
        this.time = time;
        this.worker = tinfirm.hasRole(TinfirmProperties.WORKER_ROLE);
    }

    @PreDestroy
    void shutdown() {
        executor.shutdownNow();
    }

    /**
     * The tick: starts a pass on the review's own thread unless one is still under way, and returns at once. Spring
     * runs every fixed-delay job on one scheduler thread, the run dispatcher's among them: a pass there would hold up
     * the runs it reviews.
     */
    @Scheduled(fixedDelayString = "${tinfirm.run-review.tick:PT1M}",
            initialDelayString = "${tinfirm.run-review.initial-delay:PT1M}")
    void scheduledReview() {
        if (!worker || !passing.compareAndSet(false, true)) {
            return;
        }
        try {
            executor.execute(() -> {
                try {
                    reviewDue();
                }
                catch (RuntimeException ex) {
                    log.warn("The security review of runs failed to run", ex);
                }
                finally {
                    passing.set(false);
                }
            });
        }
        catch (RejectedExecutionException ex) {
            // The server is stopping.
            passing.set(false);
        }
    }

    /** Reviews every company due, within the tick's budget; answers how many ends of runs were evaluated. */
    int reviewDue() {
        if (!licensing.has(Feature.RUN_REVIEW)) {
            return 0;
        }
        long deadline = System.nanoTime() + BUDGET.toNanos();
        int evaluated = 0;
        for (UUID companyId : transactions.unscoped(() -> store.due(100))) {
            if (System.nanoTime() >= deadline) {
                break;
            }
            try {
                evaluated += review(companyId, deadline);
            }
            catch (RuntimeException ex) {
                log.warn("The security review of the runs of company {} failed", companyId, ex);
            }
        }
        return evaluated;
    }

    /** A pass's hold on a company's review: where it starts and ends, and the lease's end, its token. */
    private record Claim(long cursor, long head, Instant until) {
    }

    /** The pass's lease ran out and another replica took the company's review: the pass writes nothing more. */
    private static final class LeaseLost extends RuntimeException {

        private static final long serialVersionUID = 1L;

        LeaseLost(UUID companyId) {
            super("The lease on the review of company " + companyId + " ran out during the pass");
        }
    }

    /** One pass of a company: the runs that ended since its cursor, then its job over past runs. */
    int review(UUID companyId, long deadline) {
        AuditRunEvents chain = events.getObject();
        // As the database keeps it, so that the lease's end compares equal when it is read back.
        Instant now = time.now().truncatedTo(ChronoUnit.MICROS);
        Instant until = now.plus(LEASE);
        Optional<Claim> claim = transactions.inCompany(companyId, () -> {
            long head = chain.head(companyId);
            return store.claim(companyId, head, now, until).map(cursor -> new Claim(cursor, head, until));
        });
        if (claim.isEmpty()) {
            return 0;
        }
        try {
            return ended(chain, companyId, claim.get(), deadline) + job(chain, companyId, claim.get(), deadline);
        }
        finally {
            transactions.runInCompany(companyId, () -> store.release(companyId, until, time.now()));
        }
    }

    /** The runs that ended after the cursor, up to the head the pass found: every rule. */
    private int ended(AuditRunEvents chain, UUID companyId, Claim claim, long deadline) {
        long cursor = claim.cursor();
        int evaluated = 0;
        while (cursor < claim.head()) {
            long after = cursor;
            List<Event> ends = transactions.inCompany(companyId,
                    () -> chain.runEndsAfter(companyId, after, claim.head(), BATCH));
            // The budget is checked before each run, so that a batch of slow evaluations never outlives the lease;
            // the cursor moves through the runs evaluated, and the rest wait for the next tick.
            int checked = 0;
            long last = cursor;
            for (Event end : ends) {
                if (System.nanoTime() >= deadline) {
                    break;
                }
                evaluate(companyId, end, rules.all(), null);
                checked++;
                last = end.seq();
            }
            evaluated += checked;
            boolean whole = checked == ends.size();
            long reached = whole && ends.size() < BATCH ? claim.head() : last;
            if (reached > cursor && !transactions.inCompany(companyId,
                    () -> store.advance(companyId, claim.until(), reached, time.now()))) {
                throw new LeaseLost(companyId);
            }
            cursor = reached;
            if (!whole || System.nanoTime() >= deadline) {
                break;
            }
        }
        return evaluated;
    }

    /** The company's job over past runs, if it has one: its rule over the period's ends of runs, from its cursor. */
    private int job(AuditRunEvents chain, UUID companyId, Claim claim, long deadline) {
        Optional<RunReviewStore.JobRow> active = transactions.inCompany(companyId,
                () -> store.activeJob(companyId));
        if (active.isEmpty()) {
            return 0;
        }
        RunReviewStore.JobRow job = active.get();
        Optional<RunRule> rule = rules.find(job.ruleId()).filter(found -> found.version() == job.ruleVersion());
        if (rule.isEmpty()) {
            transactions.runInCompany(companyId, () -> store.finish(job.id(), time.now(), "The rule "
                    + job.ruleId() + " v" + job.ruleVersion() + " is not one of this server's rules any more"));
            return 0;
        }
        long cursor = job.cursorSeq();
        int evaluated = 0;
        while (System.nanoTime() < deadline) {
            long after = cursor;
            List<Event> ends = transactions.inCompany(companyId,
                    () -> chain.runEndsWithin(companyId, job.from(), job.to(), after, BATCH));
            int raised = 0;
            int checked = 0;
            long last = cursor;
            for (Event end : ends) {
                if (System.nanoTime() >= deadline) {
                    break;
                }
                raised += evaluate(companyId, end, List.of(rule.get()), job.id());
                checked++;
                last = end.seq();
            }
            evaluated += checked;
            // The job records the runs evaluated, and is done only once a batch that was the last was evaluated whole.
            boolean whole = checked == ends.size();
            long reached = last;
            boolean done = whole && ends.size() < BATCH;
            int count = checked;
            int found = raised;
            transactions.runInCompany(companyId, () -> {
                // Under the lease only: a pass that lost it counts nothing twice.
                if (!store.holds(companyId, claim.until())) {
                    throw new LeaseLost(companyId);
                }
                store.progress(job.id(), reached, count, found);
                if (done) {
                    store.finish(job.id(), time.now(), null);
                }
            });
            cursor = reached;
            if (done) {
                log.info("The job {} of rule {} over past runs of company {} is done", job.id(), job.ruleId(),
                        companyId);
                break;
            }
            if (!whole) {
                break;
            }
        }
        return evaluated;
    }

    /** One run in a transaction of its own: a run whose evaluation fails is passed over. */
    private int evaluate(UUID companyId, Event end, List<RunRule> with, @Nullable UUID jobId) {
        try {
            return transactions.inCompany(companyId, () -> evaluator.evaluate(companyId, end, with, jobId));
        }
        catch (RuntimeException ex) {
            log.warn("The security review of run {} of company {} failed and was passed over", end.targetId(),
                    companyId, ex);
            return 0;
        }
    }
}
