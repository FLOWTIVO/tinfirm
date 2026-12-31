-- A model without a price is refused on a budget (ADR-0135): the gateway counts no spend for it, so no budget limits it.
--
--   run              the failure class MODEL_PRICE_MISSING.
--   run_model_token  model_without_price: the model the relay last refused because the gateway knows no price for it,
--                    as V035's model_not_served and V104's model_hosting_refused, so that a run that fails after it
--                    says why.
--   model_settings   allow_without_price: the company takes requests for models without a price, which no budget
--                    limits; false for every company, also one that uses such a model today.

ALTER TABLE run
    DROP CONSTRAINT run_failure_class_ck,
    ADD CONSTRAINT run_failure_class_ck CHECK (failure_class IS NULL OR failure_class IN (
        'USAGE_LIMIT', 'SERVER_LIMITED', 'CONTEXT_OVERFLOW', 'LOGIN_EXPIRED', 'VENDOR_BLOCKED', 'CREDENTIAL_LEAK',
        'PROTOCOL_ERROR', 'GUARD_STOPPED', 'TIME_LIMIT', 'GIT_ERROR', 'INFRA', 'RUNNER_UNAVAILABLE', 'MODEL_REFUSED',
        'LOST', 'RUNTIME_REMOVED', 'MODEL_NOT_ALLOWED', 'MODEL_REQUIRED', 'MODEL_NOT_SERVED', 'MODEL_HOSTING_REQUIRED',
        'MODEL_PRICE_MISSING'));

ALTER TABLE run_model_token ADD COLUMN model_without_price varchar(200);

ALTER TABLE model_settings ADD COLUMN allow_without_price boolean NOT NULL DEFAULT false;
