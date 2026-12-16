-- The Setup assistant (ADR-0127; CONVENTIONS §15.35). The schema owner runs this file.
--
--   agent.builtin_key   'setup' for the company's Setup assistant, an agent that ships with Tinfirm: owned by nobody,
--                       used by every member, edited by nobody; null for every other agent
--   assistant_settings  the company's switch of the assistant, the model its turns use and what each member may spend
--                       on it per day (UTC)
--   setup_draft         the changes the assistant proposed in a conversation, each the body of the request the app's
--                       editor would send, which the conversation's person applies through the usual operation or
--                       discards
--
-- The conventions of V001 apply: the rows are the company's, row-level security and the runtime role's grants stay.

-- ---- the built-in agent ------------------------------------------------------------------------------------------

ALTER TABLE agent ADD COLUMN builtin_key varchar(16);

ALTER TABLE agent
    ADD CONSTRAINT agent_builtin_key_ck CHECK (builtin_key IS NULL OR builtin_key = 'setup'),
    -- A built-in agent is nobody's: no member owns it, so no owner's rights reach it.
    ADD CONSTRAINT agent_builtin_owner_ck CHECK (builtin_key IS NULL OR owner_principal_id IS NULL);

-- One live built-in agent of a key per company.
CREATE UNIQUE INDEX agent_builtin_uq ON agent (company_id, builtin_key)
    WHERE builtin_key IS NOT NULL AND deleted_at IS NULL;

-- ---- the assistant's settings ------------------------------------------------------------------------------------

CREATE TABLE assistant_settings (
    company_id    uuid          PRIMARY KEY REFERENCES company (id),
    enabled       boolean       NOT NULL DEFAULT true,
    model         varchar(200),
    daily_cap_usd numeric(10,2) NOT NULL DEFAULT 2,
    updated_at    timestamptz   NOT NULL,
    updated_by    uuid          REFERENCES app_user (id) ON DELETE SET NULL,
    CONSTRAINT assistant_settings_model_ck
        CHECK (model IS NULL OR model ~ '^[A-Za-z0-9][A-Za-z0-9._:/@+\[\]-]{0,199}$'),
    CONSTRAINT assistant_settings_cap_ck CHECK (daily_cap_usd BETWEEN 0 AND 1000)
);

ALTER TABLE assistant_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE assistant_settings FORCE ROW LEVEL SECURITY;

CREATE POLICY assistant_settings_tenant ON assistant_settings FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());

-- Changed in place, never removed.
GRANT SELECT, INSERT, UPDATE ON assistant_settings TO ${app_role};

-- ---- drafts --------------------------------------------------------------------------------------------------------

CREATE TABLE setup_draft (
    id              uuid          PRIMARY KEY,
    company_id      uuid          NOT NULL REFERENCES company (id),
    conversation_id uuid          NOT NULL,
    -- The conversation's person, the only one who reads, applies or discards it.
    principal_id    uuid          NOT NULL,
    -- The run and request of the tool call that proposed it: a request sent again proposes nothing twice.
    run_id          uuid          NOT NULL,
    request_id      uuid          NOT NULL,
    kind            varchar(16)   NOT NULL,
    operation       varchar(32)   NOT NULL,
    title           varchar(200)  NOT NULL,
    note            varchar(2000),
    body            jsonb         NOT NULL,
    depends_on      uuid[]        NOT NULL DEFAULT '{}',
    state           varchar(16)   NOT NULL DEFAULT 'PROPOSED',
    object_id       uuid,
    created_at      timestamptz   NOT NULL,
    decided_at      timestamptz,
    decided_by      uuid          REFERENCES app_user (id) ON DELETE SET NULL,
    CONSTRAINT setup_draft_conversation_fk FOREIGN KEY (conversation_id, company_id)
        REFERENCES conversation (id, company_id) ON DELETE CASCADE,
    CONSTRAINT setup_draft_request_uq UNIQUE (run_id, request_id),
    CONSTRAINT setup_draft_kind_ck CHECK (kind IN ('AGENT', 'TRIGGER', 'PERSONAL_SERVER', 'CONNECT_ACCOUNT')),
    CONSTRAINT setup_draft_operation_ck
        CHECK (operation IN ('createAgent', 'createTrigger', 'createSystem', 'connectAccount')),
    CONSTRAINT setup_draft_state_ck CHECK (state IN ('PROPOSED', 'APPLIED', 'DISCARDED')),
    CONSTRAINT setup_draft_title_ck CHECK (length(btrim(title)) BETWEEN 1 AND 200),
    -- A body is a JSON object of at most 64 KiB, the cap a tool call's arguments have (R64).
    CONSTRAINT setup_draft_body_ck CHECK (jsonb_typeof(body) = 'object' AND octet_length(body::text) <= 65536),
    CONSTRAINT setup_draft_applied_ck CHECK ((state = 'APPLIED') = (object_id IS NOT NULL)),
    CONSTRAINT setup_draft_decided_ck CHECK ((state = 'PROPOSED') = (decided_at IS NULL))
);

CREATE INDEX setup_draft_conversation_idx ON setup_draft (conversation_id, created_at);
CREATE INDEX setup_draft_created_idx ON setup_draft (created_at);

ALTER TABLE setup_draft ENABLE ROW LEVEL SECURITY;
ALTER TABLE setup_draft FORCE ROW LEVEL SECURITY;

CREATE POLICY setup_draft_tenant ON setup_draft FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());

-- Proposed, decided and swept: 30 days after their proposal, or once their conversation's content is purged.
GRANT SELECT, INSERT, UPDATE, DELETE ON setup_draft TO ${app_role};

-- ---- the companies -------------------------------------------------------------------------------------------------

-- Every company, for the worker's jobs that visit each one before any company context exists: the provisioning of
-- its built-in agents and the sweep of its drafts. Ids only.
CREATE FUNCTION assistant_companies()
    RETURNS TABLE (company_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = pg_catalog, pg_temp
AS $$
    SELECT c.id
      FROM ${flyway:defaultSchema}.company c
     ORDER BY c.id
$$;

REVOKE ALL ON FUNCTION assistant_companies() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION assistant_companies() TO ${app_role};
