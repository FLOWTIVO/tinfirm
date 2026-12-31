-- Test cases for an agent (ADR-0138; CONVENTIONS §7, §15.44). The schema owner runs this file.
--
-- Whoever edits an agent saves how a past conversation began as a test case, and runs the case again on the agent as
-- it is, or with a change not saved yet. A test is a conversation of the tester's with one turn, always a shadow
-- conversation (V100): nothing it would write outside Tinfirm is written.
--
--   agent_candidate                 what a start of tests ran: the agent's ceiling, instructions and pins at that
--                                   moment, with the change tried; written once, never the agent's own
--   agent_test_case                 what starts a test: a conversation's first turn, by reference, or words written
--                                   for the case
--   agent_test                      one case run once: its conversation, and the tester's judgement
--   conversation.agent_candidate_id what the conversation's turns use in place of the agent's version; NULL for every
--                                   conversation that is not a test
--
-- A case saved from a conversation holds none of its words: they are read there each time, so that retention and an
-- erasure, which remove them there, reach the case. The purge of that conversation deletes the case and takes the
-- content of its tests along.
--
-- The conventions of V001 apply: company_id on every row, ENABLE plus FORCE ROW LEVEL SECURITY with a policy on
-- app_company_id(), composite foreign keys with the company id, grants to the runtime role ${app_role}.

-- ---- agent_candidate -----------------------------------------------------------------------------------------------

--   base_version  the agent's version the change was tried on
--   definition    as agent_version.definition; instructions and skills as V080's
--   changed       what the change touched: INSTRUCTIONS, SYSTEMS, REPOSITORIES, HOSTS, SKILLS; empty for none
CREATE TABLE agent_candidate (
    id           uuid          PRIMARY KEY,
    company_id   uuid          NOT NULL,
    agent_id     uuid          NOT NULL,
    base_version integer       NOT NULL,
    definition   jsonb         NOT NULL,
    instructions text          NOT NULL,
    skills       jsonb         NOT NULL,
    changed      varchar(16)[] NOT NULL,
    created_by   uuid          REFERENCES app_user (id) ON DELETE SET NULL,
    created_at   timestamptz   NOT NULL,
    CONSTRAINT agent_candidate_id_company_uq UNIQUE (id, company_id),
    -- The target of conversation's key: a test runs a candidate of its own agent.
    CONSTRAINT agent_candidate_agent_uq UNIQUE (id, agent_id, company_id),
    CONSTRAINT agent_candidate_agent_fk FOREIGN KEY (agent_id, company_id) REFERENCES agent (id, company_id),
    CONSTRAINT agent_candidate_base_version_ck CHECK (base_version >= 1),
    CONSTRAINT agent_candidate_definition_ck CHECK (jsonb_typeof(definition) = 'object'),
    CONSTRAINT agent_candidate_skills_ck CHECK (jsonb_typeof(skills) = 'array'),
    CONSTRAINT agent_candidate_changed_ck CHECK (
        changed <@ ARRAY['INSTRUCTIONS', 'SYSTEMS', 'REPOSITORIES', 'HOSTS', 'SKILLS']::varchar[])
);

CREATE INDEX agent_candidate_agent_idx ON agent_candidate (agent_id, created_at);

-- ---- agent_test_case -----------------------------------------------------------------------------------------------

--   source_conversation_id  the conversation whose first turn is the case; NULL for a written one
--   source_run_id           that first turn's run
--   request                 a written case's words; NULL for a conversation's, whose words stay there
CREATE TABLE agent_test_case (
    id                     uuid         PRIMARY KEY,
    company_id             uuid         NOT NULL,
    agent_id               uuid         NOT NULL,
    name                   varchar(100) NOT NULL,
    source_conversation_id uuid,
    source_run_id          uuid,
    request                text,
    created_by             uuid         REFERENCES app_user (id) ON DELETE SET NULL,
    created_at             timestamptz  NOT NULL,
    updated_at             timestamptz  NOT NULL,
    CONSTRAINT agent_test_case_id_company_uq UNIQUE (id, company_id),
    CONSTRAINT agent_test_case_agent_fk FOREIGN KEY (agent_id, company_id) REFERENCES agent (id, company_id),
    CONSTRAINT agent_test_case_source_fk FOREIGN KEY (source_conversation_id, company_id)
        REFERENCES conversation (id, company_id),
    CONSTRAINT agent_test_case_source_ck CHECK (
        (request IS NULL AND source_conversation_id IS NOT NULL AND source_run_id IS NOT NULL)
        OR (request IS NOT NULL AND source_conversation_id IS NULL AND source_run_id IS NULL)),
    CONSTRAINT agent_test_case_request_ck CHECK (request IS NULL OR length(request) BETWEEN 1 AND 32000)
);

CREATE UNIQUE INDEX agent_test_case_name_uq ON agent_test_case (agent_id, lower(name));
CREATE UNIQUE INDEX agent_test_case_source_uq ON agent_test_case (agent_id, source_conversation_id);
-- The cases of a conversation that is purged.
CREATE INDEX agent_test_case_conversation_idx ON agent_test_case (source_conversation_id)
    WHERE source_conversation_id IS NOT NULL;

-- ---- conversation: a test ------------------------------------------------------------------------------------------

ALTER TABLE conversation ADD COLUMN agent_candidate_id uuid;
ALTER TABLE conversation ADD CONSTRAINT conversation_agent_candidate_fk
    FOREIGN KEY (agent_candidate_id, agent_id, company_id) REFERENCES agent_candidate (id, agent_id, company_id);

-- A test is a person's, and always a shadow conversation; every other shadow conversation is a trigger's (V100).
ALTER TABLE conversation ADD CONSTRAINT conversation_test_ck CHECK (
    agent_candidate_id IS NULL OR (shadow AND trigger_id IS NULL AND person_principal_id IS NOT NULL));
ALTER TABLE conversation DROP CONSTRAINT conversation_shadow_trigger_ck;
ALTER TABLE conversation ADD CONSTRAINT conversation_shadow_trigger_ck CHECK (
    NOT shadow OR trigger_id IS NOT NULL OR agent_candidate_id IS NOT NULL);

-- What its turns use is fixed at its start: a test never becomes a conversation that writes, nor the other way round.
CREATE FUNCTION conversation_test_fixed_ck() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path = ${flyway:defaultSchema}, pg_temp
AS $$
BEGIN
    IF OLD.agent_candidate_id IS DISTINCT FROM NEW.agent_candidate_id THEN
        RAISE EXCEPTION 'What a test runs is fixed at its start'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'conversation_test_fixed_ck';
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER conversation_test_fixed_ck_trg
    BEFORE UPDATE OF agent_candidate_id ON conversation
    FOR EACH ROW EXECUTE FUNCTION conversation_test_fixed_ck();

-- A test ends with its turn (TEST_DONE).
ALTER TABLE conversation DROP CONSTRAINT conversation_ended_reason_ck;
ALTER TABLE conversation ADD CONSTRAINT conversation_ended_reason_ck CHECK (ended_reason IS NULL OR ended_reason IN (
    'USER', 'AGENT_DELETED', 'PERSON_LEFT', 'AUTHOR_LEFT', 'TRIGGER_DELETED', 'SUBJECT_CLOSED', 'SUPERSEDED',
    'SYSTEM_REMOVED', 'TEST_DONE'));

-- ---- agent_test ----------------------------------------------------------------------------------------------------

--   case_id                 NULL once the case was deleted
--   source_conversation_id  the case's, kept past the case, with source_run_id: the retention and an erasure of that
--                           conversation take the test's content too
--   request                 a written case's words as this test got them; NULL for a conversation's, and once the
--                           test's own content was purged or erased (agent_test_source_ck allows neither source)
--   mark                    the tester's: BETTER, SAME or WORSE than the old result; NULL: not marked
CREATE TABLE agent_test (
    conversation_id        uuid        PRIMARY KEY,
    company_id             uuid        NOT NULL,
    agent_id               uuid        NOT NULL,
    candidate_id           uuid        NOT NULL,
    case_id                uuid,
    source_conversation_id uuid,
    source_run_id          uuid,
    request                text,
    mark                   varchar(8),
    marked_at              timestamptz,
    created_at             timestamptz NOT NULL,
    CONSTRAINT agent_test_conversation_fk FOREIGN KEY (conversation_id, company_id)
        REFERENCES conversation (id, company_id),
    CONSTRAINT agent_test_candidate_fk FOREIGN KEY (candidate_id, company_id)
        REFERENCES agent_candidate (id, company_id),
    CONSTRAINT agent_test_case_fk FOREIGN KEY (case_id, company_id)
        REFERENCES agent_test_case (id, company_id) ON DELETE SET NULL (case_id),
    CONSTRAINT agent_test_source_fk FOREIGN KEY (source_conversation_id, company_id)
        REFERENCES conversation (id, company_id),
    CONSTRAINT agent_test_source_ck CHECK ((source_conversation_id IS NULL) = (source_run_id IS NULL)
        AND (request IS NULL OR source_conversation_id IS NULL)),
    CONSTRAINT agent_test_mark_ck CHECK (
        (mark IS NULL AND marked_at IS NULL)
        OR (mark IN ('BETTER', 'SAME', 'WORSE') AND marked_at IS NOT NULL))
);

CREATE INDEX agent_test_agent_idx ON agent_test (agent_id, created_at DESC);
CREATE INDEX agent_test_case_idx ON agent_test (case_id, created_at DESC) WHERE case_id IS NOT NULL;
CREATE INDEX agent_test_candidate_idx ON agent_test (candidate_id);
CREATE INDEX agent_test_source_idx ON agent_test (source_conversation_id) WHERE source_conversation_id IS NOT NULL;

-- ---- row-level security and grants ---------------------------------------------------------------------------------

ALTER TABLE agent_candidate ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_candidate FORCE ROW LEVEL SECURITY;
ALTER TABLE agent_test_case ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_test_case FORCE ROW LEVEL SECURITY;
ALTER TABLE agent_test ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_test FORCE ROW LEVEL SECURITY;

CREATE POLICY agent_candidate_tenant ON agent_candidate FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());
CREATE POLICY agent_test_case_tenant ON agent_test_case FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());
CREATE POLICY agent_test_tenant ON agent_test FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());

-- A candidate is written once and kept, as a version is.
GRANT SELECT, INSERT ON agent_candidate TO ${app_role};
GRANT SELECT, INSERT, UPDATE, DELETE ON agent_test_case TO ${app_role};
GRANT SELECT, INSERT, UPDATE ON agent_test TO ${app_role};
