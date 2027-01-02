import type {
  AuditEvent,
  AuthSource,
  Company,
  ErrorReport,
  Licence,
  User,
} from '../../api/generated/models';
import { actorView, dayPhrase, shortClockTime, targetView } from '../../shared/audit-event-view';
import { auditSentence } from '../../shared/audit-words';
import { EDITION_LABELS, licenceDay } from '../../shared/licence-labels';
import { joinWords, lowered, plural } from '../../shared/words';

/** The words of the instance's pages and of the list that leads to them. Pure functions. */

/** How someone signs in, as a column says it. */
export const SIGN_IN_LABELS: Record<AuthSource, string> = {
  LOCAL: 'Password',
  OIDC: 'Single sign-on',
  SAML: 'SAML',
  SCIM: 'SCIM',
};

/** …and as a fact: who came by SCIM has not signed in yet (ADR-0087). */
export const SIGN_IN_WORDS: Record<AuthSource, string> = {
  LOCAL: 'With a password',
  OIDC: 'With single sign-on',
  SAML: 'With SAML',
  SCIM: 'Added by SCIM, signs in with its provider',
};

/** "Signed in today", "Signed in on 14 Dec", "Never signed in". */
export function lastSignIn(at: string | null | undefined, now = new Date()): string {
  return at ? `Signed in ${dayPhrase(new Date(at), now)}` : 'Never signed in';
}

/** "at 08:58" of today, else "yesterday" or "on 2 Dec". */
function when(at: string, now: Date): string {
  const day = dayPhrase(new Date(at), now);
  return day === 'today' ? `at ${shortClockTime(at)}` : day;
}

/** "8 people, 2 instance admins"; "100+ people" while more are to load. */
export function usersLine(users: readonly User[], more = false): string {
  const admins = users.filter((user) => user.instanceAdmin).length;
  const people = more ? `${users.length}+ people` : plural(users.length, 'person', 'people');
  return more || admins === 0 ? people : `${people}, ${plural(admins, 'instance admin')}`;
}

export function matchesUser(user: User, query: string): boolean {
  const words = query.trim().toLowerCase();
  return !words || `${user.displayName} ${user.email}`.toLowerCase().includes(words);
}

/** "Acme and Beta Labs"; with more than three, how many. */
export function companiesLine(companies: readonly Pick<Company, 'name'>[], more = false): string {
  if (companies.length === 0) return 'None yet';
  if (more) return `${companies.length}+ companies`;
  return companies.length <= 3
    ? joinWords(companies.map(({ name }) => name))
    : plural(companies.length, 'company', 'companies');
}

/** "2 of up to 5 companies", as the licence caps them, or "2 companies". */
export function companiesCount(count: number, more: boolean, most: number | null): string {
  const shown = more ? `${count}+` : `${count}`;
  if (most !== null) return `${shown} of up to ${plural(most, 'company', 'companies')}`;
  return more ? `${shown} companies` : plural(count, 'company', 'companies');
}

/** "Newest: Alice Analyst signed in, at 09:02". */
export function newestEvent(event: AuditEvent | undefined, now = new Date()): string {
  if (!event) return 'Nothing was recorded yet';
  const sentence = auditSentence(event, targetView(event, undefined, true));
  return `Newest: ${actorView(event.actor).name} ${lowered(sentence)}, ${when(event.occurredAt, now)}`;
}

/** "Seen at 08:58", "Seen yesterday", "Seen on 2 Dec". */
export function seenWords(at: string, now = new Date()): string {
  return `Seen ${when(at, now)}`;
}

/** "The newest was seen at 08:58". */
export function newestError(report: ErrorReport | undefined, now = new Date()): string {
  return report
    ? `The newest was seen ${when(report.lastSeenAt, now)}`
    : 'Nothing broke in the last 90 days';
}

/** "Enterprise until 3 March 2027"; one that ended: "Ended on 3 March 2027, enter a new key". */
export function licenceLine(licence: Licence | null): string {
  if (!licence) return '';
  const day = licenceDay(licence.endsAt);
  if (ended(licence)) return `Ended${day ? ` on ${day}` : ''}, enter a new key`;
  return `${EDITION_LABELS[licence.edition]}${day ? ` until ${day}` : ''}`;
}

/** Ended, in its grace or past it: whoever runs the instance enters a new key. */
export function ended(licence: Pick<Licence, 'state'> | null): boolean {
  return licence?.state === 'GRACE' || licence?.state === 'EXPIRED';
}
