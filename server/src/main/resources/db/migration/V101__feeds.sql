-- Feeds (ADR-0129): a FEED system names an RSS, Atom or JSON feed by its URL (base_url) and how often Tinfirm reads it
-- (settings pollIntervalSeconds); Tinfirm reads it and makes each item it has not read before a delivery of the system
-- (webhook_delivery, V019), which fires the system's FEED triggers. A FEED trigger is a webhook trigger's twin (V030):
-- one DELIVERED event without a value, the webhook's conditions on the delivery's body, conversations of the place
-- WEBHOOK. A FEED system has no secret, and nothing posted to Tinfirm reaches it (webhook_system_by_id names WEBHOOK
-- systems only).
--
--   external_system  the kind FEED, with a base URL.
--   trigger          the source FEED, its shape, its conditions, and its system's kind in trigger_ck.
--   feed_poll        one row per feed that Tinfirm reads, made by its first read: when it is read next and who holds it
--                    (a lease), the URL it last read and the validators the feed answered (ETag, Last-Modified), when a
--                    read last recorded the feed's items without delivering them (seeded_at: null until the next read
--                    does), and the reads that failed in a row with the last failure.
--   feed_item        each item a feed system read, by its delivery id, once: when it was first and last in the feed,
--                    and whether it was delivered or only recorded (a seeding read, the company's stop). Kept 90 days
--                    after it was last in the feed, so that an item a feed lists again within them is not delivered
--                    again.
--   feed_poll_due    the feeds due across companies, for the worker replicas (as V012's trigger_poll_due): those with
--                    an active FEED trigger, not paused, never read or due and not held; and those whose read seeded
--                    them and that have no active trigger now, read once more to forget the seeding.
--
-- The conventions of V001 apply: company_id, ENABLE plus FORCE ROW LEVEL SECURITY, a policy on app_company_id(),
-- composite foreign keys with the company id, and grants to the runtime role ${app_role}.

-- ---- external_system -----------------------------------------------------------------------------------------------

ALTER TABLE external_system DROP CONSTRAINT external_system_kind_ck;
ALTER TABLE external_system ADD CONSTRAINT external_system_kind_ck CHECK (kind IN ('JIRA_DC', 'JIRA_CLOUD', 'GITHUB',
    'GITLAB', 'GIT', 'MCP', 'SLACK', 'TEAMS', 'BUZZ', 'WEBHOOK', 'FEED'));

-- ---- trigger -------------------------------------------------------------------------------------------------------

ALTER TABLE trigger DROP CONSTRAINT trigger_source_kind_ck;
ALTER TABLE trigger ADD CONSTRAINT trigger_source_kind_ck CHECK (source IN ('TRACKER', 'SCHEDULE', 'CHANNEL',
    'WEBHOOK', 'FEED'));

ALTER TABLE trigger DROP CONSTRAINT trigger_shape_ck;
ALTER TABLE trigger ADD CONSTRAINT trigger_shape_ck CHECK (
    (source = 'TRACKER' AND system_id IS NOT NULL AND jsonb_array_length(events) BETWEEN 1 AND 5
     AND schedule_cron IS NULL AND schedule_zone IS NULL AND overlap IS NULL AND catch_up IS NULL
     AND next_run_at IS NULL)
    OR (source = 'SCHEDULE' AND system_id IS NULL AND jsonb_array_length(events) = 0 AND scope IS NULL
        AND schedule_cron IS NOT NULL AND schedule_zone IS NOT NULL AND overlap IS NOT NULL
        AND catch_up IS NOT NULL)
    OR (source = 'CHANNEL' AND system_id IS NOT NULL AND jsonb_array_length(events) = 1
        AND events -> 0 ->> 'event' = 'MENTIONED' AND scope IS NULL AND jsonb_array_length(conditions) = 0
        AND subject = 'ANY' AND repeat = 'EVERY_TIME' AND schedule_cron IS NULL AND schedule_zone IS NULL
        AND overlap IS NULL AND catch_up IS NULL AND next_run_at IS NULL)
    OR (source = 'WEBHOOK' AND system_id IS NOT NULL AND jsonb_array_length(events) BETWEEN 1 AND 20
        AND NOT jsonb_path_exists(events, '$[*] ? (@.event != "DELIVERED")') AND scope IS NULL
        AND subject = 'ANY' AND repeat = 'EVERY_TIME' AND schedule_cron IS NULL AND schedule_zone IS NULL
        AND overlap IS NULL AND catch_up IS NULL AND next_run_at IS NULL)
    OR (source = 'FEED' AND system_id IS NOT NULL AND jsonb_array_length(events) = 1
        AND events -> 0 ->> 'event' = 'DELIVERED' AND events -> 0 ->> 'value' IS NULL AND scope IS NULL
        AND jsonb_array_length(conditions) = 0 AND subject = 'ANY' AND repeat = 'EVERY_TIME'
        AND schedule_cron IS NULL AND schedule_zone IS NULL AND overlap IS NULL AND catch_up IS NULL
        AND next_run_at IS NULL));

ALTER TABLE trigger DROP CONSTRAINT trigger_webhook_conditions_ck;
ALTER TABLE trigger ADD CONSTRAINT trigger_webhook_conditions_ck CHECK (
    jsonb_typeof(webhook_conditions) = 'array' AND jsonb_array_length(webhook_conditions) <= 5
    AND (jsonb_array_length(webhook_conditions) = 0 OR source IN ('WEBHOOK', 'FEED')));

-- T1 and the trigger's fixed parts, as V030's, and a FEED trigger's system of kind FEED.
CREATE OR REPLACE FUNCTION trigger_ck() RETURNS trigger
    LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'INSERT' AND NEW.source = 'TRACKER' AND NOT EXISTS (
            SELECT 1 FROM external_system s
             WHERE s.id = NEW.system_id AND s.company_id = NEW.company_id AND s.owner_principal_id IS NULL
               AND s.kind IN ('JIRA_DC', 'JIRA_CLOUD', 'GITHUB', 'GITLAB')) THEN
        RAISE EXCEPTION 'A tracker trigger belongs to a company system of kind JIRA_DC, JIRA_CLOUD, GITHUB or GITLAB'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'trigger_source_ck';
    END IF;
    IF TG_OP = 'INSERT' AND NEW.source = 'CHANNEL' AND NOT EXISTS (
            SELECT 1 FROM external_system s
             WHERE s.id = NEW.system_id AND s.company_id = NEW.company_id AND s.owner_principal_id IS NULL
               AND s.kind IN ('SLACK', 'TEAMS')) THEN
        RAISE EXCEPTION 'A channel trigger belongs to a company system of kind SLACK or TEAMS'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'trigger_source_ck';
    END IF;
    IF TG_OP = 'INSERT' AND NEW.source = 'WEBHOOK' AND NOT EXISTS (
            SELECT 1 FROM external_system s
             WHERE s.id = NEW.system_id AND s.company_id = NEW.company_id AND s.owner_principal_id IS NULL
               AND s.kind = 'WEBHOOK') THEN
        RAISE EXCEPTION 'A webhook trigger belongs to a company system of kind WEBHOOK'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'trigger_source_ck';
    END IF;
    IF TG_OP = 'INSERT' AND NEW.source = 'FEED' AND NOT EXISTS (
            SELECT 1 FROM external_system s
             WHERE s.id = NEW.system_id AND s.company_id = NEW.company_id AND s.owner_principal_id IS NULL
               AND s.kind = 'FEED') THEN
        RAISE EXCEPTION 'A feed trigger belongs to a company system of kind FEED'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'trigger_source_ck';
    END IF;
    IF TG_OP = 'UPDATE' THEN
        IF NEW.source IS DISTINCT FROM OLD.source OR NEW.system_id IS DISTINCT FROM OLD.system_id
           OR NEW.agent_id IS DISTINCT FROM OLD.agent_id OR NEW.company_id IS DISTINCT FROM OLD.company_id
           OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
            RAISE EXCEPTION 'A trigger''s source, system and agent are fixed'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'trigger_fixed_ck';
        END IF;
        IF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL THEN
            RAISE EXCEPTION 'A deleted trigger stays deleted'
                USING ERRCODE = 'check_violation', CONSTRAINT = 'trigger_deleted_final_ck';
        END IF;
    END IF;
    IF NEW.payer_principal_id IS NOT NULL AND NEW.payer_principal_id <> NEW.author_principal_id AND NOT EXISTS (
            SELECT 1 FROM principal p
             WHERE p.id = NEW.payer_principal_id AND p.company_id = NEW.company_id AND p.kind = 'SERVICE') THEN
        RAISE EXCEPTION 'A trigger is paid by its author or by a service identity, never by another member'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'trigger_payer_holder_ck';
    END IF;
    RETURN NEW;
END
$$;

-- ---- feed_poll ---------------------------------------------------------------------------------------------------

CREATE TABLE feed_poll (
    system_id      uuid          PRIMARY KEY,
    company_id     uuid          NOT NULL,
    next_read_at   timestamptz   NOT NULL,
    lease_until    timestamptz,
    feed_url       varchar(500),
    seeded_at      timestamptz,
    etag           varchar(500),
    last_modified  varchar(100),
    last_read_at   timestamptz,
    last_error     varchar(500),
    last_error_at  timestamptz,
    failures       integer       NOT NULL DEFAULT 0,
    CONSTRAINT feed_poll_system_fk FOREIGN KEY (system_id, company_id)
        REFERENCES external_system (id, company_id) ON DELETE CASCADE,
    CONSTRAINT feed_poll_failures_ck CHECK (failures >= 0),
    CONSTRAINT feed_poll_error_ck CHECK ((last_error IS NULL) = (last_error_at IS NULL)),
    -- A seeded feed was seeded from a URL, which a later read compares with the system's.
    CONSTRAINT feed_poll_seeded_ck CHECK (seeded_at IS NULL OR feed_url IS NOT NULL)
);

CREATE INDEX feed_poll_company_idx ON feed_poll (company_id);
CREATE INDEX feed_poll_due_idx ON feed_poll (next_read_at);

ALTER TABLE feed_poll ENABLE ROW LEVEL SECURITY;
ALTER TABLE feed_poll FORCE ROW LEVEL SECURITY;

CREATE POLICY feed_poll_tenant ON feed_poll FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON feed_poll TO ${app_role};

-- ---- feed_item ---------------------------------------------------------------------------------------------------

CREATE TABLE feed_item (
    system_id      uuid          NOT NULL,
    company_id     uuid          NOT NULL,
    item_id        varchar(200)  NOT NULL,
    first_seen_at  timestamptz   NOT NULL,
    last_seen_at   timestamptz   NOT NULL,
    delivered      boolean       NOT NULL,
    CONSTRAINT feed_item_pk PRIMARY KEY (system_id, item_id),
    CONSTRAINT feed_item_system_fk FOREIGN KEY (system_id, company_id)
        REFERENCES external_system (id, company_id) ON DELETE CASCADE,
    -- The delivery id of webhook_delivery (V019): 1 to 200 printable ASCII characters.
    CONSTRAINT feed_item_id_ck CHECK (item_id ~ '^[\x21-\x7e]{1,200}$'),
    CONSTRAINT feed_item_seen_ck CHECK (last_seen_at >= first_seen_at)
);

CREATE INDEX feed_item_company_idx ON feed_item (company_id);
-- The pass's sweep of items no longer in the feed.
CREATE INDEX feed_item_seen_idx ON feed_item (system_id, last_seen_at);

ALTER TABLE feed_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE feed_item FORCE ROW LEVEL SECURITY;

CREATE POLICY feed_item_tenant ON feed_item FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON feed_item TO ${app_role};

-- ---- feed_poll_due -----------------------------------------------------------------------------------------------

CREATE FUNCTION feed_poll_due(p_now timestamptz, p_limit integer)
    RETURNS TABLE (system_id uuid, company_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = pg_catalog, pg_temp
AS $$
    SELECT s.id, s.company_id
      FROM ${flyway:defaultSchema}.external_system s
      LEFT JOIN ${flyway:defaultSchema}.feed_poll p ON p.system_id = s.id
     WHERE s.kind = 'FEED'
       AND (p.system_id IS NULL OR (p.next_read_at <= p_now AND (p.lease_until IS NULL OR p.lease_until < p_now)))
       AND ((s.paused_at IS NULL
             AND EXISTS (SELECT 1 FROM ${flyway:defaultSchema}.trigger t
                          WHERE t.company_id = s.company_id AND t.system_id = s.id AND t.source = 'FEED'
                            AND t.deleted_at IS NULL AND t.status = 'ACTIVE'))
            OR p.seeded_at IS NOT NULL)
     ORDER BY p.next_read_at NULLS FIRST, s.id
     LIMIT least(greatest(p_limit, 1), 500)
$$;

REVOKE ALL ON FUNCTION feed_poll_due(timestamptz, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION feed_poll_due(timestamptz, integer) TO ${app_role};
