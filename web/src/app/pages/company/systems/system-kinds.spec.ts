import type { SystemKind } from '../../../api/generated/models';
import { aSystem } from '../../../testing/fixtures';
import {
  FEED_URL_PATTERN,
  pollDefault,
  pollIntervalPhrase,
  readsOnInterval,
  callbackUrlFor,
  isChatKind,
  managesSystem,
  receivesDataSentence,
  SYSTEM_KINDS,
  systemKind,
} from './system-kinds';

describe('system kinds', () => {
  it.each`
    kind                 | baseUrl            | repositories | tools          | app      | authHeader | accounts
    ${'JIRA_DC'}         | ${'Base URL'}      | ${false}     | ${'fixed'}     | ${true}  | ${false}   | ${true}
    ${'JIRA_CLOUD'}      | ${'Site URL'}      | ${false}     | ${'fixed'}     | ${true}  | ${false}   | ${true}
    ${'LINEAR'}          | ${'Workspace URL'} | ${false}     | ${'fixed'}     | ${true}  | ${false}   | ${true}
    ${'GITHUB'}          | ${'API URL'}       | ${true}      | ${'fixed'}     | ${true}  | ${false}   | ${true}
    ${'GITLAB'}          | ${'Instance URL'}  | ${true}      | ${'fixed'}     | ${true}  | ${false}   | ${true}
    ${'BITBUCKET_CLOUD'} | ${'API URL'}       | ${true}      | ${'fixed'}     | ${true}  | ${false}   | ${true}
    ${'BITBUCKET_DC'}    | ${'Base URL'}      | ${true}      | ${'fixed'}     | ${true}  | ${false}   | ${true}
    ${'GIT'}             | ${null}            | ${true}      | ${null}        | ${false} | ${false}   | ${true}
    ${'MCP'}             | ${'MCP endpoint'}  | ${false}     | ${'catalogue'} | ${true}  | ${true}    | ${true}
    ${'SLACK'}           | ${null}            | ${false}     | ${'fixed'}     | ${true}  | ${false}   | ${false}
    ${'TEAMS'}           | ${null}            | ${false}     | ${null}        | ${false} | ${false}   | ${false}
    ${'WEBHOOK'}         | ${null}            | ${false}     | ${null}        | ${false} | ${false}   | ${false}
    ${'FEED'}            | ${'Feed URL'}      | ${false}     | ${null}        | ${false} | ${false}   | ${false}
    ${'BUZZ'}            | ${null}            | ${false}     | ${null}        | ${false} | ${false}   | ${false}
  `(
    '$kind takes base URL $baseUrl, repositories $repositories, tools $tools, an app $app, accounts $accounts',
    ({ kind, baseUrl, repositories, tools, app, authHeader, accounts }) => {
      const info = systemKind(kind as SystemKind);
      expect(info.baseUrl?.label ?? null).toBe(baseUrl);
      expect(info.repositories !== null).toBe(repositories);
      expect(info.tools).toBe(tools);
      expect(info.app).toBe(app);
      expect(info.authHeader).toBe(authHeader);
      expect(info.accounts).toBe(accounts);
      if (accounts) expect(info.tokenHint).not.toBe('');
    },
  );

  it('knows every kind of the contract', () => {
    const kinds: SystemKind[] = [
      'JIRA_DC',
      'JIRA_CLOUD',
      'GITHUB',
      'GITLAB',
      'GIT',
      'MCP',
      'SLACK',
      'TEAMS',
      'BUZZ',
      'WEBHOOK',
      'FEED',
      'LINEAR',
      'BITBUCKET_CLOUD',
      'BITBUCKET_DC',
    ];
    expect(SYSTEM_KINDS.map((k) => k.value).sort()).toEqual([...kinds].sort());
  });

  it.each`
    kind         | chat
    ${'SLACK'}   | ${true}
    ${'TEAMS'}   | ${true}
    ${'WEBHOOK'} | ${false}
    ${'GITHUB'}  | ${false}
  `('$kind is a chat: $chat', ({ kind, chat }) => {
    expect(isChatKind(kind)).toBe(chat);
  });

  it.each`
    case                             | system                                                                           | url
    ${'before an app, the server’s'} | ${aSystem({ app: null, oauthCallbackUrl: 'https://t.test/api/oauth/callback' })} | ${'https://t.test/api/oauth/callback'}
    ${'with an app'}                 | ${aSystem()}                                                                     | ${'https://tinfirm.acme.test/api/oauth/callback'}
    ${'with an app, the app’s'}      | ${aSystem({ oauthCallbackUrl: null })}                                           | ${'https://tinfirm.acme.test/api/oauth/callback'}
    ${'for no manager, none'}        | ${aSystem({ app: null, oauthCallbackUrl: null })}                                | ${null}
  `('names the callback URL $case', ({ system, url }) => {
    expect(callbackUrlFor(system)).toBe(url);
  });

  it.each`
    personal | managesCompany | manages
    ${false} | ${true}        | ${true}
    ${false} | ${false}       | ${false}
    ${true}  | ${false}       | ${true}
    ${true}  | ${true}        | ${true}
  `(
    'a personal $personal system is managed $manages by one who manages the company $managesCompany',
    ({ personal, managesCompany, manages }) => {
      expect(managesSystem({ personal }, managesCompany)).toBe(manages);
    },
  );
});

describe('how often a system is read', () => {
  it.each<[SystemKind, boolean, number]>([
    ['JIRA_DC', true, 60],
    ['JIRA_CLOUD', true, 60],
    ['LINEAR', true, 60],
    ['GITHUB', true, 60],
    ['GITLAB', true, 60],
    ['BITBUCKET_CLOUD', true, 60],
    ['BITBUCKET_DC', true, 60],
    ['FEED', true, 300],
    ['WEBHOOK', false, 60],
    ['MCP', false, 60],
    ['GIT', false, 60],
    ['SLACK', false, 60],
  ])('a %s is read on an interval: %s, every %i seconds unless set', (kind, read, seconds) => {
    expect(readsOnInterval(kind)).toBe(read);
    expect(pollDefault(kind)).toBe(seconds);
  });

  it.each<[number, string]>([
    [30, 'every 30 seconds'],
    [60, 'every minute'],
    [90, 'every 90 seconds'],
    [300, 'every 5 minutes'],
    [3600, 'every hour'],
  ])('says %i seconds as “%s”', (seconds, phrase) => {
    expect(pollIntervalPhrase(seconds)).toBe(phrase);
  });
});

describe('a feed’s URL', () => {
  it.each<[string, boolean]>([
    ['https://example.com/feed.xml', true],
    ['https://nvd.example.com/rss?lang=en&max=50', true],
    ['https://example.com/feed/', true],
    ['https://example.com?format=rss', true],
    ['http://user:secret@example.com/feed', false],
    ['https://example.com/feed#top', false],
    ['ftp://example.com/feed', false],
    ['example.com/feed', false],
  ])('takes “%s”: %s', (url, valid) => {
    expect(FEED_URL_PATTERN.test(url)).toBe(valid);
  });
});

describe('receivesDataSentence', () => {
  const said =
    'what they pass to its tools, which can include what they read elsewhere in the conversation.';

  it.each`
    kind         | receivesData | internalHost | sentence
    ${'JIRA_DC'} | ${true}      | ${false}     | ${`Agents send this system ${said}`}
    ${'GITLAB'}  | ${true}      | ${false}     | ${`Agents send this system ${said}`}
    ${'SLACK'}   | ${true}      | ${false}     | ${`Agents send this system ${said}`}
    ${'MCP'}     | ${true}      | ${false}     | ${`Agents send this system (a third-party server) ${said}`}
    ${'MCP'}     | ${true}      | ${true}      | ${`Agents send this system ${said}`}
    ${'GIT'}     | ${false}     | ${false}     | ${null}
    ${'TEAMS'}   | ${false}     | ${false}     | ${null}
    ${'WEBHOOK'} | ${false}     | ${false}     | ${null}
  `(
    'says for $kind (receives $receivesData, internal $internalHost): $sentence',
    ({ kind, receivesData, internalHost, sentence }) => {
      expect(receivesDataSentence({ kind, receivesData, internalHost })).toBe(sentence);
    },
  );

  it('follows the server’s field, not the kind', () => {
    expect(
      receivesDataSentence({ kind: 'GITHUB', receivesData: false, internalHost: false }),
    ).toBeNull();
  });

  it('does not call a server behind one of the operator’s networks a third-party one (ADR-0122)', () => {
    expect(
      receivesDataSentence({
        kind: 'MCP',
        receivesData: true,
        internalHost: false,
        network: { key: 'office', name: 'Office', declared: true },
      }),
    ).toBe(`Agents send this system ${said}`);
  });
});
