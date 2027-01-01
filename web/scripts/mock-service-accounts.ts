import type {
  BorrowedCredential,
  ServiceIdentity,
  ServiceIdentitySystem,
} from '../src/app/api/generated/models';
import {
  aBorrowedCredential,
  aModelAccess,
  aServiceIdentity,
  aSystemRef,
  IDS,
  noSwitches,
} from '../src/app/testing/fixtures';

/** The time the given days before now, as the API writes it. */
function daysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString();
}

const acts = (
  systemId: string,
  systemName: string,
  more: Partial<ServiceIdentitySystem> = {},
): ServiceIdentitySystem => ({
  systemId,
  systemName,
  bot: false,
  status: 'OK',
  enabled: true,
  ...more,
});

const group = (name: string) => ({ id: `grp-${name}`, name });

/** A service account in each state its list and page show. */
const ACCOUNTS: readonly ServiceIdentity[] = [
  aServiceIdentity({
    id: 'svc-triage',
    name: 'Triage robot',
    description: 'Answers new issues in the trackers',
    userGroups: [group('Support')],
    actsIn: [acts(IDS.github, 'GitHub', { status: 'RECONNECT' }), acts('sys-jira', 'Jira')],
  }),
  aServiceIdentity({
    id: 'svc-release',
    name: 'Release robot',
    description: 'Ships releases and keeps their change requests moving',
    userGroups: [group('Releases'), group('Developers')],
    actsIn: [acts(IDS.github, 'GitHub'), acts('sys-slack', 'Slack', { bot: true })],
  }),
  aServiceIdentity({
    id: 'svc-reports',
    name: 'Reports robot',
    description: null,
    userGroups: [],
    actsIn: [],
  }),
  aServiceIdentity({
    id: 'svc-old',
    name: 'Old crawler',
    description: 'Read the docs every night',
    status: 'SUSPENDED',
    suspendedAt: daysAgo(6),
    suspensionReason: 'It wrote to the wrong project.',
    userGroups: [group('Support')],
    actsIn: [acts('sys-docs', 'Docs')],
  }),
];

const borrowed = (
  systemId: string,
  name: string,
  kind: BorrowedCredential['system']['kind'],
  more: Partial<BorrowedCredential['credential']> = {},
  rest: Partial<BorrowedCredential> = {},
): BorrowedCredential =>
  aBorrowedCredential({
    system: aSystemRef({ id: systemId, name, kind }),
    credential: {
      id: `cred-${systemId}`,
      name: 'Release robot',
      kind: 'TOKEN',
      status: 'OK',
      enabled: true,
      login: 'acme-release',
      ...more,
    },
    createdAt: daysAgo(43),
    ...rest,
  });

const BORROWED: Readonly<Record<string, readonly BorrowedCredential[]>> = {
  'svc-triage': [
    borrowed(IDS.github, 'GitHub', 'GITHUB', {
      name: 'Triage robot',
      login: 'acme-triage',
      status: 'RECONNECT',
    }),
    borrowed('sys-jira', 'Jira', 'JIRA_CLOUD', { name: 'Triage robot', login: 'triage@acme.test' }),
  ],
  'svc-release': [
    borrowed(
      IDS.github,
      'GitHub',
      'GITHUB',
      {},
      {
        openTriggers: [
          { id: IDS.trigger, name: 'Review each change request', source: 'TRACKER' },
        ] as BorrowedCredential['openTriggers'],
      },
    ),
    borrowed('sys-slack', 'Slack', 'SLACK', { login: 'tinfirm-bot' }, { bot: true }),
  ],
  'svc-old': [borrowed('sys-docs', 'Docs', 'MCP', { login: 'crawler' }, { access: 'READ' })],
};

/** What the server says of the company's service accounts, for looking at their pages. */
export function serviceAccountAnswers(
  company: string,
): readonly (readonly [RegExp, (path: string) => unknown])[] {
  const at = (path: string) => new RegExp(`^${company}${path}$`);
  const idIn = (path: string) => /(?:service-identities|principals)\/([^/]+)/.exec(path)![1];
  const one = (path: string) => ACCOUNTS.find((account) => account.id === idIn(path));
  return [
    [at('/service-identities'), () => ({ items: ACCOUNTS })],
    [at('/service-identities/svc-[a-z]+'), (path) => one(path)],
    [
      at('/service-identities/svc-[a-z]+/credentials'),
      (path) => ({ items: BORROWED[idIn(path)] ?? [] }),
    ],
    [
      at('/principals/svc-[a-z]+/model-access'),
      (path) => aModelAccess({ principalId: idIn(path) }),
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
            since: daysAgo(6),
            reason: 'Grafana is being upgraded.',
            pausedTriggers: [],
          },
          {
            kind: 'SERVICE_IDENTITY_SUSPENDED',
            targetId: 'svc-old',
            targetName: 'Old crawler',
            byName: 'Ana Dvorak',
            since: daysAgo(6),
            reason: 'It wrote to the wrong project.',
            pausedTriggers: [],
          },
        ],
      }),
    ],
  ];
}
