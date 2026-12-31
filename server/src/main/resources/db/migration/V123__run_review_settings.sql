-- The checks of tool calls, before they run and after: which rules, and which models (ADR-0142).
--
-- run_review_settings: at most one row per company; a company without one has no call checked.
--
--   rules           the fixed rules that look at a call before it runs: NEW_TOOL, SECRET, HIDDEN_TEXT; empty for none.
--   decision_model  the decision model that looks at a call before it runs, as the gateway names it, on the company's
--                   own key (ADR-0065); null for none.
--   before_model    the model that looks at a call before it runs: at what the decision model flags when one is chosen,
--                   else at the calls itself; null for none.
--   every_call      whether the first of the two looks at every call, or only at one that a rule flagged.
--   after_model     the model that looks at each call that ran, which nothing waits for; null for none.
--   failed_at       when the latest check gave no answer, with the model in failed_model, failure_code and why in
--                   failure_detail; all null once that model answered again.
--
-- decision.reason also holds why Tinfirm held a tool call that needs no approval (subject type TOOL_CALL): a model's
-- words or Tinfirm's own, cleared with the decision's other texts.
--
-- The conventions of V001 apply: company_id, ENABLE plus FORCE ROW LEVEL SECURITY, a policy on app_company_id(),
-- and grants to the runtime role ${app_role}.

CREATE TABLE run_review_settings (
    company_id      uuid          NOT NULL REFERENCES company (id),
    rules           text[]        NOT NULL,
    decision_model  varchar(200),
    before_model    varchar(200),
    every_call      boolean       NOT NULL,
    after_model     varchar(200),
    updated_at      timestamptz   NOT NULL,
    updated_by      uuid          REFERENCES app_user (id) ON DELETE SET NULL,
    failed_at       timestamptz,
    failed_model    varchar(200),
    failure_code    varchar(40),
    failure_detail  varchar(500),
    CONSTRAINT run_review_settings_pk PRIMARY KEY (company_id),
    CONSTRAINT run_review_settings_rules_ck CHECK (rules <@ ARRAY['NEW_TOOL', 'SECRET', 'HIDDEN_TEXT']
        AND array_position(rules, NULL) IS NULL),
    -- As the memory settings' model: no whitespace, no pattern.
    CONSTRAINT run_review_settings_decision_model_ck CHECK (decision_model ~ '^[^\s*]+$'),
    -- Another model than the one whose word it checks.
    CONSTRAINT run_review_settings_before_model_ck CHECK (before_model IS NULL
        OR before_model ~ '^[^\s*]+$' AND before_model IS DISTINCT FROM decision_model),
    CONSTRAINT run_review_settings_after_model_ck CHECK (after_model ~ '^[^\s*]+$'),
    -- A model before a call looks at every call, or at what a rule flags: never at nothing.
    CONSTRAINT run_review_settings_every_call_ck CHECK (CASE WHEN coalesce(decision_model, before_model) IS NULL THEN NOT every_call
        ELSE every_call OR cardinality(rules) > 0 END),
    CONSTRAINT run_review_settings_failure_ck CHECK (
        (failed_at IS NULL) = (failure_code IS NULL) AND (failed_at IS NULL) = (failure_detail IS NULL)
        AND (failed_at IS NULL) = (failed_model IS NULL))
);

CREATE INDEX run_review_settings_updated_by_idx ON run_review_settings (updated_by);

ALTER TABLE run_review_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE run_review_settings FORCE ROW LEVEL SECURITY;

CREATE POLICY run_review_settings_tenant ON run_review_settings FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());

GRANT SELECT, INSERT, UPDATE ON run_review_settings TO ${app_role};
