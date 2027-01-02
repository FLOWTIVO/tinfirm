import type { ExternalSystem, WebhookFeedState } from '../../../api/generated/models';
import {
  aFeedSystem,
  aJiraSystem,
  aPausedSystem,
  aPersonalMcpServer,
  aSlackSystem,
  aSystem,
  aWebhookSystem,
  INBOX_ITEMS,
} from '../../../testing/fixtures';
import {
  feedStateOf,
  standingOf,
  type SystemAsk,
  systemAsks,
  systemKindWord,
  systemMeta,
  systemState,
} from './system-state';

const NOTES = aSystem({ kind: 'MCP', name: 'Notes', baseUrl: 'https://notes.acme.test/mcp' });

describe('what a system is and where', () => {
  it.each<[string, ExternalSystem, string]>([
    ['a code host', aSystem(), 'Code · api.github.com'],
    ['a tracker', aJiraSystem(), 'Tracker · acme.atlassian.net'],
    ['a Git server, which has no address', aSystem({ kind: 'GIT', baseUrl: null }), 'Git server'],
    ['an MCP server', NOTES, 'MCP server · notes.acme.test'],
    ['the reader’s own', aPersonalMcpServer(), 'Your own MCP server · crm.acme.test'],
    ['a webhook', aWebhookSystem(), 'Webhook · 120 a minute at most'],
    ['a feed', aFeedSystem(), 'Feed · every 10 minutes'],
    [
      'one above Standard (ADR-0131)',
      aSystem({ securityLevel: 'RESTRICTED' }),
      'Code · api.github.com · Restricted',
    ],
  ])('%s', (_, system, meta) => {
    expect(systemMeta(system)).toBe(meta);
  });

  it('says a chat’s workspace once the bot told it', () => {
    const slack = aSlackSystem();
    expect(systemKindWord(slack)).toBe('Chat');
    expect(systemMeta({ ...slack, chat: { ...slack.chat!, teamName: 'Acme HQ' } })).toBe(
      'Chat · Acme HQ',
    );
    expect(systemMeta({ ...slack, chat: { ...slack.chat!, teamName: null } })).toBe('Chat · Slack');
  });
});

describe('how a system stands', () => {
  const account = INBOX_ITEMS.ACCOUNT().account!;
  const slack = aSlackSystem();

  it.each<[string, ExternalSystem, SystemAsk | null, string, string, string]>([
    ['answers', aSystem(), null, 'WORKING', 'Reachable', ''],
    ['not tested', aSystem({ status: 'NEW' }), null, 'WORKING', 'Not tested yet', ''],
    [
      'does not answer',
      aSystem({ status: 'ERROR', lastError: ' Connection refused ' }),
      null,
      'NEEDS_YOU',
      'Unreachable',
      'Connection refused',
    ],
    [
      'a feed whose last read failed',
      aFeedSystem({ status: 'ERROR', lastError: '404' }),
      null,
      'NEEDS_YOU',
      'Last read failed',
      '404',
    ],
    [
      'an account to sign in again',
      aSystem(),
      { account },
      'NEEDS_YOU',
      'Sign in again',
      'svc-reader no longer works',
    ],
    [
      'a bot to set again',
      slack,
      { account: { ...account, bot: true } },
      'NEEDS_YOU',
      'Set the bot again',
      'its token no longer works',
    ],
    [
      'a suspended service account',
      aSystem(),
      { account: { ...account, reason: 'SUSPENDED', holderName: 'Release bot' } },
      'NEEDS_YOU',
      'Resume',
      'Release bot is suspended',
    ],
    [
      'a chat that sends nothing',
      aSlackSystem(),
      { silent: true },
      'NEEDS_YOU',
      'Nothing arrives',
      'turn its events on again',
    ],
    [
      'tools to confirm',
      { ...NOTES, toolsToConfirm: 1 },
      null,
      'NEEDS_YOU',
      '1 tool to confirm',
      'reads or writes?',
    ],
    [
      'a chat without a bot',
      { ...slack, chat: { ...slack.chat!, botSet: false } },
      null,
      'NEEDS_YOU',
      'No bot yet',
      'nobody is answered',
    ],
    [
      'a webhook, never called',
      aWebhookSystem({ status: 'NEW' }),
      null,
      'WORKING',
      'Secret set',
      '',
    ],
    ['a Git server', aSystem({ kind: 'GIT', status: 'NEW' }), null, 'WORKING', 'Set up', ''],
  ])('%s', (_, system, ask, standing, word, text) => {
    const state = systemState(system, ask);
    expect([standingOf(state), state.word, state.text]).toEqual([standing, word, text]);
  });

  it('says a pause before anything else, with who and why', () => {
    const paused = aSystem({ paused: true, status: 'ERROR', toolsToConfirm: 2 });
    const state = systemState(paused, { account }, aPausedSystem());
    expect(state).toMatchObject({ id: 'paused', tone: 'muted', word: 'Paused' });
    expect(state.text).toBe('by Adam Admin: The app was leaked');
    expect(standingOf(state)).toBe('PAUSED');
    expect(systemState(paused).text).toBe('');
    expect(systemState(paused, null, aPausedSystem({ byName: null, reason: null })).text).toBe(
      'by an admin',
    );
  });

  it('takes what the reader’s inbox asks about each system', () => {
    const asks = systemAsks([
      INBOX_ITEMS.ACCOUNT(),
      INBOX_ITEMS.CHAT_SUBSCRIPTION_SILENT(),
      INBOX_ITEMS.BINDING(),
    ]);
    expect([...asks.keys()]).toEqual([account.systemId, 'sys-slack']);
    expect(asks.get(account.systemId)?.account?.credential?.name).toBe('svc-reader');
    expect(asks.get('sys-slack')).toEqual({ silent: true });
  });
});

describe('how a feed stands on its page (ADR-0129)', () => {
  const now = new Date('2026-12-15T09:30:00Z');
  const feed = (overrides: Partial<WebhookFeedState> = {}): WebhookFeedState => ({
    failures: 0,
    items: 12,
    reading: true,
    lastReadAt: '2026-12-15T09:26:00Z',
    ...overrides,
  });

  it.each<[string, WebhookFeedState, string, string]>([
    ['read', feed(), 'reachable', 'Read 4 minutes ago'],
    ['not read yet', feed({ lastReadAt: null }), 'untested', 'Not read yet'],
    ['without a trigger', feed({ reading: false }), 'untested', 'Not read'],
    ['failing', feed({ lastError: '404', failures: 2 }), 'unreachable', 'Last read failed'],
  ])('%s', (_, state, id, word) => {
    expect(feedStateOf(aFeedSystem(), state, null, now)).toMatchObject({ id, word });
  });

  it('is paused first', () => {
    const state = feedStateOf(aFeedSystem({ paused: true }), feed(), aPausedSystem(), now);
    expect(state.id).toBe('paused');
  });
});
