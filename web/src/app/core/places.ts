import {
  lucideBot,
  lucideBrainCircuit,
  lucideBuilding2,
  lucideInbox,
  lucideMessagesSquare,
  lucidePlug,
  lucideSettings,
  lucideShieldCheck,
  lucideUser,
  lucideUsers,
  lucideZap,
} from '@ng-icons/lucide';
import { type CompanyAccess, managesCompany, mayWork } from './permissions';

/** A place of the app (ADR-0146): one item of the menu, with the pages that answer one subject. */
export type PlaceId =
  | 'inbox'
  | 'conversations'
  | 'agents'
  | 'triggers'
  | 'systems'
  | 'models'
  | 'people'
  | 'security'
  | 'settings'
  | 'you'
  | 'instance';

/** The groups of the menu: the work every member does, and the company's setup. */
export type PlaceGroup = 'work' | 'company';

/** A page of a place: a tab under the place's title, when the place has more than one. */
export interface PlacePage {
  /** Under `/c/:companyId`; from the root when it starts with a slash. */
  readonly path: string;
  readonly label: string;
  /** Who sees the page; the route guards say the same (`core/company-guards`). */
  readonly visible: (access: CompanyAccess) => boolean;
}

export interface Place {
  readonly id: PlaceId;
  readonly label: string;
  readonly icon: string;
  /** What the phone's "More" says of it. */
  readonly note: string;
  /** Left out: under the reader's name (`you`), or for who runs the server (`instance`). */
  readonly group?: PlaceGroup;
  readonly pages: readonly PlacePage[];
  /** Other pages that belong to it and are no tab. */
  readonly also?: readonly string[];
  /** Where a phone begins: the list of its pages, which stands in for the tabs. */
  readonly phone?: string;
}

export const PLACE_GROUPS: readonly { readonly id: PlaceGroup; readonly label: string }[] = [
  { id: 'work', label: 'Work' },
  { id: 'company', label: 'Company' },
];

const everyone = () => true;
const page = (
  path: string,
  label: string,
  visible: (access: CompanyAccess) => boolean = everyone,
): PlacePage => ({ path, label, visible });
const setup = (path: string, label: string) => page(path, label, managesCompany);

/**
 * The app's menu (ADR-0146): four places of the work every member does, five of the company's setup
 * for OWNER, ADMIN and an instance admin, the reader's own pages under their name, and the server's
 * for an instance admin. An instance admin who is not a member has no accounts of their own; nor has
 * a Viewer, who never works (ADR-0077).
 */
export const PLACES: readonly Place[] = [
  {
    id: 'inbox',
    label: 'Inbox',
    icon: 'lucideInbox',
    note: 'What needs you, and the drafts',
    group: 'work',
    pages: [page('inbox', 'Inbox')],
    also: ['drafts'],
  },
  {
    id: 'conversations',
    label: 'Conversations',
    icon: 'lucideMessagesSquare',
    note: 'What agents and people said',
    group: 'work',
    pages: [page('conversations', 'Conversations')],
    also: ['runs'],
  },
  {
    id: 'agents',
    label: 'Agents',
    icon: 'lucideBot',
    note: 'Agents, skills, templates',
    group: 'work',
    pages: [
      page('agents', 'Agents'),
      page('skills', 'Skills'),
      page('agents/templates', 'Templates', mayWork),
    ],
  },
  {
    id: 'triggers',
    label: 'Triggers',
    icon: 'lucideZap',
    note: 'What starts agents by itself',
    group: 'work',
    pages: [page('triggers', 'Triggers')],
  },
  {
    id: 'systems',
    label: 'Systems',
    icon: 'lucidePlug',
    note: 'Systems, service accounts, runner hosts',
    group: 'company',
    pages: [
      setup('systems', 'Systems'),
      setup('service-identities', 'Service accounts'),
      setup('runner-hosts', 'Runner hosts'),
    ],
  },
  {
    id: 'models',
    label: 'Models and spend',
    icon: 'lucideBrainCircuit',
    note: 'Spend, budgets, models',
    group: 'company',
    pages: [setup('spend', 'Spend'), setup('budgets', 'Budgets'), setup('models', 'Models')],
  },
  {
    id: 'people',
    label: 'People',
    icon: 'lucideUsers',
    note: 'Members, groups, who left',
    group: 'company',
    pages: [setup('members', 'Members'), setup('groups', 'Groups'), setup('left', 'Left')],
  },
  {
    id: 'security',
    label: 'Security',
    icon: 'lucideShieldCheck',
    note: 'Findings, audit log, kill switches',
    group: 'company',
    pages: [
      setup('findings', 'Findings'),
      setup('audit', 'Audit log'),
      setup('kill-switches', 'Kill switches'),
    ],
  },
  {
    id: 'settings',
    label: 'Settings',
    icon: 'lucideSettings',
    note: 'The company, its agents and its data',
    group: 'company',
    pages: [setup('settings', 'Settings'), setup('retention', 'Retention')],
  },
  {
    id: 'you',
    label: 'You',
    icon: 'lucideUser',
    note: 'Accounts, notifications, profile',
    pages: [
      page('accounts', 'Accounts', mayWork),
      page('notifications', 'Notifications'),
      page('/me', 'Profile'),
    ],
  },
  {
    id: 'instance',
    label: 'Instance',
    icon: 'lucideBuilding2',
    note: 'Users, companies, errors, licence',
    pages: [
      page('/admin/users', 'Users'),
      page('/admin/companies', 'Companies'),
      page('/admin/audit', 'Audit log'),
      page('/admin/errors', 'Errors'),
      page('/admin/licence', 'Licence'),
    ],
    also: ['/admin'],
    phone: '/admin',
  },
];

export function placeById(id: PlaceId): Place {
  return PLACES.find((place) => place.id === id)!;
}

/**
 * The pages of a place that the caller sees, in order. A page of a company needs one: without it
 * (an instance admin who is in none) only those from the root are left.
 */
export function pagesOf(place: Place, access: CompanyAccess, inCompany = true): PlacePage[] {
  return place.pages.filter((p) => p.visible(access) && (inCompany || p.path.startsWith('/')));
}

/** The menu's places the caller sees, by group, each with its first page; an empty group is left out. */
export function menuOf(access: CompanyAccess) {
  return PLACE_GROUPS.map((group) => ({
    ...group,
    places: PLACES.filter((place) => place.group === group.id).flatMap((place) => {
      const first = pagesOf(place, access)[0];
      return first ? [{ place, path: first.path }] : [];
    }),
  })).filter((group) => group.places.length > 0);
}

/** The router link of a page of a place. */
export function placeLink(path: string, companyId: string | undefined): string[] {
  return path.startsWith('/') ? [path] : ['/c', companyId ?? '', ...path.split('/')];
}

/** Where a URL is: its place, and the page of the place it is or is under (`agents/a1` → Agents). */
export function placeOf(url: string): { place: Place; page?: PlacePage } | undefined {
  const path = url.split(/[?#]/)[0];
  const inCompany = /^\/c\/[^/]+\/(.+)$/.exec(path)?.[1] ?? path;
  const under = (base: string) => inCompany === base || inCompany.startsWith(`${base}/`);
  const pages = PLACES.flatMap((place) => place.pages.map((p) => ({ place, page: p })));
  // The longest wins: `agents/templates` is a page of its own, not an agent.
  const found = pages
    .filter((at) => under(at.page.path))
    .sort((a, b) => b.page.path.length - a.page.path.length)[0];
  if (found) return found;
  const place = PLACES.find((p) => p.also?.some(under));
  return place && { place };
}

/** Every icon the menu draws, for `provideIcons`. */
export const PLACE_ICONS = {
  lucideBot,
  lucideBrainCircuit,
  lucideBuilding2,
  lucideInbox,
  lucideMessagesSquare,
  lucidePlug,
  lucideSettings,
  lucideShieldCheck,
  lucideUser,
  lucideUsers,
  lucideZap,
};
