import type { AuditEvent } from '../api/generated/models';
import { type TargetView } from './audit-event-view';
import { capitalised } from './words';

/**
 * An audit event in a few plain words, after the name of who did it: "Paused the system Jira",
 * "Used get_issue". The words come from the action's code: what most codes end with says what was
 * done, and the ones that say it otherwise are named here. Pure functions, tested as tables; the
 * code itself stands in the opened event.
 */

type Words = (target: string, details: Readonly<Record<string, unknown>>) => string;

const text = (value: unknown) => (typeof value === 'string' && value ? value : null);

/** The verb of a code's last part, and what it was done to. */
const VERBS: Readonly<Record<string, string>> = {
  added: 'Added',
  applied: 'Applied',
  blocked: 'Blocked',
  budget_spent: 'Spent the budget of',
  cancelled: 'Cancelled',
  changed: 'Changed',
  connected: 'Connected',
  created: 'Created',
  deleted: 'Deleted',
  disconnected: 'Disconnected',
  discarded: 'Discarded',
  ended: 'Ended',
  finished: 'Finished',
  fired: 'Fired',
  paused: 'Paused',
  reactivated: 'Reactivated',
  reassigned: 'Reassigned',
  rebound: 'Moved',
  refused: 'Was refused',
  registered: 'Registered',
  removed: 'Removed',
  renewed: 'Renewed',
  restored: 'Restored',
  resumed: 'Resumed',
  retired: 'Retired the old key of',
  revoked: 'Revoked',
  rotated: 'Rotated',
  started: 'Started',
  suspended: 'Suspended',
  deactivated: 'Deactivated',
  unblocked: 'Unblocked',
  updated: 'Changed',
  uploaded: 'Uploaded',
};

/** What an approval is about: the tool, or the host. */
function asked(details: Readonly<Record<string, unknown>>, lead: string): string {
  const subject = details['subject'] as Readonly<Record<string, unknown>> | null | undefined;
  const tool = text(subject?.['tool']);
  const host = text(subject?.['host']);
  return tool ? `${lead}the tool ${tool}` : host ? `${lead}access to ${host}` : '';
}

/** What stands for the target of an event that names none. */
const NOTHING = 'something';

/** Why a sign-in was refused, where a few words say it. */
const NO_ENTRY: Readonly<Record<string, string>> = {
  bad_credentials: 'wrong password',
  inactive: 'deactivated',
  not_local_user: 'signs in without a password',
  unknown_user: 'unknown email',
};

/** The codes that say it in words of their own. */
const SPECIAL: Readonly<Record<string, Words>> = {
  'account.connected': () => 'Connected an account',
  'account.reconnected': () => 'Connected an account again',
  'account.disconnected': () => 'Disconnected an account',
  'account.refused': (target) => `Had an account refused by ${target}`,
  'admin.company.accessed': () => 'Entered the company to help',
  'agent.accepted': (target) => `Accepted the changes of ${target}`,
  'agent.access_reviewed': (target) => `Reviewed what ${target} may use`,
  'agent.passed_to_admins': (target) => `Passed ${target} to the admins`,
  'agent.test_case_changed': (target) => `Changed a test of ${target}`,
  'agent.test_case_deleted': (target) => `Deleted a test of ${target}`,
  'agent.test_case_saved': (target) => `Saved a test of ${target}`,
  'agent.test_marked': (target) => `Judged a test of ${target}`,
  'agent.tested': (target) => `Tested ${target}`,
  'agent.widened': (target) => `Let ${target} do more`,
  'audit.check_acknowledged': () => 'Accepted a failed check of the audit log',
  'audit.exported': () => 'Exported the audit log',
  'auth.login.failed': (target, details) => {
    const why = NO_ENTRY[text(details['reason']) ?? ''];
    return `Failed to sign in${target === NOTHING ? '' : ` as ${target}`}${why ? `: ${why}` : ''}`;
  },
  'auth.login.succeeded': () => 'Signed in',
  'auth.logout': () => 'Signed out',
  'chat.link_offered': () => 'Offered a chat user a sign-in link',
  'chat.link_refused': () => 'Was refused a link to a chat user',
  'chat.refused': () => 'Refused a chat user',
  'company.runs_resumed': () => 'Let the agents work again',
  'company.runs_stopped': () => 'Stopped every agent',
  'content.purged': () => 'Deleted content past its time',
  'conversation.binding.bound': () => 'Chose an account for a conversation',
  'conversation.binding.gone': () => 'Lost an account of a conversation',
  'conversation.binding.waiting': () => 'Waits for an account',
  'conversation.read': (target) => `Read ${target}`,
  'credential.lent': (target) => `Lent ${target}`,
  'credential.withdrawn': (target) => `Took ${target} back`,
  'decision.approval_given': () => 'Gave one of two approvals',
  'decision.approval_lapsed': () => 'Let an approval lapse',
  'decision.approver_changed': () => 'Changed who decides',
  'decision.created': (_, details) =>
    details['kind'] === 'QUESTION'
      ? 'Asked a question'
      : `Asked for approval${asked(details, ' of ')}`,
  'decision.decided': (_, details) => {
    const outcome = details['outcome'];
    if (outcome === 'ANSWERED') return 'Answered a question';
    const what = asked(details, ' ') || ' what an agent asked for';
    return `${outcome === 'APPROVED' ? 'Approved' : outcome === 'DENIED' ? 'Denied' : 'Decided'}${what}`;
  },
  'gmail.linked': () => 'Linked Gmail',
  'gmail.unlinked': () => 'Unlinked Gmail',
  'hold.lifted': () => 'Lifted a legal hold',
  'hold.set': () => 'Set a legal hold',
  'identity.erased': () => 'Erased what an outside person wrote',
  'error_report.deleted': () => 'Deleted an error',
  'error_reporting.changed': (_, details) =>
    details['mode'] === 'AUTOMATIC' ? 'Let errors be sent to FLOWTIVO' : 'Stopped sending errors',
  'licence.key.activated': () => 'Put the next licence key in force',
  'licence.key.applied': () => 'Entered a licence key',
  'member.added': (target) => `Added ${target}`,
  'member.password_reset_by_instance_admin': (target) => `Reset the password of ${target}`,
  'member.role.changed': (target, details) => {
    const role = text(details['role']);
    return `Changed the role of ${target}${role ? ` to ${capitalised(role.toLowerCase())}` : ''}`;
  },
  'memory.accepted': () => 'Accepted a note of the memory',
  'memory.cleared': () => 'Cleared a memory',
  'memory.compacted': () => 'Tidied a memory',
  'memory.deleted': () => 'Deleted a note of the memory',
  'memory.refused': () => 'Kept a secret out of the memory',
  'memory.saved': () => 'Saved a note to the memory',
  'model_key.provided': (target) => `Entered ${target}`,
  'model_key.refused': (target) => `Had ${target} refused`,
  'model_key.revoke_requested': (target) => `Asked to revoke ${target}`,
  'model_key.rotation_requested': (target) => `Asked to rotate ${target}`,
  'notification.sent': () => 'Sent a notification',
  'oauth.client.resolved': () => 'Recognised an app',
  'oauth.consent.granted': () => 'Gave an app access',
  'oauth.grant.revoked': () => 'Took the access of an app back',
  'principal.departure_closed': () => 'Closed the list of a departure',
  'principal.erased': (target) => `Erased what ${target} wrote`,
  'principal.left': (target) => `Saw ${target} leave`,
  'proposal.marked': () => 'Judged what an agent would have written',
  'proposal.recorded': () => 'Noted what it would have written',
  'run_finding.opened': () => 'Raised a finding',
  'run_finding.status_changed': (_, details) =>
    ({ CONFIRMED: 'Confirmed a finding', FALSE_POSITIVE: 'Set a finding aside' })[
      text(details['to']) ?? ''
    ] ?? 'Opened a finding again',
  'run_review.checked': () => 'Checked a tool call',
  'run_review.job_cancelled': () => 'Stopped a check of past runs',
  'run_review.job_started': () => 'Started a check of past runs',
  'run_review.settings_changed': () => 'Changed what is checked',
  'run.assigned': () => 'Gave a run to a runner host',
  'run.git_revoke_confirmed': () => 'Confirmed that a run lost its Git access',
  'run.git_revoked': () => 'Took the Git access of a run back',
  'runner_host.health_failed': (target) => `Found a problem on ${target}`,
  'runner_host.health_restored': (target) => `Found ${target} working again`,
  'saml.metadata.failed': () => 'Failed to read the SAML metadata',
  'scim.refused': () => 'Was refused as a SCIM client',
  'secret.accessed': (target) => `Used ${target}`,
  'skill.passed_to_admins': (target) => `Passed ${target} to the admins`,
  'skill.version_added': (target) => `Added a version of ${target}`,
  'source.written': (_, details) => {
    const key = text(details['subjectKey']);
    return key ? `Wrote to ${key}` : 'Wrote to a system';
  },
  'spend.exported': () => 'Exported the spend',
  'system.bot_removed': (target) => `Removed the bot of ${target}`,
  'system.bot_set': (target) => `Set the bot of ${target}`,
  'system.github_app_removed': (target) => `Removed the GitHub App of ${target}`,
  'system.github_app_set': (target) => `Set the GitHub App of ${target}`,
  'system.tool_effect_confirmed': (target, details) =>
    `Confirmed what ${text(details['tool']) ?? 'a tool'} of ${target} does`,
  'system.tool_switched': (target, details) =>
    `Switched ${text(details['tool']) ?? 'a tool'} of ${target} ${details['enabled'] === false ? 'off' : 'on'}`,
  'system.tools_refreshed': (target) => `Read the tools of ${target} again`,
  'system.webhook_secret_rotated': (target) => `Changed the secret of ${target}`,
  'token.created': () => 'Created an access token',
  'token.renewed': () => 'Renewed an access token',
  'token.revoked': () => 'Revoked an access token',
  'tool.called': (_, details) => `Used ${text(details['tool']) ?? 'a tool'}`,
  'tool.denied': (_, details) => `Was denied ${text(details['tool']) ?? 'a tool'}`,
  'tool.interrupted': (_, details) => `Broke off ${text(details['tool']) ?? 'a tool'}`,
  'trigger.accepted': (target) => `Accepted the changes of ${target}`,
  'trigger.open_events_acknowledged': (target) => `Let anyone start ${target}`,
  'trigger.run': (target) => `Started ${target} by hand`,
  'trigger.shadow_entered': (target) => `Let ${target} only watch`,
  'trigger.shadow_left': (target) => `Let ${target} act again`,
  'trigger.waiting': (target) => `Held ${target} back`,
  'user.identity_bound': (target) => `Tied ${target} to a sign-in provider`,
  'user.password.changed': (target) => `Changed the password of ${target}`,
  'user.password.set': (target) => `Set the password of ${target}`,
  'user.updated': (target, details) => {
    if (details['active'] === false) return `Deactivated ${target}`;
    if (details['active'] === true) return `Activated ${target}`;
    if (details['instanceAdmin'] === true) return `Made ${target} an instance admin`;
    if (details['instanceAdmin'] === false) return `Took instance admin from ${target}`;
    return `Changed ${target}`;
  },
  'vault.rewrapped': () => 'Encrypted the secrets again',
  'webhook.refused': (target) => `Refused a delivery to ${target}`,
};

/** Codes whose target needs no "the": a person by name, the company itself. */
function targetWords(target: TargetView | null): string {
  if (!target) return NOTHING;
  const noun = target.noun;
  if (noun === 'Company') return 'the company';
  if (target.name && ['Member', 'User', 'Principal'].includes(noun)) return target.name;
  const kind = /^[A-Z][a-z]/.test(noun) ? noun.charAt(0).toLowerCase() + noun.slice(1) : noun;
  return `the ${kind}${target.name ? ` ${target.name}` : ''}`;
}

export function auditSentence(
  event: Pick<AuditEvent, 'action' | 'details'>,
  target: TargetView | null,
): string {
  const words = targetWords(target);
  const special = SPECIAL[event.action];
  if (special) return special(words, event.details ?? {});
  const last = event.action.slice(event.action.lastIndexOf('.') + 1);
  const verb = VERBS[last];
  if (verb) return target ? `${verb} ${words}` : `${verb} ${subjectOf(event.action)}`;
  const what = /^(.+)_changed$/.exec(last)?.[1].replaceAll('_', ' ');
  if (what) return target ? `Changed the ${what} of ${words}` : `Changed the ${what}`;
  return capitalised(event.action.replace(/[._]/g, ' '));
}

/** "the budget settings" of `budget_settings.changed`, whose event names no target. */
function subjectOf(action: string): string {
  return `the ${action.slice(0, action.lastIndexOf('.')).replace(/[._]/g, ' ')}`;
}

const DENIED_AT: Readonly<Record<string, string>> = {
  SERVED: 'No, its system does not offer it to this person',
  AGENT: 'No, it is not one of the agent’s tools',
  SETTINGS: 'No, it is switched off in the person’s settings',
  BINDING: 'No, the account may not do it',
};

/** Whether a tool call was allowed and by what, in words; null for an event of anything else. */
export function allowedWords(event: Pick<AuditEvent, 'action' | 'details'>): string | null {
  const details = event.details ?? {};
  if (event.action === 'tool.denied') return DENIED_AT[text(details['step']) ?? ''] ?? 'No';
  if (event.action !== 'tool.called') return null;
  const why = details['mode'] === 'ASK' ? 'Yes, a person approved it' : 'Yes, by the agent’s tools';
  const code = text(details['code']);
  return details['ok'] === false ? `${why}. It failed${code ? `: ${code}` : ''}` : why;
}

/** The icon of what an event is about, by what its code starts with; the host provides them. */
const ICONS: Readonly<Record<string, string>> = {
  account: 'lucideKeyRound',
  agent: 'lucideBot',
  attachment: 'lucideFile',
  audit: 'lucideScrollText',
  auth: 'lucideLogIn',
  chat: 'lucideMessagesSquare',
  content: 'lucideTrash2',
  conversation: 'lucideMessagesSquare',
  credential: 'lucideKeyRound',
  decision: 'lucideCheck',
  grant: 'lucideKeyRound',
  group: 'lucideUsers',
  licence: 'lucideKeyRound',
  member: 'lucideUser',
  memory: 'lucideBrain',
  model_key: 'lucideKeyRound',
  model_settings: 'lucideSparkles',
  notification: 'lucideBell',
  output: 'lucideFile',
  principal: 'lucideUser',
  repository: 'lucidePlug',
  run: 'lucideBot',
  run_finding: 'lucideShieldAlert',
  run_review: 'lucideShieldCheck',
  runner_host: 'lucideServer',
  scim: 'lucideUsers',
  secret: 'lucideKeyRound',
  service_identity: 'lucideUser',
  skill: 'lucideBookOpen',
  source: 'lucidePlug',
  spend: 'lucideSparkles',
  system: 'lucidePlug',
  token: 'lucideKeyRound',
  tool: 'lucideWrench',
  trigger: 'lucideZap',
  user: 'lucideUser',
  vault: 'lucideKeyRound',
  webhook: 'lucidePlug',
};

/** What `company.runs_stopped` and the like, and every code not named above, show. */
export function auditIcon(action: string): string {
  if (action.startsWith('company.runs_')) return 'lucideOctagonPause';
  return ICONS[action.split('.')[0]] ?? 'lucideSettings2';
}
