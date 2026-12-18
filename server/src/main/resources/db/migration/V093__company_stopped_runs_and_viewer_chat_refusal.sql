-- Two reasons the server writes that the checks did not take yet (the package 6 contract, §5.4; CONVENTIONS §15.13,
-- §15.16).
--
-- run.lost_cause gains COMPANY_STOPPED: the company's stop marks the runs it finds lost by lease expiry, which their
-- hosts could still bring back within TINFIRM_RUNNER_LOST_RESUME_WINDOW, so that none is resumed, and revokes their
-- model tokens. Only LEASE_EXPIRED is ever resumed.
--
-- chat_event.reason gains VIEWER_READ_ONLY: a direct message of a Viewer, who reads the company and starts nothing, is
-- refused with it. Without it the refusal could not be recorded: the event was claimed again every two minutes, and
-- the Viewer told again each time, until the event went a day after it arrived.

ALTER TABLE run DROP CONSTRAINT run_lost_cause_ck;
ALTER TABLE run ADD CONSTRAINT run_lost_cause_ck CHECK (lost_cause IS NULL OR (status = 'LOST' AND lost_cause IN (
    'LEASE_EXPIRED', 'HOST_RESTARTED', 'STALE_ON_RECONNECT', 'COMPANY_STOPPED')));

ALTER TABLE chat_event DROP CONSTRAINT chat_event_reason_ck;
ALTER TABLE chat_event ADD CONSTRAINT chat_event_reason_ck CHECK (reason IS NULL OR reason IN (
    'GUEST', 'EXTERNAL', 'BOT', 'DELETED', 'UNLINKED', 'NOT_YOURS', 'RATE_LIMITED', 'NO_TRIGGER', 'OTHER_AGENT',
    'THREAD_ENDED', 'TRIGGER_PAUSED', 'AGENT_PAUSED', 'NO_BOT', 'NOT_ADDRESSED', 'NO_AGENT_CHOSEN',
    'LINK_EXPIRED', 'NOT_USABLE', 'NOT_SERVED', 'START_REFUSED', 'FAILED', 'EDITED', 'OTHER_TEAM',
    'SYSTEM_PAUSED', 'COMPANY_STOPPED', 'SUSPENDED', 'VIEWER_READ_ONLY'));
