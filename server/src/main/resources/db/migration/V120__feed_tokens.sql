-- A feed that is not public (ADR-0129, decision 11): the token or password a FEED system's reads send, a managed company
-- secret of its system (FEED_TOKEN_{HANDLE}). How it is sent (scheme, header, username) and the origin it was given for
-- are in settings.feedAuth: it goes to no other origin.
--
--   external_system.feed_secret_id      the secret; none for a public feed. Never through the API.
--   external_system.feed_secret_set_at  when an admin last stored it, for the system's page.
--
-- The conventions of V001 apply (a composite foreign key with the company id).

ALTER TABLE external_system ADD COLUMN feed_secret_id uuid;
ALTER TABLE external_system ADD COLUMN feed_secret_set_at timestamptz;
ALTER TABLE external_system ADD CONSTRAINT external_system_feed_secret_fk
    FOREIGN KEY (feed_secret_id, company_id)
    REFERENCES secret (id, company_id) ON DELETE SET NULL (feed_secret_id);
ALTER TABLE external_system ADD CONSTRAINT external_system_feed_secret_ck CHECK (
    (feed_secret_id IS NULL AND feed_secret_set_at IS NULL) OR kind = 'FEED');
CREATE INDEX external_system_feed_secret_idx ON external_system (feed_secret_id) WHERE feed_secret_id IS NOT NULL;
