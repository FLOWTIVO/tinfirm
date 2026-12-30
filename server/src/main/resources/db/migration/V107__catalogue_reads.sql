-- Tinfirm reads MCP servers' tools by itself (ADR-0134; CONVENTIONS §15.2, §15.40). The schema owner runs this file.
--
-- An MCP server's catalogue (system_tool) changed only when someone chose Refresh tools: a new server had no tools until
-- then, and a tool the server changed later kept its old description and schema. Worker replicas now read each
-- catalogue soon after its server is registered or given a credential, and again every few hours:
--
--   catalogue_read       one row per MCP server whose catalogue was read, made by its first read; none: never read, so due
--     next_read_at         when Tinfirm reads it next by itself; moved up to now when a credential on it becomes usable
--     lease_until          who reads it now holds it until then
--     read_at              when the server last listed its tools, to anyone
--     read_with            how that read reached it: NONE (without a credential), CREDENTIAL (one of the system's) or OWN
--                          (a member's own account); null before the first, and again once the server moved
--     credential_id        the system's credential of that read, which the next one uses while it works. A hint, not a
--                          foreign key: a credential that is gone is no longer usable, and the next read takes another;
--                          a key would lock the account's row under the system's, against the lock order
--     credential_required  the server refused the last read without a credential: none is sent again until it has one
--     last_error           why Tinfirm's last read by itself failed, with when, and how many failed in a row
--   catalogue_read_due   the servers due across companies, for the worker replicas (as V012's trigger_poll_due)
--
-- The conventions of V001 apply: company_id, ENABLE plus FORCE ROW LEVEL SECURITY, a policy on app_company_id(),
-- composite foreign keys with the company id, and grants to the runtime role ${app_role}.

CREATE TABLE catalogue_read (
    system_id            uuid          PRIMARY KEY,
    company_id           uuid          NOT NULL,
    next_read_at         timestamptz   NOT NULL,
    lease_until          timestamptz,
    read_at              timestamptz,
    read_with            varchar(10),
    credential_id        uuid,
    credential_required  boolean       NOT NULL DEFAULT false,
    last_error           varchar(500),
    last_error_at        timestamptz,
    failures             integer       NOT NULL DEFAULT 0,
    CONSTRAINT catalogue_read_system_fk FOREIGN KEY (system_id, company_id)
        REFERENCES external_system (id, company_id) ON DELETE CASCADE,
    CONSTRAINT catalogue_read_with_ck CHECK (read_with IS NULL OR read_with IN ('NONE', 'CREDENTIAL', 'OWN')),
    CONSTRAINT catalogue_read_at_ck CHECK (read_with IS NULL OR read_at IS NOT NULL),
    CONSTRAINT catalogue_read_credential_ck CHECK ((credential_id IS NOT NULL) = (read_with IS NOT DISTINCT FROM 'CREDENTIAL')),
    CONSTRAINT catalogue_read_failures_ck CHECK (failures >= 0),
    CONSTRAINT catalogue_read_error_ck CHECK ((last_error IS NULL) = (last_error_at IS NULL))
);

CREATE INDEX catalogue_read_company_idx ON catalogue_read (company_id);
CREATE INDEX catalogue_read_due_idx ON catalogue_read (next_read_at);

ALTER TABLE catalogue_read ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalogue_read FORCE ROW LEVEL SECURITY;

CREATE POLICY catalogue_read_tenant ON catalogue_read FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON catalogue_read TO ${app_role};

-- ---- catalogue_read_due ----------------------------------------------------------------------------------------------

-- The owner reads what the function below looks through (V001's SECURITY DEFINER lookups; external_system's is V017's);
-- the runtime role never does.
CREATE POLICY catalogue_read_owner_lookup ON catalogue_read FOR SELECT TO CURRENT_USER USING (true);

-- Those never read first, then the longest due. Ids only.
CREATE FUNCTION catalogue_read_due(p_now timestamptz, p_limit integer)
    RETURNS TABLE (system_id uuid, company_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path = pg_catalog, pg_temp
AS $$
    SELECT s.id, s.company_id
      FROM ${flyway:defaultSchema}.external_system s
      LEFT JOIN ${flyway:defaultSchema}.catalogue_read r ON r.system_id = s.id
     WHERE s.kind = 'MCP'
       AND s.paused_at IS NULL
       AND (r.system_id IS NULL OR (r.next_read_at <= p_now AND (r.lease_until IS NULL OR r.lease_until < p_now)))
     ORDER BY r.next_read_at NULLS FIRST, s.id
     LIMIT least(greatest(p_limit, 1), 500)
$$;

REVOKE ALL ON FUNCTION catalogue_read_due(timestamptz, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION catalogue_read_due(timestamptz, integer) TO ${app_role};
