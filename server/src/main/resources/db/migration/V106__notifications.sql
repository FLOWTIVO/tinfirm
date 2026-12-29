-- Agents notify the people their conversations belong to (ADR-0133; CONVENTIONS §15.39). The schema owner runs this file.
--
--   agent.notifications_allowed  whether the agent's runs list the tool notify: its editor's choice, off by default
--   notification_settings        the company's channels out of Tinfirm: email, push, its chats' bots, its Telegram bot
--   notification_channel         a member's own channels: email, Slack and Teams switched off or on, their Telegram account
--   notification_device          a member's browser that takes push notifications
--   notification_link            a member's request to connect their Telegram account, until its code is used or ends
--   notification                 what an agent told one member, which the inbox shows
--   notification_delivery        a notification on its way out on one channel, tried again until it arrives or is given up
--   chat_post.purpose            gains NOTIFY: a notification the bot of a chat wrote to a member (V017)
--
-- The conventions of V001 apply: company_id, ENABLE plus FORCE ROW LEVEL SECURITY, a policy on app_company_id(),
-- composite foreign keys with the company id, and grants to ${app_role}. A notification holds the agent's words, never a
-- credential: the service scans each with the vault before it writes it (ADR-0014).

-- ---- the agent's switch ------------------------------------------------------------------------------------------

ALTER TABLE agent
    ADD COLUMN notifications_allowed boolean NOT NULL DEFAULT false,
    -- The Setup assistant answers in its conversation and notifies nobody.
    ADD CONSTRAINT agent_builtin_notifications_ck CHECK (builtin_key IS NULL OR NOT notifications_allowed);

-- ---- the company's channels --------------------------------------------------------------------------------------

CREATE TABLE notification_settings (
    company_id            uuid          PRIMARY KEY REFERENCES company (id),
    email_enabled         boolean       NOT NULL DEFAULT false,
    -- Push (RFC 8030): the company's key pair (RFC 8292), made when push is first switched on and kept from then on,
    -- since the members' browsers subscribed with it. The private key is an internal secret of the vault (V002).
    push_enabled          boolean       NOT NULL DEFAULT false,
    push_secret_id        uuid,
    push_public_key       varchar(100),
    -- Slack and Teams: the bots of the company's chat systems (V017), to the chat users the members linked.
    slack_enabled         boolean       NOT NULL DEFAULT false,
    teams_enabled         boolean       NOT NULL DEFAULT false,
    -- The bot's token, an internal secret of the vault (V002), with who the bot is as Telegram said at the connection.
    telegram_secret_id    uuid,
    telegram_bot_id       bigint,
    telegram_bot_username varchar(64),
    -- The reading of the bot's messages while a member connects: the next update to ask for, which replica reads now,
    -- and why the last reading failed.
    telegram_next_update  bigint        NOT NULL DEFAULT 0,
    telegram_lease_until  timestamptz,
    telegram_read_error   varchar(500),
    updated_at            timestamptz   NOT NULL,
    updated_by            uuid          REFERENCES app_user (id) ON DELETE SET NULL,
    CONSTRAINT notification_settings_secret_fk FOREIGN KEY (telegram_secret_id, company_id)
        REFERENCES secret (id, company_id),
    CONSTRAINT notification_settings_push_secret_fk FOREIGN KEY (push_secret_id, company_id)
        REFERENCES secret (id, company_id),
    CONSTRAINT notification_settings_push_ck CHECK (
        (push_secret_id IS NULL) = (push_public_key IS NULL) AND (NOT push_enabled OR push_secret_id IS NOT NULL)),
    CONSTRAINT notification_settings_bot_ck CHECK (
        (telegram_secret_id IS NULL AND telegram_bot_id IS NULL AND telegram_bot_username IS NULL)
        OR (telegram_secret_id IS NOT NULL AND telegram_bot_id IS NOT NULL
            AND telegram_bot_username ~ '^[A-Za-z0-9_]{1,64}$'))
);

CREATE INDEX notification_settings_secret_idx ON notification_settings (telegram_secret_id)
    WHERE telegram_secret_id IS NOT NULL;
CREATE INDEX notification_settings_push_secret_idx ON notification_settings (push_secret_id)
    WHERE push_secret_id IS NOT NULL;

ALTER TABLE notification_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_settings FORCE ROW LEVEL SECURITY;

CREATE POLICY notification_settings_tenant ON notification_settings FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());

-- Changed in place, never removed.
GRANT SELECT, INSERT, UPDATE ON notification_settings TO ${app_role};

-- ---- a member's channels -----------------------------------------------------------------------------------------

CREATE TABLE notification_channel (
    id             uuid          PRIMARY KEY,
    company_id     uuid          NOT NULL REFERENCES company (id),
    principal_id   uuid          NOT NULL,
    kind           varchar(16)   NOT NULL,
    -- EMAIL, SLACK, TEAMS: whether the member takes them (no row: yes); a connected Telegram account is always on.
    enabled        boolean       NOT NULL DEFAULT true,
    -- TELEGRAM: the private chat with the bot; null for EMAIL, which goes to the member's account email, and for SLACK
    -- and TEAMS, which go to the chat user their link names (V017).
    address        varchar(200),
    -- TELEGRAM: the account as Telegram names it.
    label          varchar(200),
    -- Why nothing arrives there any more (the member blocked the bot), until they connect it again.
    broken_reason  varchar(500),
    created_at     timestamptz   NOT NULL,
    updated_at     timestamptz   NOT NULL,
    CONSTRAINT notification_channel_principal_fk FOREIGN KEY (principal_id, company_id)
        REFERENCES principal (id, company_id),
    CONSTRAINT notification_channel_uq UNIQUE (principal_id, kind),
    CONSTRAINT notification_channel_kind_ck CHECK (kind IN ('EMAIL', 'SLACK', 'TEAMS', 'TELEGRAM')),
    CONSTRAINT notification_channel_address_ck CHECK ((kind = 'TELEGRAM') = (address IS NOT NULL)),
    CONSTRAINT notification_channel_telegram_ck CHECK (kind <> 'TELEGRAM' OR address ~ '^[1-9][0-9]{0,18}$')
);

CREATE INDEX notification_channel_company_idx ON notification_channel (company_id, kind);

ALTER TABLE notification_channel ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_channel FORCE ROW LEVEL SECURITY;

CREATE POLICY notification_channel_tenant ON notification_channel FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON notification_channel TO ${app_role};

-- A browser's push subscription. Its endpoint is a URL of the browser's own push service, which only the holder of the
-- company's private key may send to; the two keys are the browser's, with which each message is encrypted (RFC 8291).
CREATE TABLE notification_device (
    id             uuid          PRIMARY KEY,
    company_id     uuid          NOT NULL REFERENCES company (id),
    principal_id   uuid          NOT NULL,
    endpoint       varchar(2000) NOT NULL,
    endpoint_hash  varchar(64)   NOT NULL,
    public_key     varchar(100)  NOT NULL,
    auth_secret    varchar(32)   NOT NULL,
    label          varchar(100)  NOT NULL,
    created_at     timestamptz   NOT NULL,
    updated_at     timestamptz   NOT NULL,
    CONSTRAINT notification_device_principal_fk FOREIGN KEY (principal_id, company_id)
        REFERENCES principal (id, company_id),
    CONSTRAINT notification_device_endpoint_uq UNIQUE (company_id, endpoint_hash),
    CONSTRAINT notification_device_hash_ck CHECK (endpoint_hash ~ '^[0-9a-f]{64}$'),
    CONSTRAINT notification_device_public_key_ck CHECK (public_key ~ '^[A-Za-z0-9_-]{87}$'),
    CONSTRAINT notification_device_auth_ck CHECK (auth_secret ~ '^[A-Za-z0-9_-]{22}$')
);

CREATE INDEX notification_device_principal_idx ON notification_device (principal_id, created_at);

ALTER TABLE notification_device ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_device FORCE ROW LEVEL SECURITY;

CREATE POLICY notification_device_tenant ON notification_device FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON notification_device TO ${app_role};

-- One waiting link per member: a new one replaces it. The code itself is never stored, only its SHA-256.
CREATE TABLE notification_link (
    principal_id  uuid         PRIMARY KEY,
    company_id    uuid         NOT NULL REFERENCES company (id),
    code_hash     varchar(64)  NOT NULL,
    created_at    timestamptz  NOT NULL,
    expires_at    timestamptz  NOT NULL,
    CONSTRAINT notification_link_principal_fk FOREIGN KEY (principal_id, company_id)
        REFERENCES principal (id, company_id),
    CONSTRAINT notification_link_code_uq UNIQUE (code_hash),
    CONSTRAINT notification_link_code_ck CHECK (code_hash ~ '^[0-9a-f]{64}$'),
    CONSTRAINT notification_link_times_ck CHECK (expires_at > created_at)
);

CREATE INDEX notification_link_company_idx ON notification_link (company_id);

ALTER TABLE notification_link ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_link FORCE ROW LEVEL SECURITY;

CREATE POLICY notification_link_tenant ON notification_link FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON notification_link TO ${app_role};

-- ---- notifications ------------------------------------------------------------------------------------------------

CREATE TABLE notification (
    id               uuid           PRIMARY KEY,
    company_id       uuid           NOT NULL REFERENCES company (id),
    conversation_id  uuid           NOT NULL,
    -- The conversation's trigger, NULL in a personal one: a member sees it while they act in the trigger's conversations.
    trigger_id       uuid,
    -- Whom it was sent to.
    principal_id     uuid           NOT NULL,
    -- The run and request of the tool call: a request sent again notifies nobody twice.
    run_id           uuid           NOT NULL,
    request_id       uuid           NOT NULL,
    title            varchar(120),
    message          varchar(2000)  NOT NULL,
    created_at       timestamptz    NOT NULL,
    CONSTRAINT notification_id_company_uq UNIQUE (id, company_id),
    CONSTRAINT notification_conversation_fk FOREIGN KEY (conversation_id, company_id)
        REFERENCES conversation (id, company_id) ON DELETE CASCADE,
    CONSTRAINT notification_principal_fk FOREIGN KEY (principal_id, company_id)
        REFERENCES principal (id, company_id),
    CONSTRAINT notification_request_uq UNIQUE (run_id, request_id, principal_id),
    CONSTRAINT notification_message_ck CHECK (btrim(message) <> '')
);

-- A member's inbox and their daily count; a conversation's hourly count; the sweep.
CREATE INDEX notification_principal_idx ON notification (company_id, principal_id, created_at);
CREATE INDEX notification_conversation_idx ON notification (conversation_id, created_at);

ALTER TABLE notification ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification FORCE ROW LEVEL SECURITY;

CREATE POLICY notification_tenant ON notification FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());

-- Written once, and swept: 30 days later, or once the conversation's content is purged.
GRANT SELECT, INSERT, DELETE ON notification TO ${app_role};

CREATE TABLE notification_delivery (
    id               uuid          PRIMARY KEY,
    company_id       uuid          NOT NULL REFERENCES company (id),
    notification_id  uuid          NOT NULL,
    channel          varchar(16)   NOT NULL,
    -- PENDING: to be sent, or sent again; SENT: the mail server, a browser's push service or the chat took it;
    -- FAILED: given up; SKIPPED: the member, the company or the channel no longer takes it.
    state            varchar(16)   NOT NULL DEFAULT 'PENDING',
    attempts         integer       NOT NULL DEFAULT 0,
    next_attempt_at  timestamptz   NOT NULL,
    lease_until      timestamptz,
    last_error       varchar(500),
    last_error_at    timestamptz,
    created_at       timestamptz   NOT NULL,
    finished_at      timestamptz,
    CONSTRAINT notification_delivery_notification_fk FOREIGN KEY (notification_id, company_id)
        REFERENCES notification (id, company_id) ON DELETE CASCADE,
    CONSTRAINT notification_delivery_uq UNIQUE (notification_id, channel),
    CONSTRAINT notification_delivery_channel_ck CHECK (channel IN ('EMAIL', 'PUSH', 'SLACK', 'TEAMS', 'TELEGRAM')),
    CONSTRAINT notification_delivery_state_ck CHECK (state IN ('PENDING', 'SENT', 'FAILED', 'SKIPPED')),
    CONSTRAINT notification_delivery_finished_ck CHECK ((state = 'PENDING') = (finished_at IS NULL)),
    CONSTRAINT notification_delivery_error_ck CHECK ((last_error IS NULL) = (last_error_at IS NULL))
);

CREATE INDEX notification_delivery_due_idx ON notification_delivery (next_attempt_at) WHERE state = 'PENDING';
CREATE INDEX notification_delivery_company_idx ON notification_delivery (company_id, channel, created_at);

ALTER TABLE notification_delivery ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_delivery FORCE ROW LEVEL SECURITY;

CREATE POLICY notification_delivery_tenant ON notification_delivery FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON notification_delivery TO ${app_role};

-- ---- the chats' bots ----------------------------------------------------------------------------------------------

-- A notification the bot wrote to a member, top level in their direct message: a reply in its thread starts no
-- conversation, the bot says where to answer.
ALTER TABLE chat_post DROP CONSTRAINT chat_post_purpose_ck;
ALTER TABLE chat_post ADD CONSTRAINT chat_post_purpose_ck CHECK (purpose IN (
    'ANSWER', 'FAILURE', 'QUESTION', 'APPROVAL', 'CONNECT', 'NOTICE', 'PICKER', 'LINK', 'SYSTEM', 'NOTIFY'));

-- ---- the workers' lookups ----------------------------------------------------------------------------------------

-- The owner reads what the functions below look through (V001's SECURITY DEFINER lookups); the runtime role never does.
CREATE POLICY notification_settings_owner_lookup ON notification_settings FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY notification_link_owner_lookup ON notification_link FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY notification_owner_lookup ON notification FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY notification_delivery_owner_lookup ON notification_delivery FOR SELECT TO CURRENT_USER USING (true);

-- The deliveries due now, oldest first, before any company context exists. A company whose runs are stopped sends
-- nothing until the stop is lifted. Ids only.
CREATE FUNCTION notification_delivery_due(p_now timestamptz, p_limit integer)
    RETURNS TABLE (delivery_id uuid, company_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = pg_catalog, pg_temp
AS $$
    SELECT d.id, d.company_id
      FROM ${flyway:defaultSchema}.notification_delivery d
      JOIN ${flyway:defaultSchema}.company c ON c.id = d.company_id AND c.runs_stopped_at IS NULL
     WHERE d.state = 'PENDING' AND d.next_attempt_at <= p_now
       AND (d.lease_until IS NULL OR d.lease_until < p_now)
     ORDER BY d.next_attempt_at, d.id
     LIMIT least(greatest(p_limit, 1), 500)
$$;

REVOKE ALL ON FUNCTION notification_delivery_due(timestamptz, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notification_delivery_due(timestamptz, integer) TO ${app_role};

-- The companies in which a member's link to the company's bot waits to be opened, and no replica reads its messages now.
CREATE FUNCTION notification_links_waiting(p_now timestamptz)
    RETURNS TABLE (company_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = pg_catalog, pg_temp
AS $$
    SELECT s.company_id
      FROM ${flyway:defaultSchema}.notification_settings s
     WHERE s.telegram_secret_id IS NOT NULL
       AND (s.telegram_lease_until IS NULL OR s.telegram_lease_until < p_now)
       AND EXISTS (SELECT 1 FROM ${flyway:defaultSchema}.notification_link l
                    WHERE l.company_id = s.company_id AND l.expires_at > p_now)
     ORDER BY s.company_id
$$;

REVOKE ALL ON FUNCTION notification_links_waiting(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notification_links_waiting(timestamptz) TO ${app_role};

-- The companies whose notifications or links the hourly sweep looks at.
CREATE FUNCTION notification_companies()
    RETURNS TABLE (company_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = pg_catalog, pg_temp
AS $$
    SELECT c.id
      FROM ${flyway:defaultSchema}.company c
     WHERE EXISTS (SELECT 1 FROM ${flyway:defaultSchema}.notification n WHERE n.company_id = c.id)
        OR EXISTS (SELECT 1 FROM ${flyway:defaultSchema}.notification_link l WHERE l.company_id = c.id)
     ORDER BY c.id
$$;

REVOKE ALL ON FUNCTION notification_companies() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION notification_companies() TO ${app_role};
