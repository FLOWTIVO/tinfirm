-- Agents as files (ADR-0139; CONVENTIONS §15.45). The schema owner runs this file.
--
-- A person imports an agent from its file, or a change of one: the import stores a draft of theirs, which they review
-- and apply as any other.
--
--   setup_draft.file_name  the file an imported draft came from, as the person named it; null for a draft of the Setup
--                          assistant or of an AI client
--   kind AGENT_DEFINITION  several parts of an agent at once, applied by replaceAgentDefinition
--
-- Row-level security, the grants and the other constraints of V102, V103 and V105 stay.

ALTER TABLE setup_draft
    ADD COLUMN file_name varchar(200);

ALTER TABLE setup_draft
    DROP CONSTRAINT setup_draft_source_ck,
    DROP CONSTRAINT setup_draft_kind_ck,
    DROP CONSTRAINT setup_draft_operation_ck,
    DROP CONSTRAINT setup_draft_target_ck,
    DROP CONSTRAINT setup_draft_target_version_ck;

ALTER TABLE setup_draft
    -- The Setup assistant's, with its conversation, run and request; an AI client's, with the client's name; or an
    -- import's, with the file's.
    ADD CONSTRAINT setup_draft_source_ck CHECK (
        (conversation_id IS NOT NULL AND run_id IS NOT NULL AND request_id IS NOT NULL AND client_name IS NULL
            AND file_name IS NULL)
        OR (conversation_id IS NULL AND run_id IS NULL AND request_id IS NULL
            AND ((client_name IS NOT NULL AND btrim(client_name) <> '' AND file_name IS NULL)
                OR (file_name IS NOT NULL AND btrim(file_name) <> '' AND client_name IS NULL)))),
    ADD CONSTRAINT setup_draft_kind_ck CHECK (kind IN ('AGENT', 'TRIGGER', 'PERSONAL_SERVER', 'CONNECT_ACCOUNT',
        'AGENT_CHANGE', 'AGENT_SYSTEMS', 'AGENT_HOSTS', 'TRIGGER_CHANGE', 'AGENT_DEFINITION')),
    ADD CONSTRAINT setup_draft_operation_ck CHECK ((kind, operation) IN (('AGENT', 'createAgent'),
        ('TRIGGER', 'createTrigger'), ('PERSONAL_SERVER', 'createSystem'), ('CONNECT_ACCOUNT', 'connectAccount'),
        ('AGENT_CHANGE', 'updateAgent'), ('AGENT_SYSTEMS', 'replaceAgentSystems'),
        ('AGENT_HOSTS', 'replaceAgentHosts'), ('TRIGGER_CHANGE', 'updateTrigger'),
        ('AGENT_DEFINITION', 'replaceAgentDefinition'))),
    ADD CONSTRAINT setup_draft_target_ck CHECK ((target_id IS NOT NULL)
        = (kind IN ('AGENT_CHANGE', 'AGENT_SYSTEMS', 'AGENT_HOSTS', 'TRIGGER_CHANGE', 'AGENT_DEFINITION'))),
    ADD CONSTRAINT setup_draft_target_version_ck CHECK (target_version IS NULL
        OR (target_version >= 1 AND kind IN ('AGENT_CHANGE', 'AGENT_SYSTEMS', 'AGENT_HOSTS', 'AGENT_DEFINITION')));
