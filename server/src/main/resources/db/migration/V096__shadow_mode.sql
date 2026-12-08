-- Shadow mode for a trigger (ADR-0126; CONVENTIONS §7, §15.34). The schema owner runs this file.
--
-- A trigger in shadow mode starts conversations from live events that write nothing outside Tinfirm: each write (a
-- WRITE tool call, the trigger's write-back, a push, a change request) is recorded as a proposal of its conversation,
-- which people compare with what they did on the same subject.
--
--   trigger.shadow             the setting, chosen at creation or switched by a person (trigger.shadow_entered,
--                              trigger.shadow_left)
--   conversation.shadow        fixed when the conversation starts from its trigger's setting; set later only when its
--                              trigger enters shadow mode (its open conversations at the switch, and any other of
--                              its conversations at the first write held afterwards), and never taken back
--                              (conversation_shadow_stays_ck): a conversation that held a write back never acts
--                              afterwards
--   conversation_proposal      a write that was not carried out
--   conversation_observation   what a tracker trigger's poll saw happen to the subject of a shadow conversation, beside
--                              people's comments, which are messages already
--   run_repository             the cause SHADOW of a read-only repository: cloned, never pushed
--
-- The conventions of V001 apply: company_id on every row, ENABLE plus FORCE ROW LEVEL SECURITY with a policy on
-- app_company_id(), composite foreign keys with the company id, grants to the runtime role ${app_role}.

-- ---- trigger.shadow, conversation.shadow ---------------------------------------------------------------------------

ALTER TABLE trigger ADD COLUMN shadow boolean NOT NULL DEFAULT false;

-- A chat thread is a dialogue: a channel trigger is never in shadow mode (ADR-0126, decision 11).
ALTER TABLE trigger ADD CONSTRAINT trigger_shadow_source_ck CHECK (NOT shadow OR source <> 'CHANNEL');

ALTER TABLE conversation ADD COLUMN shadow boolean NOT NULL DEFAULT false;

-- Only a trigger's conversation is a shadow conversation.
ALTER TABLE conversation ADD CONSTRAINT conversation_shadow_trigger_ck CHECK (NOT shadow OR trigger_id IS NOT NULL);

CREATE FUNCTION conversation_shadow_stays_ck() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path = ${flyway:defaultSchema}, pg_temp
AS $$
BEGIN
    IF OLD.shadow AND NOT NEW.shadow THEN
        RAISE EXCEPTION 'A shadow conversation stays a shadow conversation'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'conversation_shadow_stays_ck';
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER conversation_shadow_stays_ck_trg
    BEFORE UPDATE OF shadow ON conversation
    FOR EACH ROW EXECUTE FUNCTION conversation_shadow_stays_ck();

-- A trigger's open shadow conversations, and its page's list.
CREATE INDEX conversation_shadow_idx ON conversation (trigger_id) WHERE shadow;

-- ---- conversation_proposal -----------------------------------------------------------------------------------------

--   origin      TOOL (a WRITE tool call), WRITE_BACK (a row of the trigger's write-back outbox), PUSH (a branch with
--               new commits), CHANGE_REQUEST (the change request that push would have opened)
--   source_key  what was held, once: TOOL:{requestId}, DECISION:{decisionId}, OUTBOX:{outboxId},
--               PUSH:{runId}:{repositoryId}, CHANGE_REQUEST:{runId}:{repositoryId}
--   system_id   the system it would have been written to. No foreign key: a removed system's proposals stay
--   tool        the tool as its system names it (TOOL), the kind of write (WRITE_BACK: COMMENT, TRANSITION, ...),
--               'push' or 'open_change_request'
--   target      where: an issue's key, owner/repo#57, repository@branch
--   summary     the write in words, where the system module or the outbox gives them
--   arguments   exactly what would have been sent: a tool's checked arguments; a write-back's body, value and url; a
--               push's branch, commits and head commit
--   binding_id, account_id, holder_principal_id
--               the conversation's binding that would have written, its account and whom it acts through; no foreign
--               keys: they may go, and the proposal stays. NULL account on an MCP server that needs none
--   mark        a person's: MATCHES ("matches what we did") or DIFFERS ("does not match"); NULL: not marked
CREATE TABLE conversation_proposal (
    id                  uuid          PRIMARY KEY,
    company_id          uuid          NOT NULL,
    conversation_id     uuid          NOT NULL,
    run_id              uuid,
    origin              varchar(16)   NOT NULL,
    source_key          varchar(128)  NOT NULL,
    system_id           uuid,
    tool                varchar(64)   NOT NULL,
    target              varchar(500),
    summary             varchar(2000),
    arguments           jsonb         NOT NULL DEFAULT '{}'::jsonb,
    binding_id          uuid,
    account_id          uuid,
    holder_principal_id uuid,
    mark                varchar(8),
    marked_by           uuid          REFERENCES app_user (id) ON DELETE SET NULL,
    marked_at           timestamptz,
    created_at          timestamptz   NOT NULL,
    CONSTRAINT conversation_proposal_id_company_uq UNIQUE (id, company_id),
    CONSTRAINT conversation_proposal_source_uq UNIQUE (conversation_id, source_key),
    CONSTRAINT conversation_proposal_conversation_fk FOREIGN KEY (conversation_id, company_id)
        REFERENCES conversation (id, company_id),
    CONSTRAINT conversation_proposal_origin_ck CHECK (origin IN ('TOOL', 'WRITE_BACK', 'PUSH', 'CHANGE_REQUEST')),
    CONSTRAINT conversation_proposal_arguments_ck CHECK (jsonb_typeof(arguments) = 'object'),
    CONSTRAINT conversation_proposal_mark_ck CHECK (
        (mark IS NULL AND marked_at IS NULL AND marked_by IS NULL)
        OR (mark IN ('MATCHES', 'DIFFERS') AND marked_at IS NOT NULL))
);

-- A conversation's proposals in time order; a trigger's counts go through conversation_shadow_idx.
CREATE INDEX conversation_proposal_conversation_idx ON conversation_proposal (conversation_id, created_at, id);

-- ---- conversation_observation --------------------------------------------------------------------------------------

--   event       the edge the poll detected on the subject (ADR-0043), except a comment, which is a message
--   value       the status entered, the label added or removed
--   changed_at  when it happened at the system
-- No name of who did it: a person's words and name on a subject are the conversation's EXTERNAL messages only, which
-- an erasure of that person reaches.
CREATE TABLE conversation_observation (
    id              uuid          PRIMARY KEY,
    company_id      uuid          NOT NULL,
    conversation_id uuid          NOT NULL,
    event           varchar(32)   NOT NULL,
    value           varchar(255),
    changed_at      timestamptz   NOT NULL,
    created_at      timestamptz   NOT NULL,
    CONSTRAINT conversation_observation_conversation_fk FOREIGN KEY (conversation_id, company_id)
        REFERENCES conversation (id, company_id),
    CONSTRAINT conversation_observation_event_ck CHECK (event IN ('UPDATED', 'STATUS_ENTERED', 'LABEL_ADDED',
        'LABEL_REMOVED', 'ASSIGNED', 'CHANGE_REQUEST_OPENED', 'CHANGE_REQUEST_UPDATED', 'CLOSED'))
);

CREATE INDEX conversation_observation_conversation_idx
    ON conversation_observation (conversation_id, changed_at, id);

-- ---- run_repository: the cause SHADOW ------------------------------------------------------------------------------

ALTER TABLE run_repository DROP CONSTRAINT run_repository_read_only_cause_ck;
ALTER TABLE run_repository ADD CONSTRAINT run_repository_read_only_cause_ck CHECK (
    (NOT read_only AND read_only_cause IS NULL)
    OR (read_only AND read_only_cause IS NOT NULL
        AND read_only_cause IN ('AGENT', 'GRANT', 'REQUEST', 'SHADOW')));

-- ---- row-level security and grants ---------------------------------------------------------------------------------

ALTER TABLE conversation_proposal ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversation_proposal FORCE ROW LEVEL SECURITY;
ALTER TABLE conversation_observation ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversation_observation FORCE ROW LEVEL SECURITY;

CREATE POLICY conversation_proposal_tenant ON conversation_proposal FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());

CREATE POLICY conversation_observation_tenant ON conversation_observation FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());

-- A proposal is recorded once, marked by a person, and deleted with its conversation's content; an observation is
-- recorded once and deleted with it.
GRANT SELECT, INSERT, UPDATE, DELETE ON conversation_proposal TO ${app_role};
GRANT SELECT, INSERT, DELETE ON conversation_observation TO ${app_role};
