import type { GrantChoice, MyAccount } from '../../../api/generated/models';
import { ACCESS_LABELS, ACCOUNT_KIND_LABELS } from '../../../shared/labels';
import type { Tone } from '../../../shared/place/state-text';

/**
 * How a system reads under You, Accounts (plan §5), from `MyAccount`: what a conversation of the
 * reader would act as there now (`binding`), their own account, and what their groups lend them. The
 * client only puts the server's answer into words.
 */
export interface MyAccountView {
  /** The state its row opens with; null where the row only says whom one acts as. */
  readonly state: { readonly tone: Tone; readonly word: string } | null;
  /** The rest of its row, a few words. */
  readonly note: string;
  /** Nothing acts there for the reader now, and nothing waits for it. */
  readonly off: boolean;
  /** What its panel says about it, before what one can do; empty where the facts say it all. */
  readonly says: string;
  /** What the reader's groups lend them there, a line each, where it matters which. */
  readonly grants: readonly string[];
  /** What the system answered last, while the reader's own account is broken. */
  readonly error: string | null;
  /**
   * What one can do with an account of one's own: connect one (`connect`), connect it again as it
   * stopped working (`again`), or put another in its place (`replace`).
   */
  readonly connect: 'connect' | 'again' | 'replace' | null;
}

/** "Analysts: svc-reader, read-only". */
export function grantLine(grant: GrantChoice): string {
  return `${grant.groupName}: ${grant.credentialName}, ${ACCESS_LABELS[grant.access]}`;
}

/** "svc-reader, lent to Analysts, read-only": what one acts with through a group. */
function lent(grant: GrantChoice | undefined): string {
  return grant
    ? `${grant.credentialName}, lent to ${grant.groupName}, ${ACCESS_LABELS[grant.access]}`
    : 'an account lent to your group';
}

export function myAccountView(item: MyAccount): MyAccountView {
  const { system, account, grants, binding } = item;
  const name = system.name;
  const first = grants.at(0);
  const login = account?.login ?? null;
  const again = item.oauthAvailable ? 'Sign in again' : 'Connect again';
  const base = {
    state: null,
    off: false,
    says: '',
    grants: [] as readonly string[],
    error: null,
    connect: null,
  };
  switch (binding) {
    case 'OWN':
      return {
        ...base,
        note: `Your own account, ${login ?? (account ? ACCOUNT_KIND_LABELS[account.kind] : 'connected')}`,
        connect: 'replace',
      };
    case 'GRANTED':
      return {
        ...base,
        note: first
          ? `Through ${first.groupName}, ${ACCESS_LABELS[first.access]}`
          : 'Through your group',
        says: `Agents act as ${lent(first)}. With your own account they act as you, in new conversations.`,
        connect: 'connect',
      };
    case 'CHOOSE':
      return {
        ...base,
        note: 'Asked in each conversation',
        says: 'Several groups of yours lend you an account. Each conversation asks which one to act with.',
        grants: grants.map(grantLine),
        connect: 'connect',
      };
    case 'RECONNECT_YOURS':
      return {
        ...base,
        state: { tone: 'human', word: again },
        note: `${login ?? 'Your account'} stopped working`,
        says: `${name} refused ${login ?? 'your account'}. What acts as you there waits until you ${item.oauthAvailable ? 'sign in' : 'connect it'} again.`,
        error: account?.lastError ?? null,
        connect: 'again',
      };
    case 'RECONNECT_OR_GRANT':
      return {
        ...base,
        state: { tone: 'human', word: again },
        note: `${login ?? 'Your account'} stopped working`,
        says: `${name} refused ${login ?? 'your account'}. Until you ${item.oauthAvailable ? 'sign in' : 'connect it'} again, a conversation offers what your groups lend you.`,
        grants: grants.map(grantLine),
        error: account?.lastError ?? null,
        connect: 'again',
      };
    case 'RECONNECT_COMPANY':
      return {
        ...base,
        state: { tone: 'warn', word: 'Waits for an admin' },
        note: first ? `Through ${first.groupName}` : 'Through your group',
        says: `Agents act as ${lent(first)}. It stopped working, and an admin must connect it again; they were told. Meanwhile you can connect your own.`,
        connect: 'connect',
      };
    case 'NOT_NEEDED':
      return {
        ...base,
        note: 'No account needed',
        off: true,
        says: account
          ? `${name} needs no account: agents call it without one, so yours is not used.`
          : '',
      };
    case 'UNAVAILABLE':
      return {
        ...base,
        note: 'Switched off',
        off: true,
        says: system.personal
          ? 'Personal MCP servers are switched off in this company. Yours stays, but agents use it again only once an admin switches them on.'
          : `Agents cannot use ${name} now.`,
      };
    default:
      return {
        ...base,
        note: 'Not connected. An agent asks when it needs it',
        off: true,
        says: `An agent asks you for it when it first needs ${name}. Connect it now, and it need not ask.`,
        connect: 'connect',
      };
  }
}
