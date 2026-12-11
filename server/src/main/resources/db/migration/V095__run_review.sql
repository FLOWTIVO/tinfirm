-- The security review of agent runs (ADR-0125): deterministic rules evaluated over the audit chain after each run
-- ends, and on request over past runs; a rule that matches raises a finding.
--
--   run_finding        a run that a rule matched: ids and the facts that make it readable, never content
--   run_review_job     a rule run over the runs that ended in a period, on an admin's request
--   run_review_cursor  how far in a company's chain the runs' ends were evaluated
--   run_review_due     the companies whose chain grew past their cursor, or that have a job to run: ids only

-- ---- run_finding ---------------------------------------------------------------------------------------------------

--   rule_id, rule_version  the rule as it was when it matched
--   run_id, conversation_id, agent_id, trigger_id
--                          ids as the audit chain records them, without foreign keys: a finding is kept as the chain
--                          is, whatever becomes of the rows they name
--   run_ended_at           the time of the run.finished event the rule was evaluated at
--   job_id                 the job that found it; NULL when it was found as the run ended
--   facts                  counts, tool names, systems' ids, hosts and the thresholds met, from audit events' details
--   evidence_event_ids     the audit events it rests on, at most 50
--   status                 OPEN, CONFIRMED or FALSE_POSITIVE, with who set it, when, and their note (on the row only,
--                          never audited; cleared when the conversation's content is erased)
CREATE TABLE run_finding (
    id                 uuid         PRIMARY KEY,
    company_id         uuid         NOT NULL REFERENCES company (id),
    rule_id            varchar(64)  NOT NULL,
    rule_version       integer      NOT NULL,
    severity           varchar(8)   NOT NULL,
    run_id             uuid         NOT NULL,
    conversation_id    uuid         NOT NULL,
    agent_id           uuid         NOT NULL,
    trigger_id         uuid,
    run_ended_at       timestamptz  NOT NULL,
    detected_at        timestamptz  NOT NULL,
    job_id             uuid,
    facts              jsonb        NOT NULL,
    evidence_event_ids uuid[]       NOT NULL,
    status             varchar(16)  NOT NULL DEFAULT 'OPEN',
    status_by          uuid         REFERENCES app_user (id) ON DELETE SET NULL,
    status_at          timestamptz,
    note               varchar(500),
    -- At most one finding per run and rule, whatever the rule's version.
    CONSTRAINT run_finding_run_rule_uq UNIQUE (company_id, rule_id, run_id),
    CONSTRAINT run_finding_rule_ck CHECK (rule_id ~ '^[a-z0-9][a-z0-9-]{0,63}$' AND rule_version >= 1),
    CONSTRAINT run_finding_severity_ck CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH')),
    CONSTRAINT run_finding_status_ck CHECK (status IN ('OPEN', 'CONFIRMED', 'FALSE_POSITIVE')),
    CONSTRAINT run_finding_facts_ck CHECK (jsonb_typeof(facts) = 'object'),
    CONSTRAINT run_finding_evidence_ck CHECK (cardinality(evidence_event_ids) <= 50),
    CONSTRAINT run_finding_note_ck CHECK (note IS NULL OR length(note) BETWEEN 1 AND 500)
);

-- The company's findings, newest first: the page's order, under each of its filters.
CREATE INDEX run_finding_company_idx ON run_finding (company_id, detected_at DESC, id DESC);
-- A conversation's findings, for the erasure of their notes.
CREATE INDEX run_finding_conversation_idx ON run_finding (conversation_id);

-- ---- run_review_job ------------------------------------------------------------------------------------------------

--   period_from, period_to  the runs that ended from the first (included) to the second (not included)
--   status                  QUEUED, RUNNING, DONE, FAILED or CANCELLED (by an admin)
--   cursor_seq              the position of the last run.finished event it evaluated: where a restart goes on
--   failing_seq, failing_attempts
--                           the event whose run's evaluation failed last, and how often: tried again at the next
--                           pass, and given up after the third time (runs_failed)
--   runs_failed             the runs it gave up on
--   read_failures           the passes in a row that failed outside a run's evaluation: FAILED after the fifth
--   failure                 why a FAILED job stopped
CREATE TABLE run_review_job (
    id              uuid         PRIMARY KEY,
    company_id      uuid         NOT NULL REFERENCES company (id),
    rule_id         varchar(64)  NOT NULL,
    rule_version    integer      NOT NULL,
    period_from     timestamptz  NOT NULL,
    period_to       timestamptz  NOT NULL,
    status          varchar(16)  NOT NULL DEFAULT 'QUEUED',
    cursor_seq      bigint       NOT NULL DEFAULT 0,
    runs_checked    bigint       NOT NULL DEFAULT 0,
    findings_raised bigint       NOT NULL DEFAULT 0,
    runs_failed     bigint       NOT NULL DEFAULT 0,
    failing_seq     bigint,
    failing_attempts integer     NOT NULL DEFAULT 0,
    read_failures   integer      NOT NULL DEFAULT 0,
    requested_by    uuid         REFERENCES app_user (id) ON DELETE SET NULL,
    requested_at    timestamptz  NOT NULL,
    finished_at     timestamptz,
    failure         varchar(500),
    CONSTRAINT run_review_job_status_ck CHECK (status IN ('QUEUED', 'RUNNING', 'DONE', 'FAILED', 'CANCELLED')),
    CONSTRAINT run_review_job_period_ck CHECK (period_from < period_to),
    CONSTRAINT run_review_job_counts_ck CHECK (cursor_seq >= 0 AND runs_checked >= 0 AND findings_raised >= 0
        AND runs_failed >= 0 AND failing_attempts >= 0 AND read_failures >= 0),
    CONSTRAINT run_review_job_finished_ck CHECK (
        (status IN ('DONE', 'FAILED', 'CANCELLED')) = (finished_at IS NOT NULL))
);

-- One job per company at a time.
CREATE UNIQUE INDEX run_review_job_active_uq ON run_review_job (company_id) WHERE status IN ('QUEUED', 'RUNNING');
-- The company's jobs, newest first.
CREATE INDEX run_review_job_company_idx ON run_review_job (company_id, requested_at DESC, id);

-- ---- run_review_cursor ---------------------------------------------------------------------------------------------

--   last_seq       the chain's position up to which every run that ended, and every late tool call of a run that had
--                  ended, was evaluated
--   claimed_until  a worker replica's lease on the company's review while it runs a pass; NULL or past: free
--   failing_seq, failing_attempts
--                  the event whose run's evaluation failed last, and how often: the cursor stops before it, it is
--                  tried again at the next pass, and given up after the third time (runs_skipped)
--   runs_skipped   the runs the review gave up on: shown to the admins
CREATE TABLE run_review_cursor (
    company_id    uuid        PRIMARY KEY REFERENCES company (id),
    last_seq      bigint      NOT NULL,
    updated_at    timestamptz NOT NULL,
    claimed_until timestamptz,
    failing_seq   bigint,
    failing_attempts integer  NOT NULL DEFAULT 0,
    runs_skipped  bigint      NOT NULL DEFAULT 0,
    CONSTRAINT run_review_cursor_seq_ck CHECK (last_seq >= 0 AND failing_attempts >= 0 AND runs_skipped >= 0)
);

ALTER TABLE run_finding ENABLE ROW LEVEL SECURITY;
ALTER TABLE run_finding FORCE ROW LEVEL SECURITY;
ALTER TABLE run_review_job ENABLE ROW LEVEL SECURITY;
ALTER TABLE run_review_job FORCE ROW LEVEL SECURITY;
ALTER TABLE run_review_cursor ENABLE ROW LEVEL SECURITY;
ALTER TABLE run_review_cursor FORCE ROW LEVEL SECURITY;

CREATE POLICY run_finding_tenant ON run_finding FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());
CREATE POLICY run_review_job_tenant ON run_review_job FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());
CREATE POLICY run_review_cursor_tenant ON run_review_cursor FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());

-- Written once and changed in place (a status, a note that an erasure clears, a job's progress, the cursor); never
-- removed.
GRANT SELECT, INSERT, UPDATE ON run_finding, run_review_job, run_review_cursor TO ${app_role};

-- The companies with something to review: their chain grew past their cursor (or they have none yet), or they have a
-- job to run. Ids only, for the worker, which reviews each company in its own context; the longest waiting first.
-- audit_chain_head has its owner's lookup policy since V023.
CREATE POLICY run_review_cursor_owner_lookup ON run_review_cursor FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY run_review_job_owner_lookup ON run_review_job FOR SELECT TO CURRENT_USER USING (true);

CREATE FUNCTION run_review_due(p_limit integer)
    RETURNS TABLE (company_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = pg_catalog, pg_temp
AS $$
    SELECT h.company_id
      FROM ${flyway:defaultSchema}.audit_chain_head h
      LEFT JOIN ${flyway:defaultSchema}.run_review_cursor c ON c.company_id = h.company_id
     WHERE h.company_id IS NOT NULL
       AND (c.company_id IS NULL
            OR c.last_seq < h.last_seq
            OR EXISTS (SELECT 1
                         FROM ${flyway:defaultSchema}.run_review_job j
                        WHERE j.company_id = h.company_id
                          AND j.status IN ('QUEUED', 'RUNNING')))
     ORDER BY c.updated_at NULLS FIRST, h.company_id
     LIMIT least(greatest(p_limit, 1), 500)
$$;

REVOKE ALL ON FUNCTION run_review_due(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION run_review_due(integer) TO ${app_role};
