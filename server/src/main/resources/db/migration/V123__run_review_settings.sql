-- The checks of tool calls: when they run, which rules, and which models (ADR-0142).
--
-- run_review_settings: at most one row per company; a company without one has no call checked.
--
--   checked             OFF; BEFORE_CALL: a call waits for its checks, and a suspicious one for a person; AFTER_CALL:
--                       nothing waits, and a suspicious one is a finding.
--   rules               the fixed rules that look at a call: NEW_TOOL, SECRET, HIDDEN_TEXT.
--   every_call_model    the model that looks at every call, as the gateway names it, on the company's own key
--                       (ADR-0065); null for none.
--   check_reads         whether it looks at a call that only reads, too.
--   flagged_call_model  the model that judges what a rule or the model above flagged; null for none.
--   hold_unanswered     whether a call that a rule flagged waits for a person when no model could judge it.
--   failed_at           when the latest check gave no answer, with the model in failed_model, failure_code and why in
--                       failure_detail; all null once that model answered again.
--
-- decision.reason also holds why Tinfirm held a tool call that needs no approval (subject type TOOL_CALL): a model's
-- words or Tinfirm's own, cleared with the decision's other texts.
--
-- The conventions of V001 apply: company_id, ENABLE plus FORCE ROW LEVEL SECURITY, a policy on app_company_id(),
-- and grants to the runtime role ${app_role}.

CREATE TABLE run_review_settings (
    company_id          uuid          NOT NULL REFERENCES company (id),
    checked             varchar(16)   NOT NULL,
    rules               text[]        NOT NULL,
    every_call_model    varchar(200),
    check_reads         boolean       NOT NULL,
    flagged_call_model  varchar(200),
    hold_unanswered     boolean       NOT NULL,
    updated_at          timestamptz   NOT NULL,
    updated_by          uuid          REFERENCES app_user (id) ON DELETE SET NULL,
    failed_at           timestamptz,
    failed_model        varchar(200),
    failure_code        varchar(40),
    failure_detail      varchar(500),
    CONSTRAINT run_review_settings_pk PRIMARY KEY (company_id),
    CONSTRAINT run_review_settings_checked_ck CHECK (checked IN ('OFF', 'BEFORE_CALL', 'AFTER_CALL')),
    CONSTRAINT run_review_settings_rules_ck CHECK (rules <@ ARRAY['NEW_TOOL', 'SECRET', 'HIDDEN_TEXT']
        AND array_position(rules, NULL) IS NULL),
    -- As the memory settings' model: no whitespace, no pattern.
    CONSTRAINT run_review_settings_every_call_model_ck CHECK (every_call_model ~ '^[^\s*]+$'),
    CONSTRAINT run_review_settings_flagged_call_model_ck CHECK (flagged_call_model ~ '^[^\s*]+$'),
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
