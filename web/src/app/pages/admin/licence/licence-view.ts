import type {
  AdminLicence,
  Licence,
  LicenceFeature,
  LicenceKeyView,
} from '../../../api/generated/models';
import {
  daysUntil,
  EDITION_LABELS,
  FEATURE_LABELS,
  licenceDay,
} from '../../../shared/licence-labels';
import { formatDay } from '../../../shared/time';
import { joinWords, lowered, plural } from '../../../shared/words';

/** The words of the instance's licence (ADR-0077). Pure functions, tested as tables. */

/** "3 March 2027, then 30 days of grace"; past it: "3 March 2027. Paid features stop on 2 April 2027". */
export function endWords(licence: Licence): string {
  const end = licenceDay(licence.endsAt);
  if (!end) return '';
  const grace = licenceDay(licence.graceEndsAt);
  if (licence.state === 'GRACE') return `${end}. Paid features stop on ${grace}`;
  if (licence.state === 'EXPIRED') return grace ? `${end}. Paid features stopped on ${grace}` : end;
  return `${end}, then 30 days of grace`;
}

/** "Up to 5", "One", "As many as you need". */
export function companiesWords(most: number | null | undefined): string {
  if (most == null) return 'As many as you need';
  return most === 1 ? 'One' : `Up to ${most}`;
}

/** What people ask for first; the rest is counted. */
const NAMED: readonly LicenceFeature[] = [
  'SAML',
  'LEGAL_HOLDS',
  'RETENTION_SETTINGS',
  'OUTLOOK_ADDIN',
];

/** "SAML sign-in, legal holds and 13 more"; nothing for Community. */
export function featuresLine(licence: Pick<Licence, 'features'>): string {
  const { features } = licence;
  if (features.length === 0) return 'Nothing: Community has no paid features';
  const named = NAMED.filter((feature) => features.includes(feature)).slice(0, 2);
  const names = (named.length > 0 ? named : features.slice(0, 2)).map((f) => FEATURE_LABELS[f]);
  const more = features.length - names.length;
  const words = names.map((name, index) => (index === 0 ? name : lowered(name)));
  return more > 0 ? `${words.join(', ')} and ${more} more` : joinWords(words);
}

/** "For Acme s.r.o., entered on 3 Dec 2026 by Ivan Ilic". */
export function keyLine(key: LicenceKeyView): string {
  const by = key.appliedByName ? ` by ${key.appliedByName}` : '';
  return `For ${key.customer}, entered on ${formatDay(key.appliedAt)}${by}`;
}

/** "Takes over on 3 March 2027, for 30 seats". */
export function nextKeyLine(key: LicenceKeyView): string {
  const seats = key.seats == null ? '' : `, for ${plural(key.seats, 'seat')}`;
  return `Takes over on ${licenceDay(key.startsAt)}${seats}`;
}

/** What the key in force is called: one that ended is the last one. */
export function keyHeading(key: LicenceKeyView, now = new Date()): string {
  return daysUntil(key.endsAt, now) < 0 ? 'The last key' : 'The key in force';
}

/**
 * What entering a key did, from the keys before and after: a first key, a key that replaces the
 * one in force (more seats, or another licence), or the next key, which waits for its start.
 */
export function enteredMessage(
  before: LicenceKeyView | null,
  after: AdminLicence,
): [string, string] {
  const { current, next } = after;
  const unchanged =
    !!before && !!current && before.licenceId === current.licenceId && before.rev === current.rev;
  if (next && (unchanged || !current)) {
    return [
      'Next key entered',
      `${EDITION_LABELS[next.edition]} for ${next.customer} takes over on ${licenceDay(next.startsAt)}.`,
    ];
  }
  if (!current) return ['Key entered', 'The instance runs as Community until a key is in force.'];
  const seats = current.seats == null ? '' : `, ${current.seats} seats`;
  return [
    before ? 'Key replaced' : 'Key entered',
    `${EDITION_LABELS[current.edition]} for ${current.customer}${seats}, until ${licenceDay(current.endsAt)}.`,
  ];
}
