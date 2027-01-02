import type { SystemLastTest, SystemTestResult } from '../../../api/generated/models';
import {
  aFeedSystem,
  aJiraSystem,
  aPersonalMcpServer,
  aSlackSystem,
  aSystem,
  aTeamsSystem,
  aWebhookSystem,
} from '../../../testing/fixtures';
import {
  connectionLine,
  feedLine,
  lastTestSentence,
  removalEffects,
  systemTabs,
  testSentence,
} from './system-words';

describe('testSentence', () => {
  it.each`
    result                                                                                                       | sentence
    ${{ ok: true, withAccount: true, login: 'adam', message: 'Reached with your own account' }}                  | ${'Reached with your own account, as adam.'}
    ${{ ok: true, withAccount: true, message: 'Reached with your own account' }}                                 | ${'Reached with your own account.'}
    ${{ ok: true, withAccount: false, message: 'The server answers without a token' }}                           | ${'The server answers without a token. Tested without an account: you hold no working one on it, and the company has no single working one to use.'}
    ${{ ok: true, withAccount: false, credentialRequired: true, message: 'Reached: the system answered 401' }}   | ${'Reached: the system answered 401. Tested without an account, and it asks for one: you hold no working one on it, and the company has no single working one to use.'}
    ${{ ok: false, withAccount: false, message: 'Connection refused' }}                                          | ${'Not reached: Connection refused.'}
    ${{ ok: false, withAccount: true, message: 'The system answered 502' }}                                      | ${'The system answered 502.'}
    ${{ ok: false, withAccount: true, credentialRequired: true, message: 'Your account was not accepted: 401' }} | ${'Your account was not accepted: 401. Sign in again, or store a new token, on Accounts.'}
  `('says "$sentence"', ({ result, sentence }) => {
    expect(testSentence({ credentialRequired: false, ...result } as SystemTestResult)).toBe(
      sentence,
    );
  });

  it('names the account it used by the name the server gives (ADR-0072)', () => {
    const result: SystemTestResult = {
      ok: true,
      withAccount: true,
      credentialRequired: false,
      credentialId: 'cred-1',
      credentialName: 'CI bot',
      login: 'ci-bot',
      message: 'Reached with the account',
    };
    expect(testSentence(result)).toBe('Reached with the account CI bot, as ci-bot.');
    expect(testSentence({ ...result, credentialName: null })).toBe(
      'Reached with one of its accounts, as ci-bot.',
    );
    // Refused: the account is given a new token or signed in again.
    expect(
      testSentence({
        ...result,
        ok: false,
        credentialRequired: true,
        login: null,
        message: 'The account was not accepted: GitHub answered 401',
      }),
    ).toBe(
      'The account was not accepted: GitHub answered 401. Store a new token for the account CI bot, or sign it in again.',
    );
    // Named, but disabled or to sign in again: nothing was sent.
    expect(
      testSentence({
        ...result,
        ok: false,
        withAccount: false,
        login: null,
        message: 'The account is disabled, or must be signed in again',
      }),
    ).toBe('Not tested: the account CI bot is disabled, or must be signed in again.');
  });

  it.each`
    result                                                                                                           | sentence
    ${{ ok: true, withAccount: true, message: "Passed: the bot's token is accepted; the signing secret is stored" }} | ${"Passed: the bot's token is accepted; the signing secret is stored."}
    ${{ ok: false, withAccount: false, message: 'Failed: no bot is set' }}                                           | ${'Failed: no bot is set.'}
  `('says a chat system’s test as the server words it: "$sentence"', ({ result, sentence }) => {
    expect(testSentence(result as SystemTestResult, true)).toBe(sentence);
  });
});

describe('lastTestSentence', () => {
  const at = '2026-10-15T08:00:00Z';
  it.each`
    last                                                                         | chat     | sentence
    ${{ at, ok: true, withAccount: true, byName: 'Alex Rivera' }}                | ${false} | ${'passed with their own account'}
    ${{ at, ok: true, withAccount: true }}                                       | ${false} | ${'passed with the tester’s own account'}
    ${{ at, ok: true, withAccount: false, byName: 'Alex Rivera' }}               | ${false} | ${'passed without an account'}
    ${{ at, ok: false, withAccount: false, error: ' The system answered 502 ' }} | ${false} | ${'The system answered 502'}
    ${{ at, ok: false, withAccount: false, error: null }}                        | ${false} | ${'no reason given'}
    ${{ at, ok: true, withAccount: true, byName: 'Alex Rivera' }}                | ${true}  | ${'passed'}
  `('says "$sentence"', ({ last, chat, sentence }) => {
    expect(lastTestSentence(last as SystemLastTest, chat)).toBe(sentence);
  });

  it('names the account it used, as the server names it now', () => {
    const last: SystemLastTest = {
      at,
      ok: true,
      withAccount: true,
      credentialId: 'cred-1',
      credentialName: 'CI bot',
    };
    expect(lastTestSentence(last)).toBe('passed with the account CI bot');
    expect(lastTestSentence({ ...last, credentialName: null })).toBe(
      'passed with one of its accounts',
    );
    expect(
      lastTestSentence({ ...last, ok: false, error: 'The account was not accepted: 401' }),
    ).toBe('The account was not accepted: 401 (with the account CI bot)');
  });
});

describe('systemTabs', () => {
  it.each`
    name                 | system                                     | canManage | tabs
    ${'GitHub'}          | ${aSystem()}                               | ${true}   | ${'accounts tools repositories setup'}
    ${'GitHub, read'}    | ${aSystem()}                               | ${false}  | ${'tools repositories setup'}
    ${'Jira'}            | ${aJiraSystem()}                           | ${true}   | ${'accounts tools setup'}
    ${'Git'}             | ${aSystem({ kind: 'GIT' })}                | ${true}   | ${'repositories accounts setup'}
    ${'an MCP server'}   | ${aPersonalMcpServer({ personal: false })} | ${true}   | ${'tools accounts setup'}
    ${'a personal one'}  | ${aPersonalMcpServer()}                    | ${true}   | ${'tools setup'}
    ${'Slack'}           | ${aSlackSystem()}                          | ${true}   | ${'channels accounts tools setup'}
    ${'Teams'}           | ${aTeamsSystem()}                          | ${true}   | ${'channels accounts setup'}
    ${'a webhook'}       | ${aWebhookSystem()}                        | ${true}   | ${'deliveries mapping setup'}
    ${'a webhook, read'} | ${aWebhookSystem()}                        | ${false}  | ${'mapping setup'}
    ${'a feed'}          | ${aFeedSystem()}                           | ${true}   | ${'deliveries setup'}
    ${'a feed, read'}    | ${aFeedSystem()}                           | ${false}  | ${'setup'}
  `('gives $name the tabs $tabs', ({ system, canManage, tabs }) => {
    expect(systemTabs(system, canManage).join(' ')).toBe(tabs);
  });
});

describe('removalEffects', () => {
  const known = { credentials: 1, repositories: '2', tools: 6, triggers: 0 };

  it('says what a code host’s removal stops, with what the page read of it', () => {
    expect(removalEffects(aSystem(), known)).toEqual([
      'Every account on it is disconnected: members’ own, and the company’s one with what it is lent to.',
      'Agents lose its 2 repositories and its 6 tools.',
      'The sign-in app’s client secret is deleted.',
      'No trigger watches it, so none is deleted.',
    ]);
  });

  it('says it before the page has read the counts', () => {
    const unknown = { credentials: null, repositories: null, tools: null, triggers: null };
    expect(removalEffects(aJiraSystem(), unknown)).toEqual([
      'Every account on it is disconnected: members’ own, and the company’s with what they are lent to.',
      'Agents lose its tools.',
      'The triggers that watch it are deleted; their conversations end, readable in the app.',
    ]);
  });

  it.each`
    name           | system                  | first
    ${'a webhook'} | ${aWebhookSystem()}     | ${'Its URL stops taking deliveries at once, and its secret is deleted.'}
    ${'a feed'}    | ${aFeedSystem()}        | ${'Tinfirm stops reading the feed at once, and forgets the items it read.'}
    ${'Slack'}     | ${aSlackSystem()}       | ${'Its bot and secrets are deleted, and every member’s link to it goes.'}
    ${'your own'}  | ${aPersonalMcpServer()} | ${'Your account on it is disconnected.'}
  `('says what $name’s removal stops first', ({ system, first }) => {
    expect(removalEffects(system, { ...known, triggers: 2 })[0]).toBe(first);
  });
});

describe('connectionLine', () => {
  const now = new Date('2026-12-15T12:00:00Z');
  const at = '2026-12-15T08:12:00Z';

  it.each`
    case                          | system                                                                                             | line
    ${'passed'}                   | ${aSystem({ status: 'OK', lastTest: { at, ok: true, withAccount: true, byName: 'Alex Rivera' } })} | ${/^Passed [\d:]+( [AP]M)?, by Alex Rivera$/}
    ${'failed, read by a member'} | ${aSystem({ status: 'ERROR', lastTest: { at, ok: false, withAccount: true } })}                    | ${/^Failed [\d:]+( [AP]M)?$/}
    ${'answered before V043'}     | ${aSystem({ status: 'OK', lastTest: null })}                                                       | ${/^Answered at its last test$/}
    ${'whose tools were read'}    | ${aPersonalMcpServer({ status: 'OK', lastTest: null })}                                            | ${/^Answered at its last test or read of its tools$/}
    ${'whose tools were not'}     | ${aPersonalMcpServer({ status: 'ERROR', lastTest: { at, ok: true, withAccount: false } })}         | ${/^Its tools could not be read$/}
    ${'failed before V043'}       | ${aSystem({ status: 'ERROR', lastTest: null })}                                                    | ${/^Its last test failed$/}
    ${'never tested'}             | ${aSystem({ status: 'NEW', lastTest: null })}                                                      | ${/^Not tested yet$/}
  `('says how the last test of a system $case ended', ({ system, line }) => {
    expect(connectionLine(system, now)).toMatch(line);
  });
});

describe('feedLine', () => {
  const now = new Date('2026-12-15T12:00:00Z');
  const reading = { reading: true, failures: 0, items: 120, lastReadAt: '2026-12-15T11:56:00Z' };

  it.each`
    case                        | feed                                                                                                    | line
    ${'that is read'}           | ${{ ...reading, nextReadAt: '2026-12-15T12:11:00Z' }}                                                   | ${'Read 4 minutes ago, 120 items known, next in 11 minutes'}
    ${'not read yet'}           | ${{ ...reading, items: 0, lastReadAt: null }}                                                           | ${'Not read yet'}
    ${'no trigger is on for'}   | ${{ ...reading, reading: false }}                                                                       | ${'Read 4 minutes ago, 120 items known, not read while no trigger on it is active, or it is paused'}
    ${'whose last read failed'} | ${{ ...reading, failures: 1, lastError: 'The feed answered 503', lastErrorAt: '2026-12-15T11:58:00Z' }} | ${'Failed 2 minutes ago: The feed answered 503'}
    ${'that fails again'}       | ${{ ...reading, failures: 3, lastError: 'The feed answered 503', lastErrorAt: '2026-12-15T11:58:00Z' }} | ${'Failed 2 minutes ago: The feed answered 503 (3 reads in a row; each waits longer, up to 30 minutes)'}
  `('says how Tinfirm reads a feed $case', ({ feed, line }) => {
    expect(feedLine(feed, now)).toBe(line);
  });

  it('says nothing before the page has read it', () => {
    expect(feedLine(null)).toBe('');
  });
});
