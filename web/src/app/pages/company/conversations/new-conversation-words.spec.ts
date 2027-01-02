import { HttpErrorResponse } from '@angular/common/http';
import type { AgentReadiness } from '../../../api/generated/models';
import {
  aJiraSystem,
  aModelAccess,
  aReadiness,
  aReadinessSystem,
  aSystem,
  IDS,
} from '../../../testing/fixtures';
import {
  agentNote,
  conversationTitle,
  linkedIssue,
  paysLine,
  readinessNotes,
  startProblem,
} from './new-conversation-words';

describe('readinessNotes', () => {
  it('says that the first turn waits for a spent budget', () => {
    const notes = readinessNotes(
      aReadiness({
        payer: {
          state: 'WAITING',
          modelAccess: 'BUDGET',
          models: [],
          reason: 'BUDGET_SPENT',
          until: '2026-11-01T00:00:00Z',
        },
      }),
    );
    expect(notes).toHaveLength(1);
    expect(notes[0].text).toMatch(
      /^You can start; the first turn waits until your budget resets on /,
    );
  });

  it('refuses a budget whose settings name no model, and says where to choose one', () => {
    const notes = readinessNotes(
      aReadiness({
        payer: { state: 'REFUSED', modelAccess: 'BUDGET', models: [], reason: 'MODEL_REQUIRED' },
      }),
    );
    expect(notes).toEqual([
      {
        key: 'payer',
        tone: 'refused',
        text: 'Choose a model in your settings of the agent: your budget pays only for a model the company’s gateway serves.',
      },
    ]);
  });

  it('says that no runner host can take it now', () => {
    const notes = readinessNotes(
      aReadiness({ hosts: { runnable: false, eligible: 0, reason: 'No runner host is online.' } }),
    );
    expect(notes.map((n) => n.text)).toEqual([
      'No runner host can take it now: No runner host is online. You can start; the first turn waits.',
    ]);
  });
});

describe('conversationTitle', () => {
  it.each([
    ['', null],
    ['  \n\n', null],
    ['Prepare SHOP-241\nWith its tests.', 'Prepare SHOP-241'],
    ['\n  # Prepare SHOP-241  \n', 'Prepare SHOP-241'],
    ['###\nmore', 'Conversation'],
  ])('makes %j the title %j, as the server does', (message, title) => {
    expect(conversationTitle(message)).toBe(title);
  });
});

describe('startProblem', () => {
  it.each([
    [
      'MODEL_ACCESS_UNAVAILABLE',
      'GATEWAY_NOT_CONFIGURED',
      'An admin must set up model access first',
    ],
    ['MODEL_ACCESS_UNAVAILABLE', 'MODEL_REQUIRED', 'Choose a model in your settings of the agent'],
    ['NO_HOST_FOR_CONVERSATION', 'NO_HOST_FOR_CREDENTIALS', 'No runner host may carry'],
    ['NO_HOST_FOR_CONVERSATION', 'NO_HOST_OF_LEVEL', 'the level of isolation chosen for it'],
  ])('explains %s with its reason', (code, reason, words) => {
    const error = new HttpErrorResponse({
      status: 409,
      error: { status: 409, code, details: { reason } },
    });
    expect(startProblem(error)).toContain(words);
  });
});

describe('agentNote', () => {
  const own = aReadinessSystem();
  const jira = aReadinessSystem({ systemId: IDS.jira, name: 'Jira', kind: 'JIRA_CLOUD' });
  const spent: AgentReadiness['payer'] = {
    state: 'WAITING',
    modelAccess: 'BUDGET',
    models: [],
    reason: 'BUDGET_SPENT',
    until: null,
  };

  it.each<[string, Partial<AgentReadiness>, boolean, string, string]>([
    ['its own accounts', { systems: [own, jira] }, false, 'ready', 'Uses your GitHub and Jira'],
    [
      'an account of someone else’s',
      { systems: [own, { ...jira, binding: 'GRANTED' }] },
      false,
      'ready',
      'Uses GitHub and Jira',
    ],
    ['no system', { systems: [] }, false, 'ready', 'Uses no system'],
    [
      'an account to connect',
      { systems: [own, { ...jira, binding: 'CONNECT' }] },
      false,
      'connect',
      'Needs your Jira account',
    ],
    ['a spent budget', { systems: [own], payer: spent }, false, 'waits', 'Its first turn waits'],
    ['a pause', { systems: [own] }, true, 'waits', 'Its first turn waits'],
    [
      'nobody who pays',
      { payer: { ...spent, state: 'REFUSED' } },
      false,
      'refused',
      'Can’t start yet',
    ],
  ])('says %s', (_, readiness, paused, key, text) => {
    expect(agentNote(aReadiness(readiness), paused)).toMatchObject({ key, text });
  });
});

describe('paysLine', () => {
  it('says what is left of the budget, and who else pays', () => {
    expect(paysLine(aReadiness(), aModelAccess())).toBe(
      'Acts as you, from your budget. $38.20 left.',
    );
    expect(paysLine(aReadiness(), null)).toBe('Acts as you, from your budget.');
  });
});

describe('linkedIssue', () => {
  const systems = [
    aSystem({ baseUrl: 'https://github.com' }),
    aJiraSystem({ baseUrl: 'https://acme.atlassian.net' }),
    aSystem({ id: 'gl', kind: 'GITLAB', baseUrl: 'https://git.acme.test' }),
    aSystem({ id: 'gl2', kind: 'GITLAB', baseUrl: 'https://gitlab.com' }),
  ];

  it.each([
    ['https://acme.atlassian.net/browse/shop-241?focused=1', 'SHOP-241', IDS.jira],
    ['https://github.com/acme/shop/pull/57/files', 'acme/shop#57', IDS.github],
    ['https://github.com/acme/shop/issues/9', 'acme/shop#9', IDS.github],
    ['https://git.acme.test/web/shop/-/merge_requests/12', 'web/shop!12', 'gl'],
    ['https://git.acme.test/web/shop/-/issues/3', 'web/shop#3', 'gl'],
    ['https://other.test/web/shop/-/issues/3', 'web/shop#3', null],
  ])('reads %s', (url, key, systemId) => {
    expect(linkedIssue(url, systems)).toEqual({ key, url, systemId });
  });

  it.each(['SHOP-241', '', 'https://github.com/acme/shop', 'https://user@github.com/a/b/pull/1'])(
    'leaves %j as it is',
    (text) => {
      expect(linkedIssue(text, systems)).toBeNull();
    },
  );
});
