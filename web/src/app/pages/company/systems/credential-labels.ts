import type {
  AccountAccess,
  CredentialLending,
  ExternalSystem,
  MemberAccountCount,
  SystemCredential,
} from '../../../api/generated/models';
import { problemDetail, problemMessage, toProblem } from '../../../api/problem';
import type { SegmentedOption } from '../../../shared/segmented';
import { accountProblemMessage } from '../../../shared/token-hints';
import type { Tone } from '../../../shared/place/state-text';
import { joinWords, plural } from '../../../shared/words';
import { isChatKind, systemKind } from './system-kinds';

/**
 * The words of a system's credentials (ADR-0072): the company's tokens and sign-ins on a system,
 * lent to groups (a grant) and to service accounts (a lending), each `READ` or `WRITE`.
 */

/** What whoever a credential is lent to may do with it. */
export const ACCESS_CHOICES: readonly {
  value: AccountAccess;
  label: string;
  hint: string;
}[] = [
  { value: 'READ', label: 'Read-only', hint: 'No write tool is called with it.' },
  {
    value: 'WRITE',
    label: 'Read and write',
    hint: 'Write tools are called with it, as the agent and the person allow.',
  },
];

export const ACCESS_LABELS: Record<AccountAccess, string> = {
  READ: 'Read-only',
  WRITE: 'Read and write',
};

/** The access as the choices of a grant's or a lending's row. */
export const ACCESS_OPTIONS: readonly SegmentedOption[] = ACCESS_CHOICES.map((choice) => ({
  value: choice.value,
  label: choice.label,
  title: choice.hint,
}));

/** "Token", "Sign-in" or "Client credentials": how a credential was connected. */
export const CREDENTIAL_KIND_LABELS: Record<SystemCredential['kind'], string> = {
  TOKEN: 'Token',
  OAUTH: 'Sign-in',
  CLIENT: 'Client credentials',
  APP: 'GitHub App installation',
};

/**
 * What an admin does to a credential the system refused, by how it was connected. An installation
 * of the GitHub App takes no token or sign-in: GitHub is asked for it again (ADR-0116).
 */
export const CREDENTIAL_RECONNECT_LABELS: Record<SystemCredential['kind'], string> = {
  TOKEN: 'Store a new token',
  OAUTH: 'Sign in again',
  CLIENT: 'Store new client credentials',
  APP: 'Check again',
};

export type CredentialTone = 'neutral' | 'success' | 'human' | 'destructive';

/**
 * A credential's state as its chip reads, and whether whoever manages it must act (orange): a
 * disabled one acts for nothing until enabled again; one the system refused is signed in again or
 * given a new token.
 */
export function credentialState(
  credential: Pick<SystemCredential, 'status' | 'enabled' | 'kind'>,
): { label: string; tone: CredentialTone } {
  if (!credential.enabled) return { label: 'Disabled', tone: 'neutral' };
  switch (credential.status) {
    case 'OK':
      return { label: 'Working', tone: 'success' };
    case 'RECONNECT':
      return { label: CREDENTIAL_RECONNECT_LABELS[credential.kind], tone: 'human' };
    default:
      return { label: 'Not working', tone: 'destructive' };
  }
}

/** "2 triggers act with it", or that none does: a lending's live triggers (ADR-0072). */
export function triggersActing(triggers: number): string {
  return triggers
    ? `${plural(triggers, 'trigger')} ${triggers === 1 ? 'acts' : 'act'} with it`
    : 'no trigger acts with it';
}

/**
 * What a service account's triggers do when the credential it borrows goes (withdrawn or removed):
 * "2 triggers of svc-reader act with it and pause until their authors name another"; null when none
 * acts with it, so nothing pauses.
 */
export function triggersPausing(
  lending: Pick<CredentialLending, 'name' | 'triggers'>,
): string | null {
  const n = lending.triggers;
  if (!n) return null;
  const one = n === 1;
  return `${plural(n, 'trigger')} of ${lending.name} ${one ? 'acts' : 'act'} with it and ${one ? 'pauses' : 'pause'} until ${one ? 'its author names' : 'their authors name'} another`;
}

/**
 * What a service account's triggers do when another credential is lent to it in place of the one
 * it borrows (ADR-0072): they follow it, and their authors are told. "2 triggers of svc-reader act
 * with it and switch to CI bot; their authors are told"; null when none acts with it.
 */
export function triggersFollowing(
  lending: Pick<CredentialLending, 'name' | 'triggers'>,
  credentialName: string,
): string | null {
  const n = lending.triggers;
  if (!n) return null;
  const one = n === 1;
  return `${plural(n, 'trigger')} of ${lending.name} ${one ? 'acts' : 'act'} with it and ${one ? 'switches' : 'switch'} to ${credentialName}; ${one ? 'its author is' : 'their authors are'} told`;
}

/**
 * How many members act with an account of their own on the system, as People counts them (ADR-0072,
 * decision 11), and how many of them must sign in again.
 */
export function memberAccountsLine(count: MemberAccountCount): { name: string; value: string } {
  const total = count.ok + count.notOk;
  if (!total) {
    return {
      name: 'Nobody uses an account of their own yet',
      value: 'Each person connects one under their name, Accounts',
    };
  }
  const again = count.notOk ? `${plural(count.notOk, 'needs', 'need')} to sign in again. ` : '';
  return {
    name: `${plural(total, 'person uses', 'people use')} an account of their own`,
    value: `${again}See who under People`,
  };
}

/** "with a token": how an account was connected, after who it is at the system. */
export const CREDENTIAL_KIND_WITH: Record<SystemCredential['kind'], string> = {
  TOKEN: 'with a token',
  OAUTH: 'signed in',
  CLIENT: 'with client credentials',
  APP: 'an installation of the GitHub App',
};

/** "Lent to Release robot and Analysts, 2 triggers": an account's row, after its state. */
export function lentLine(credential: Pick<SystemCredential, 'bot' | 'grants' | 'serviceAccounts'>) {
  if (credential.bot) return 'The chat’s bot';
  const names = [
    ...credential.serviceAccounts.map((l) => l.name),
    ...credential.grants.map((g) => g.groupName),
  ];
  if (!names.length) return 'Lent to nobody yet';
  const triggers = credential.serviceAccounts.reduce((sum, l) => sum + l.triggers, 0);
  const to =
    names.length > 3
      ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`
      : joinWords(names);
  return `Lent to ${to}${triggers ? `, ${plural(triggers, 'trigger')}` : ''}`;
}

/** The tone of an account's state, in a row and in its panel. */
export const CREDENTIAL_TONE: Record<CredentialTone, Tone> = {
  success: 'good',
  human: 'human',
  destructive: 'fail',
  neutral: 'muted',
};

/** Whether a credential on the system is added by pasting a token: never on a chat or webhook. */
export function takesToken(system: Pick<ExternalSystem, 'kind'>): boolean {
  return systemKind(system.kind).accounts;
}

/**
 * Whether a credential on the system may be an OAuth client's own credentials
 * (`client_credentials`): Jira Cloud, for an Atlassian service account's OAuth 2.0 credential, and
 * Linear, for an OAuth application that acts as itself (ADR-0137).
 */
export function takesClient(system: Pick<ExternalSystem, 'kind'>): boolean {
  return system.kind === 'JIRA_CLOUD' || system.kind === 'LINEAR';
}

/** The choice of a client's own credentials, among the ways a credential is added. */
export function clientLabel(system: Pick<ExternalSystem, 'kind'>): string {
  return system.kind === 'LINEAR' ? 'Application' : 'Service account';
}

/** Where the client's credentials come from, under the field of its secret. */
export function clientHint(system: Pick<ExternalSystem, 'kind'>): string {
  const source =
    system.kind === 'LINEAR'
      ? 'An OAuth application of the workspace that has client credentials switched on, from Linear, Settings, Administration, API: agents then act in Linear as the application.'
      : 'An Atlassian service account’s OAuth 2.0 credential, from Atlassian Administration, Directory, Service accounts.';
  return `${source} Tinfirm mints its access tokens itself and keeps the secret in the vault; nobody sees it again.`;
}

/**
 * Whether a credential on the system is added by signing in with its app: where the app is set up,
 * and on Slack only for its `history` tool (the package 5 contract, open point 13).
 */
export function takesSignIn(system: Pick<ExternalSystem, 'kind' | 'oauthAvailable'>): boolean {
  if (!system.oauthAvailable) return false;
  return systemKind(system.kind).app || system.kind === 'SLACK';
}

/**
 * Whether a company system holds credentials on its page: a tracker, a code host, a git host and an
 * MCP server; a chat its bot and, on Slack, sign-ins for `history`. Never a personal server, whose
 * owner's own account is the only one there (400 PERSONAL_SYSTEM), nor a webhook.
 */
export function holdsCredentials(system: Pick<ExternalSystem, 'kind' | 'personal'>): boolean {
  if (system.personal) return false;
  return systemKind(system.kind).accounts || isChatKind(system.kind);
}

/** Messages of a credential's changes, its grants and lendings, in the words of the system's page. */
export const CREDENTIAL_MESSAGES: Record<string, string> = {
  DUPLICATE_CREDENTIAL_NAME:
    'The system has an account of this name already. Names are unique on a system, ignoring case.',
  PERSONAL_SYSTEM:
    'A personal MCP server serves only its owner, so it holds no account of the company.',
  SYSTEM_KIND_INVALID:
    'This system takes no token here: a chat’s bot is set under Setup, and a webhook has no accounts.',
  OAUTH_NOT_AVAILABLE: 'The system has no sign-in app yet. Paste a token, or set up its app first.',
  BOT_ACCOUNT_IN_USE:
    'This is the chat’s bot: it is set, replaced and removed under Setup, and lent to no one else.',
  BOT_ACCOUNT:
    'This is the chat’s bot: it only receives and posts in the chat, and is never lent to a group.',
  DUPLICATE_GRANT: 'This account is lent to this group already. Change its access in the list.',
  GRANT_NOT_SERVICE: 'Only an account of the company’s can be lent to a group.',
  'status:403': 'Only owners and admins can manage the company’s accounts.',
  'status:404': 'This account, group or service account is gone. Reload the page.',
};

/**
 * The words of a failed check of an installation of the GitHub App (`checkSystemCredentialApp`):
 * while GitHub refuses it, GitHub's own answer, which is the problem's detail ("GitHub answered
 * 401: Bad credentials"), in place of the code's general words; the other codes their message.
 */
export function checkMessages(error: unknown): Record<string, string> {
  const { code, detail } = toProblem(error);
  if (code !== 'GITHUB_APP_REFUSED' || !detail) return CREDENTIAL_MESSAGES;
  return {
    ...CREDENTIAL_MESSAGES,
    GITHUB_APP_REFUSED: /[.!?]$/.test(detail) ? detail : `${detail}.`,
  };
}

/**
 * Why a credential's token or sign-in was not taken: the system's own reason for a refused token;
 * for a user who is already a member's own account there, that the company needs a user of its
 * own (a member is never named); else the code's words.
 */
export function credentialProblem(error: unknown, systemName: string): string {
  const code = toProblem(error).code;
  if (code === 'ACCOUNT_REFUSED') return accountProblemMessage(error, systemName);
  if (code === 'IDENTITY_IN_USE') {
    const holder = problemDetail(error, 'holder');
    const credential = problemDetail(error, 'credentialName');
    if (holder === 'CREDENTIAL' && credential) {
      return `This ${systemName} user is already the company’s account “${credential}”.`;
    }
    return (
      `This ${systemName} user is a member’s own account. Use a user of the company’s own, such ` +
      'as a machine user.'
    );
  }
  return problemMessage(error, CREDENTIAL_MESSAGES);
}
