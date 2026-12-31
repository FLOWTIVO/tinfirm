-- ADR-0124, decision 8: the first of the two approvals of a call counts for 3 days, no longer for 24 hours. This is
-- V094's function with the new window, the one of DecisionApprovalStore.WINDOW, which the service applies first; in
-- hours, so that a change of the clocks moves nothing. No row changes: an approval that was marked lapsed stays so,
-- and one that was not counts until its 3 days are over.
--
-- Whether a decision needs two approvers never changes, and it is decided APPROVED only with two live approvals of two
-- principals (the unique index), neither of them its conversation's person (decision_approval_ck), both given within
-- the 72 hours before it is decided.
CREATE OR REPLACE FUNCTION decision_two_approvers_ck() RETURNS trigger
    LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.two_approvers IS DISTINCT FROM OLD.two_approvers THEN
        RAISE EXCEPTION 'Whether a decision needs two approvers never changes'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_two_approvers_ck';
    END IF;
    IF NEW.two_approvers AND NEW.outcome = 'APPROVED' AND OLD.outcome IS DISTINCT FROM 'APPROVED'
       AND (SELECT count(DISTINCT a.principal_id) FROM decision_approval a
             WHERE a.decision_id = NEW.id AND a.lapsed_at IS NULL
               AND a.approved_at > NEW.decided_at - interval '72 hours') < 2 THEN
        RAISE EXCEPTION 'This decision is approved by two different members'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_two_approvers_ck';
    END IF;
    RETURN NEW;
END
$$;
