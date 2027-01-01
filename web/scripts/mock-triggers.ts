import type { Trigger, TriggerFiring, TriggerSummary } from '../src/app/api/generated/models';
import {
  aChannelTrigger,
  anAgentSettings,
  anOpenToAnyone,
  aScheduleTrigger,
  aTrigger,
  aTriggerFiring,
  aTriggerPreview,
  aTriggerSummary,
  aWebhookTrigger,
  aWidening,
  IDS,
  someTriggerChoices,
} from '../src/app/testing/fixtures';

/** The time the given minutes before now, as the API writes it. */
function ago(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

const MINE = { authorPrincipalId: IDS.alice, authorName: 'Alice Novak' } as const;

/** A trigger in each state that its page shows, by its id. */
const TRIGGERS: readonly Trigger[] = [
  aTrigger({ ...MINE, updatedAt: ago(300) }),
  aScheduleTrigger({ ...MINE, wideningPending: true, currentVersion: 5 }),
  aWebhookTrigger({
    shadow: true,
    proposals: { total: 17, marked: 15, matched: 12 },
    rights: { ...aTrigger().rights, leavesShadow: true },
  }),
  aChannelTrigger({
    ...MINE,
    status: 'PAUSED',
    pausedReason: 'ACCOUNT_BROKEN',
    pausedAt: ago(90),
    accounts: [
      {
        ...aTrigger().accounts[0],
        systemId: 'sys-slack',
        systemName: 'Slack',
        holderPrincipalId: IDS.alice,
        holderName: 'Alice Novak',
        holderKind: 'MEMBER',
        credentialName: null,
        status: 'RECONNECT_YOURS',
      },
    ],
  }),
  aTrigger({
    ...MINE,
    id: 't-handed',
    name: 'Write the release notes',
    status: 'PAUSED',
    pausedReason: 'TO_ACCEPT',
    pausedAt: ago(400),
  }),
];

const FIRINGS: readonly TriggerFiring[] = [
  aTriggerFiring({ id: 'f1', event: 'CREATED', createdAt: ago(5), changedAt: ago(6) }),
  aTriggerFiring({
    id: 'f2',
    subjectKey: 'SHOP-198',
    event: 'STATUS_ENTERED',
    value: 'Ready',
    outcome: 'CONTINUED',
    createdAt: ago(80),
  }),
  aTriggerFiring({
    id: 'f3',
    subjectKey: 'SHOP-237',
    outcome: 'SKIPPED_OPEN',
    reason: null,
    conversationId: null,
    runId: null,
    createdAt: ago(95),
  }),
  aTriggerFiring({ id: 'f4', subjectKey: 'SHOP-230', manualBy: 'Ana Costa', createdAt: ago(1500) }),
];

function summary(t: Trigger): TriggerSummary {
  return aTriggerSummary({
    id: t.id,
    name: t.name,
    sentence: t.sentence,
    source: t.source,
    systemId: t.systemId,
    systemName: t.systemName,
    status: t.status,
    pausedReason: t.pausedReason,
    shadow: t.shadow,
    authorPrincipalId: t.authorPrincipalId,
    authorName: t.authorName,
    lastFiring: aTriggerFiring({ createdAt: ago(5) }),
  });
}

/** The answers of the triggers' pages (tag `Triggers`), for `mockApi`. */
export function triggerAnswers(company: string): [RegExp, (path: string) => unknown][] {
  const at = (rest: string) => new RegExp(`^${company}${rest}$`);
  const one = (path: string) =>
    TRIGGERS.find((t) => path.includes(`/triggers/${t.id}`)) ?? TRIGGERS[0];
  return [
    [at('/triggers'), () => ({ items: TRIGGERS.map(summary) })],
    [at('/triggers/choices'), () => someTriggerChoices()],
    [at('/triggers/preview'), () => aTriggerPreview({ openToAnyone: anOpenToAnyone() })],
    [at('/triggers/[^/]+'), one],
    [at('/triggers/[^/]+/settings'), () => anAgentSettings({ widening: aWidening() })],
    [at('/triggers/[^/]+/firings'), () => ({ items: FIRINGS })],
    [
      at('/triggers/[^/]+/subjects'),
      () => ({
        items: [
          { key: 'SHOP-241', title: 'Saved addresses at checkout', status: 'Ready' },
          { key: 'SHOP-239', title: 'Gift cards on the phone', status: 'To do' },
        ],
      }),
    ],
    [
      at('/systems/[^/]+/chat/channels'),
      () => ({
        items: [
          channel('C1', 'release', true),
          channel('C2', 'shop', false),
          { ...channel('C3', 'support', false), hasDefault: true },
        ],
      }),
    ],
  ];
}

function channel(channelId: string, name: string, secret: boolean) {
  return {
    channelId,
    name,
    kind: secret ? 'PRIVATE' : 'PUBLIC',
    archived: false,
    available: true,
    hasDefault: false,
    triggers: [],
  };
}
