import { inject, Injectable, resource } from '@angular/core';
import { Api } from '../../api/generated/api';
import { listMyGmailLinks, listOAuthGrants, listOwnTokens } from '../../api/generated/functions';
import type {
  GmailLink,
  Membership,
  OAuthGrant,
  OAuthScopeName,
  PersonalAccessToken,
  TokenScope,
} from '../../api/generated/models';
import type { Tone } from '../../shared/place/state-text';
import { formatDay } from '../../shared/time';
import { joinWords, plural } from '../../shared/words';

/**
 * What acts as the reader besides themselves: their access tokens, the apps they connected
 * (ADR-0045) and the Google accounts they linked for the Gmail add-on (ADR-0083). Provided by the
 * profile, and by the page that a phone opens for each.
 */
@Injectable()
export class ActsAsYou {
  private readonly api = inject(Api);

  readonly tokens = resource({ loader: () => this.api.invoke(listOwnTokens, {}) });
  readonly grants = resource({ loader: () => this.api.invoke(listOAuthGrants, {}) });
  readonly links = resource({ loader: () => this.api.invoke(listMyGmailLinks, {}) });
}

const DAY = 24 * 3600 * 1000;
/** From this many days before a token ends, it says so. */
const ENDS_SOON = 7;

/** What a token may do, as the line of a row says it. */
export const SCOPE_VERBS: Record<TokenScope, string> = {
  READ: 'reads',
  WRITE: 'writes',
  DECIDE: 'decides',
};

/** The same in full: each scope includes the ones before it. */
export const SCOPE_WORDS: Record<TokenScope, string> = {
  READ: 'Read',
  WRITE: 'Read and write',
  DECIDE: 'Read, write and decide',
};

/** Whether a token's expiry has passed. */
export function isExpired(token: PersonalAccessToken, now: Date = new Date()): boolean {
  return !!token.expiresAt && new Date(token.expiresAt).getTime() <= now.getTime();
}

function endsSoon(token: PersonalAccessToken, now: Date): boolean {
  return (
    !!token.expiresAt &&
    !isExpired(token, now) &&
    new Date(token.expiresAt).getTime() - now.getTime() < ENDS_SOON * DAY
  );
}

/** When a token ends, in colour once it matters. */
export function tokenEnd(
  token: PersonalAccessToken,
  now: Date = new Date(),
): { tone?: Tone; text: string } {
  if (!token.expiresAt) return { text: 'Never ends' };
  if (isExpired(token, now)) return { tone: 'fail', text: 'Expired' };
  const day = formatDay(token.expiresAt);
  return endsSoon(token, now) ? { tone: 'warn', text: `Ends ${day}` } : { text: `Until ${day}` };
}

/** All of a reader's tokens in one line: "1 ends soon · 2 in all". */
export function tokensStanding(
  tokens: readonly PersonalAccessToken[],
  now: Date = new Date(),
): { tone?: Tone; state?: string; text: string } {
  const all = tokens.length === 0 ? 'None' : `${tokens.length} in all`;
  const soon = tokens.filter((token) => endsSoon(token, now)).length;
  if (soon)
    return { tone: 'warn', state: `${soon} ${soon === 1 ? 'ends' : 'end'} soon`, text: all };
  const expired = tokens.filter((token) => isExpired(token, now)).length;
  if (expired) return { tone: 'fail', state: `${expired} expired`, text: all };
  return { text: tokens.length ? plural(tokens.length, 'token') : all };
}

/**
 * The companies a token reaches, in words: all of the user's for a token without a list, else the
 * names of those the user is still a member of (a company they left revoked the token).
 */
export function tokenCompanies(
  token: Pick<PersonalAccessToken, 'companyIds'>,
  memberships: readonly Membership[],
): string {
  if (!token.companyIds) return 'Every company of yours';
  const names = memberships
    .filter((m) => token.companyIds!.includes(m.companyId))
    .map((m) => m.companyName);
  return names.length ? names.join(', ') : 'No company of yours';
}

const GRANT_WORDS: readonly (readonly [OAuthScopeName, string])[] = [
  ['tinfirm:decide', 'Reads, writes and decides'],
  ['tinfirm:write', 'Reads and writes'],
  ['tinfirm:read', 'Reads'],
];

/** What an app may do: its highest scope, each of which includes the lower ones. */
export function grantWords(grant: OAuthGrant): string {
  return GRANT_WORDS.find(([scope]) => grant.scopes.includes(scope))?.[1] ?? 'May do nothing';
}

/** "Claude, ChatGPT and Gmail": every app once, whatever companies it is in. */
export function appsStanding(grants: readonly OAuthGrant[], links: readonly GmailLink[]): string {
  const names = [...new Set(grants.map((grant) => grant.client.name))];
  return joinWords(links.length ? [...names, 'Gmail'] : names) || 'None';
}
