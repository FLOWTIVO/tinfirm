package com.flowtivo.tinfirm.governance.internal;

import static com.flowtivo.tinfirm.shared.time.Timestamps.instant;
import static com.flowtivo.tinfirm.shared.time.Timestamps.nullableInstant;
import static com.flowtivo.tinfirm.shared.time.Timestamps.ts;

import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Collectors;

import org.jspecify.annotations.Nullable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * The SQL that only the security review of runs runs (ADR-0125, {@code RUN_REVIEW}; ADR-0077, decision 1): its
 * findings, its jobs over past runs and each company's cursor in its chain (V099). Row-level security limits every
 * statement but {@link #due} to the company of the tenant context.
 */
@Repository
class RunReviewStore {

    private static final String FINDING_COLUMNS = """
            id, company_id, rule_id, rule_version, severity, run_id, conversation_id, agent_id, trigger_id,
            run_ended_at, detected_at, job_id, facts::text AS facts, evidence_event_ids, status, status_by, status_at,
            note""";

    private static final String JOB_COLUMNS = """
            id, company_id, rule_id, rule_version, period_from, period_to, status, cursor_seq, runs_checked,
            findings_raised, runs_failed, requested_by, requested_at, finished_at, failure""";

    private final JdbcClient jdbc;

    RunReviewStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    // ---- findings --------------------------------------------------------------------------------------------------

    /** A finding as stored; {@code factsJson} is its facts' JSON. */
    record FindingRow(UUID id, UUID companyId, String ruleId, int ruleVersion, String severity, UUID runId,
            UUID conversationId, UUID agentId, @Nullable UUID triggerId, Instant runEndedAt, Instant detectedAt,
            @Nullable UUID jobId, String factsJson, List<UUID> evidenceEventIds, String status,
            @Nullable UUID statusBy, @Nullable Instant statusAt, @Nullable String note) {
    }

    /** Stores an {@code OPEN} finding, unless the run has one of the rule already; answers whether it was stored. */
    boolean insert(FindingRow finding) {
        return jdbc.sql("""
                INSERT INTO run_finding (id, company_id, rule_id, rule_version, severity, run_id, conversation_id,
                                         agent_id, trigger_id, run_ended_at, detected_at, job_id, facts,
                                         evidence_event_ids)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS jsonb), CAST(? AS uuid[]))
                ON CONFLICT (company_id, rule_id, run_id) DO NOTHING""")
            .params(finding.id(), finding.companyId(), finding.ruleId(), finding.ruleVersion(), finding.severity(),
                    finding.runId(), finding.conversationId(), finding.agentId(), finding.triggerId(),
                    ts(finding.runEndedAt()), ts(finding.detectedAt()), finding.jobId(), finding.factsJson(),
                    finding.evidenceEventIds().stream().map(UUID::toString).collect(Collectors.joining(",", "{", "}")))
            .update() == 1;
    }

    /** Whether the run has a finding of the rule. */
    boolean found(UUID companyId, String ruleId, UUID runId) {
        return jdbc.sql("SELECT 1 FROM run_finding WHERE company_id = ? AND rule_id = ? AND run_id = ?")
            .params(companyId, ruleId, runId)
            .query(Integer.class)
            .optional()
            .isPresent();
    }

    /** The findings that match the filters, newest first, after the cursor's. */
    List<FindingRow> findings(@Nullable String status, @Nullable String severity, @Nullable UUID agentId,
            @Nullable String ruleId, @Nullable Instant beforeAt, @Nullable UUID beforeId, int limit) {
        StringBuilder sql = new StringBuilder("SELECT " + FINDING_COLUMNS + " FROM run_finding WHERE true");
        List<Object> params = new ArrayList<>();
        if (status != null) {
            sql.append(" AND status = ?");
            params.add(status);
        }
        if (severity != null) {
            sql.append(" AND severity = ?");
            params.add(severity);
        }
        if (agentId != null) {
            sql.append(" AND agent_id = ?");
            params.add(agentId);
        }
        if (ruleId != null) {
            sql.append(" AND rule_id = ?");
            params.add(ruleId);
        }
        if (beforeAt != null && beforeId != null) {
            sql.append(" AND (detected_at, id) < (?, ?)");
            params.add(ts(beforeAt));
            params.add(beforeId);
        }
        sql.append(" ORDER BY detected_at DESC, id DESC LIMIT ?");
        params.add(limit);
        return jdbc.sql(sql.toString()).params(params).query(RunReviewStore::finding).list();
    }

    Optional<FindingRow> finding(UUID id, boolean lock) {
        return jdbc.sql("SELECT " + FINDING_COLUMNS + " FROM run_finding WHERE id = ?" + (lock ? " FOR UPDATE" : ""))
            .params(id)
            .query(RunReviewStore::finding)
            .optional();
    }

    /**
     * The company's serious findings nobody has decided on.
     *
     * @param count  how many
     * @param since  when the oldest was found
     * @param newest the one found last
     */
    record Serious(int count, Instant since, FindingRow newest) {
    }

    /** The open findings of severity {@code HIGH}, on V118's index; empty for none. */
    Optional<Serious> serious(UUID companyId) {
        return jdbc.sql("SELECT " + FINDING_COLUMNS + ", count(*) OVER () AS serious, min(detected_at) OVER () AS since"
                + " FROM run_finding WHERE company_id = ? AND status = 'OPEN' AND severity = 'HIGH'"
                + " ORDER BY detected_at DESC, id DESC LIMIT 1")
            .params(companyId)
            .query((row, number) -> new Serious(row.getInt("serious"), instant(row, "since"), finding(row, number)))
            .optional();
    }

    void setStatus(UUID id, String status, UUID by, Instant at, @Nullable String note) {
        jdbc.sql("UPDATE run_finding SET status = ?, status_by = ?, status_at = ?, note = ? WHERE id = ?")
            .params(status, by, ts(at), note, id)
            .update();
    }

    // ---- the cursor ------------------------------------------------------------------------------------------------

    /** The companies with something to review (V099's {@code run_review_due}); in a transaction without a company. */
    List<UUID> due(int limit) {
        return jdbc.sql("SELECT company_id FROM run_review_due(?)").params(limit).query(UUID.class).list();
    }

    /**
     * Takes the company's review for a pass, until {@code until}: its cursor's position, or empty while another
     * replica holds it. A company without a cursor gets one at {@code head}, so that its review starts there.
     */
    Optional<Long> claim(UUID companyId, long head, Instant now, Instant until) {
        jdbc.sql("""
                INSERT INTO run_review_cursor (company_id, last_seq, updated_at) VALUES (?, ?, ?)
                ON CONFLICT (company_id) DO NOTHING""")
            .params(companyId, head, ts(now))
            .update();
        return jdbc.sql("""
                UPDATE run_review_cursor SET claimed_until = ?
                 WHERE company_id = ? AND (claimed_until IS NULL OR claimed_until < ?)
                RETURNING last_seq""")
            .params(ts(until), companyId, ts(now))
            .query(Long.class)
            .optional();
    }

    /**
     * Whether the pass that claimed the company's review until {@code until} still holds it, its row locked until
     * the transaction ends: false once the lease ran out and another replica took the review. The lease's end is its
     * holder's token: a pass writes only while this answers true.
     */
    boolean holds(UUID companyId, Instant until) {
        return jdbc.sql("SELECT 1 FROM run_review_cursor WHERE company_id = ? AND claimed_until = ? FOR UPDATE")
            .params(companyId, ts(until))
            .query(Integer.class)
            .optional()
            .isPresent();
    }

    /**
     * Moves the cursor forward, never back, for the pass that holds the lease; answers whether it still did. A
     * failure the cursor passes is forgotten: its run was evaluated after all, or given up on.
     */
    boolean advance(UUID companyId, Instant until, long seq, Instant now) {
        return jdbc.sql("""
                UPDATE run_review_cursor
                   SET last_seq = greatest(last_seq, ?), updated_at = ?,
                       failing_attempts = CASE WHEN failing_seq <= ? THEN 0 ELSE failing_attempts END,
                       failing_seq = CASE WHEN failing_seq <= ? THEN NULL ELSE failing_seq END
                 WHERE company_id = ? AND claimed_until = ?""")
            .params(seq, ts(now), seq, seq, companyId, ts(until))
            .update() == 1;
    }

    /**
     * Records that the evaluation of the run at this position failed, for the pass that holds the lease: how often it
     * has failed now, or empty when the pass lost its lease.
     */
    Optional<Integer> failed(UUID companyId, Instant until, long seq) {
        return jdbc.sql("""
                UPDATE run_review_cursor
                   SET failing_attempts = CASE WHEN failing_seq = ? THEN failing_attempts + 1 ELSE 1 END,
                       failing_seq = ?
                 WHERE company_id = ? AND claimed_until = ?
                RETURNING failing_attempts""")
            .params(seq, seq, companyId, ts(until))
            .query(Integer.class)
            .optional();
    }

    /** Counts a run the review gave up on, for the pass that holds the lease; answers whether it still did. */
    boolean skipped(UUID companyId, Instant until) {
        return jdbc.sql("""
                UPDATE run_review_cursor
                   SET runs_skipped = runs_skipped + 1, failing_seq = NULL, failing_attempts = 0
                 WHERE company_id = ? AND claimed_until = ?""")
            .params(companyId, ts(until))
            .update() == 1;
    }

    /**
     * The company's review as its readers see it.
     *
     * @param reviewedAt  when the cursor last moved or a pass last ended
     * @param runsSkipped the runs the review gave up on after their evaluation failed repeatedly
     */
    record Review(Instant reviewedAt, long runsSkipped) {
    }

    Optional<Review> review(UUID companyId) {
        return jdbc.sql("SELECT updated_at, runs_skipped FROM run_review_cursor WHERE company_id = ?")
            .params(companyId)
            .query((rs, row) -> new Review(instant(rs, "updated_at"),
                    rs.getLong("runs_skipped")))
            .optional();
    }

    /** Ends the pass: the company's review is free again, unless another pass holds it by now. */
    void release(UUID companyId, Instant until, Instant now) {
        jdbc.sql("""
                UPDATE run_review_cursor SET claimed_until = NULL, updated_at = ?
                 WHERE company_id = ? AND claimed_until = ?""")
            .params(ts(now), companyId, ts(until))
            .update();
    }

    // ---- jobs ------------------------------------------------------------------------------------------------------

    /** A job over past runs, as stored. */
    record JobRow(UUID id, UUID companyId, String ruleId, int ruleVersion, Instant from, Instant to, String status,
            long cursorSeq, long runsChecked, long findingsRaised, long runsFailed, @Nullable UUID requestedBy,
            Instant requestedAt, @Nullable Instant finishedAt, @Nullable String failure) {
    }

    void insertJob(JobRow job) {
        jdbc.sql("""
                INSERT INTO run_review_job (id, company_id, rule_id, rule_version, period_from, period_to, status,
                                            requested_by, requested_at)
                VALUES (?, ?, ?, ?, ?, ?, 'QUEUED', ?, ?)""")
            .params(job.id(), job.companyId(), job.ruleId(), job.ruleVersion(), ts(job.from()), ts(job.to()),
                    job.requestedBy(), ts(job.requestedAt()))
            .update();
    }

    /** The company's job that waits or runs, if it has one. */
    Optional<JobRow> activeJob(UUID companyId) {
        return jdbc.sql("SELECT " + JOB_COLUMNS + " FROM run_review_job"
                + " WHERE company_id = ? AND status IN ('QUEUED', 'RUNNING')")
            .params(companyId)
            .query(RunReviewStore::job)
            .optional();
    }

    List<JobRow> latestJobs(UUID companyId, int limit) {
        return jdbc.sql("SELECT " + JOB_COLUMNS + " FROM run_review_job WHERE company_id = ?"
                + " ORDER BY requested_at DESC, id LIMIT ?")
            .params(companyId, limit)
            .query(RunReviewStore::job)
            .list();
    }

    Optional<JobRow> job(UUID id, boolean lock) {
        return jdbc.sql("SELECT " + JOB_COLUMNS + " FROM run_review_job WHERE id = ?" + (lock ? " FOR UPDATE" : ""))
            .params(id)
            .query(RunReviewStore::job)
            .optional();
    }

    /**
     * Records a batch of a running job: where it is, and the runs it added to its count; a batch that was read ends
     * the count of failed passes. The findings raised are counted again from the findings that carry the job's id,
     * never added up: a run evaluated again after a pass stopped between its findings and this record (a restart, a
     * lost lease) finds its findings stored already, and they are counted once. Answers false when the job waits or
     * runs no longer: an admin cancelled it.
     */
    boolean progress(UUID jobId, long cursorSeq, long runsChecked) {
        return jdbc.sql("""
                UPDATE run_review_job
                   SET status = 'RUNNING', cursor_seq = greatest(cursor_seq, ?), runs_checked = runs_checked + ?,
                       findings_raised = (SELECT count(*) FROM run_finding f WHERE f.job_id = run_review_job.id),
                       read_failures = 0,
                       failing_attempts = CASE WHEN failing_seq <= ? THEN 0 ELSE failing_attempts END,
                       failing_seq = CASE WHEN failing_seq <= ? THEN NULL ELSE failing_seq END
                 WHERE id = ? AND status IN ('QUEUED', 'RUNNING')""")
            .params(cursorSeq, runsChecked, cursorSeq, cursorSeq, jobId)
            .update() == 1;
    }

    /** Records that the evaluation of the run at this position failed for the job; answers how often by now. */
    int jobRunFailed(UUID jobId, long seq) {
        return jdbc.sql("""
                UPDATE run_review_job
                   SET failing_attempts = CASE WHEN failing_seq = ? THEN failing_attempts + 1 ELSE 1 END,
                       failing_seq = ?
                 WHERE id = ?
                RETURNING failing_attempts""")
            .params(seq, seq, jobId)
            .query(Integer.class)
            .single();
    }

    /**
     * Counts a run the job gave up on. Its failure is forgotten once the job's cursor passes it ({@link #progress}),
     * never here: a later run of the same batch may have failed since, and keeps its count.
     */
    void jobRunGivenUp(UUID jobId) {
        jdbc.sql("UPDATE run_review_job SET runs_failed = runs_failed + 1 WHERE id = ?").params(jobId).update();
    }

    /** Counts a pass of the job that failed outside a run's evaluation; answers how many in a row by now. */
    int jobPassFailed(UUID jobId) {
        return jdbc.sql("UPDATE run_review_job SET read_failures = read_failures + 1 WHERE id = ?"
                + " RETURNING read_failures")
            .params(jobId)
            .query(Integer.class)
            .single();
    }

    /**
     * Ends a job that waits or runs: {@code DONE}, {@code FAILED} with why, or {@code CANCELLED}; answers false for
     * one that ended already.
     */
    boolean finish(UUID jobId, String status, Instant at, @Nullable String failure) {
        return jdbc.sql("""
                UPDATE run_review_job SET status = ?, finished_at = ?, failure = ?
                 WHERE id = ? AND status IN ('QUEUED', 'RUNNING')""")
            .params(status, ts(at), failure, jobId)
            .update() == 1;
    }

    private static FindingRow finding(ResultSet rs, int row) throws SQLException {
        Array evidence = rs.getArray("evidence_event_ids");
        return new FindingRow(rs.getObject("id", UUID.class), rs.getObject("company_id", UUID.class),
                rs.getString("rule_id"), rs.getInt("rule_version"), rs.getString("severity"),
                rs.getObject("run_id", UUID.class), rs.getObject("conversation_id", UUID.class),
                rs.getObject("agent_id", UUID.class), rs.getObject("trigger_id", UUID.class),
                nullableInstant(rs, "run_ended_at"), nullableInstant(rs, "detected_at"),
                rs.getObject("job_id", UUID.class),
                rs.getString("facts"), List.of((UUID[]) evidence.getArray()), rs.getString("status"),
                rs.getObject("status_by", UUID.class), nullableInstant(rs, "status_at"), rs.getString("note"));
    }

    private static JobRow job(ResultSet rs, int row) throws SQLException {
        return new JobRow(rs.getObject("id", UUID.class), rs.getObject("company_id", UUID.class),
                rs.getString("rule_id"), rs.getInt("rule_version"), nullableInstant(rs, "period_from"),
                nullableInstant(rs, "period_to"), rs.getString("status"), rs.getLong("cursor_seq"),
                rs.getLong("runs_checked"), rs.getLong("findings_raised"), rs.getLong("runs_failed"),
                rs.getObject("requested_by", UUID.class),
                nullableInstant(rs, "requested_at"), nullableInstant(rs, "finished_at"), rs.getString("failure"));
    }
}
