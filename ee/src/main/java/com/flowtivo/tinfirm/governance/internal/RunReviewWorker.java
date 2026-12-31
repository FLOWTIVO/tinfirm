package com.flowtivo.tinfirm.governance.internal;

import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Supplier;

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
 * stores a run's findings, moves the cursor, records a failure or a job's progress and frees the review only while
 * the row still carries it, so a pass that stalled past its lease writes nothing over the replica that took the
 * review since. A run's findings are fenced at the end of the run's transaction, which then keeps the row locked
 * until it commits: the lease cannot change hands between the check and the commit.</li>
 * <li>It reads the points after the cursor, {@value #BATCH} at a time: each {@code run.finished}, and each tool call
 * or denial recorded for a run that had ended already (a parked call that ran once its account was bound). Each
 * point's run is evaluated on all its events so far, by every rule, as SYSTEM in the company's tenant context, in a
 * transaction of its own. A company's first pass starts at its chain's head.</li>
 * <li>With a model chosen, a run's many requests for access are judged by it first ({@link AccessRequestCheck},
 * ADR-0142), outside the run's transaction.</li>
 * <li>A run whose evaluation fails stops the pass before it: the cursor stays, and the next pass tries it again. After
 * {@value #MAX_ATTEMPTS} failures the review gives the run up, counts it ({@code run_review_cursor.runs_skipped},
 * which the admins see) and goes on.</li>
 * <li>A company's job over past runs: the same batches over the period's ends of runs, with the job's one rule, from
 * the job's own cursor, with the same retries ({@code run_review_job.runs_failed}). A job whose pass fails outside a
 * run's evaluation {@value #MAX_PASS_FAILURES} times in a row ends {@code FAILED}; one an admin cancelled stops at
 * its next batch.</li>
 * </ul>
 * A tick works for at most {@link #BUDGET}: first the runs that ended, in every company due; then the jobs, each for at
 * most {@link #JOB_SLICE}, so that one company's job over a year never keeps the others' runs waiting. What is left
 * waits for the next tick.
 */
@Component
class RunReviewWorker {

    private static final Logger log = LoggerFactory.getLogger(RunReviewWorker.class);

    /** The points, and a job's ends of runs, read at a time. */
    static final int BATCH = 200;

    /** How long a pass holds a company's review at most, unless it ends first. */
    static final Duration LEASE = Duration.ofMinutes(5);

    /** How long a tick works before it leaves the rest to the next. */
    static final Duration BUDGET = Duration.ofSeconds(45);

    /** How long a tick works on one company's job over past runs. */
    static final Duration JOB_SLICE = Duration.ofSeconds(10);

    /** How often a run's evaluation is tried before the review gives it up. */
    static final int MAX_ATTEMPTS = 3;

    /** How many passes of a job may fail in a row, outside a run's evaluation, before the job ends FAILED. */
    static final int MAX_PASS_FAILURES = 5;

    /** One run's evaluation, on its events up to a position: {@link RunReviewEvaluator#evaluate}, but in a test. */
    @FunctionalInterface
    interface Evaluation {

        int evaluate(UUID companyId, UUID runId, long uptoSeq, List<RunRule> rules, @Nullable UUID jobId);
    }

    private final RunReviewStore store;

    private final RunReviewEvaluator evaluator;

    private final RunRules rules;

    private final AccessRequestCheck requests;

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
            AccessRequestCheck requests, ObjectProvider<AuditRunEvents> events, SystemTransactions transactions,
            Licensing licensing, TimeSource time, TinfirmProperties tinfirm) {
        this.store = store;
        this.evaluator = evaluator;
        this.rules = rules;
        this.requests = requests;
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

    /**
     * Reviews every company due, within the tick's budget: the runs that ended in each, then the jobs over past runs,
     * a slice each. Answers how many runs were evaluated.
     */
    int reviewDue() {
        if (!licensing.has(Feature.RUN_REVIEW)) {
            return 0;
        }
        long deadline = System.nanoTime() + BUDGET.toNanos();
        List<UUID> due = transactions.unscoped(() -> store.due(100));
        int evaluated = 0;
        for (UUID companyId : due) {
            if (System.nanoTime() >= deadline) {
                break;
            }
            evaluated += guarded(companyId, () -> pass(companyId, deadline, evaluator::evaluate, true, false));
        }
        for (UUID companyId : due) {
            if (System.nanoTime() >= deadline) {
                break;
            }
            if (transactions.inCompany(companyId, () -> store.activeJob(companyId)).isPresent()) {
                long slice = Math.min(deadline, System.nanoTime() + JOB_SLICE.toNanos());
                evaluated += guarded(companyId, () -> pass(companyId, slice, evaluator::evaluate, false, true));
            }
        }
        return evaluated;
    }

    private int guarded(UUID companyId, Supplier<Integer> pass) {
        try {
            return pass.get();
        }
        catch (RuntimeException ex) {
            log.warn("The security review of the runs of company {} failed", companyId, ex);
            return 0;
        }
    }

    /** One pass of a company: the runs that ended since its cursor, then its job over past runs. */
    int review(UUID companyId, long deadline) {
        return review(companyId, deadline, evaluator::evaluate);
    }

    int review(UUID companyId, long deadline, Evaluation evaluation) {
        return pass(companyId, deadline, evaluation, true, true);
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

    private int pass(UUID companyId, long deadline, Evaluation evaluation, boolean ended, boolean job) {
        AuditRunEvents chain = events.getObject();
        // As the database keeps it, so that the lease's end compares equal when it is read back.
        Instant now = time.now().truncatedTo(ChronoUnit.MICROS);
        Instant until = now.plus(LEASE);
        Optional<Claim> claimed = transactions.inCompany(companyId, () -> {
            long head = chain.head(companyId);
            return store.claim(companyId, head, now, until).map(cursor -> new Claim(cursor, head, until));
        });
        if (claimed.isEmpty()) {
            return 0;
        }
        Claim claim = claimed.get();
        try {
            return (ended ? ended(chain, companyId, claim, deadline, evaluation) : 0)
                    + (job ? job(chain, companyId, claim, deadline, evaluation) : 0);
        }
        finally {
            transactions.runInCompany(companyId, () -> store.release(companyId, until, time.now()));
        }
    }

    /** The points after the cursor, up to the head the pass found: each one's run, by every rule. */
    private int ended(AuditRunEvents chain, UUID companyId, Claim claim, long deadline, Evaluation evaluation) {
        long cursor = claim.cursor();
        int evaluated = 0;
        while (cursor < claim.head() && System.nanoTime() < deadline) {
            long after = cursor;
            List<Event> points = transactions.inCompany(companyId,
                    () -> chain.runPointsAfter(companyId, after, claim.head(), BATCH));
            // A run with several points in the batch is evaluated once: on all its events up to the head.
            Set<UUID> seen = new HashSet<>();
            long last = cursor;
            boolean stopped = false;
            for (Event point : points) {
                // The budget is checked before each run, so that a batch of slow evaluations never outlives the
                // lease; the cursor moves through the points evaluated, and the rest wait for the next tick.
                if (System.nanoTime() >= deadline) {
                    stopped = true;
                    break;
                }
                UUID runId = point.targetUuid();
                if (runId != null && seen.add(runId)) {
                    if (evaluate(evaluation, companyId, claim, runId, claim.head(), rules.all(), null).isPresent()) {
                        evaluated++;
                    }
                    else if (!givenUp(companyId, claim, point, runId)) {
                        // The cursor stays before the run: the next pass tries it again.
                        stopped = true;
                        break;
                    }
                }
                last = point.seq();
            }
            long reached = !stopped && points.size() < BATCH ? claim.head() : last;
            if (reached > cursor && !transactions.inCompany(companyId,
                    () -> store.advance(companyId, claim.until(), reached, time.now()))) {
                throw new LeaseLost(companyId);
            }
            cursor = reached;
            if (stopped) {
                break;
            }
        }
        return evaluated;
    }

    /** Counts the failure of a run's evaluation; whether the review gives the run up now, after the last attempt. */
    private boolean givenUp(UUID companyId, Claim claim, Event point, UUID runId) {
        int attempts = transactions.inCompany(companyId, () -> store.failed(companyId, claim.until(), point.seq()))
            .orElseThrow(() -> new LeaseLost(companyId));
        if (attempts < MAX_ATTEMPTS) {
            return false;
        }
        if (!transactions.inCompany(companyId, () -> store.skipped(companyId, claim.until()))) {
            throw new LeaseLost(companyId);
        }
        log.warn("The security review gave up run {} of company {} after {} failed evaluations", runId, companyId,
                attempts);
        return true;
    }

    /** The company's job over past runs, if it has one: its rule over the period's ends of runs, from its cursor. */
    private int job(AuditRunEvents chain, UUID companyId, Claim claim, long deadline, Evaluation evaluation) {
        Optional<RunReviewStore.JobRow> active = transactions.inCompany(companyId,
                () -> store.activeJob(companyId));
        if (active.isEmpty()) {
            return 0;
        }
        RunReviewStore.JobRow job = active.get();
        Optional<RunRule> rule = rules.find(job.ruleId()).filter(found -> found.version() == job.ruleVersion());
        if (rule.isEmpty()) {
            underLease(companyId, claim, () -> store.finish(job.id(), "FAILED", time.now(), "The rule "
                    + job.ruleId() + " v" + job.ruleVersion() + " is not one of this server's rules any more"));
            return 0;
        }
        try {
            return jobBatches(chain, companyId, claim, deadline, evaluation, job, rule.get());
        }
        catch (LeaseLost ex) {
            throw ex;
        }
        catch (RuntimeException ex) {
            // Not a run's evaluation: the period's read, or the job's own record. A job that never gets past it must
            // not wait for good, with the company refused every other job.
            underLease(companyId, claim, () -> {
                if (store.jobPassFailed(job.id()) >= MAX_PASS_FAILURES) {
                    store.finish(job.id(), "FAILED", time.now(), "Its runs could not be read " + MAX_PASS_FAILURES
                            + " times in a row (" + ex.getClass().getSimpleName() + "): start it again");
                }
            });
            throw ex;
        }
    }

    private int jobBatches(AuditRunEvents chain, UUID companyId, Claim claim, long deadline, Evaluation evaluation,
            RunReviewStore.JobRow job, RunRule rule) {
        long cursor = job.cursorSeq();
        int evaluated = 0;
        while (System.nanoTime() < deadline) {
            long after = cursor;
            List<Event> ends = transactions.inCompany(companyId,
                    () -> chain.runEndsWithin(companyId, job.from(), job.to(), after, BATCH));
            int checked = 0;
            int failed = 0;
            long last = cursor;
            boolean stopped = false;
            for (Event end : ends) {
                if (System.nanoTime() >= deadline) {
                    stopped = true;
                    break;
                }
                UUID runId = end.targetUuid();
                if (runId != null) {
                    // On all the run's events, those recorded after its end too.
                    OptionalInt found = evaluate(evaluation, companyId, claim, runId, Long.MAX_VALUE, List.of(rule),
                            job.id());
                    if (found.isPresent()) {
                        checked++;
                    }
                    else if (underLease(companyId, claim, () -> store.jobRunFailed(job.id(), end.seq()))
                            < MAX_ATTEMPTS) {
                        stopped = true;
                        break;
                    }
                    else {
                        failed++;
                    }
                }
                last = end.seq();
            }
            evaluated += checked;
            // The job records the runs evaluated, and is done only once its last batch was evaluated whole. Its findings
            // are counted from those that carry its id (RunReviewStore#progress).
            long reached = last;
            boolean done = !stopped && ends.size() < BATCH;
            int count = checked;
            int givenUp = failed;
            boolean[] active = { true };
            underLease(companyId, claim, () -> {
                for (int run = 0; run < givenUp; run++) {
                    store.jobRunGivenUp(job.id());
                }
                active[0] = store.progress(job.id(), reached, count);
                if (active[0] && done) {
                    store.finish(job.id(), "DONE", time.now(), null);
                }
            });
            cursor = reached;
            if (done && active[0]) {
                log.info("The job {} of rule {} over past runs of company {} is done", job.id(), job.ruleId(),
                        companyId);
            }
            if (done || stopped || !active[0]) {
                break;
            }
        }
        return evaluated;
    }

    /** A write of the pass, only while it holds the lease: a pass that lost it counts nothing twice. */
    private void underLease(UUID companyId, Claim claim, Runnable write) {
        underLease(companyId, claim, () -> {
            write.run();
            return null;
        });
    }

    private <T> T underLease(UUID companyId, Claim claim, Supplier<T> write) {
        return transactions.inCompany(companyId, () -> {
            if (!store.holds(companyId, claim.until())) {
                throw new LeaseLost(companyId);
            }
            return write.get();
        });
    }

    /**
     * One run in a transaction of its own; empty when its evaluation failed: nothing of it is stored, and the caller
     * decides whether it is tried again. Its findings commit only while the pass still holds the lease, checked after
     * the evaluation: an evaluation that outlived the lease stores nothing, and the pass ends with {@link LeaseLost}.
     */
    private OptionalInt evaluate(Evaluation evaluation, UUID companyId, Claim claim, UUID runId, long uptoSeq,
            List<RunRule> with, @Nullable UUID jobId) {
        // Seconds long, and so before the run's transaction: its verdict is one of the events the rules read.
        requests.check(companyId, runId, uptoSeq, with);
        try {
            return OptionalInt.of(transactions.inCompany(companyId, () -> {
                int raised = evaluation.evaluate(companyId, runId, uptoSeq, with, jobId);
                // The row stays locked until the commit: no replica takes the review between this check and it.
                if (!store.holds(companyId, claim.until())) {
                    throw new LeaseLost(companyId);
                }
                return raised;
            }));
        }
        catch (LeaseLost ex) {
            throw ex;
        }
        catch (RuntimeException ex) {
            log.warn("The security review of run {} of company {} failed", runId, companyId, ex);
            return OptionalInt.empty();
        }
    }
}
