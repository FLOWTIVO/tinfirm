-- Bitbucket as a code host (ADR-0141): a BITBUCKET_CLOUD system is Bitbucket Cloud's API (base_url,
-- https://api.bitbucket.org/2.0), a BITBUCKET_DC system an instance of Bitbucket Data Center. Each has what GitHub has:
-- repositories, accounts and credentials, the fixed tools an agent may list, and TRACKER triggers that Tinfirm polls. No
-- table or column is new; the constraints that name the kinds take two more.
--
--   external_system  the kinds BITBUCKET_CLOUD and BITBUCKET_DC, with a base URL.
--   agent_system_ck  an agent may list a Bitbucket system for its tools and repositories.
--   trigger_ck       a TRACKER trigger may belong to a Bitbucket system.

-- ---- external_system -----------------------------------------------------------------------------------------------

ALTER TABLE external_system DROP CONSTRAINT external_system_kind_ck;
ALTER TABLE external_system ADD CONSTRAINT external_system_kind_ck CHECK (kind IN ('JIRA_DC', 'JIRA_CLOUD', 'GITHUB',
    'GITLAB', 'LINEAR', 'BITBUCKET_CLOUD', 'BITBUCKET_DC', 'GIT', 'MCP', 'SLACK', 'TEAMS', 'BUZZ', 'WEBHOOK', 'FEED'));

-- ---- agent_system --------------------------------------------------------------------------------------------------

-- As V112's, and Bitbucket's two kinds.
CREATE OR REPLACE FUNCTION agent_system_ck() RETURNS trigger
    LANGUAGE plpgsql
AS $$
DECLARE
    v_kind  varchar(16);
    v_owner uuid;
BEGIN
    SELECT s.kind, s.owner_principal_id INTO v_kind, v_owner
      FROM external_system s
     WHERE s.id = NEW.system_id AND s.company_id = NEW.company_id;
    IF v_owner IS NOT NULL THEN
        RAISE EXCEPTION 'An agent lists only company systems; a personal MCP server is added in one''s settings'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'agent_system_personal_ck';
    END IF;
    IF v_kind IS NOT NULL AND v_kind NOT IN ('JIRA_DC', 'JIRA_CLOUD', 'GITHUB', 'GITLAB', 'LINEAR', 'BITBUCKET_CLOUD',
            'BITBUCKET_DC', 'GIT', 'MCP', 'SLACK') THEN
        RAISE EXCEPTION 'An agent lists only systems with tools or repositories'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'agent_system_kind_ck';
    END IF;
    RETURN NEW;
END
$$;

-- ---- trigger -------------------------------------------------------------------------------------------------------

-- As V112's, and a TRACKER trigger's system of either Bitbucket kind.
CREATE OR REPLACE FUNCTION trigger_ck() RETURNS trigger
    LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'INSERT' AND NEW.source = 'TRACKER' AND NOT EXISTS (
            SELECT 1 FROM external_system s
             WHERE s.id = NEW.system_id AND s.company_id = NEW.company_id AND s.owner_principal_id IS NULL
               AND s.kind IN ('JIRA_DC', 'JIRA_CLOUD', 'GITHUB', 'GITLAB', 'LINEAR', 'BITBUCKET_CLOUD', 'BITBUCKET_DC')) THEN
        RAISE EXCEPTION 'A tracker trigger belongs to a company system of kind JIRA_DC, JIRA_CLOUD, GITHUB, GITLAB, LINEAR, BITBUCKET_CLOUD or BITBUCKET_DC'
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
