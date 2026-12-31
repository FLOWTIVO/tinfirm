-- The model that checks an unusual tool call before it runs (ADR-0142).
--
-- run_review_settings: at most one row per company; a company without one, or without a model, has no call checked.
--
--   check_model     the model, as the gateway names it, on the company's own key (ADR-0065); null for none.
--   failed_at       when the latest check gave no answer, with failure_code and why in failure_detail; all null once a
--                   later one answered.
--
-- decision.reason also holds why Tinfirm held a tool call that needs no approval (subject type TOOL_CALL): the model's
-- words, cleared with the decision's other texts.
--
-- The conventions of V001 apply: company_id, ENABLE plus FORCE ROW LEVEL SECURITY, a policy on app_company_id(),
-- and grants to the runtime role ${app_role}.

CREATE TABLE run_review_settings (
    company_id      uuid          NOT NULL REFERENCES company (id),
    check_model     varchar(200),
    updated_at      timestamptz   NOT NULL,
    updated_by      uuid          REFERENCES app_user (id) ON DELETE SET NULL,
    failed_at       timestamptz,
    failure_code    varchar(40),
    failure_detail  varchar(500),
    CONSTRAINT run_review_settings_pk PRIMARY KEY (company_id),
    -- As the memory settings' model: no whitespace, no pattern.
    CONSTRAINT run_review_settings_model_ck CHECK (check_model ~ '^[^\s*]+$'),
    CONSTRAINT run_review_settings_failure_ck CHECK (
        (failed_at IS NULL) = (failure_code IS NULL) AND (failed_at IS NULL) = (failure_detail IS NULL))
);

CREATE INDEX run_review_settings_updated_by_idx ON run_review_settings (updated_by);

ALTER TABLE run_review_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE run_review_settings FORCE ROW LEVEL SECURITY;

CREATE POLICY run_review_settings_tenant ON run_review_settings FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());

GRANT SELECT, INSERT, UPDATE ON run_review_settings TO ${app_role};
