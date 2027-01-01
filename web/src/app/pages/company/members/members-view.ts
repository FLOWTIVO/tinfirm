import type { Member, MemberAccount, ModelAccessView, Role } from '../../../api/generated/models';
import { ROLE_LABELS } from '../../../core/permissions';
import { formatDay } from '../../../shared/labels';
import type { Point } from '../../../shared/place/points';
import type { Tone } from '../../../shared/place/state-text';
import { plural } from '../../../shared/words';
import { budgetMeter } from '../model-access/model-access-view';
import { isChatKind } from '../systems/system-kinds';

/**
 * The words of Members (plan §5): the last owner, the list's filters, a member's accounts as others
 * may see them (I4: which system, and its status, never more), what a change of role grants or takes
 * away, and a member's budget. Pure functions, tested as tables.
 */

/**
 * The user id of the company's only owner, when every member is loaded and exactly one is an
 * owner: their role cannot change and they cannot be removed until someone else is an owner (the
 * server's `409 LAST_OWNER`, said before it is asked). Null otherwise.
 */
export function onlyOwnerId(members: readonly Member[], complete: boolean): string | null {
  if (!complete) return null;
  const owners = members.filter((member) => member.role === 'OWNER');
  return owners.length === 1 ? owners[0].userId : null;
}

// --- The list's search and filters -----------------------------------------------------------

export type MemberFilter = 'all' | Role | 'suspended';

export const MEMBER_FILTERS: readonly { value: MemberFilter; label: string }[] = [
  { value: 'all', label: 'Every role' },
  { value: 'OWNER', label: 'Owners' },
  { value: 'ADMIN', label: 'Admins' },
  { value: 'MEMBER', label: 'Members' },
  { value: 'VIEWER', label: 'Viewers' },
  { value: 'suspended', label: 'Suspended' },
];

/** Whether a member is shown under a filter and a search by name or email, ignoring case. */
export function matchesMember(member: Member, filter: MemberFilter, query: string): boolean {
  const inFilter =
    filter === 'all' || (filter === 'suspended' ? member.suspended : member.role === filter);
  if (!inFilter) return false;
  const q = query.trim().toLowerCase();
  return (
    !q || member.displayName.toLowerCase().includes(q) || member.email.toLowerCase().includes(q)
  );
}

/** How many members each filter shows, before the search. */
export function filterCounts(members: readonly Member[]): Record<MemberFilter, number> {
  return Object.fromEntries(
    MEMBER_FILTERS.map((f) => [
      f.value,
      members.filter((m) => matchesMember(m, f.value, '')).length,
    ]),
  ) as Record<MemberFilter, number>;
}

/** What the list says when the search and the filter leave nobody. */
export function emptyTitle(filter: MemberFilter, query: string): string {
  return filter === 'suspended' && !query.trim() ? 'Nobody is suspended' : 'No member matches';
}

// --- Accounts -----------------------------------------------------------------------------------

/** A state in a few words, in its colour. */
export interface Words {
  readonly tone: Tone;
  readonly text: string;
}

/** Whether the account is on a chat system: a link an admin may remove (package 5a). */
export function isChatAccount(account: MemberAccount): boolean {
  return !!account.systemKind && isChatKind(account.systemKind);
}

/** A member's account as an admin reads it; a chat system's in order is linked. */
export function accountStatus(account: MemberAccount): Words {
  if (account.status === 'ERROR') return { tone: 'fail', text: 'Not working' };
  if (account.status === 'RECONNECT') return { tone: 'warn', text: 'Must sign in again' };
  return { tone: 'muted', text: isChatAccount(account) ? 'Linked' : 'Connected' };
}

/** A member's accounts in a few words: what the member must see to, else how many; status only (I4). */
export function accountsWords(accounts: readonly MemberAccount[]): Words {
  const named = (status: MemberAccount['status'], one: string, many: string) => {
    const found = accounts.filter((a) => a.status === status);
    if (!found.length) return null;
    return found.length === 1
      ? one.replace('{}', found[0].systemName)
      : many.replace('{}', String(found.length));
  };
  const broken = named('ERROR', '{} isn’t working', '{} accounts don’t work');
  if (broken) return { tone: 'fail', text: broken };
  const again = named('RECONNECT', 'Must sign in to {} again', 'Must sign in to {} systems again');
  if (again) return { tone: 'warn', text: again };
  return {
    tone: 'muted',
    text: accounts.length ? plural(accounts.length, 'account') : 'No account yet',
  };
}

/** Who decides the member's role, when it is not the company's admins (ADR-0088). */
export function managedBy(member: Member): string | null {
  return member.roleManagedBy ? `Managed by ${member.roleManagedBy.name}` : null;
}

/**
 * What matters of a member beside their role: suspended, an account that needs them, who manages
 * them, else how many accounts they hold. `accounts` is null until they are read, `failed` when they
 * could not be.
 */
export function memberWords(
  member: Member,
  accounts: readonly MemberAccount[] | null,
  failed = false,
): Words {
  if (member.suspended) return { tone: 'muted', text: 'Suspended' };
  const words = accounts && accountsWords(accounts);
  if (words && words.tone !== 'muted') return words;
  const managed = managedBy(member);
  if (managed) return { tone: 'muted', text: managed };
  return words ?? { tone: 'muted', text: failed ? 'Couldn’t read the accounts' : '' };
}

// --- Roles --------------------------------------------------------------------------------------

const WITH_ARTICLE: Record<Role, string> = {
  OWNER: 'an owner',
  ADMIN: 'an admin',
  MEMBER: 'a member',
  VIEWER: 'a viewer',
};

/** What a role may do beyond the one below it: what one gets with it, and what one loses. */
const RIGHTS: readonly {
  readonly roles: readonly Role[];
  readonly gets: readonly string[];
  readonly loses: string;
}[] = [
  {
    roles: ['OWNER'],
    gets: [
      'Decides retention and who else is an owner',
      'Reads everyone’s conversations in full. Each read is recorded and shown to them',
    ],
    loses: 'Retention, who else is an owner, and everyone’s conversations',
  },
  {
    roles: ['OWNER', 'ADMIN'],
    gets: [
      'Gets to systems and their credentials, groups, everyone’s budget and the models',
      'Adds, suspends and removes members, except owners',
      'Sees every agent and reads the audit log',
    ],
    loses: 'The company’s setup, its members and the audit log',
  },
  {
    roles: ['OWNER', 'ADMIN', 'MEMBER'],
    gets: [
      'Talks to agents, writes agents and triggers, decides what is asked of them, and connects their own accounts',
      'Takes one of the licence’s seats',
    ],
    loses: 'Starting and answering conversations, their agents and their triggers, and the seat',
  },
];

/** What a change of role gives and takes away, before it is saved. */
export function roleChangePoints(from: Role, to: Role, self: boolean): Point[] {
  const gained = RIGHTS.filter((r) => r.roles.includes(to) && !r.roles.includes(from));
  const lost = RIGHTS.filter((r) => r.roles.includes(from) && !r.roles.includes(to));
  const points: Point[] = gained
    .flatMap((r) => r.gets)
    .map((text) => ({ icon: 'lucidePlus', text, said: 'Gets' }));
  if (!gained.length) {
    points.push({
      icon: 'lucideCheck',
      text:
        to === 'VIEWER'
          ? 'Keeps reading what is shared with their groups'
          : to === 'MEMBER'
            ? 'Keeps their conversations, agents, triggers and accounts'
            : 'Keeps the company’s setup and its members',
      said: 'Stays',
    });
  }
  points.push(...lost.map((r) => ({ icon: 'lucideMinus', text: `Loses: ${lowerFirst(r.loses)}` })));
  if (!lost.length) points.push({ icon: 'lucideMinus', text: 'Loses nothing' });
  if (self && lost.some((r) => r.roles.includes('ADMIN'))) {
    points.push({ icon: 'lucideMinus', text: 'These pages close for you at once' });
  }
  return points;
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** "Make Dan an admin": the button that changes a role. */
export function roleChangeLabel(to: Role, name: string, self: boolean): string {
  return `Make ${self ? 'me' : firstName(name)} ${WITH_ARTICLE[to]}`;
}

/** Whether a change of role takes rights away: its button is red. */
export function lowersRole(from: Role, to: Role): boolean {
  return RIGHTS.some((r) => r.roles.includes(from) && !r.roles.includes(to));
}

/** "Dan" of "Dan Novak": on a button whose panel names them in full. */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

/** "Member", and whether a member is suspended: a person in a list to pick from. */
export function pickNote(member: Member): string {
  return member.suspended ? `${ROLE_LABELS[member.role]}, suspended` : ROLE_LABELS[member.role];
}

// --- Budget and dates ---------------------------------------------------------------------------

/** "$44.10 of $50 spent, resets 31 Dec": a member's budget, amber near its end, red once spent. */
export function budgetWords(access: ModelAccessView): Words {
  const meter = budgetMeter(access);
  const resets = formatDay(access.budgetResetsAt);
  return {
    tone: meter.tone,
    text: `${meter.spent} of ${meter.limit} spent${resets ? `, resets ${resets}` : ''}`,
  };
}

/** Three letters each, as the design writes them ("Sep", where en-GB now says "Sept"). */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "21 Sep 2026": the day a member was added. */
export function addedOn(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}
