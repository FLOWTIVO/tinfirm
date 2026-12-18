-- Security levels of systems and the hosting of models (ADR-0131): a system's level says which models may read what it
-- answers (STANDARD any model, CONFIDENTIAL a model in a private cloud or self-hosted, RESTRICTED a self-hosted model
-- only), and an admin confirms where each of the gateway's models runs (CLOUD, PRIVATE_CLOUD, SELF_HOSTED). A model
-- without a row is CLOUD. A conversation keeps the strictest level it has met and never comes down; its turns, their
-- relay tokens and the memory notes it writes carry it.
--
--   external_system    security_level, STANDARD unless whoever manages the system sets another.
--   conversation       security_level: the highest level of what its turns have read, raised at each turn's plan.
--   run                security_level: the turn's level at its dispatch, which its relay tokens carry; the failure
--                      class MODEL_HOSTING_REQUIRED.
--   run_model_token    security_level: the relay refuses a request whose model's hosting does not meet it, and
--                      notes the model (model_hosting_refused), so that a run that fails after it says why.
--   agent_memory_note  security_level: the level of the conversation that wrote it (a merge: the highest of its
--                      sources'); a run reads only notes at or below its conversation's level.
--   model_hosting      the hosting an admin confirmed for a model name of the gateway, or a pattern ending in '*'.
--
-- The conventions of V001 apply: company_id, ENABLE plus FORCE ROW LEVEL SECURITY, a policy on app_company_id(),
-- and grants to the runtime role ${app_role}.

ALTER TABLE external_system ADD COLUMN security_level varchar(16) NOT NULL DEFAULT 'STANDARD';
ALTER TABLE external_system ADD CONSTRAINT external_system_security_level_ck
    CHECK (security_level IN ('STANDARD', 'CONFIDENTIAL', 'RESTRICTED'));

ALTER TABLE conversation ADD COLUMN security_level varchar(16) NOT NULL DEFAULT 'STANDARD';
ALTER TABLE conversation ADD CONSTRAINT conversation_security_level_ck
    CHECK (security_level IN ('STANDARD', 'CONFIDENTIAL', 'RESTRICTED'));

ALTER TABLE run ADD COLUMN security_level varchar(16) NOT NULL DEFAULT 'STANDARD';
ALTER TABLE run ADD CONSTRAINT run_security_level_ck
    CHECK (security_level IN ('STANDARD', 'CONFIDENTIAL', 'RESTRICTED'));
-- A turn whose model (a subscription: CLOUD) does not meet its level fails MODEL_HOSTING_REQUIRED.
ALTER TABLE run
    DROP CONSTRAINT run_failure_class_ck,
    ADD CONSTRAINT run_failure_class_ck CHECK (failure_class IS NULL OR failure_class IN (
        'USAGE_LIMIT', 'SERVER_LIMITED', 'CONTEXT_OVERFLOW', 'LOGIN_EXPIRED', 'VENDOR_BLOCKED', 'CREDENTIAL_LEAK',
        'PROTOCOL_ERROR', 'GUARD_STOPPED', 'TIME_LIMIT', 'GIT_ERROR', 'INFRA', 'RUNNER_UNAVAILABLE', 'MODEL_REFUSED',
        'LOST', 'RUNTIME_REMOVED', 'MODEL_NOT_ALLOWED', 'MODEL_REQUIRED', 'MODEL_NOT_SERVED', 'MODEL_HOSTING_REQUIRED'));

ALTER TABLE run_model_token ADD COLUMN security_level varchar(16) NOT NULL DEFAULT 'STANDARD';
ALTER TABLE run_model_token ADD CONSTRAINT run_model_token_security_level_ck
    CHECK (security_level IN ('STANDARD', 'CONFIDENTIAL', 'RESTRICTED'));
-- The model whose request the relay refused for its hosting, as V035's model_not_served: a run that fails after it
-- says why (MODEL_HOSTING_REQUIRED).
ALTER TABLE run_model_token ADD COLUMN model_hosting_refused varchar(200);

ALTER TABLE agent_memory_note ADD COLUMN security_level varchar(16) NOT NULL DEFAULT 'STANDARD';
ALTER TABLE agent_memory_note ADD CONSTRAINT agent_memory_note_security_level_ck
    CHECK (security_level IN ('STANDARD', 'CONFIDENTIAL', 'RESTRICTED'));

-- ---- model_hosting -------------------------------------------------------------------------------------------------

CREATE TABLE model_hosting (
    company_id  uuid          NOT NULL REFERENCES company (id),
    model       varchar(200)  NOT NULL,
    hosting     varchar(16)   NOT NULL,
    updated_at  timestamptz   NOT NULL,
    updated_by  uuid          REFERENCES app_user (id) ON DELETE SET NULL,
    CONSTRAINT model_hosting_pk PRIMARY KEY (company_id, model),
    -- A model's name as the gateway lists it, without whitespace; or a prefix of one followed by '*', never '*' alone;
    -- at most 200 characters with its '*', as the API takes it.
    CONSTRAINT model_hosting_model_ck CHECK (model ~ '^[^\s*]+\*?$'),
    CONSTRAINT model_hosting_hosting_ck CHECK (hosting IN ('CLOUD', 'PRIVATE_CLOUD', 'SELF_HOSTED'))
);

CREATE INDEX model_hosting_updated_by_idx ON model_hosting (updated_by);

ALTER TABLE model_hosting ENABLE ROW LEVEL SECURITY;
ALTER TABLE model_hosting FORCE ROW LEVEL SECURITY;

CREATE POLICY model_hosting_tenant ON model_hosting FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON model_hosting TO ${app_role};
