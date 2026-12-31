-- An admin allows a model without a price by its name (ADR-0135, decision 8), not every such model with one switch.
--
-- model_without_price: one row for each model of the company that the relay and the company's own key take although the
-- gateway has no price for it, so that no budget limits it. V109's switch goes: a company that had it on names its models
-- again, since it never said which ones it meant.
--
-- The conventions of V001 apply: company_id, ENABLE plus FORCE ROW LEVEL SECURITY, a policy on app_company_id(),
-- and grants to the runtime role ${app_role}.

ALTER TABLE model_settings DROP COLUMN allow_without_price;

CREATE TABLE model_without_price (
    company_id  uuid          NOT NULL REFERENCES company (id),
    model       varchar(200)  NOT NULL,
    allowed_at  timestamptz   NOT NULL,
    allowed_by  uuid          REFERENCES app_user (id) ON DELETE SET NULL,
    CONSTRAINT model_without_price_pk PRIMARY KEY (company_id, model),
    -- A model's name as a run asks the gateway for it: no whitespace, and no pattern.
    CONSTRAINT model_without_price_model_ck CHECK (model ~ '^[^\s*]+$')
);

CREATE INDEX model_without_price_allowed_by_idx ON model_without_price (allowed_by);

ALTER TABLE model_without_price ENABLE ROW LEVEL SECURITY;
ALTER TABLE model_without_price FORCE ROW LEVEL SECURITY;

CREATE POLICY model_without_price_tenant ON model_without_price FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());

GRANT SELECT, INSERT, DELETE ON model_without_price TO ${app_role};
