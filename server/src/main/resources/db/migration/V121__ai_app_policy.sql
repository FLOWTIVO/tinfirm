-- Which of people's AI apps are shown conversations above Standard (ADR-0131, decision 8): none unless an admin says so.
-- A company without a row shows them to none, as before.
--
--   shown           NONE; CHOSEN, the apps of client_ids only; ALL_BUT_CHOSEN, every app, a new one included, but those.
--   restricted_too  whether those apps see RESTRICTED conversations as well as CONFIDENTIAL ones.
--   client_ids      each app's OAuth client id (its metadata document's address, or a built-in client's id), or
--                   'personal-access-tokens' for every client that signs in with one.
--   version         one more with every change, for optimistic locking; 0 is a company without a row.
--
-- The conventions of V001 apply: company_id, ENABLE plus FORCE ROW LEVEL SECURITY, a policy on app_company_id(),
-- and grants to the runtime role ${app_role}.

CREATE TABLE ai_app_policy (
    company_id      uuid         NOT NULL REFERENCES company (id),
    shown           varchar(16)  NOT NULL,
    restricted_too  boolean      NOT NULL,
    client_ids      text[]       NOT NULL,
    version         integer      NOT NULL,
    updated_at      timestamptz  NOT NULL,
    updated_by      uuid         REFERENCES app_user (id) ON DELETE SET NULL,
    CONSTRAINT ai_app_policy_pk PRIMARY KEY (company_id),
    CONSTRAINT ai_app_policy_version_ck CHECK (version > 0),
    CONSTRAINT ai_app_policy_shown_ck CHECK (shown IN ('NONE', 'CHOSEN', 'ALL_BUT_CHOSEN')),
    CONSTRAINT ai_app_policy_none_ck CHECK (shown <> 'NONE' OR (cardinality(client_ids) = 0 AND NOT restricted_too)),
    CONSTRAINT ai_app_policy_chosen_ck CHECK (shown <> 'CHOSEN' OR cardinality(client_ids) > 0),
    CONSTRAINT ai_app_policy_client_ids_ck CHECK (cardinality(client_ids) <= 50
        AND array_position(client_ids, NULL) IS NULL)
);

CREATE INDEX ai_app_policy_updated_by_idx ON ai_app_policy (updated_by);

ALTER TABLE ai_app_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_app_policy FORCE ROW LEVEL SECURITY;

CREATE POLICY ai_app_policy_tenant ON ai_app_policy FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());

GRANT SELECT, INSERT, UPDATE ON ai_app_policy TO ${app_role};
