-- Webhooks signed in the sender's own scheme (ADR-0136; CONVENTIONS §15.42). The schema owner runs this file.
--
-- A webhook system's scheme BODY_SIGNATURE (external_system.settings, as the other two) checks the HMAC-SHA256 of the raw
-- body, as Linear and many others sign. That signature covers the body alone: the delivery's id is in a header nobody
-- signed, so a captured body sent again under another id would be a new delivery to webhook_delivery_uq (V019). Each
-- system therefore takes a signed body once, for as long as its deliveries are kept (7 days):
--
--   webhook_delivery.body_sha256   the SHA-256 of a BODY_SIGNATURE delivery's body; null for the other schemes, whose
--                                  signature covers the id (STANDARD) or proves nothing about the body (SECRET_HEADER)

ALTER TABLE webhook_delivery ADD COLUMN body_sha256 bytea;
ALTER TABLE webhook_delivery ADD CONSTRAINT webhook_delivery_body_sha256_ck CHECK (
    body_sha256 IS NULL OR octet_length(body_sha256) = 32);

CREATE UNIQUE INDEX webhook_delivery_body_uq ON webhook_delivery (system_id, body_sha256)
    WHERE body_sha256 IS NOT NULL;
