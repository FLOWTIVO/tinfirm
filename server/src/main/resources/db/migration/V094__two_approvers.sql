-- ADR-0124: a tool of an agent may need two approvers. Each call of it runs only after two different members approved
-- it, neither of them the person who started the conversation.
--
--   agent_tool.two_approvers           the agent's setting on a tool, beside mode ASK only
--   agent_settings_tool.two_approvers  a person's or a trigger's settings turn it on for a tool of the agent (a row of
--                                      mode ASK); never on a tool of the person's own MCP server
--   decision.two_approvers             set when the approval of such a call is raised, and never changed
--   decision_approval                  one row per approval of such a decision: the member's principal and when.
--                                      lapsed_at is set once an approval waited longer than the service's window for
--                                      the second one; a lapsed row no longer counts and stays as history. At most one
--                                      live row per decision and principal: the same member never counts twice
--
-- decision_approval keeps forced row-level security by company, as decision does, and is never deleted from.

ALTER TABLE agent_tool ADD COLUMN two_approvers boolean NOT NULL DEFAULT false;
ALTER TABLE agent_tool ADD CONSTRAINT agent_tool_two_approvers_ck CHECK (NOT two_approvers OR mode = 'ASK');

ALTER TABLE agent_settings_tool ADD COLUMN two_approvers boolean NOT NULL DEFAULT false;
ALTER TABLE agent_settings_tool ADD CONSTRAINT agent_settings_tool_two_approvers_ck
    CHECK (NOT two_approvers OR mode = 'ASK');

ALTER TABLE decision ADD COLUMN two_approvers boolean NOT NULL DEFAULT false;
ALTER TABLE decision ADD CONSTRAINT decision_two_approvers_shape_ck CHECK (
    NOT two_approvers OR (kind = 'APPROVAL' AND subject ->> 'type' = 'TOOL_CALL'));

CREATE TABLE decision_approval (
    id           uuid        PRIMARY KEY,
    company_id   uuid        NOT NULL,
    decision_id  uuid        NOT NULL,
    principal_id uuid        NOT NULL,
    approved_at  timestamptz NOT NULL,
    lapsed_at    timestamptz,
    CONSTRAINT decision_approval_decision_fk FOREIGN KEY (decision_id, company_id)
        REFERENCES decision (id, company_id),
    CONSTRAINT decision_approval_principal_fk FOREIGN KEY (principal_id, company_id)
        REFERENCES principal (id, company_id),
    CONSTRAINT decision_approval_lapsed_ck CHECK (lapsed_at IS NULL OR lapsed_at >= approved_at)
);

-- The same member never counts twice.
CREATE UNIQUE INDEX decision_approval_live_uq ON decision_approval (decision_id, principal_id)
    WHERE lapsed_at IS NULL;
CREATE INDEX decision_approval_principal_idx ON decision_approval (principal_id);

-- An approval is given to an open decision that needs two approvers, by a member (never a service account), who is not
-- the person of the decision's conversation.
CREATE FUNCTION decision_approval_ck() RETURNS trigger
    LANGUAGE plpgsql
AS $$
DECLARE
    v_person uuid;
    v_kind   varchar;
BEGIN
    SELECT c.person_principal_id INTO v_person
      FROM decision d
      JOIN conversation c ON c.id = d.conversation_id AND c.company_id = d.company_id
     WHERE d.id = NEW.decision_id AND d.company_id = NEW.company_id AND d.two_approvers AND d.status = 'OPEN';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'An approval is given to an open decision that needs two approvers'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_approval_decision_ck';
    END IF;
    SELECT p.kind INTO v_kind FROM principal p WHERE p.id = NEW.principal_id AND p.company_id = NEW.company_id;
    IF v_kind IS DISTINCT FROM 'MEMBER' THEN
        RAISE EXCEPTION 'Only a member approves'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_approval_member_ck';
    END IF;
    IF NEW.principal_id = v_person THEN
        RAISE EXCEPTION 'The person who started the conversation is not one of its two approvers'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_approval_person_ck';
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER decision_approval_ck_trg BEFORE INSERT ON decision_approval
    FOR EACH ROW EXECUTE FUNCTION decision_approval_ck();

-- An approval's decision, principal and time never change; it only lapses, once.
CREATE FUNCTION decision_approval_final_ck() RETURNS trigger
    LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.decision_id IS DISTINCT FROM OLD.decision_id OR NEW.principal_id IS DISTINCT FROM OLD.principal_id
       OR NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
       OR OLD.lapsed_at IS NOT NULL THEN
        RAISE EXCEPTION 'An approval only lapses, once'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_approval_final_ck';
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER decision_approval_final_ck_trg BEFORE UPDATE ON decision_approval
    FOR EACH ROW EXECUTE FUNCTION decision_approval_final_ck();

-- Whether a decision needs two approvers never changes, and it is decided APPROVED only with two live approvals of two
-- principals (the unique index), neither of them its conversation's person (decision_approval_ck), both given within
-- the 24 hours before it is decided: the window of DecisionApprovalStore.WINDOW, which the service applies first.
CREATE FUNCTION decision_two_approvers_ck() RETURNS trigger
    LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.two_approvers IS DISTINCT FROM OLD.two_approvers THEN
        RAISE EXCEPTION 'Whether a decision needs two approvers never changes'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_two_approvers_ck';
    END IF;
    IF NEW.two_approvers AND NEW.outcome = 'APPROVED' AND OLD.outcome IS DISTINCT FROM 'APPROVED'
       AND (SELECT count(DISTINCT a.principal_id) FROM decision_approval a
             WHERE a.decision_id = NEW.id AND a.lapsed_at IS NULL
               AND a.approved_at > NEW.decided_at - interval '24 hours') < 2 THEN
        RAISE EXCEPTION 'This decision is approved by two different members'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'decision_two_approvers_ck';
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER decision_two_approvers_ck_trg BEFORE UPDATE ON decision
    FOR EACH ROW EXECUTE FUNCTION decision_two_approvers_ck();

-- I4 of V003, with two approvers: settings turn them on for a tool of the agent, never for a tool of the person's own
-- MCP server.
CREATE FUNCTION agent_settings_tool_two_approvers_ck() RETURNS trigger
    LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.two_approvers AND EXISTS (SELECT 1 FROM agent_settings_system ss
                WHERE ss.settings_id = NEW.settings_id AND ss.system_id = NEW.system_id AND ss.state = 'ADDED') THEN
        RAISE EXCEPTION 'A tool of one''s own MCP server takes no two approvers'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'agent_settings_tool_two_approvers_ck';
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER agent_settings_tool_two_approvers_ck_trg BEFORE INSERT OR UPDATE ON agent_settings_tool
    FOR EACH ROW EXECUTE FUNCTION agent_settings_tool_two_approvers_ck();

ALTER TABLE decision_approval ENABLE ROW LEVEL SECURITY;
ALTER TABLE decision_approval FORCE ROW LEVEL SECURITY;

CREATE POLICY decision_approval_tenant ON decision_approval FOR ALL
    USING (company_id = app_company_id())
    WITH CHECK (company_id = app_company_id());

GRANT SELECT, INSERT, UPDATE ON decision_approval TO ${app_role};
