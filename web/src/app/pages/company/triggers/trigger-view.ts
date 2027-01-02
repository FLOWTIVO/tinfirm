import type {
  Trigger,
  TriggerAccount,
  TriggerHostCheck,
  TriggerPayer,
  TriggerPreview,
  TriggerPreviewAccount,
  TriggerSystemRef,
} from '../../../api/generated/models';
import { formatDay } from '../../../shared/labels';
import { joinWords } from '../../../shared/words';
import type { WapLine } from '../../../shared/who-acts-who-pays-view';

/**
 * Who acts and who pays for a trigger (plan §2, rule 2, and §4.5) in words: of the editor's preview
 * before a save, and of the stored trigger on its page. They repeat the server's answers; "your" is
 * said for the reader's own account and budget.
 */

type RowStatus = TriggerAccount['status'] | TriggerPreviewAccount['status'];

interface Row {
  readonly systemId: string;
  readonly systemName?: string | null;
  readonly accountId?: string | null;
  readonly holderPrincipalId?: string | null;
  readonly holderName?: string | null;
  /** The credential a service account borrows, which the row acts with (ADR-0072). */
  readonly credentialName?: string | null;
  readonly externalLogin?: string | null;
  /** `READ`: the credential is lent read-only, so the row calls no write tool. */
  readonly access?: TriggerAccount['access'];
  readonly status: RowStatus;
}

export function whose(row: Row, reader: string | null): string {
  if (row.holderPrincipalId && row.holderPrincipalId === reader) return 'your own account';
  if (row.credentialName)
    return `${row.holderName ?? 'a service account'} with ${row.credentialName}`;
  return row.holderName ? `${row.holderName}’s account` : 'an account';
}

/**
 * One row of the account table: "Jira: svc-ba with CI bot (svc-ba)", "Jira: your own account",
 * "GitHub: svc-ba with reader-bot, read-only" for a credential lent read-only.
 */
export function accountLine(row: Row, reader: string | null): WapLine {
  const name = row.systemName ?? 'A system';
  const login =
    row.externalLogin && row.holderPrincipalId !== reader ? ` (${row.externalLogin})` : '';
  const readOnly = row.access === 'READ' ? ', read-only' : '';
  const text = `${name}: ${whose(row, reader)}${login}${readOnly}`;
  const line = (tone: WapLine['tone'], detail: string | null = null): WapLine => ({
    key: row.systemId,
    text,
    tone,
    detail,
  });
  if (!row.accountId && row.status !== 'NOT_ENTITLED') {
    return {
      key: row.systemId,
      text: `${name}: no account`,
      tone: 'gone',
      detail: 'The account was disconnected; name another.',
    };
  }
  switch (row.status) {
    case 'OK':
      return line('ok');
    case 'RECONNECT_YOURS':
      return line('you', 'Sign in again on Accounts: until then the trigger is paused.');
    case 'RECONNECT_COMPANY':
      return line('blocked', 'An admin must sign it in again.');
    case 'SUSPENDED':
      return line('blocked', 'Its holder is suspended.');
    case 'NOT_ENTITLED':
      return line('you', 'The author may not use it: pick another.');
    case 'ACCOUNT_REMOVED':
      return line('gone', 'Disconnected: name another.');
  }
}

function unavailableLine(ref: TriggerSystemRef): WapLine {
  return {
    key: `unavailable-${ref.systemId}`,
    text: `${ref.systemName ?? 'A system'}: not available to this trigger’s runs`,
    tone: 'gone',
  };
}

/** An MCP server that needs no account (ADR-0071): the trigger's runs call it without one. */
function noAccountLine(ref: TriggerSystemRef): WapLine {
  return {
    key: `no-account-${ref.systemId}`,
    text: `${ref.systemName ?? 'A system'}: no account needed`,
    tone: 'ok',
  };
}

/** Who pays: "svc-ba’s budget", "Your budget", with the wait or the refusal. */
export function payerLine(payer: TriggerPayer | null | undefined, reader: string | null): WapLine {
  if (!payer) return { key: 'payer', text: 'Nobody pays yet', tone: 'you' };
  const mine = payer.principalId === reader;
  const owner = mine ? 'Your' : `${payer.name ?? 'Its payer'}’s`;
  const what = payer.modelAccess === 'SUBSCRIPTION' ? 'subscription' : 'budget';
  const text = `${owner} ${what}`;
  switch (payer.state) {
    case 'READY':
      return { key: 'payer', text, tone: 'ok', detail: payer.detail ?? null };
    case 'WAITING': {
      const until = formatDay(payer.until);
      return {
        key: 'payer',
        text,
        tone: 'blocked',
        detail:
          payer.detail ??
          (until ? `Spent: its turns wait until ${until}.` : 'Its turns wait for now.'),
      };
    }
    case 'REFUSED':
      return {
        key: 'payer',
        text,
        tone: 'blocked',
        detail: payer.detail ?? refusalText(payer.reason),
      };
  }
}

const REFUSALS: Record<string, string> = {
  GATEWAY_NOT_CONFIGURED: 'An admin must set up model access first.',
  PRINCIPAL_INACTIVE: 'The payer is suspended.',
  SUBSCRIPTION_GONE: 'The subscription is no longer on its runner host.',
  PERSONAL_HOST_CREDENTIAL_ONLY: 'A personal runner host runs only its owner’s subscriptions.',
};

function refusalText(reason: string | null | undefined): string {
  return (reason && REFUSALS[reason]) ?? 'Nobody can pay for its runs as it stands.';
}

/** Whom a trigger acts as: "You", "svc-reader and Ana Costa"; "No account" while it has none. */
export function holderNames(trigger: Pick<Trigger, 'accounts'>, reader: string | null): string {
  const names = [
    ...new Set(
      trigger.accounts.map((a) =>
        a.holderPrincipalId === reader ? 'you' : (a.holderName ?? 'someone'),
      ),
    ),
  ];
  // Only the editor's own word starts with a capital: a name stays as it is.
  if (names[0] === 'you') names[0] = 'You';
  return joinWords(names) || 'No account';
}

/** Where it runs: whether a runner host may take its runs. */
export function hostsLine(hosts: TriggerHostCheck): WapLine {
  if (hosts.runnable) {
    return {
      key: 'hosts',
      text:
        hosts.eligible === 1
          ? 'A runner host can run it'
          : `${hosts.eligible} runner hosts can run it`,
      tone: 'ok',
    };
  }
  return {
    key: 'hosts',
    text: 'No runner host can run it now',
    tone: 'blocked',
    detail: hosts.reason ?? null,
  };
}

/** What a trigger acts with on each system, a line for each: an account, none needed, or none. */
export function actsLines(
  t: { readonly accounts: readonly Row[] } & Pick<
    TriggerPreview,
    'unavailableSystems' | 'noAccountSystems'
  >,
  reader: string | null,
): WapLine[] {
  return [
    ...t.accounts.map((a) => accountLine(a, reader)),
    ...t.unavailableSystems.map(unavailableLine),
    ...t.noAccountSystems.map(noAccountLine),
  ];
}

/** "2 open conversations keep the accounts they started with."; null when none does. */
export function keptWords(
  preview: Pick<TriggerPreview, 'openConversationsKeepingAccounts'>,
): string | null {
  const kept = preview.openConversationsKeepingAccounts ?? 0;
  if (!kept) return null;
  return kept === 1
    ? '1 open conversation keeps the accounts it started with.'
    : `${kept} open conversations keep the accounts they started with.`;
}
