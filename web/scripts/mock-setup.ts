import type {
  Group,
  GroupSummary,
  GroupUsage,
  Member,
  MemberAccount,
  ModelAccessView,
  ModelHostingList,
  SpendDimension,
  SpendKey,
  SpendReport,
} from '../src/app/api/generated/models';
import {
  aDeparture,
  aGroup,
  aGroupUsage,
  aMember,
  aMemberAccount,
  aModelAccess,
  aModelSettings,
  anAmounts,
  AT,
  IDS,
} from '../src/app/testing/fixtures';

/** What the mocked API answers on the company's setup pages: models and spend, and people. */
/** What answers a path: a pattern, or the path itself, where `*` stands for one part of it. */
export type Answer = readonly [RegExp | string, (url: URL) => unknown];

/** Whether an answer's path is the one asked for. */
export function answersPath(asked: RegExp | string, pathname: string): boolean {
  if (typeof asked !== 'string') return asked.test(pathname);
  const parts = pathname.split('/');
  const wanted = asked.split('/');
  return (
    wanted.length === parts.length && wanted.every((part, i) => part === '*' || part === parts[i])
  );
}

/** The day of the week a figure rises and falls with, so that a chart has a shape. */
const WEEK = [38.4, 31.1, 29.6, 22.8, 17.5, 3.2, 1.1];

function days(from: string, to: string): string[] {
  const all: string[] = [];
  const last = Math.min(Date.parse(to), Date.now());
  for (let at = Date.parse(from); at < last; at += 86_400_000) {
    all.push(new Date(at).toISOString().slice(0, 10));
  }
  return all;
}

const SPENDERS: Record<Exclude<SpendDimension, 'period'>, [string, string | null, number][]> = {
  payer: [
    [IDS.alice, 'Alice Novak', 142.6],
    [IDS.svcReader, 'svc-reader', 88.1],
    [IDS.bob, 'Bob Svoboda', 61.35],
    [IDS.dave, 'Dave Malý', 12.02],
  ],
  actor: [
    [IDS.alice, 'Alice Novak', 142.6],
    [IDS.bob, 'Bob Svoboda', 61.35],
  ],
  agent: [
    [IDS.agent, 'Business analyst', 171.2],
    ['a-reviewer', 'Code reviewer', 108.4],
    ['a-release', 'Release writer', 24.47],
  ],
  trigger: [
    ['tr-epic', 'Brief for every new epic', 96.2],
    ['tr-review', 'Review pull requests', 74.9],
    ['', null, 132.97],
  ],
  conversation: [[IDS.conversation, 'Guest checkout brief', 9.4]],
  model: [
    ['claude-sonnet-4-5', 'claude-sonnet-4-5', 251.3],
    ['gpt-5.4', 'gpt-5.4', 41.2],
    ['claude-haiku-4-5', 'claude-haiku-4-5', 11.57],
  ],
};

function spendOf(url: URL): SpendReport {
  const query = url.searchParams;
  const groupBy = (query.getAll('groupBy').join(',') || 'payer').split(',') as SpendDimension[];
  const from = query.get('from') ?? '2026-10-01';
  const to = query.get('to') ?? '2026-11-01';
  const keysOf = (by: SpendDimension): { key: SpendKey; cost: number }[] =>
    by === 'period'
      ? days(from, to).map((day) => ({
          key: { dimension: by, id: day, label: day, folded: false },
          cost: WEEK[new Date(day).getUTCDay()],
        }))
      : SPENDERS[by].map(([id, label, cost]) => ({
          key: { dimension: by, id: id || null, label, folded: false },
          cost,
        }));
  const amounts = (cost: number) =>
    anAmounts({ costUsd: cost, runs: Math.ceil(cost * 2), inputTokens: Math.round(cost * 90_000) });
  const [first, then] = groupBy;
  return {
    from,
    to,
    zone: 'Europe/Prague',
    groupBy,
    bucket: (query.get('bucket') as SpendReport['bucket']) ?? 'DAY',
    rows: keysOf(first).flatMap(({ key, cost }) =>
      then
        ? keysOf(then)
            .slice(0, 2)
            .map((part, index) => ({
              keys: [key, part.key],
              amounts: amounts(cost * (index ? 0.3 : 0.7)),
            }))
        : [{ keys: [key], amounts: amounts(cost) }],
    ),
    totals: anAmounts({
      costUsd: 304.07,
      runs: 618,
      inputTokens: 41_200_000,
      outputTokens: 1_900_000,
      relayCostUsd: 3.1,
      subscriptionTokens: 8_400_000,
    }),
  };
}

const MEMBERS: Member[] = [
  aMember({
    userId: IDS.ownerUser,
    principalId: IDS.owner,
    displayName: 'Olga Owner',
    email: 'olga@acme.test',
    role: 'OWNER',
  }),
  aMember({
    userId: IDS.bobUser,
    principalId: IDS.bob,
    displayName: 'Bob Svoboda',
    email: 'bob@acme.test',
    role: 'ADMIN',
  }),
  aMember({ principalId: IDS.alice }),
  aMember({
    userId: IDS.carolUser,
    principalId: IDS.carol,
    displayName: 'Carol Dvořák',
    email: 'carol@acme.test',
    role: 'VIEWER',
  }),
  aMember({
    userId: IDS.daveUser,
    principalId: IDS.dave,
    displayName: 'Dave Malý',
    email: 'dave@acme.test',
    suspended: true,
  }),
];

const LEFT_AT = '2026-10-09T10:00:00Z';

function accountsOf(userId: string): MemberAccount[] {
  const jira = { systemId: IDS.jira, systemName: 'Jira', systemKind: 'JIRA_DC' } as const;
  const slack = { systemId: 's-slack', systemName: 'Slack', systemKind: 'SLACK' } as const;
  if (userId === IDS.carolUser) return [];
  return [
    aMemberAccount({ ...jira, status: userId === IDS.aliceUser ? 'RECONNECT' : 'OK' }),
    aMemberAccount(),
    aMemberAccount(slack),
  ];
}

const personOf = ({ userId, displayName, email }: Member) => ({ userId, displayName, email });

const GROUPS: readonly { group: Group; usage: GroupUsage }[] = [
  {
    group: aGroup({
      id: 'g-shop',
      name: 'Shop team',
      description: 'Everyone who works on acme/shop',
      members: [MEMBERS[2], MEMBERS[1], MEMBERS[4], MEMBERS[0]].map(personOf),
    }),
    usage: aGroupUsage({
      agents: [
        { id: 'a-reviewer', name: 'Code reviewer' },
        { id: 'a-release', name: 'Release writer' },
        { id: IDS.agent, name: 'Business analyst' },
      ],
    }),
  },
  {
    group: aGroup({ description: 'Write the briefs', members: [MEMBERS[2]].map(personOf) }),
    usage: aGroupUsage({
      agents: [{ id: IDS.agent, name: 'Business analyst' }],
      grants: [],
      serviceIdentities: [],
    }),
  },
  {
    group: aGroup({ id: 'g-design', name: 'Design', description: null, members: [] }),
    usage: aGroupUsage({ agents: [], grants: [], serviceIdentities: [] }),
  },
];

const summaryOf = (group: Group): GroupSummary => ({
  id: group.id,
  name: group.name,
  description: group.description,
  memberCount: group.members.length,
});

/** Each principal's budget: one near the limit, one of its own, one spent, the rest on the default. */
function accessOf(principalId: string): ModelAccessView {
  const own: Record<string, Partial<ModelAccessView>> = {
    [IDS.alice]: { spentUsd: 44.1 },
    [IDS.bob]: { spentUsd: 61.35, budgetUsd: 200, budgetOverridden: true },
    [IDS.dave]: { spentUsd: 50 },
    [IDS.svcReader]: {
      spentUsd: 88.1,
      budgetUsd: 300,
      budgetOverridden: true,
      models: ['claude-haiku-4-5'],
      modelsOverridden: true,
    },
  };
  return aModelAccess({ principalId, ...(own[principalId] ?? { spentUsd: 3.2 }) });
}

const HOSTING: ModelHostingList = {
  suggestions: 'READ',
  items: [
    {
      model: 'claude-sonnet-4-5',
      served: true,
      effective: 'PRIVATE_CLOUD',
      hosting: 'PRIVATE_CLOUD',
      suggested: 'PRIVATE_CLOUD',
      suggestedFrom: ['bedrock, bedrock-runtime.eu-central-1.amazonaws.com'],
      updatedAt: AT.start,
      updatedByName: 'Bob Svoboda',
    },
    {
      model: 'claude-haiku-4-5',
      served: true,
      effective: 'PRIVATE_CLOUD',
      matchedBy: 'claude-*',
    },
    { model: 'bge-m3', served: true, effective: 'CLOUD', hosting: 'CLOUD', updatedAt: AT.start },
    { model: 'gpt-5.4', served: true, effective: 'CLOUD', suggested: 'CLOUD' },
    {
      model: 'qwen3-coder',
      served: true,
      effective: 'CLOUD',
      suggested: 'SELF_HOSTED',
      suggestedFrom: ['openai-compatible, llm.acme.test'],
    },
    {
      model: 'claude-*',
      served: false,
      effective: 'PRIVATE_CLOUD',
      hosting: 'PRIVATE_CLOUD',
      updatedAt: AT.start,
      updatedByName: 'Bob Svoboda',
    },
  ],
};

export function setupAnswers(company: string): Answer[] {
  const at = (path: string) => `${company}/${path}`;
  const last = (url: URL, back = 1) => url.pathname.split('/').at(-back) ?? '';
  return [
    // Models and spend.
    [at('triggers'), () => ({ items: [] })],
    [at('spend'), spendOf],
    [
      at('model-settings'),
      () =>
        aModelSettings({
          budgetAlertThresholds: [80, 100],
          monthlyAlertUsd: 500,
        }),
    ],
    [
      at('model-settings/models'),
      () => ({
        models: ['bge-m3', 'claude-haiku-4-5', 'claude-sonnet-4-5', 'gpt-5.4', 'qwen3-coder'],
        withoutPrice: ['bge-m3', 'qwen3-coder'],
        withoutPriceAllowed: ['bge-m3'],
        decisionModels: [],
        hosting: HOSTING.items
          .filter((item) => item.hosting)
          .map(({ model, effective }) => ({ model, hosting: effective })),
      }),
    ],
    [
      at('model-settings/models-without-price'),
      () => ({ items: [{ model: 'bge-m3', allowedAt: AT.start, allowedByName: 'Bob Svoboda' }] }),
    ],
    [at('model-settings/hosting'), () => HOSTING],
    [at('principals/*/model-access'), (url) => accessOf(last(url, 2))],
    // People.
    [at('members'), () => ({ items: MEMBERS })],
    [at('members/*/accounts'), (url) => ({ items: accountsOf(last(url, 2)) })],
    [
      at('members/*/departure'),
      (url) => ({
        userId: last(url, 2),
        principalId: 'p-tom',
        triggersPausing: 2,
        agentsPassing: 1,
        accountsRemoved: 3,
        groupsLeft: 2,
        conversationsEnding: 38,
        runnerHostsRemoved: 0,
      }),
    ],
    [at('groups'), () => ({ items: GROUPS.map(({ group }) => summaryOf(group)) })],
    [at('groups/*'), (url) => GROUPS.find(({ group }) => group.id === last(url))?.group],
    [at('groups/*/usage'), (url) => GROUPS.find(({ group }) => group.id === last(url, 2))?.usage],
    [
      at('departures'),
      () => ({
        items: [{ principalId: 'p-tom', userId: 'u-tom', name: 'Tom Berg', leftAt: LEFT_AT }],
      }),
    ],
    [
      at('principals/p-tom/departure'),
      () =>
        aDeparture({
          principalId: 'p-tom',
          userId: 'u-tom',
          name: 'Tom Berg',
          leftAt: LEFT_AT,
          triggers: [
            { id: 'tr-night', name: 'Nightly vulnerability check', waitingConversations: 1 },
            { id: 'tr-epic', name: 'Brief for every new epic' },
          ],
          agents: [{ id: 'a-watch', name: 'Vulnerability watch' }],
          endedConversations: 14,
        }),
    ],
  ];
}
