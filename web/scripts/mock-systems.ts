import type {
  ExternalSystem,
  SystemCredential,
  SystemTool,
  WebhookDelivery,
} from '../src/app/api/generated/models';
import {
  aCatalogue,
  aChatChannel,
  aCredentialGrant,
  aCredentialLending,
  aFeedSystem,
  aJiraSystem,
  aSlackSystem,
  aSystem,
  aSystemCredential,
  aSystemCredentialList,
  aSystemRepository,
  aSystemTool,
  aWebhookDelivery,
  aWebhookSystem,
  IDS,
  noSwitches,
} from '../src/app/testing/fixtures';

/** The time the given minutes before now, as the API writes it. */
function ago(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

const tested = { at: ago(132), ok: true, withAccount: true, byName: 'Ana Dvorak' } as const;

/** A system of each kind, and in each state, that its page shows. */
const SYSTEMS: readonly ExternalSystem[] = [
  aSystem({
    agents: 5,
    githubApp: true,
    pollIntervalSeconds: 60,
    lastTest: { ...tested, credentialId: 'cred-release', credentialName: 'Release robot' },
  }),
  aSystem({
    id: 'sys-docs',
    name: 'Docs',
    handle: 'docs',
    kind: 'MCP',
    baseUrl: 'https://docs.acme.test/mcp',
    oauthAvailable: false,
    app: null,
    agents: 4,
    toolsToConfirm: 4,
    lastTest: tested,
  }),
  aJiraSystem({
    agents: 3,
    status: 'ERROR',
    lastError: '503 from acme.atlassian.net',
    lastTest: { ...tested, ok: false, at: ago(50), error: '503 from acme.atlassian.net' },
    pollIntervalSeconds: 60,
  }),
  aSlackSystem({ agents: 1, lastTest: { ...tested, withAccount: false } }),
  aWebhookSystem({ name: 'Sentry', handle: 'sentry' }),
  aFeedSystem({ id: 'sys-cves', name: 'CVEs', handle: 'cves', pollIntervalSeconds: 900 }),
  aSystem({
    id: 'sys-grafana',
    name: 'Grafana',
    handle: 'grafana',
    kind: 'MCP',
    baseUrl: 'https://grafana.acme.test/mcp',
    app: null,
    oauthAvailable: false,
    agents: 0,
    paused: true,
  }),
  aSystem({
    id: 'sys-mine',
    name: 'My notes',
    handle: 'my_notes',
    kind: 'MCP',
    baseUrl: 'https://notes.acme.test/mcp',
    personal: true,
    app: null,
    oauthAvailable: false,
  }),
];

const lent = (name: string, access: 'READ' | 'WRITE', triggers: number) =>
  aCredentialLending({ serviceIdentityId: `svc-${name}`, name, access, triggers });

const CREDENTIALS: readonly SystemCredential[] = [
  aSystemCredential({
    id: 'cred-dan',
    name: 'Dan’s token',
    status: 'RECONNECT',
    login: 'dan-acme',
    lastError: 'Bad credentials',
    grants: [aCredentialGrant({ groupName: 'Developers' })],
    serviceAccounts: [],
  }),
  aSystemCredential({
    id: 'cred-release',
    name: 'Release robot',
    login: 'acme-release',
    connectedByName: 'Ana Dvorak',
    lastUsedAt: ago(22),
    grants: [aCredentialGrant({ groupName: 'Releases' })],
    serviceAccounts: [lent('Release robot', 'WRITE', 2)],
    openTriggers: [
      {
        id: IDS.trigger,
        name: 'Review each change request',
        serviceIdentityId: 'svc-Release robot',
        serviceIdentityName: 'Release robot',
        source: 'TRACKER',
      },
    ],
  }),
  aSystemCredential({
    id: 'cred-read',
    name: 'Read-only for everyone',
    login: 'acme-read',
    grants: [aCredentialGrant(), aCredentialGrant({ id: 'g-2', groupName: 'Support' })],
    serviceAccounts: [],
  }),
  aSystemCredential({
    id: 'cred-old',
    name: 'Old deploy key',
    enabled: false,
    grants: [],
    serviceAccounts: [],
  }),
];

const mcpTool = (
  name: string,
  title: string,
  effect: SystemTool['effect'],
  more: Partial<SystemTool> = {},
) => aSystemTool({ name, title, effect, fixed: false, description: `${title}.`, ...more });

const DOCS_TOOLS: SystemTool[] = [
  mcpTool('search_pages', 'Finds pages by their words', 'UNKNOWN', { suggestedEffect: 'READ' }),
  mcpTool('update_page', 'Changes a page', 'UNKNOWN', {
    suggestedEffect: 'WRITE',
    confirmationLostAt: ago(180),
    description: 'Changes the title or the text of a page. Needs the page’s ID and the new text.',
  }),
  mcpTool('export_space', 'Packs a space as a file', 'UNKNOWN'),
  mcpTool('copy_space', 'Copies a space', 'UNKNOWN'),
  mcpTool('get_page', 'Read one page', 'READ'),
  mcpTool('list_spaces', 'List the spaces', 'READ'),
  mcpTool('list_comments', 'Comments of a page', 'READ'),
  mcpTool('create_page', 'Make a page', 'WRITE'),
  mcpTool('add_comment', 'Comment on a page', 'WRITE'),
  mcpTool('delete_page', 'Delete a page', 'WRITE', { enabled: false }),
];

const TRACKER_TOOLS: SystemTool[] = [
  ['get_file_contents', 'Read a file', 'READ'],
  ['search_code', 'Search the code', 'READ'],
  ['list_pull_requests', 'List change requests', 'READ'],
  ['get_issue', 'Read an issue', 'READ'],
  ['create_pull_request', 'Open a change request', 'WRITE'],
  ['add_issue_comment', 'Comment', 'WRITE'],
  ['push_files', 'Push commits', 'WRITE'],
].map(([name, title, effect]) =>
  aSystemTool({ name, title, effect: effect as SystemTool['effect'] }),
);

const DELIVERIES: WebhookDelivery[] = [
  aWebhookDelivery({ event: 'error.created', subjectKey: 'SHOP-9F', receivedAt: ago(61) }),
  aWebhookDelivery({
    id: 'd-2',
    event: 'error.resolved',
    subjectKey: 'SHOP-9C',
    firings: 0,
    receivedAt: ago(140),
  }),
  aWebhookDelivery({
    id: 'd-3',
    event: null,
    subjectKey: null,
    status: 'MAPPING_FAILED',
    firings: 0,
    failure: 'The mapping found no event in the body.',
    receivedAt: ago(300),
  }),
];

/** The answers of the systems' pages (tag `Systems`), for `mockApi`. */
export function systemAnswers(company: string): [RegExp, (path: string) => unknown][] {
  const at = (rest: string) => new RegExp(`^${company}${rest}$`);
  const one = (path: string) =>
    SYSTEMS.find((s) => path.includes(`/systems/${s.id}`)) ?? SYSTEMS[0];
  return [
    [at('/systems'), () => ({ items: SYSTEMS })],
    [at('/systems/[^/]+'), one],
    [
      at('/systems/[^/]+/tools'),
      (path) => {
        const system = one(path);
        if (system.kind !== 'MCP') return { items: TRACKER_TOOLS };
        return aCatalogue(
          system.id === 'sys-docs' ? DOCS_TOOLS : DOCS_TOOLS.filter((t) => t.effect !== 'UNKNOWN'),
          system.paused ? { nextReadAt: null } : {},
        );
      },
    ],
    [
      at('/systems/[^/]+/repositories'),
      () => ({
        items: ['acme/shop', 'acme/mobile', 'acme/design-tokens'].map((name) =>
          aSystemRepository({ id: name, name, url: `https://github.com/${name}` }),
        ),
      }),
    ],
    [
      at('/systems/[^/]+/credentials'),
      (path) => aSystemCredentialList(one(path).kind === 'GITHUB' ? [...CREDENTIALS] : []),
    ],
    [
      at('/systems/[^/]+/github-app'),
      () => ({
        appId: 412003,
        name: 'Acme Tinfirm',
        slug: 'acme-tinfirm',
        permissions: [
          { name: 'Contents', access: 'WRITE' },
          { name: 'Pull requests', access: 'WRITE' },
          { name: 'Issues', access: 'WRITE' },
          { name: 'Metadata', access: 'READ' },
          { name: 'Workflows', access: 'NEVER' },
        ],
        hostsConnected: 2,
        hostsWithoutAppTokens: 0,
        setAt: ago(9000),
        setByName: 'Ana Dvorak',
        systemId: IDS.github,
      }),
    ],
    [
      at('/systems/[^/]+/github-app/installations'),
      () => ({
        items: [
          {
            id: 1,
            accountLogin: 'acme',
            accountType: 'Organization',
            repositorySelection: 'selected',
          },
        ],
      }),
    ],
    [
      at('/systems/[^/]+/webhook/deliveries'),
      (path) => ({
        items: DELIVERIES,
        lastSevenDays: { since: ago(7 * 24 * 60), deliveries: 38, failed: 1, refused: 3 },
        feed:
          one(path).kind === 'FEED'
            ? { failures: 0, items: 120, lastReadAt: ago(4), nextReadAt: ago(-11), reading: true }
            : null,
      }),
    ],
    [
      at('/systems/[^/]+/chat/channels'),
      () => ({
        items: [
          aChatChannel({ channelId: 'C1', name: 'release', kind: 'PRIVATE' }),
          aChatChannel({ channelId: 'C2', name: 'shop', hasDefault: false }),
          aChatChannel({ channelId: 'C3', name: 'support', hasDefault: false, triggers: [] }),
          aChatChannel({
            channelId: 'C4',
            name: 'general',
            hasDefault: false,
            available: false,
            triggers: [],
          }),
        ],
      }),
    ],
    [
      at('/networks'),
      () => ({
        items: [
          { key: 'internet', name: 'The internet' },
          { key: 'office', name: 'The office' },
        ],
      }),
    ],
    [
      at('/kill-switches'),
      () => ({
        ...noSwitches(),
        switches: [
          {
            kind: 'SYSTEM_PAUSED',
            targetId: 'sys-grafana',
            targetName: 'Grafana',
            byName: 'Ana Dvorak',
            since: ago(6 * 24 * 60),
            reason: 'Grafana is being upgraded.',
            pausedTriggers: [],
          },
        ],
      }),
    ],
  ];
}
