import type {
  GroupRef,
  ModelAccessView,
  ServiceIdentity,
  ServiceIdentitySystem,
} from '../../../api/generated/models';
import { formatDay, formatPeriod, formatUsd } from '../../../shared/labels';
import type { Tone } from '../../../shared/place/state-text';
import { joinWords } from '../../../shared/words';

/**
 * The words of service accounts, as the web app calls service identities (the web plan §5;
 * ADR-0072): how one stands, who may use it, its budget. An account's words are the system's
 * (`systems/credential-labels.ts`).
 */

/** Messages of a change, in the words of this page. */
export const IDENTITY_MESSAGES: Record<string, string> = {
  'status:403': 'Only owners and admins can manage service accounts.',
};

/** Where a service account stands among the others: what waits for somebody comes first. */
export type IdentityStanding = 'NEEDS_YOU' | 'ACTIVE' | 'SUSPENDED';

/** How a service account stands, for the last line of its row and under its name. */
export interface IdentityState {
  readonly standing: IdentityStanding;
  readonly tone: Tone;
  /** In a word or two: "Sign in again". */
  readonly word: string;
  /** What about it: "Its GitHub account"; empty while nothing is to say. */
  readonly text: string;
}

/**
 * How a service account stands, the most pressing first: an admin suspended it; an account it
 * borrows must be signed in again or does not work; else it is active.
 */
export function identityState(
  identity: Pick<ServiceIdentity, 'status' | 'suspensionReason' | 'actsIn'>,
): IdentityState {
  if (identity.status !== 'ACTIVE') {
    return {
      standing: 'SUSPENDED',
      tone: 'muted',
      word: 'Suspended',
      text: identity.suspensionReason?.trim() ?? '',
    };
  }
  const broken = (identity.actsIn ?? []).filter((s) => s.enabled && s.status !== 'OK');
  const first = broken.find((s) => s.status === 'RECONNECT') ?? broken[0];
  if (!first) return { standing: 'ACTIVE', tone: 'good', word: 'Active', text: '' };
  const again = first.status === 'RECONNECT';
  return {
    standing: 'NEEDS_YOU',
    tone: again ? 'human' : 'fail',
    word: !again ? 'Not working' : first.bot ? 'Set the bot again' : 'Sign in again',
    text: first.bot ? `The bot of ${first.systemName}` : `Its ${first.systemName} account`,
  };
}

/** "Acts in GitHub and Jira", "Borrows the bot of Slack": what it does, for its row. */
export function actsInLine(systems: readonly ServiceIdentitySystem[] | null | undefined): string {
  const acting = (systems ?? []).filter((s) => s.enabled && !s.bot).map((s) => s.systemName);
  const bots = (systems ?? []).filter((s) => s.bot).map((s) => s.systemName);
  const parts: string[] = [];
  if (acting.length) parts.push(`Acts in ${joinWords(acting)}`);
  if (bots.length) parts.push(`${parts.length ? 'b' : 'B'}orrows the bot of ${joinWords(bots)}`);
  return parts.join(', ') || 'Acts in no system yet';
}

/** Who may use a service account: its groups by name, or the Owner alone. */
export function identityUsers(identity: Pick<ServiceIdentity, 'userGroups'>): string {
  const groups: readonly GroupRef[] = identity.userGroups ?? [];
  return groups.length ? joinWords(groups.map((group) => group.name)) : 'Only the Owner';
}

/** A service account's budget as its page says it (the web plan §5: "its budget"). */
export interface BudgetView {
  /** False while the company's model gateway is not set up: no budget pays for anything. */
  readonly configured: boolean;
  /** What is spent, or the budget itself while the gateway has not said: "$11.80". */
  readonly amount: string;
  /** "of $50.00 per 30 days"; whether that is the company's default, Models and spend says. */
  readonly of: string;
  /** The share of the budget spent, 0 to 1; null when either is unknown. */
  readonly spent: number | null;
  /** "Resets 1 Nov", or empty. */
  readonly resets: string;
}

export function budgetView(view: ModelAccessView): BudgetView {
  const spentUsd = view.spentUsd ?? null;
  const budget = formatUsd(view.budgetUsd);
  const day = formatDay(view.budgetResetsAt);
  const period = `per ${formatPeriod(view.budgetPeriod)}`;
  return {
    configured: view.gatewayConfigured,
    amount: spentUsd === null ? budget : formatUsd(spentUsd),
    of: `${spentUsd === null ? '' : `of ${budget} `}${period}`,
    spent:
      spentUsd === null || !(view.budgetUsd > 0)
        ? null
        : Math.min(1, Math.max(0, spentUsd / view.budgetUsd)),
    resets: day ? `Resets ${day}` : '',
  };
}
