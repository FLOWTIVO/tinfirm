-- When an MCP tool lost its confirmation (ADR-0134, CONVENTIONS §7, §15.40). The schema owner runs this file.
--
-- A tool whose description, schema or hints changed on its server goes back to UNKNOWN (V001), which looks like a tool
-- nobody confirmed yet. Since Tinfirm reads the servers by itself, that happens with nobody present, so the inbox tells
-- whoever confirms the server's tools (InboxItemKind TOOLS_CHANGED), and has to tell the one from the other:
--
--   confirmation_lost_at   since when the tool waits to be confirmed again; null for a tool never confirmed, and again
--                          once it is confirmed. A tool that lost its confirmation before this migration keeps null.

ALTER TABLE system_tool ADD COLUMN confirmation_lost_at timestamptz;
ALTER TABLE system_tool ADD CONSTRAINT system_tool_confirmation_lost_ck
    CHECK (confirmation_lost_at IS NULL OR confirmed_at IS NULL);

-- The inbox asks for them at each read, and there are few.
CREATE INDEX system_tool_confirmation_lost_idx ON system_tool (company_id, system_id)
    WHERE confirmation_lost_at IS NOT NULL;
