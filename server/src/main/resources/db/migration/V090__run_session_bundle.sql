-- What became of a run's session bundle (ADR-0097; the test report of 1.0.0-rc.3, R20-7).
--
--   run.session_bundle          the host's run.finished.sessionBundle: STORED, TOO_LARGE, REFUSED, FAILED or NONE;
--                               NULL for a run whose host reported none (no session bundles, an older host, a run that
--                               never finished). Kept so that a conversation is told once when its session stops being
--                               kept, not at every turn: a refusal tells it only when the run before did not end
--                               refused too.
--   run.session_bundle_refusal  why the server refused the run's bundle, in the words of its scan or limit ("it holds
--                               what looks like a credential (AWS access key)"): format or secret names, never a value;
--                               NULL when the server refused nothing (the host itself may still have refused to send it).
--
-- The table's grants to ${app_role} cover the new columns.

ALTER TABLE run ADD COLUMN session_bundle varchar(16);
ALTER TABLE run ADD COLUMN session_bundle_refusal varchar(500);

ALTER TABLE run ADD CONSTRAINT run_session_bundle_ck
    CHECK (session_bundle IS NULL OR session_bundle IN ('STORED', 'TOO_LARGE', 'REFUSED', 'FAILED', 'NONE'));
