-- A person's AI clients draft changes through the MCP endpoint (ADR-0132; CONVENTIONS §15.38). The schema owner runs this
-- file.
--
--   setup_draft.client_name      the AI client that proposed the draft, as the person knows it (the connected app's name,
--                                or the personal access token's); null for a draft of the Setup assistant
--   setup_draft.conversation_id  null for an AI client's draft, which belongs to its person alone, as do run_id and
--                                request_id, the assistant's tool call
--
-- Row-level security, the grants and the constraints of V102 and V103 stay: a client's draft is one of the same kinds,
-- checked the same way, and applied by the person through the same operations.

ALTER TABLE setup_draft
    ALTER COLUMN conversation_id DROP NOT NULL,
    ALTER COLUMN run_id DROP NOT NULL,
    ALTER COLUMN request_id DROP NOT NULL,
    ADD COLUMN client_name varchar(200);

ALTER TABLE setup_draft
    -- The Setup assistant's, with its conversation, run and request; or an AI client's, with the client's name.
    ADD CONSTRAINT setup_draft_source_ck CHECK (
        (conversation_id IS NOT NULL AND run_id IS NOT NULL AND request_id IS NOT NULL AND client_name IS NULL)
        OR (conversation_id IS NULL AND run_id IS NULL AND request_id IS NULL
            AND client_name IS NOT NULL AND btrim(client_name) <> ''));

-- A person's drafts, whatever proposed them: the drafts page and the inbox read them.
CREATE INDEX setup_draft_principal_idx ON setup_draft (company_id, principal_id, created_at);
