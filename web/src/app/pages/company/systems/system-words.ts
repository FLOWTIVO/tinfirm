import type {
  ExternalSystem,
  SystemLastTest,
  SystemTestResult,
  WebhookFeedState,
} from '../../../api/generated/models';
import { formatClock, formatRelative } from '../../../shared/time';
import { plural } from '../../../shared/words';
import { isTracker } from '../triggers/trigger-labels';
import { holdsCredentials } from './credential-labels';
import { isChatKind, systemKind } from './system-kinds';

/** What a system's page says and which parts it has. */

/** What each tab is called; a feed's deliveries are its items. */
export const TAB_LABELS: Record<SystemTab, string> = {
  accounts: 'Accounts',
  tools: 'Tools',
  repositories: 'Repositories',
  channels: 'Channels',
  deliveries: 'Deliveries',
  mapping: 'Mapping',
  setup: 'Setup',
};

/** Messages for a test, a pause or a removal, in the words of this page. */
export const SYSTEM_PAGE_MESSAGES: Record<string, string> = {
  SYSTEM_KIND_INVALID: 'A git host has nothing to reach: its repositories are cloned as they are.',
  'status:403': 'Only owners and admins can change the company’s systems.',
};

/** The parts of a system's page, each a tab; which a system has depends on its kind. */
export type SystemTab =
  'accounts' | 'tools' | 'repositories' | 'channels' | 'deliveries' | 'mapping' | 'setup';

/**
 * The tabs a system has (ADR-0146), what is looked at most often first and what is set once last:
 * a tracker or code host opens on its accounts, an MCP server on its tools, a chat on its channels,
 * a webhook on its deliveries and a feed on its items. The accounts are those of a company system,
 * for whoever manages it (ADR-0072); deliveries too are for whoever manages it, and a feed's
 * mapping is fixed (ADR-0129).
 */
export function systemTabs(
  system: Pick<ExternalSystem, 'kind' | 'personal'>,
  canManage: boolean,
): SystemTab[] {
  const kind = systemKind(system.kind);
  const accounts: SystemTab[] =
    canManage && !system.personal && holdsCredentials(system) ? ['accounts'] : [];
  const tools: SystemTab[] = kind.tools ? ['tools'] : [];
  const repositories: SystemTab[] = kind.repositories ? ['repositories'] : [];
  switch (system.kind) {
    case 'MCP':
      return [...tools, ...accounts, 'setup'];
    case 'GIT':
      return [...repositories, ...accounts, 'setup'];
    case 'WEBHOOK':
      return canManage ? ['deliveries', 'mapping', 'setup'] : ['mapping', 'setup'];
    case 'FEED':
      return canManage ? ['deliveries', 'setup'] : ['setup'];
    default:
      return isChatKind(system.kind)
        ? ['channels', ...accounts, ...tools, 'setup']
        : [...accounts, ...tools, ...repositories, 'setup'];
  }
}

/** Whether triggers can start on it: a tracker or code host, a chat, a webhook or a feed. */
export function startsTriggers(system: Pick<ExternalSystem, 'kind' | 'personal'>): boolean {
  return (
    !system.personal &&
    (isTracker(system.kind) ||
      isChatKind(system.kind) ||
      system.kind === 'WEBHOOK' ||
      system.kind === 'FEED')
  );
}

/** "Its 2 webhook triggers are deleted; …": what a removal does to the triggers that use it. */
function triggersLine(n: number | null, what: string): string {
  if (n === null) return `Its ${what}s are deleted; their conversations end, readable in the app.`;
  if (n === 0) return `No ${what} uses it, so none is deleted.`;
  return n === 1
    ? `Its ${what} is deleted; its conversations end, readable in the app.`
    : `Its ${n} ${what}s are deleted; their conversations end, readable in the app.`;
}

/** What a removal stops at once, a line each, from what the page has read of the system. */
export function removalEffects(
  system: Pick<ExternalSystem, 'kind' | 'personal' | 'app'>,
  known: {
    credentials: number | null;
    repositories: string | null;
    tools: number | null;
    triggers: number | null;
  },
): string[] {
  const kind = systemKind(system.kind);
  if (system.kind === 'WEBHOOK') {
    return [
      'Its URL stops taking deliveries at once, and its secret is deleted.',
      triggersLine(known.triggers, 'webhook trigger'),
    ];
  }
  if (system.kind === 'FEED') {
    return [
      'Tinfirm stops reading the feed at once, and forgets the items it read.',
      triggersLine(known.triggers, 'feed trigger'),
    ];
  }
  if (isChatKind(system.kind)) {
    const lines = [
      'Its bot and secrets are deleted, and every member’s link to it goes.',
      'Its open direct-message conversations end; nothing more arrives from the chat.',
    ];
    if (system.app) lines.push('Its sign-in app’s client secret is deleted.');
    lines.push(triggersLine(known.triggers, 'channel trigger'));
    return lines;
  }
  const lines: string[] = [];
  if (system.personal) {
    lines.push('Your account on it is disconnected.');
  } else {
    const n = known.credentials;
    lines.push(
      n === null
        ? 'Every account on it is disconnected: members’ own, and the company’s with what they are lent to.'
        : n === 0
          ? 'Every member’s own account on it is disconnected.'
          : `Every account on it is disconnected: members’ own, and the company’s ${n === 1 ? 'one' : n} with what ${n === 1 ? 'it is' : 'they are'} lent to.`,
    );
  }
  const lost: string[] = [];
  if (kind.repositories) {
    const n = known.repositories;
    lost.push(
      n && n !== '0' ? `its ${n} ${n === '1' ? 'repository' : 'repositories'}` : 'its repositories',
    );
  }
  if (kind.tools) lost.push(known.tools ? `its ${plural(known.tools, 'tool')}` : 'its tools');
  if (lost.length) lines.push(`Agents lose ${lost.join(' and ')}.`);
  if (system.app) lines.push('The sign-in app’s client secret is deleted.');
  if (isTracker(system.kind)) {
    const n = known.triggers;
    lines.push(
      n === 0
        ? 'No trigger watches it, so none is deleted.'
        : n === 1
          ? 'The trigger that watches it is deleted; its conversations end, readable in the app.'
          : `${n === null ? 'The' : `The ${n}`} triggers that watch it are deleted; their conversations end, readable in the app.`,
    );
  }
  return lines;
}

/**
 * "the account CI bot": the company's account a test used, by the name the server gives; null
 * for the tester's own account or none.
 */
function credentialPhrase(test: {
  credentialId?: string | null;
  credentialName?: string | null;
}): string | null {
  if (!test.credentialId) return null;
  return test.credentialName ? `the account ${test.credentialName}` : 'one of its accounts';
}

/**
 * A stored test's outcome after "Tested 2 hours ago by Alex Rivera" (`SystemLastTest`): passed, and
 * whether with one of the company's accounts (by its name) or the tester's own account, or why it
 * failed and with which credential. A chat system's test checks its bot.
 */
export function lastTestSentence(last: SystemLastTest, chat = false): string {
  const credential = credentialPhrase(last);
  if (!last.ok) {
    const error = last.error?.trim() || 'no reason given';
    return credential && !chat ? `${error} (with ${credential})` : error;
  }
  if (chat) return 'passed';
  if (!last.withAccount) return 'passed without an account';
  if (credential) return `passed with ${credential}`;
  return last.byName ? 'passed with their own account' : 'passed with the tester’s own account';
}

/**
 * A test's outcome in one sentence (`SystemTestResult`): with whose account, as whom, or why not;
 * a company's account by the name the server gives. A chat system's test checks its bot and secrets, and
 * the server's sentence says each (§15.16).
 */
export function testSentence(result: SystemTestResult, chat = false): string {
  const message = result.message.trim().replace(/\.?$/, '.');
  if (chat) return message;
  const credential = credentialPhrase(result);
  if (result.ok && result.withAccount) {
    const how = credential ?? 'your own account';
    return result.login ? `Reached with ${how}, as ${result.login}.` : `Reached with ${how}.`;
  }
  if (result.ok) {
    return result.credentialRequired
      ? `${message} Tested without an account, and it asks for one: you hold no working one on it, and the company has no single working one to use.`
      : `${message} Tested without an account: you hold no working one on it, and the company has no single working one to use.`;
  }
  if (!result.withAccount && credential) {
    // Nothing was sent: the credential named cannot be used.
    return `Not tested: ${credential} is disabled, or must be signed in again.`;
  }
  if (result.withAccount && result.credentialRequired) {
    // The system refused the account used: it is signed in again, or given a new token.
    return credential
      ? `${message} Store a new token for ${credential}, or sign it in again.`
      : `${message} Sign in again, or store a new token, on Accounts.`;
  }
  return result.withAccount ? message : `Not reached: ${message}`;
}

/**
 * The last test that still says how the system stands: a read of an MCP server's tools since, which
 * sets the status too, leaves the word to the status (V043).
 */
export function standingTest(
  system: Pick<ExternalSystem, 'lastTest' | 'status'>,
): SystemLastTest | null {
  const { lastTest, status } = system;
  return lastTest && (status === 'ERROR') === !lastTest.ok ? lastTest : null;
}

/** "Passed 09:12, by Ana", on another day "Passed Dec 12, 09:12": a system's Connection, in a line. */
export function connectionLine(
  system: Pick<ExternalSystem, 'lastTest' | 'status' | 'kind'>,
  now: Date = new Date(),
): string {
  const last = standingTest(system);
  if (last) {
    const at = formatClock(new Date(last.at), now);
    return `${last.ok ? 'Passed' : 'Failed'} ${at}${last.byName ? `, by ${last.byName}` : ''}`;
  }
  const catalogue = systemKind(system.kind).tools === 'catalogue';
  switch (system.status) {
    case 'OK':
      return `Answered at its last test${catalogue ? ' or read of its tools' : ''}`;
    case 'ERROR':
      return catalogue && system.lastTest?.ok
        ? 'Its tools could not be read'
        : 'Its last test failed';
    default:
      return 'Not tested yet';
  }
}

/** "Read 4 minutes ago, 120 items known, next in 11 minutes": how Tinfirm reads a feed (ADR-0129). */
export function feedLine(feed: WebhookFeedState | null, now: Date = new Date()): string {
  if (!feed) return '';
  const ago = (at: string) => formatRelative(new Date(at), now);
  if (feed.lastError) {
    const when = feed.lastErrorAt ? ` ${ago(feed.lastErrorAt)}` : '';
    const again =
      feed.failures > 1
        ? ` (${feed.failures} reads in a row; each waits longer, up to 30 minutes)`
        : '';
    return `Failed${when}: ${feed.lastError}${again}`;
  }
  const parts = [feed.lastReadAt ? `Read ${ago(feed.lastReadAt)}` : 'Not read yet'];
  if (feed.items) parts.push(`${plural(feed.items, 'item')} known`);
  if (!feed.reading) parts.push('not read while no trigger on it is active, or it is paused');
  else if (feed.nextReadAt) parts.push(`next ${ago(feed.nextReadAt)}`);
  return parts.join(', ');
}
