-- A conversation's words are removed with their copies. Retention and erasure cleared a conversation's messages,
-- decisions, outputs and files, and left what the trigger module had copied from them: the issue or the comment a firing
-- was about, and the comments and chat posts of the write-back. From this file they go together (ConversationCopies in
-- the conversation module), and what an earlier purge or erasure left behind goes here. The schema owner runs this file.
--
--   outbox.body_purged_at        when a delivered or dropped row's text was removed: its body is NULL from then on, and
--                                so is the title a document or a link carried (value); a status or a label stays
--   trigger_firing               request, subject_summary and actor become NULL; a skipped firing without a
--                                conversation has never had a reader for them, and stores none any more
--   conversation.place_ref       a webhook's subjectTitle and a chat's askerName go with the title

-- ---- outbox --------------------------------------------------------------------------------------------------------

ALTER TABLE outbox ADD COLUMN body_purged_at timestamptz;

ALTER TABLE outbox ADD CONSTRAINT outbox_body_purged_ck CHECK (
    body_purged_at IS NULL OR (body IS NULL AND status IN ('DELIVERED', 'DROPPED')));

-- As V029's, and a comment, a post or an update whose text was removed.
ALTER TABLE outbox DROP CONSTRAINT outbox_shape_ck;
ALTER TABLE outbox ADD CONSTRAINT outbox_shape_ck CHECK (
    (kind = 'COMMENT' AND (body_purged_at IS NOT NULL OR body IS NOT NULL AND length(body) BETWEEN 1 AND 30000))
    OR (kind IN ('TRANSITION', 'LABEL_ADD', 'LABEL_REMOVE') AND value IS NOT NULL AND length(btrim(value)) >= 1)
    OR kind = 'CLOSE'
    OR kind = 'ATTACHMENT'
    OR (kind = 'REMOTE_LINK' AND url IS NOT NULL)
    OR (kind = 'CHAT_POST' AND (body_purged_at IS NOT NULL OR body IS NOT NULL AND length(body) BETWEEN 1 AND 40000))
    OR (kind = 'CHAT_UPDATE' AND (body_purged_at IS NOT NULL OR body IS NOT NULL AND length(body) BETWEEN 1 AND 40000)
        AND target_outbox_id IS NOT NULL)
    OR kind = 'CHAT_FILE'
    OR (kind = 'CHAT_REACTION' AND value IS NOT NULL AND length(btrim(value)) >= 1));

-- As V029's, but that a text may be removed once, with its time; the value and the link are fixed as well.
CREATE OR REPLACE FUNCTION outbox_final_ck() RETURNS trigger
    LANGUAGE plpgsql
AS $$
BEGIN
    IF OLD.status IN ('DELIVERED', 'DROPPED') AND (NEW.status IS DISTINCT FROM OLD.status
            OR NEW.external_id IS DISTINCT FROM OLD.external_id) THEN
        RAISE EXCEPTION 'A row of the outbox is delivered or dropped once'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'outbox_final_ck';
    END IF;
    IF NEW.conversation_id IS DISTINCT FROM OLD.conversation_id OR NEW.binding_id IS DISTINCT FROM OLD.binding_id
       OR NEW.seq IS DISTINCT FROM OLD.seq OR NEW.kind IS DISTINCT FROM OLD.kind
       OR NEW.cause_key IS DISTINCT FROM OLD.cause_key
       OR (NEW.body IS DISTINCT FROM OLD.body AND (NEW.body IS NOT NULL OR NEW.body_purged_at IS NULL))
       OR (NEW.value IS DISTINCT FROM OLD.value AND (NEW.value IS NOT NULL OR NEW.body_purged_at IS NULL))
       OR NEW.url IS DISTINCT FROM OLD.url
       OR (OLD.body_purged_at IS NOT NULL AND NEW.body_purged_at IS DISTINCT FROM OLD.body_purged_at)
       OR NEW.writer IS DISTINCT FROM OLD.writer OR NEW.target_outbox_id IS DISTINCT FROM OLD.target_outbox_id
       OR NEW.company_id IS DISTINCT FROM OLD.company_id THEN
        RAISE EXCEPTION 'What a row of the outbox writes, where and with which binding is fixed'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'outbox_fixed_ck';
    END IF;
    RETURN NEW;
END
$$;

-- ---- conversation --------------------------------------------------------------------------------------------------

-- As V030's, but that the words in a reference may be removed: a webhook's subjectTitle, a chat's askerName.
CREATE OR REPLACE FUNCTION conversation_place_fixed_ck() RETURNS trigger
    LANGUAGE plpgsql
AS $$
BEGIN
    IF OLD.place IN ('CHAT_THREAD', 'WEBHOOK') AND NEW.place_ref IS DISTINCT FROM OLD.place_ref
       AND NEW.place_ref IS DISTINCT FROM OLD.place_ref - 'subjectTitle' - 'askerName'
       AND NEW.place_ref IS DISTINCT FROM OLD.place_ref - 'askerName' THEN
        RAISE EXCEPTION 'A conversation''s chat thread or webhook subject is fixed'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'conversation_place_fixed_ck';
    END IF;
    RETURN NEW;
END
$$;

-- ---- what earlier purges and erasures left -------------------------------------------------------------------------

-- The schema owner bypasses row-level security for this step only, as in V033, on the tables it changes and reads.
ALTER TABLE conversation NO FORCE ROW LEVEL SECURITY;
ALTER TABLE message NO FORCE ROW LEVEL SECURITY;
ALTER TABLE decision NO FORCE ROW LEVEL SECURITY;
ALTER TABLE outbox NO FORCE ROW LEVEL SECURITY;
ALTER TABLE trigger_firing NO FORCE ROW LEVEL SECURITY;

UPDATE conversation SET place_ref = place_ref - 'subjectTitle' - 'askerName'
 WHERE (content_purged_at IS NOT NULL OR erased_at IS NOT NULL) AND place_ref ?| ARRAY['subjectTitle', 'askerName'];

-- The conversations whose words went: all of them, or a chat's or a webhook's, whose period is a shorter one.
CREATE TEMPORARY TABLE conversation_without_words ON COMMIT DROP AS
SELECT c.id
  FROM conversation c
 WHERE c.content_purged_at IS NOT NULL OR c.erased_at IS NOT NULL
    OR (c.place IN ('CHAT_THREAD', 'WEBHOOK') AND c.state = 'ENDED'
        AND EXISTS (SELECT 1 FROM message m WHERE m.conversation_id = c.id AND m.purged_at IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM message m WHERE m.conversation_id = c.id AND m.purged_at IS NULL));

CREATE TEMPORARY TABLE outbox_without_words ON COMMIT DROP AS
SELECT o.id
  FROM outbox o
 WHERE o.conversation_id IN (SELECT w.id FROM conversation_without_words w)
    OR EXISTS (SELECT 1 FROM message m WHERE m.id = o.message_id AND m.purged_at IS NOT NULL)
    OR EXISTS (SELECT 1 FROM decision d WHERE d.id = o.decision_id AND d.purged_at IS NOT NULL);

-- One that still waits to be written is dropped first, as TriggerCopies does it.
UPDATE outbox o
   SET status = 'DROPPED', dropped_reason = 'its text was removed from Tinfirm', claimed_until = NULL,
       updated_at = now()
 WHERE o.status IN ('PENDING', 'HELD') AND o.id IN (SELECT w.id FROM outbox_without_words w);

UPDATE outbox o
   SET body = NULL, body_purged_at = now(),
       value = CASE WHEN o.kind IN ('ATTACHMENT', 'REMOTE_LINK', 'CHAT_FILE') THEN NULL ELSE o.value END
 WHERE (o.body IS NOT NULL OR o.kind IN ('ATTACHMENT', 'REMOTE_LINK', 'CHAT_FILE') AND o.value IS NOT NULL)
   AND o.id IN (SELECT w.id FROM outbox_without_words w);

UPDATE trigger_firing f SET request = NULL, subject_summary = NULL, actor = NULL
 WHERE (f.request IS NOT NULL OR f.subject_summary IS NOT NULL OR f.actor IS NOT NULL)
   AND (f.conversation_id IS NULL OR f.conversation_id IN (SELECT w.id FROM conversation_without_words w));

ALTER TABLE trigger_firing FORCE ROW LEVEL SECURITY;
ALTER TABLE outbox FORCE ROW LEVEL SECURITY;
ALTER TABLE decision FORCE ROW LEVEL SECURITY;
ALTER TABLE message FORCE ROW LEVEL SECURITY;
ALTER TABLE conversation FORCE ROW LEVEL SECURITY;
