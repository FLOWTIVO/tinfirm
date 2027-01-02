import type { SystemKind } from '../../../api/generated/models';
import { aFeedSystem, aJiraSystem, aSystem, aWebhookSystem } from '../../../testing/fixtures';
import {
  createBody,
  losesFeedToken,
  movesEndpoint,
  networkChoices,
  newModel,
  SENDERS,
  systemChanges,
} from './system-draft';

const NOTES = aSystem({
  id: 'sys-notes',
  name: 'Notes',
  handle: 'notes',
  kind: 'MCP',
  baseUrl: 'https://notes.acme.test/mcp',
  status: 'NEW',
  oauthAvailable: false,
  app: null,
});
describe('what the form of a system sends', () => {
  const model = (overrides = {}) => ({
    network: '',
    kind: 'MCP' as SystemKind,
    name: ' Support Jira ',
    baseUrl: ' https://jira.acme.test ',
    authHeader: ' X-Api-Key ',
    transport: 'SOCKET_MODE' as const,
    tenantId: ' 72f988bf-86f1-41af-91ab-2d7cd011db47 ',
    appId: '0b9c1f5e-3d4a-4b8c-9e2f-6a7b8c9d0e1f',
    scheme: 'SECRET_HEADER' as const,
    secretHeader: ' X-Ops-Token ',
    signatureHeader: '',
    signatureEncoding: 'HEX' as const,
    signaturePrefix: '',
    deliveryIdHeader: '',
    signatureTimestamp: '',
    maxPerMinute: '120',
    pollIntervalSeconds: '',
    accountsRequired: true,
    securityLevel: 'STANDARD' as const,
    ...overrides,
  });

  it.each`
    kind         | body
    ${'JIRA_DC'} | ${{ name: 'Support Jira', kind: 'JIRA_DC', baseUrl: 'https://jira.acme.test' }}
    ${'GIT'}     | ${{ name: 'Support Jira', kind: 'GIT' }}
    ${'MCP'}     | ${{ name: 'Support Jira', kind: 'MCP', baseUrl: 'https://jira.acme.test', authHeader: 'X-Api-Key' }}
    ${'SLACK'}   | ${{ name: 'Support Jira', kind: 'SLACK', slack: { transport: 'SOCKET_MODE' } }}
    ${'TEAMS'}   | ${{ name: 'Support Jira', kind: 'TEAMS', teams: { tenantId: '72f988bf-86f1-41af-91ab-2d7cd011db47', appId: '0b9c1f5e-3d4a-4b8c-9e2f-6a7b8c9d0e1f' } }}
    ${'WEBHOOK'} | ${{ name: 'Support Jira', kind: 'WEBHOOK', webhook: { scheme: 'SECRET_HEADER', mapping: {}, secretHeader: 'X-Ops-Token', maxPerMinute: 120 } }}
  `('a new $kind sends only what the kind takes', ({ kind, body }) => {
    expect(createBody(model(), kind as SystemKind)).toEqual(body);
  });

  it('sends a security level above Standard, and a change of it alone (ADR-0131)', () => {
    expect(createBody(model({ securityLevel: 'RESTRICTED' }), 'GIT')).toEqual({
      name: 'Support Jira',
      kind: 'GIT',
      securityLevel: 'RESTRICTED',
    });
    expect(
      systemChanges(
        model({ name: 'GitHub', authHeader: '', securityLevel: 'CONFIDENTIAL' }),
        aSystem(),
      ),
    ).toEqual({ securityLevel: 'CONFIDENTIAL' });
    expect(
      systemChanges(
        model({ name: 'GitHub', authHeader: '', securityLevel: 'STANDARD' }),
        aSystem({ securityLevel: 'RESTRICTED' }),
      ),
    ).toEqual({ securityLevel: 'STANDARD' });
  });

  it('never sends a handle, which the server makes, and only the changes of a change', () => {
    for (const kind of ['JIRA_DC', 'GIT', 'MCP', 'SLACK', 'WEBHOOK'] as SystemKind[]) {
      expect(createBody(model(), kind)).not.toHaveProperty('handle');
    }
    expect(systemChanges(model({ name: 'GitHub', authHeader: '' }), aSystem())).toEqual({});
    // A rename keeps the handle: the change sends the name alone.
    expect(systemChanges(model({ name: 'Code' }), aSystem())).toEqual({ name: 'Code' });
    expect(
      systemChanges(model({ name: 'Notes', authHeader: '', baseUrl: NOTES.baseUrl }), {
        ...NOTES,
        authHeader: 'X-Api-Key',
      }),
    ).toEqual({ authHeader: '' });
    // An MCP server set to need no account sends that alone (ADR-0071); another kind never does.
    expect(
      systemChanges(
        model({ name: 'Notes', authHeader: '', baseUrl: NOTES.baseUrl, accountsRequired: false }),
        NOTES,
      ),
    ).toEqual({ accountsRequired: false });
    expect(
      systemChanges(model({ name: 'GitHub', authHeader: '', accountsRequired: false }), aSystem()),
    ).toEqual({});
  });

  it('registers an MCP server as one that needs no account, without a token header (ADR-0134)', () => {
    expect(createBody(model({ accountsRequired: false }), 'MCP')).toEqual({
      name: 'Support Jira',
      kind: 'MCP',
      baseUrl: 'https://jira.acme.test',
      accountsRequired: false,
    });
    // It is the default elsewhere, and no other kind's to say.
    expect(createBody(model(), 'MCP')).not.toHaveProperty('accountsRequired');
    expect(createBody(model({ accountsRequired: false }), 'JIRA_DC')).not.toHaveProperty(
      'accountsRequired',
    );
  });

  it('sends an MCP server’s new endpoint alone, and never another kind’s base URL (ADR-0079)', () => {
    const notes = { name: 'Notes', authHeader: '' };
    expect(
      systemChanges(model({ ...notes, baseUrl: ' https://notes.example.test/mcp ' }), NOTES),
    ).toEqual({ baseUrl: 'https://notes.example.test/mcp' });
    // The same endpoint, with a trailing slash as typed, or left empty, is no change.
    expect(
      systemChanges(model({ ...notes, baseUrl: 'https://notes.acme.test/mcp/' }), NOTES),
    ).toEqual({});
    expect(systemChanges(model({ ...notes, baseUrl: '' }), NOTES)).toEqual({});
    const jira = aJiraSystem();
    expect(
      systemChanges(model({ name: jira.name, baseUrl: 'https://other.example.test' }), jira),
    ).not.toHaveProperty('baseUrl');
    expect(movesEndpoint(model({ baseUrl: 'https://other.example.test' }), jira)).toBe(false);
  });

  it('sends an MCP server’s network, and another network or none as a new endpoint (ADR-0122)', () => {
    const notes = { name: 'Notes', authHeader: '', baseUrl: NOTES.baseUrl };
    expect(createBody(model({ network: 'office' }), 'MCP').network).toBe('office');
    expect(createBody(model({ network: '' }), 'MCP')).not.toHaveProperty('network');
    expect(createBody(model({ network: 'office' }), 'JIRA_DC')).not.toHaveProperty('network');

    expect(systemChanges(model({ ...notes, network: 'office' }), NOTES)).toEqual({
      network: 'office',
    });
    expect(movesEndpoint(model({ ...notes, network: 'office' }), NOTES)).toBe(true);
    const routed = { ...NOTES, network: { key: 'office', name: 'Office', declared: true } };
    expect(systemChanges(model({ ...notes, network: 'office' }), routed)).toEqual({});
    expect(movesEndpoint(model({ ...notes, network: 'office' }), routed)).toBe(false);
    // Blank is none: reached directly again.
    expect(systemChanges(model({ ...notes, network: '' }), routed)).toEqual({ network: '' });
    expect(movesEndpoint(model({ ...notes, network: '' }), routed)).toBe(true);
    const jira = aJiraSystem();
    expect(systemChanges(model({ name: jira.name, network: 'office' }), jira)).toEqual({});
  });

  it.each`
    url                                    | loses
    ${'https://cve.example.test/new.xml'}  | ${false}
    ${'https://feeds.example.test/a.xml'}  | ${true}
    ${'http://cve.example.test/feed.xml'}  | ${true}
    ${'https://cve.example.test:8443/a'}   | ${true}
    ${'https://cve.example.test/feed.xml'} | ${false}
    ${'cve.example'}                       | ${false}
  `('removes a feed’s token on a change to $url: $loses', ({ url, loses }) => {
    const feed = aFeedSystem({ feedToken: { scheme: 'BEARER', setAt: '2026-12-31T08:00:00Z' } });
    expect(losesFeedToken(model({ baseUrl: url }), feed)).toBe(loses);
    expect(losesFeedToken(model({ baseUrl: url }), aFeedSystem())).toBe(false);
  });

  it('offers directly, the declared networks, and a network no longer declared as it is', () => {
    const office = { key: 'office', name: 'Office (OpenVPN)', allowHttp: false };
    expect(networkChoices([], null)).toEqual([]);
    expect(networkChoices([office], null)).toEqual([
      { value: '', label: 'Directly, without a network' },
      { value: 'office', label: 'Office (OpenVPN)' },
    ]);
    expect(
      networkChoices([office], { key: 'office', name: 'Office (OpenVPN)', declared: true }),
    ).toHaveLength(2);
    expect(networkChoices([], { key: 'lab', name: null, declared: false })).toEqual([
      { value: '', label: 'Directly, without a network' },
      { value: 'lab', label: 'lab (no longer declared: nothing is sent)' },
    ]);
  });

  it.each<[SystemKind, string, number | undefined]>([
    ['JIRA_DC', '120', 120],
    ['GITHUB', ' 30 ', 30],
    ['JIRA_CLOUD', '', undefined],
    // Only the kinds whose issues are polled take one.
    ['MCP', '120', undefined],
  ])('a new %s sends the poll interval “%s” as %s', (kind, typed, sent) => {
    expect(createBody(model({ pollIntervalSeconds: typed }), kind).pollIntervalSeconds).toBe(sent);
  });

  it.each<[string, number | null, string, number | undefined]>([
    ['unchanged', 60, '60', undefined],
    ['changed', 60, '300', 300],
    ['emptied (the default stays)', 120, '', undefined],
  ])('a change sends the poll interval only when %s', (_, stored, typed, sent) => {
    const github = aSystem({ pollIntervalSeconds: stored });
    expect(
      systemChanges(model({ name: github.name, pollIntervalSeconds: typed }), github)
        .pollIntervalSeconds,
    ).toBe(sent);
  });

  it('a new signed webhook sends no header, and no rate when none was typed', () => {
    expect(createBody(model({ scheme: 'STANDARD', maxPerMinute: '' }), 'WEBHOOK').webhook).toEqual({
      scheme: 'STANDARD',
      mapping: {},
    });
  });

  it('changes a webhook’s scheme, header and rate, and nothing it keeps', () => {
    const hook = aWebhookSystem();
    expect(systemChanges(model({ name: hook.name, maxPerMinute: '120' }), hook)).toEqual({});
    expect(systemChanges(model({ name: hook.name, secretHeader: 'X-Alert-Key' }), hook)).toEqual({
      webhook: { secretHeader: 'X-Alert-Key' },
    });
    expect(
      systemChanges(model({ name: hook.name, scheme: 'STANDARD', maxPerMinute: '60' }), hook),
    ).toEqual({ webhook: { scheme: 'STANDARD', maxPerMinute: 60 } });
  });

  it('sends where a sender’s own signature is, whole, and only when it changed (ADR-0136)', () => {
    const typed = {
      scheme: 'BODY_SIGNATURE' as const,
      signatureHeader: ' X-PagerDuty-Signature ',
      signaturePrefix: ' v1= ',
      deliveryIdHeader: 'X-Webhook-Id',
      maxPerMinute: '',
    };
    const signature = {
      header: 'X-PagerDuty-Signature',
      encoding: 'HEX' as const,
      prefix: 'v1=',
      deliveryIdHeader: 'X-Webhook-Id',
      timestamp: null,
    };
    expect(createBody(model(typed), 'WEBHOOK').webhook).toEqual({
      scheme: 'BODY_SIGNATURE',
      mapping: {},
      signature,
    });
    const hook = aWebhookSystem({
      webhook: { ...aWebhookSystem().webhook!, scheme: 'BODY_SIGNATURE', signature },
    });
    expect(systemChanges(model({ ...typed, name: hook.name }), hook)).toEqual({});
    expect(
      systemChanges(model({ ...typed, name: hook.name, signatureEncoding: 'BASE64' }), hook),
    ).toEqual({ webhook: { signature: { ...signature, encoding: 'BASE64' } } });
    // Another scheme leaves what was typed behind.
    expect(systemChanges(model({ ...typed, name: hook.name, scheme: 'STANDARD' }), hook)).toEqual({
      webhook: { scheme: 'STANDARD' },
    });
  });

  it('knows senders whose fields its own checks take', () => {
    expect(SENDERS.map((sender) => sender.name)).toEqual([
      'Linear',
      'PagerDuty',
      'Sentry',
      'Shopify',
    ]);
    for (const { signature } of SENDERS) expect(signature.header).toMatch(/^[A-Za-z0-9-]{1,64}$/);
  });

  it('a new feed sends its URL as typed and its interval, and no webhook settings', () => {
    const feed = model({
      kind: 'FEED',
      baseUrl: ' https://nvd.example.test/rss?lang=en ',
      pollIntervalSeconds: ' 900 ',
    });
    expect(createBody(feed, 'FEED')).toEqual({
      name: 'Support Jira',
      kind: 'FEED',
      baseUrl: 'https://nvd.example.test/rss?lang=en',
      pollIntervalSeconds: 900,
    });
    expect(createBody(model({ kind: 'FEED' }), 'FEED')).not.toHaveProperty('pollIntervalSeconds');
  });

  it('changes a feed’s URL, a trailing slash included, and its interval, and nothing it keeps', () => {
    const feed = aFeedSystem();
    const same = {
      kind: 'FEED' as SystemKind,
      name: feed.name,
      baseUrl: feed.baseUrl!,
      pollIntervalSeconds: '600',
    };
    expect(systemChanges(model(same), feed)).toEqual({});
    expect(
      systemChanges(
        model({
          ...same,
          baseUrl: 'https://cve.example.test/feed.xml?lang=en/',
          pollIntervalSeconds: '300',
        }),
        feed,
      ),
    ).toEqual({ baseUrl: 'https://cve.example.test/feed.xml?lang=en/', pollIntervalSeconds: 300 });
  });

  it('changes a Slack system’s transport, and nothing else of a chat', () => {
    const slack = aSystem({
      kind: 'SLACK',
      name: 'Slack',
      handle: 'slack',
      chat: { transport: 'EVENTS_API', botSet: false, signingSecretSet: false, appTokenSet: false },
    });
    expect(systemChanges(model({ name: 'Slack' }), slack)).toEqual({
      slack: { transport: 'SOCKET_MODE' },
    });
    expect(systemChanges(model({ name: 'Slack', transport: 'EVENTS_API' }), slack)).toEqual({});
  });

  it('calls a new one as its product, and leaves a name only they know empty', () => {
    expect(newModel('GITHUB').name).toBe('GitHub');
    expect(newModel('MCP').name).toBe('');
  });
});
