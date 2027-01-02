import type {
  ExternalSystem,
  InboxAccount,
  InboxItem,
  KillSwitch,
  SystemKind,
  WebhookFeedState,
} from '../../../api/generated/models';
import type { Tone } from '../../../shared/place/state-text';
import { formatRelative } from '../../../shared/time';
import { SECURITY_LEVEL_LABELS } from '../../../shared/security-levels';
import { FEED_POLL_DEFAULT, pollIntervalPhrase, systemKind } from './system-kinds';

/** How a system stands, for the last line of its row and under its name. */
export interface SystemState {
  readonly id:
    | 'paused'
    | 'unreachable'
    | 'account'
    | 'confirm'
    | 'silent'
    | 'no-bot'
    | 'reachable'
    | 'untested'
    | 'set';
  readonly tone: Tone;
  /** In a word or two: "Unreachable". */
  readonly word: string;
  /** What about it: "Dan’s token no longer works"; empty while nothing is to say. */
  readonly text: string;
}

/** What the reader's inbox asks about a system: an account that stopped working, or silent events. */
export interface SystemAsk {
  readonly account?: InboxAccount;
  readonly silent?: boolean;
}

const KIND_WORDS: Partial<Record<SystemKind, string>> = {
  GIT: 'Git server',
  MCP: 'MCP server',
  WEBHOOK: 'Webhook',
  FEED: 'Feed',
};

/** What a system is, in a word: "Tracker", "Code", "Chat"; a person's own server says whose. */
export function systemKindWord(system: Pick<ExternalSystem, 'kind' | 'personal'>): string {
  if (system.personal) return 'Your own MCP server';
  const word = KIND_WORDS[system.kind];
  if (word) return word;
  switch (systemKind(system.kind).group) {
    case 'tracker':
      return 'Tracker';
    case 'code':
      return 'Code';
    case 'chat':
      return 'Chat';
    default:
      return systemKind(system.kind).label;
  }
}

/** The host of an address; the address itself where it is none. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

/** Where it is, or how it works: "api.github.com", "Acme", "every 15 minutes". */
export function systemPlace(
  system: Pick<ExternalSystem, 'kind' | 'baseUrl' | 'chat' | 'webhook' | 'pollIntervalSeconds'>,
): string {
  if (system.kind === 'WEBHOOK') {
    return system.webhook ? `${system.webhook.perMinute} a minute at most` : 'calls Tinfirm';
  }
  if (system.kind === 'FEED')
    return pollIntervalPhrase(system.pollIntervalSeconds ?? FEED_POLL_DEFAULT);
  if (system.chat) return system.chat.teamName ?? systemKind(system.kind).label;
  return system.baseUrl ? hostOf(system.baseUrl) : '';
}

/** "Code · api.github.com", with its security level where that is above Standard (ADR-0131). */
export function systemMeta(
  system: Parameters<typeof systemPlace>[0] &
    Pick<ExternalSystem, 'personal'> &
    Partial<Pick<ExternalSystem, 'securityLevel'>>,
): string {
  const level = system.securityLevel;
  return [
    systemKindWord(system),
    systemPlace(system),
    level && level !== 'STANDARD' ? SECURITY_LEVEL_LABELS[level] : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** What an inbox asks the reader about systems, by system. */
export function systemAsks(items: readonly InboxItem[]): ReadonlyMap<string, SystemAsk> {
  const asks = new Map<string, SystemAsk>();
  for (const item of items) {
    if (item.kind === 'ACCOUNT' && item.account) {
      const id = item.account.systemId;
      if (!asks.get(id)?.account) asks.set(id, { ...asks.get(id), account: item.account });
    } else if (item.kind === 'CHAT_SUBSCRIPTION_SILENT' && item.chat) {
      asks.set(item.chat.systemId, { ...asks.get(item.chat.systemId), silent: true });
    }
  }
  return asks;
}

/** "3 tools to confirm". */
export function toConfirmText(n: number): string {
  return `${n} ${n === 1 ? 'tool' : 'tools'} to confirm`;
}

function accountText(account: InboxAccount): { word: string; text: string } {
  if (account.reason === 'SUSPENDED') {
    return { word: 'Resume', text: `${account.holderName ?? 'Its service account'} is suspended` };
  }
  if (account.bot) return { word: 'Set the bot again', text: 'its token no longer works' };
  return {
    word: 'Sign in again',
    text: `${account.credential?.name ?? 'an account'} no longer works`,
  };
}

/**
 * How a system stands, the most pressing first: an admin paused it; it does not answer; one of its
 * accounts keeps conversations waiting, or an MCP server's tools wait to be confirmed (each for
 * whoever manages it); else what the last test or read said. A webhook, which Tinfirm never calls,
 * and a git host, which has no address, have nothing to reach.
 */
export function systemState(
  system: ExternalSystem,
  ask: SystemAsk | null = null,
  pause: KillSwitch | null = null,
): SystemState {
  if (system.paused) {
    const by = pause ? `by ${pause.byName ?? 'an admin'}` : '';
    const text = [by, pause?.reason].filter(Boolean).join(': ');
    return { id: 'paused', tone: 'muted', word: 'Paused', text };
  }
  if (system.status === 'ERROR' && system.kind !== 'WEBHOOK') {
    const feed = system.kind === 'FEED';
    return {
      id: 'unreachable',
      tone: 'fail',
      word: feed ? 'Last read failed' : 'Unreachable',
      text: system.lastError?.trim() ?? '',
    };
  }
  if (ask?.account) {
    return { id: 'account', tone: 'human', ...accountText(ask.account) };
  }
  if (ask?.silent) {
    return {
      id: 'silent',
      tone: 'human',
      word: 'Nothing arrives',
      text: 'turn its events on again',
    };
  }
  if (system.toolsToConfirm) {
    return {
      id: 'confirm',
      tone: 'human',
      word: toConfirmText(system.toolsToConfirm),
      text: 'reads or writes?',
    };
  }
  if (system.chat && !system.chat.botSet) {
    return { id: 'no-bot', tone: 'human', word: 'No bot yet', text: 'nobody is answered' };
  }
  if (system.kind === 'WEBHOOK') return { id: 'set', tone: 'good', word: 'Secret set', text: '' };
  if (system.kind === 'GIT') return { id: 'set', tone: 'good', word: 'Set up', text: '' };
  return system.status === 'OK'
    ? { id: 'reachable', tone: 'good', word: 'Reachable', text: '' }
    : { id: 'untested', tone: 'muted', word: 'Not tested yet', text: '' };
}

/**
 * How a feed stands on its own page, which knows how Tinfirm reads it (ADR-0129): "Read 4 minutes
 * ago", that its last read failed, or that nothing reads it while no trigger on it is on.
 */
export function feedStateOf(
  system: ExternalSystem,
  feed: WebhookFeedState,
  pause: KillSwitch | null = null,
  now: Date = new Date(),
): SystemState {
  if (system.paused) return systemState(system, null, pause);
  if (feed.lastError) {
    return { id: 'unreachable', tone: 'fail', word: 'Last read failed', text: feed.lastError };
  }
  if (!feed.reading) {
    return { id: 'untested', tone: 'muted', word: 'Not read', text: 'no trigger on it is active' };
  }
  return feed.lastReadAt
    ? {
        id: 'reachable',
        tone: 'good',
        word: `Read ${formatRelative(new Date(feed.lastReadAt), now)}`,
        text: '',
      }
    : { id: 'untested', tone: 'muted', word: 'Not read yet', text: '' };
}

/** The list's groups: what the reader must do something about, what works, and what is paused. */
export type SystemStanding = 'NEEDS_YOU' | 'WORKING' | 'PAUSED';

export function standingOf(state: SystemState): SystemStanding {
  if (state.id === 'paused') return 'PAUSED';
  return state.tone === 'human' || state.tone === 'fail' ? 'NEEDS_YOU' : 'WORKING';
}
