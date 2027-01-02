import type {
  InboxItem,
  InboxTrigger,
  Trigger,
  TriggerFiring,
  TriggerSource,
  TriggerSummary,
} from '../../../api/generated/models';
import type { Tone } from '../../../shared/place/state-text';
import { capitalised, plural } from '../../../shared/words';
import {
  inboxTriggerNeedsYou,
  OUTCOME_LABELS,
  PAUSED_REASON_LABELS,
  WAITING_REASON_LABELS,
} from './trigger-labels';

/** How a trigger stands, for the last line of its row and under its name. */
export interface TriggerState {
  readonly id: 'asks' | 'paused' | 'waiting' | 'shadow' | 'active';
  readonly tone: Tone;
  /** In a word or two: "Paused". */
  readonly word: string;
  /** What about it: "Its author left the company"; empty while nothing is to say. */
  readonly text: string;
}

export const SOURCE_ICONS: Record<TriggerSource, string> = {
  TRACKER: 'lucideZap',
  CHANNEL: 'lucideMessageSquare',
  WEBHOOK: 'lucideWebhook',
  FEED: 'lucideRss',
  SCHEDULE: 'lucideCalendarClock',
};

/** What of an inbox asks the reader about a trigger, by trigger; each trigger's most pressing one. */
export function triggerAsks(items: readonly InboxItem[]): ReadonlyMap<string, InboxTrigger> {
  const asks = new Map<string, InboxTrigger>();
  for (const { trigger } of items) {
    if (!trigger || !inboxTriggerNeedsYou(trigger)) continue;
    const other = asks.get(trigger.triggerId);
    if (!other || URGENCY.indexOf(trigger.reason) < URGENCY.indexOf(other.reason)) {
      asks.set(trigger.triggerId, trigger);
    }
  }
  return asks;
}

const URGENCY: readonly InboxTrigger['reason'][] = [
  'TRIGGER_REASSIGNED_TO_YOU',
  'PAUSED',
  'TO_REASSIGN',
  'ROUNDS_ENDED',
  'WIDENING',
  'WAITING',
  'MEMORY_REVIEW',
];

function asked(ask: InboxTrigger): { word: string; text: string } {
  switch (ask.reason) {
    case 'TRIGGER_REASSIGNED_TO_YOU':
      return { word: 'Handed over', text: 'Accept it, and it runs again' };
    case 'PAUSED':
      return { word: 'Paused', text: 'Sign in to its account again' };
    case 'TO_REASSIGN':
      return { word: 'Paused', text: 'Its author left: hand it over' };
    case 'ROUNDS_ENDED':
      return {
        word: 'Asks you',
        text: `Go on${ask.detail ? ` with ${ask.detail}` : ''}${ask.count ? ` after ${plural(ask.count, 'round')}` : ''}?`,
      };
    case 'WIDENING':
      return { word: 'New version', text: 'Its agent may do more. Accept it?' };
    case 'WAITING':
      return { word: 'Waits', text: 'Sign in to its account again' };
    default:
      return {
        word: 'Asks you',
        text: `${plural(ask.count ?? 1, 'note')} for its memory to review`,
      };
  }
}

/** What it did last: "SHOP-241 started a conversation". */
export function lastFiringText(f: TriggerFiring | null | undefined): string {
  if (!f) return 'Has not fired yet';
  const outcome = OUTCOME_LABELS[f.outcome];
  return f.subjectKey
    ? `${f.subjectKey} ${outcome.charAt(0).toLowerCase()}${outcome.slice(1)}`
    : outcome;
}

/**
 * How a trigger stands: in orange only what the reader's inbox asks of them (`ask`), else why it is
 * paused or waits for someone else, whether it is in shadow mode (ADR-0126), and what it did last.
 */
export function triggerState(
  t: Pick<
    TriggerSummary | Trigger,
    'status' | 'pausedReason' | 'waitingReason' | 'shadow' | 'lastFiring'
  >,
  ask?: InboxTrigger | null,
): TriggerState {
  if (ask) return { id: 'asks', tone: 'human', ...asked(ask) };
  if (t.status === 'PAUSED') {
    const why = t.pausedReason ? PAUSED_REASON_LABELS[t.pausedReason] : '';
    return {
      id: 'paused',
      tone: 'muted',
      word: 'Paused',
      text: t.pausedReason === 'USER' ? 'by hand' : why,
    };
  }
  if (t.waitingReason) {
    const why = WAITING_REASON_LABELS[t.waitingReason];
    return {
      id: 'waiting',
      tone: 'warn',
      word: 'Waits',
      text: why.startsWith('Waits: ') ? capitalised(why.slice(7)) : why.slice(6),
    };
  }
  return t.shadow
    ? { id: 'shadow', tone: 'agent', word: 'Shadow mode', text: lastFiringText(t.lastFiring) }
    : { id: 'active', tone: 'good', word: 'Active', text: lastFiringText(t.lastFiring) };
}
