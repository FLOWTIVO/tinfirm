import type {
  AiAppPolicy,
  AssistantSettings,
  CompanySignIn,
  Licence,
  LicenceFeature,
  MemorySettings,
  NotificationSettings,
  RetentionSettings,
  ScimStatus,
} from '../../../api/generated/models';
import { EDITION_LABELS, FEATURE_EDITION } from '../../../shared/licence-labels';
import type { Tone } from '../../../shared/place/state-text';
import { capitalised, joinWords, plural } from '../../../shared/words';
import { storedDays } from '../retention/retention-view';

/**
 * The sections of the settings (ADR-0146) and how each one stands, in the few words that the list
 * says under its name. Pure, so that every state is tested as a table.
 */

export type SectionId =
  | 'general'
  | 'licence'
  | 'sign-in'
  | 'members'
  | 'access-reviews'
  | 'assistant'
  | 'memory'
  | 'notifications'
  | 'limits'
  | 'ai-apps'
  | 'mail'
  | 'secrets'
  | 'retention';

export interface Section {
  /** Its address under `settings/`. */
  readonly id: SectionId;
  readonly name: string;
  readonly icon: string;
}

export const SECTION_GROUPS: readonly { name: string; sections: readonly Section[] }[] = [
  {
    name: 'Company',
    sections: [
      { id: 'general', name: 'General', icon: 'lucideBuilding2' },
      { id: 'licence', name: 'Licence', icon: 'lucideBadgeCheck' },
      { id: 'sign-in', name: 'Sign-in', icon: 'lucideLogIn' },
    ],
  },
  {
    name: 'Agents',
    sections: [
      { id: 'members', name: 'What members may use', icon: 'lucideUserCheck' },
      { id: 'access-reviews', name: 'Access reviews', icon: 'lucideClipboardCheck' },
      { id: 'assistant', name: 'Setup assistant', icon: 'lucideSparkles' },
      { id: 'memory', name: 'Memory', icon: 'lucideNotebookPen' },
      { id: 'notifications', name: 'Notifications', icon: 'lucideBell' },
    ],
  },
  {
    name: 'Outside Tinfirm',
    sections: [
      { id: 'limits', name: 'Chats and webhooks', icon: 'lucideWebhook' },
      { id: 'ai-apps', name: 'AI apps', icon: 'lucideAppWindow' },
      { id: 'mail', name: 'Mail add-ins', icon: 'lucideMail' },
    ],
  },
  {
    name: 'Data',
    sections: [
      { id: 'secrets', name: 'Secrets', icon: 'lucideLockKeyhole' },
      { id: 'retention', name: 'Retention', icon: 'lucideArchive' },
    ],
  },
];

/** How a section stands: a state in its colour, where it needs one, then a few words. */
export interface Standing {
  readonly state?: { readonly tone: Tone; readonly text: string };
  readonly text: string;
}

const said = (text: string): Standing => ({ text });

/** "Needs Enterprise": a section whose feature the licence does not hold now. */
export function needsEdition(feature: LicenceFeature): string {
  return `Needs ${EDITION_LABELS[FEATURE_EDITION[feature]]}`;
}

/** "$5", "$2.50": a round amount loses its cents. */
export function dollars(value: number): string {
  return `$${Number.isInteger(value) ? value : value.toFixed(2)}`;
}

export function licenceStanding(licence: Licence): Standing {
  const edition = EDITION_LABELS[licence.edition];
  const { used, licensed } = licence.seats;
  const seats =
    licensed === null || licensed === undefined
      ? plural(used, 'seat')
      : `${used} of ${plural(licensed, 'seat')}`;
  const text = `${edition}, ${seats}`;
  switch (licence.state) {
    case 'EXPIRING':
      return { state: { tone: 'warn', text: 'Ends soon' }, text };
    case 'GRACE':
      return { state: { tone: 'warn', text: 'Ended' }, text };
    case 'EXPIRED':
      return { state: { tone: 'fail', text: 'Run out' }, text };
    default:
      return said(text);
  }
}

/** "Entra ID, and SCIM": who lets people in, and whether someone adds and removes them. */
export function signInStanding(signIn: CompanySignIn, scim: ScimStatus | undefined): Standing {
  const names = signIn.providers.map((provider) => provider.name);
  const provisions = !!scim?.enabled && scim.licensed;
  if (names.length === 0) return said(provisions ? 'SCIM' : 'No identity provider');
  return said(provisions ? `${joinWords(names)}, and SCIM` : joinWords(names));
}

export function membersStanding(ownServers: boolean, subscriptions: boolean): Standing {
  if (ownServers && subscriptions) return said('MCP servers, and plans for triggers');
  if (ownServers) return said('Their own MCP servers');
  return said(subscriptions ? 'Their own plans for triggers' : 'Nothing of their own');
}

/** "1 overdue, every 90 days": orange, since someone must review. */
export function reviewsStanding(intervalDays: number, overdue: number): Standing {
  const text = `every ${intervalDays} days`;
  return overdue > 0
    ? { state: { tone: 'human', text: `${overdue} overdue` }, text }
    : said(capitalised(text));
}

export function assistantStanding(settings: AssistantSettings): Standing {
  if (!settings.enabled) return said('Off');
  if (settings.dailyCapUsd === 0) return said('Offered to nobody, the cap is $0');
  return said(`Offered, ${dollars(settings.dailyCapUsd)} a day each`);
}

export function memoryStanding(settings: MemorySettings): Standing {
  if (!settings.compactionModel) return said('Only duplicates are removed');
  return settings.compactionModelAllowed
    ? said(`Tidied by ${settings.compactionModel}`)
    : { state: { tone: 'warn', text: 'Model not allowed' }, text: 'only duplicates are removed' };
}

/** The channels that carry notifications now: "Email, push and Slack". */
export function notificationsStanding(settings: NotificationSettings): Standing {
  const on = [
    settings.email.enabled ? 'email' : null,
    settings.push.enabled ? 'push' : null,
    settings.slack.enabled ? 'Slack' : null,
    settings.teams.enabled ? 'Teams' : null,
    settings.telegram.connected ? 'Telegram' : null,
  ].filter((name) => name !== null);
  return said(on.length > 0 ? capitalised(joinWords(on)) : 'Only the inbox');
}

/** "Claude sees confidential ones": which apps, by name while it is one. */
export function aiAppsStanding(policy: AiAppPolicy): Standing {
  const chosen = policy.apps.filter((app) => app.chosen);
  const levels = policy.restrictedToo ? 'confidential and restricted ones' : 'confidential ones';
  switch (policy.shown) {
    case 'NONE':
      return said('No app sees confidential ones');
    case 'CHOSEN':
      return said(
        chosen.length === 1 ? `${chosen[0].name} sees ${levels}` : `${chosen.length} see ${levels}`,
      );
    default:
      return said(
        chosen.length === 0 ? `Every app sees ${levels}` : `All but ${chosen.length} see ${levels}`,
      );
  }
}

export function secretsStanding(count: number, more: boolean): Standing {
  if (count === 0) return said('None yet');
  return said(more ? `More than ${count} secrets` : plural(count, 'secret'));
}

/** "a year", "2 years", "30 days", "for good". */
export function periodWords(days: number | null): string {
  if (days === null) return 'for good';
  if (days % 365 === 0) return days === 365 ? 'a year' : `${days / 365} years`;
  return plural(days, 'day');
}

export function retentionStanding(settings: RetentionSettings): Standing {
  return said(
    settings.mode === 'KEEP_EVERYTHING'
      ? 'Everything is kept'
      : `Conversations kept ${periodWords(storedDays(settings, 'contentDays'))}`,
  );
}
