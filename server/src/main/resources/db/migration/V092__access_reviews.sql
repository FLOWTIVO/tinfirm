-- Access reviews for agents (ADR-0122, CONVENTIONS §15.30): how much an agent used each thing it can reach, as a
-- small aggregate of what the audit log records, and when its access was last reviewed.
--
--   agent_access_usage      one row per agent, item and UTC day on which the item was used
--   access_review_settings  the company's interval between reviews
--   agent (changed)         access_review_from, access_reviewed_at, access_reviewed_by
--
-- The conventions of V001 apply: company_id, ENABLE plus FORCE ROW LEVEL SECURITY, a policy on app_company_id(),
-- composite foreign keys with the company id, and grants to ${app_role}.

-- ---- usage ---------------------------------------------------------------------------------------------------------

-- Counted by the code that records the audit event and written when its transaction commits: a TOOL row for each
-- tool.called (item: the tool's name), a REPOSITORY row for each repository of run.finished the run pushed to (item:
-- the repository's id). No foreign key to the system or the repository: the history stays when they go. The
-- rows go with the agent's row; a soft-deleted agent keeps them. No personal data.
--
--   used_on       the UTC day
--   uses          how many times that day
--   last_used_at  the latest of them
CREATE TABLE agent_access_usage (
    company_id   uuid        NOT NULL,
    agent_id     uuid        NOT NULL,
    kind         varchar(16) NOT NULL,
    system_id    uuid        NOT NULL,
    item         varchar(64) NOT NULL,
    used_on      date        NOT NULL,
    uses         integer     NOT NULL,
    last_used_at timestamptz NOT NULL,
    -- The panel reads an agent's rows by this key, never the audit log.
    CONSTRAINT agent_access_usage_pk PRIMARY KEY (agent_id, kind, system_id, item, used_on),
    CONSTRAINT agent_access_usage_agent_fk FOREIGN KEY (agent_id, company_id)
        REFERENCES agent (id, company_id) ON DELETE CASCADE,
    CONSTRAINT agent_access_usage_kind_ck CHECK (kind IN ('TOOL', 'REPOSITORY')),
    CONSTRAINT agent_access_usage_uses_ck CHECK (uses > 0)
);

-- FORCE follows the rows the schema owner writes below.
ALTER TABLE agent_access_usage ENABLE ROW LEVEL SECURITY;

-- What the chains already hold, in two steps, so that the long one locks nothing.
--
-- 1. The pass over audit_event, into a temporary table. The schema owner reads every company's events under FORCE
--    (the policy audit_event_owner_lookup of V073), so this takes ACCESS SHARE on audit_event and nothing else: events
--    are appended meanwhile. An event whose details are not the ids they should be is left out.
CREATE TEMPORARY TABLE v092_usage ON COMMIT DROP AS
SELECT e.company_id, e.actor_id AS agent_id, 'TOOL' AS kind, e.details ->> 'systemId' AS system_id,
       e.details ->> 'tool' AS item, CAST(e.occurred_at AT TIME ZONE 'UTC' AS date) AS used_on, count(*) AS uses,
       max(e.occurred_at) AS last_used_at
  FROM audit_event e
 WHERE e.action = 'tool.called' AND e.actor_type = 'AGENT' AND e.company_id IS NOT NULL AND e.actor_id IS NOT NULL
   AND e.details ->> 'systemId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   AND e.details ->> 'tool' ~ '^[A-Za-z0-9_-]{1,64}$'
 GROUP BY 1, 2, 4, 5, 6
UNION ALL
SELECT e.company_id, CAST(e.details ->> 'agentId' AS uuid), 'REPOSITORY', NULL, pushed.id,
       CAST(e.occurred_at AT TIME ZONE 'UTC' AS date), count(*), max(e.occurred_at)
  FROM audit_event e
  -- The CASE, not a WHERE: nothing promises that a filter runs before the function, which refuses a scalar.
  CROSS JOIN LATERAL jsonb_array_elements_text(
      CASE WHEN jsonb_typeof(e.details -> 'pushedRepositoryIds') = 'array'
           THEN e.details -> 'pushedRepositoryIds' ELSE '[]'::jsonb END) AS pushed (id)
 WHERE e.action = 'run.finished' AND e.company_id IS NOT NULL
   AND e.details ->> 'agentId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 GROUP BY 1, 2, 5, 6;

-- 2. The rows whose agent is still there, and for a push whose repository is. The schema owner reads agent and
--    system_repository only without FORCE, and ALTER TABLE takes ACCESS EXCLUSIVE on each until this migration
--    commits: every read and write of the two tables waits from here on. So nothing slow follows: this insert of
--    the aggregated rows, the review's columns and their index on agent, and two small tables.
ALTER TABLE agent NO FORCE ROW LEVEL SECURITY;
ALTER TABLE system_repository NO FORCE ROW LEVEL SECURITY;

INSERT INTO agent_access_usage (company_id, agent_id, kind, system_id, item, used_on, uses, last_used_at)
SELECT u.company_id, u.agent_id, u.kind, CAST(u.system_id AS uuid), u.item, u.used_on, u.uses, u.last_used_at
  FROM v092_usage u
  JOIN agent a ON a.id = u.agent_id AND a.company_id = u.company_id
 WHERE u.kind = 'TOOL'
UNION ALL
SELECT u.company_id, u.agent_id, u.kind, r.system_id, u.item, u.used_on, u.uses, u.last_used_at
  FROM v092_usage u
  JOIN agent a ON a.id = u.agent_id AND a.company_id = u.company_id
  JOIN system_repository r ON CAST(r.id AS varchar) = u.item AND r.company_id = u.company_id
 WHERE u.kind = 'REPOSITORY';

ALTER TABLE agent_access_usage FORCE ROW LEVEL SECURITY;
ALTER TABLE system_repository FORCE ROW LEVEL SECURITY;
ALTER TABLE agent FORCE ROW LEVEL SECURITY;

CREATE POLICY agent_access_usage_tenant ON agent_access_usage FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());

-- Counted up, never removed by the application: the rows go with their agent.
GRANT SELECT, INSERT, UPDATE ON agent_access_usage TO ${app_role};

-- ---- the review ----------------------------------------------------------------------------------------------------

--   access_review_from   since when the current interval runs: when the agent first reached something (its creation
--                        when it did then), the upgrade for an agent from before it, then each review
--   access_reviewed_at   the last "Mark as reviewed"; NULL for none
--   access_reviewed_by   who marked it
ALTER TABLE agent
    ADD COLUMN access_review_from timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN access_reviewed_at timestamptz,
    ADD COLUMN access_reviewed_by uuid REFERENCES app_user (id) ON DELETE SET NULL,
    ADD CONSTRAINT agent_access_reviewed_ck CHECK (access_reviewed_at IS NULL OR access_review_from >= access_reviewed_at);

-- The reviews that are due: the live agents by the start of their interval.
CREATE INDEX agent_access_review_idx ON agent (company_id, access_review_from) WHERE deleted_at IS NULL;

-- The company's interval between reviews, in days; no row: 90.
CREATE TABLE access_review_settings (
    company_id    uuid        PRIMARY KEY REFERENCES company (id),
    interval_days integer     NOT NULL,
    updated_at    timestamptz NOT NULL,
    updated_by    uuid        REFERENCES app_user (id) ON DELETE SET NULL,
    CONSTRAINT access_review_settings_interval_ck CHECK (interval_days BETWEEN 30 AND 365)
);

ALTER TABLE access_review_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE access_review_settings FORCE ROW LEVEL SECURITY;

CREATE POLICY access_review_settings_tenant ON access_review_settings FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());

GRANT SELECT, INSERT, UPDATE ON access_review_settings TO ${app_role};
