import {
  lucideArchive,
  lucideBadgeCheck,
  lucideBell,
  lucideBellOff,
  lucideClipboardCheck,
  lucideKeyRound,
  lucideLink2,
  lucideListChecks,
  lucideShieldAlert,
  lucideTrendingUp,
  lucideUserMinus,
  lucideUserRoundCog,
  lucideWallet,
  lucideWrench,
  lucideZap,
} from '@ng-icons/lucide';
import type { InboxItem, InboxItemKind } from '../../../api/generated/models';
import type { Tone } from '../../../shared/place/state-text';
import { queueReasonView, type QueueReasonView } from '../../../shared/queue-reason';
import { capitalised } from '../../../shared/words';
import {
  agentOf,
  INBOX_KIND_GROUPS,
  type InboxLink,
  type InboxReader,
  inboxRowView,
  plainLine,
  waitingRun,
} from './inbox-words';

/** The icons of what no agent asks: the components that draw an item provide them. */
export const INBOX_ICONS = {
  lucideArchive,
  lucideBadgeCheck,
  lucideBell,
  lucideBellOff,
  lucideClipboardCheck,
  lucideKeyRound,
  lucideLink2,
  lucideListChecks,
  lucideShieldAlert,
  lucideTrendingUp,
  lucideUserMinus,
  lucideUserRoundCog,
  lucideWallet,
  lucideWrench,
  lucideZap,
};

const ICONS: Partial<Record<InboxItemKind, keyof typeof INBOX_ICONS>> = {
  ACCOUNT: 'lucideKeyRound',
  DRAFTS: 'lucideListChecks',
  AUDIT_CHECK: 'lucideShieldAlert',
  SECURITY_FINDINGS: 'lucideShieldAlert',
  RETENTION_OPEN: 'lucideArchive',
  BUDGET: 'lucideWallet',
  COMPANY_SPEND: 'lucideTrendingUp',
  SPEND_SYNC: 'lucideTrendingUp',
  TRIGGER: 'lucideZap',
  DEPARTURE: 'lucideUserMinus',
  CHAT_LINKED: 'lucideLink2',
  CHAT_SUBSCRIPTION_SILENT: 'lucideBellOff',
  SEAT_FALLBACK: 'lucideUserRoundCog',
  LICENCE: 'lucideBadgeCheck',
  SCIM_LAST_OWNER: 'lucideUserRoundCog',
  ACCESS_REVIEW: 'lucideClipboardCheck',
  TOOLS_CHANGED: 'lucideWrench',
};

/** Items whose page says all that the item says, and more: their row leads straight there. */
const LEADS_ON: ReadonlySet<InboxItemKind> = new Set<InboxItemKind>([
  'DRAFTS',
  'SECURITY_FINDINGS',
  'AUDIT_CHECK',
  'FAILED',
  'WAITING',
  'TRIGGER',
  'ACCESS_REVIEW',
  'DEPARTURE',
  'TOOLS_CHANGED',
  'BUDGET',
  'COMPANY_SPEND',
]);

/** A conversation an item is about, as far as the reader may know it. */
export interface InboxConversationRef {
  readonly id: string;
  readonly key: string;
  readonly title: string;
  readonly shadow: boolean;
}

/** An item as its row shows it: who or what kind, what it is, its state, and where it leads. */
export interface InboxLine {
  /** The agent it is about, for its tile; else `icon`. */
  readonly agent: string | null;
  readonly icon: string;
  readonly over: string;
  readonly conversation: InboxConversationRef | null;
  readonly title: string;
  readonly state: { readonly label: string; readonly tone: Tone } | null;
  readonly note: string | null;
  /** The page its row opens; null for an item that opens in the inbox itself. */
  readonly link: InboxLink | null;
}

/** The conversation an item names; none where the reader may not read it (ADR-0124). */
export function conversationOf(item: InboxItem): InboxConversationRef | null {
  const c = item.conversation;
  if (c) return { id: c.id, key: c.key, title: c.title, shadow: c.shadow === true };
  const d = item.decision;
  return d?.conversationKey && !d.twoApprovers
    ? {
        id: d.conversationId,
        key: d.conversationKey,
        title: d.conversationTitle ?? '',
        shadow: d.conversationShadow === true,
      }
    : null;
}

/** Why a waiting turn waits, when that ends, and the link to its fix; null for any other item. */
export function queuedOf(item: InboxItem, reader: InboxReader): QueueReasonView | null {
  return item.kind === 'WAITING'
    ? queueReasonView(waitingRun(item), { member: true, admin: reader.admin })
    : null;
}

/** "Wants to comment on SHOP-241": what is asked, without the name that stands above it. */
function without(title: string, name: string | null): string {
  if (!name) return title;
  if (title.startsWith(`${name} `)) return capitalised(title.slice(name.length + 1));
  return title.startsWith(`${name}’s `) ? `Its ${title.slice(name.length + 3)}` : title;
}

export function inboxLine(item: InboxItem, reader: InboxReader): InboxLine {
  const view = inboxRowView(item, reader);
  const agent = agentOf(item);
  const conversation = conversationOf(item);
  const group = INBOX_KIND_GROUPS[item.kind] ?? 'notices';
  const link = LEADS_ON.has(item.kind) && item.trigger?.reason !== 'WIDENING' ? view.link : null;
  const icon = ICONS[item.kind] ?? 'lucideBell';
  const base = { agent, icon, conversation, link };
  if (item.kind === 'NOTIFICATION') {
    const { title, message } = item.notification!;
    return {
      ...base,
      over: `${agent ?? 'An agent'} wrote to you`,
      title: title || plainLine(message),
      state: null,
      note: title ? plainLine(message) : conversation?.title || null,
    };
  }
  if (group === 'notices') {
    return { ...base, over: view.kind, title: view.title, state: null, note: view.body };
  }
  if (group === 'turns') {
    const queued = queuedOf(item, reader);
    const failed = item.kind === 'FAILED' && view.action !== 'continue';
    const cause = failed && view.body ? plainLine(view.body) : null;
    const until = queued?.time ? `${queued.time.prefix} ${queued.time.text}` : null;
    return {
      ...base,
      over: agent ?? 'The agent',
      title: queued?.text ?? cause ?? view.title,
      state: failed
        ? { label: cause ? view.title : view.kind, tone: 'fail' }
        : queued
          ? { label: view.kind, tone: 'muted' }
          : null,
      note: [until, conversation?.title].filter(Boolean).join(' · ') || null,
    };
  }
  const who = agent ?? draftedBy(item) ?? item.account?.systemName ?? null;
  const over = who ?? (item.kind === 'SECURITY_FINDINGS' ? 'Security review' : 'Audit log');
  return {
    ...base,
    over,
    title: without(view.title.replace(/^The Setup assistant /, 'Setup assistant '), who),
    state: { label: view.kind, tone: view.tone === 'human' ? 'human' : 'muted' },
    note: conversation?.title || view.body,
  };
}

function draftedBy({ drafts }: InboxItem): string | null {
  if (!drafts) return null;
  if (drafts.source === 'IMPORT') return 'Your import';
  return drafts.source === 'CLIENT' ? (drafts.clientName ?? 'An AI client') : 'Setup assistant';
}
