-- Networks of company MCP servers (ADR-0122; CONVENTIONS §15.2). The schema owner runs this file.
--
-- The operator declares networks in the deployment (TINFIRM_NETWORKS_<KEY>_*): each one an HTTP proxy, a gateway
-- beside a VPN client, through which the server reaches MCP servers that only that network reaches. Whoever manages a
-- company MCP server chooses whether the server is reached directly or through one of them; the choice is the
-- network's key in the system's settings, as its authHeader is:
--
--   external_system.settings->>'network'  the key of a declared network, lower-case letters and digits starting with
--                                         a letter (the keys of TINFIRM_NETWORKS_<KEY>_*); absent: reached directly
--
-- Only a company MCP server is reached through a network: a personal server never is, whatever its owner sends (the
-- security review of the redesign, row 12, as for the internal hosts of ADR-0066), and no other kind is. The server
-- refuses both before it writes; this constraint is the last guard, as external_system_accounts_required_ck is.
--
-- The conventions of V001 apply: the rows are the company's, row-level security and the runtime role's grants stay.

ALTER TABLE external_system
    ADD CONSTRAINT external_system_network_ck CHECK (
        settings->>'network' IS NULL
        OR (kind = 'MCP' AND owner_principal_id IS NULL AND settings->>'network' ~ '^[a-z][a-z0-9]{0,39}$'));
