-- A conversation's own branch (ADR-0120, the test report of 1.0.0-rc.3, R20-6).
--
--   conversation.branch  the branch its runs work on, fixed when it starts: agent/{key}-{suffix}, the suffix six
--                        characters of base32 (a-z, 2-7) of the SHA-256 of its id, the key cut so that the whole fits
--                        100 characters (ConversationInfo.newBranch). A key alone repeats across instances that share
--                        repositories, across companies of one instance with the same agent handle, and after a
--                        restore sets the key counter back; a new conversation then started from another one's
--                        branch, built on its commits and pushed them as its own. The id never repeats.
--                        NULL for a conversation from before, whose branch stays agent/{key}: nothing is backfilled,
--                        so that a conversation's branch never changes under its open pull request.
--
-- The column is fixed for the conversation's life, as its key is (conversation_fixed_ck): a trigger of its own, so
-- that conversation_fixed_ck stays as V011 wrote it. The table's grants to ${app_role} cover the new column.

ALTER TABLE conversation ADD COLUMN branch varchar(100);

ALTER TABLE conversation ADD CONSTRAINT conversation_branch_ck
    CHECK (branch IS NULL OR branch ~ '^agent/[a-z0-9]([a-z0-9-]*[a-z0-9])?-[a-z2-7]{6}$');

CREATE FUNCTION conversation_branch_fixed_ck() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path = ${flyway:defaultSchema}, pg_temp
AS $$
BEGIN
    IF NEW.branch IS DISTINCT FROM OLD.branch THEN
        RAISE EXCEPTION 'A conversation''s branch is fixed'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'conversation_branch_fixed_ck';
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER conversation_branch_fixed_ck_trg
    BEFORE UPDATE OF branch ON conversation
    FOR EACH ROW EXECUTE FUNCTION conversation_branch_fixed_ck();
