import type { AuditEvent } from '../api/generated/models';
import { targetView } from './audit-event-view';
import { allowedWords, auditIcon, auditSentence } from './audit-words';

type Case = [
  action: string,
  event: Partial<Pick<AuditEvent, 'targetType' | 'targetId' | 'targetName' | 'details'>>,
  sentence: string,
];

describe('the words of an audit event', () => {
  it.each<Case>([
    ['tool.called', { targetType: 'run', details: { tool: 'get_issue' } }, 'Used get_issue'],
    ['tool.denied', { targetType: 'run', details: {} }, 'Was denied a tool'],
    ['system.paused', { targetType: 'system', targetName: 'Jira' }, 'Paused the system Jira'],
    [
      'system.created',
      { targetType: 'system', details: { name: 'Wiki' } },
      'Created the system Wiki',
    ],
    ['agent.deleted', { targetType: 'agent', targetId: 'a1' }, 'Deleted the agent'],
    [
      'agent.tools_changed',
      { targetType: 'agent', targetName: 'Coder' },
      'Changed the tools of the agent Coder',
    ],
    [
      'agent.test_case_saved',
      { targetType: 'agent', targetName: 'Coder' },
      'Saved a test of the agent Coder',
    ],
    ['chat.settings_changed', { targetType: 'company' }, 'Changed the settings of the company'],
    ['company_settings.changed', {}, 'Changed the company settings'],
    [
      'member.role.changed',
      { targetType: 'user', targetName: 'Ana', details: { role: 'ADMIN' } },
      'Changed the role of Ana to Admin',
    ],
    ['principal.suspended', { targetType: 'principal', targetName: 'Ana' }, 'Suspended Ana'],
    ['oauth.grant.revoked', { targetType: 'oauth_grant' }, 'Took the access of an app back'],
    ['decision.created', { details: { kind: 'QUESTION' } }, 'Asked a question'],
    [
      'decision.created',
      { details: { kind: 'APPROVAL', subject: { type: 'TOOL', tool: 'merge' } } },
      'Asked for approval of the tool merge',
    ],
    [
      'decision.decided',
      { details: { outcome: 'APPROVED', subject: { tool: 'merge' } } },
      'Approved the tool merge',
    ],
    [
      'decision.decided',
      { details: { outcome: 'DENIED', subject: { host: 'example.org' } } },
      'Denied access to example.org',
    ],
    [
      'decision.decided',
      { details: { outcome: 'DENIED', subject: null } },
      'Denied what an agent asked for',
    ],
    ['run_finding.status_changed', { details: { to: 'FALSE_POSITIVE' } }, 'Set a finding aside'],
    [
      'system.tool_switched',
      { targetType: 'system', targetName: 'Jira', details: { tool: 'merge', enabled: false } },
      'Switched merge of the system Jira off',
    ],
    ['company.runs_stopped', { targetType: 'company' }, 'Stopped every agent'],
    ['auth.login.failed', {}, 'Failed to sign in'],
    [
      'auth.login.failed',
      { targetType: 'user', targetName: 'Ana', details: { reason: 'bad_credentials' } },
      'Failed to sign in as Ana: wrong password',
    ],
    [
      'error_reporting.changed',
      { details: { mode: 'AUTOMATIC' } },
      'Let errors be sent to FLOWTIVO',
    ],
    ['error_reporting.changed', { details: { mode: 'LOCAL' } }, 'Stopped sending errors'],
    ['licence.key.applied', { targetType: 'licence' }, 'Entered a licence key'],
    [
      'user.updated',
      { targetType: 'user', targetName: 'Ana', details: { active: false } },
      'Deactivated Ana',
    ],
    [
      'user.updated',
      { targetType: 'user', targetName: 'Ana', details: { instanceAdmin: true } },
      'Made Ana an instance admin',
    ],
    ['something.new_here', { targetType: 'agent' }, 'Something new here'],
  ])('%s with %o', (action, event, sentence) => {
    const whole = { targetType: null, targetId: null, ...event, action };
    expect(auditSentence(whole, targetView(whole))).toBe(sentence);
  });

  it('has an icon for what an event is about', () => {
    expect(auditIcon('tool.called')).toBe('lucideWrench');
    expect(auditIcon('company.runs_stopped')).toBe('lucideOctagonPause');
    expect(auditIcon('company_settings.changed')).toBe('lucideSettings2');
  });

  it.each<[string, Record<string, unknown>, string | null]>([
    ['tool.called', { mode: 'ALLOW', ok: true }, 'Yes, by the agent’s tools'],
    ['tool.called', { mode: 'ASK', ok: true }, 'Yes, a person approved it'],
    [
      'tool.called',
      { mode: 'ALLOW', ok: false, code: 'RECONNECT' },
      'Yes, by the agent’s tools. It failed: RECONNECT',
    ],
    ['tool.denied', { step: 'AGENT' }, 'No, it is not one of the agent’s tools'],
    ['tool.denied', { step: 'NEW_STEP' }, 'No'],
    ['member.added', {}, null],
  ])('says whether %s with %o was allowed', (action, details, allowed) => {
    expect(allowedWords({ action, details })).toBe(allowed);
  });
});
