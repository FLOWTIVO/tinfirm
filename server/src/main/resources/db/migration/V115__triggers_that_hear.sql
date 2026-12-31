-- Triggers that hear each other (ADR-0140; CONVENTIONS §15.46). The schema owner runs this file.
--
-- Tinfirm's own writes raise no event. A trigger may name others whose agents' comments and pushes do: a review then
-- wakes the agent that wrote the change, and its fix the reviewer, for at most so many rounds until a person says so.
--
--   trigger.hears                    the triggers it hears, at most five; only a tracker's hears any
--   trigger.max_rounds               how often one of them may start it on a subject before a person is asked
--   system_write.trigger_id          the trigger whose agent this comment or push is: its own comment, or its turn's
--                                    result; null for a person's conversation and for Tinfirm's own notes (a failure,
--                                    a question, an answer), which nobody hears
--   trigger_firing.heard_trigger_id  the trigger whose comment or push fired it; null for a person's change
--   outcome SKIPPED_ROUNDS           the rounds were used up: a person lets them go on
--
-- Row-level security, the grants and the other constraints of V011 and V012 stay.

ALTER TABLE trigger
    ADD COLUMN hears uuid[] NOT NULL DEFAULT '{}',
    ADD COLUMN max_rounds smallint NOT NULL DEFAULT 3,
    ADD CONSTRAINT trigger_hears_ck CHECK (cardinality(hears) <= 5 AND NOT id = ANY (hears)
        AND (cardinality(hears) = 0 OR source = 'TRACKER')),
    ADD CONSTRAINT trigger_max_rounds_ck CHECK (max_rounds BETWEEN 1 AND 10);

ALTER TABLE system_write
    ADD COLUMN trigger_id uuid,
    ADD CONSTRAINT system_write_trigger_fk FOREIGN KEY (trigger_id, company_id) REFERENCES trigger (id, company_id),
    ADD CONSTRAINT system_write_trigger_ck CHECK (trigger_id IS NULL
        OR (kind IN ('COMMENT', 'PUSH') AND conversation_id IS NOT NULL));

ALTER TABLE trigger_firing
    ADD COLUMN heard_trigger_id uuid,
    ADD CONSTRAINT trigger_firing_heard_fk FOREIGN KEY (heard_trigger_id, company_id)
        REFERENCES trigger (id, company_id),
    -- A person who runs it now, or lets the rounds go on, is who fired it.
    ADD CONSTRAINT trigger_firing_heard_ck CHECK (heard_trigger_id IS NULL OR manual_by IS NULL),
    DROP CONSTRAINT trigger_firing_outcome_ck,
    ADD CONSTRAINT trigger_firing_outcome_ck CHECK (outcome IN ('STARTED', 'CONTINUED', 'SKIPPED_OPEN',
        'SKIPPED_MISSED', 'SKIPPED_CHAIN', 'SKIPPED_RATE', 'SKIPPED_AGENT_PAUSED', 'SKIPPED_ROUNDS', 'FAILED'));

-- The rounds of a trigger on a subject since a person last fired it there.
CREATE INDEX trigger_firing_rounds_idx ON trigger_firing (company_id, subject_id, created_at)
    WHERE subject_id IS NOT NULL;
