-- The Setup assistant reviews a run and drafts changes to what exists (ADR-0130; CONVENTIONS §15.35). The schema owner
-- runs this file.
--
--   setup_draft.target_id       the agent or trigger a change draft changes; null for a draft that creates
--   setup_draft.target_version  the agent's version the change was drafted against; null for a trigger's change and
--                               for a draft that creates
--
-- Four kinds of draft change what exists, each through the operation the app's editor saves it with:
--   AGENT_CHANGE   updateAgent               the agent's name, handle, description, instructions, runtimes, turn
--                                            time limit, memory or isolation
--   AGENT_SYSTEMS  replaceAgentSystems       the agent's systems and their tools with their modes, as a whole
--   AGENT_HOSTS    replaceAgentHosts         the network hosts the agent's runs may reach, as a whole
--   TRIGGER_CHANGE updateTrigger             the trigger's definition: its instruction, events, conditions and the rest

ALTER TABLE setup_draft
    ADD COLUMN target_id      uuid,
    ADD COLUMN target_version integer;

ALTER TABLE setup_draft DROP CONSTRAINT setup_draft_kind_ck;
ALTER TABLE setup_draft DROP CONSTRAINT setup_draft_operation_ck;

ALTER TABLE setup_draft
    ADD CONSTRAINT setup_draft_kind_ck CHECK (kind IN ('AGENT', 'TRIGGER', 'PERSONAL_SERVER', 'CONNECT_ACCOUNT',
        'AGENT_CHANGE', 'AGENT_SYSTEMS', 'AGENT_HOSTS', 'TRIGGER_CHANGE')),
    -- Each kind is saved through its own operation, and through no other.
    ADD CONSTRAINT setup_draft_operation_ck CHECK ((kind, operation) IN (('AGENT', 'createAgent'),
        ('TRIGGER', 'createTrigger'), ('PERSONAL_SERVER', 'createSystem'), ('CONNECT_ACCOUNT', 'connectAccount'),
        ('AGENT_CHANGE', 'updateAgent'), ('AGENT_SYSTEMS', 'replaceAgentSystems'),
        ('AGENT_HOSTS', 'replaceAgentHosts'), ('TRIGGER_CHANGE', 'updateTrigger'))),
    -- A change names what it changes; a draft that creates names nothing.
    ADD CONSTRAINT setup_draft_target_ck CHECK ((target_id IS NOT NULL)
        = (kind IN ('AGENT_CHANGE', 'AGENT_SYSTEMS', 'AGENT_HOSTS', 'TRIGGER_CHANGE'))),
    -- Only an agent has versions.
    ADD CONSTRAINT setup_draft_target_version_ck CHECK (target_version IS NULL
        OR (target_version >= 1 AND kind IN ('AGENT_CHANGE', 'AGENT_SYSTEMS', 'AGENT_HOSTS')));
