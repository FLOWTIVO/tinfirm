import type {
  Trigger,
  TriggerConditionGroup,
  TriggerEvent,
  TriggerHears,
  TriggerSchedule,
  TriggerSubject,
  WebhookCondition,
} from '../../../api/generated/models';
import { cronText } from '../../../shared/cron';
import { capitalised, joinWords, plural } from '../../../shared/words';
import { actionText, WEBHOOK_OP_LABELS } from './trigger-labels';

/** The rule of a trigger in words: each line of its page's Rule tab, and of the editor's index. */

const SUBJECTS: Record<TriggerSubject, string> = {
  ANY: 'an issue or change request',
  ISSUE: 'an issue',
  CHANGE_REQUEST: 'a change request',
};

/** What happens, after what it happens to: "moved to Ready". */
function happens(event: TriggerEvent, value: string | null | undefined): string {
  switch (event) {
    case 'CREATED':
      return 'is created';
    case 'UPDATED':
      return 'has its title, description or type changed';
    case 'STATUS_ENTERED':
      return `is moved to ${value || 'a status'}`;
    case 'LABEL_ADDED':
      return `gets the label ${value || 'of any name'}`;
    case 'LABEL_REMOVED':
      return `loses the label ${value || 'of any name'}`;
    case 'ASSIGNED':
      return 'is assigned to the trigger’s account';
    case 'MENTIONED':
      return 'has a comment that mentions the trigger’s account';
    case 'COMMENTED':
      return 'is commented on';
    case 'CHANGE_REQUEST_OPENED':
      return 'is opened';
    case 'CHANGE_REQUEST_UPDATED':
      return 'gets new commits';
    case 'CLOSED':
      return 'is closed';
    default:
      return 'changes';
  }
}

/** "or" where `joinWords` says "and". */
function joinOr(parts: readonly string[]): string {
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} or ${parts.at(-1)}`;
}

/** "An issue in SHOP is created or is moved to Ready, or a change request in SHOP is opened". */
export function trackerWords(
  events: readonly { readonly event: TriggerEvent; readonly value?: string | null }[],
  subject: TriggerSubject,
  scope: string | null | undefined,
): string {
  const where = scope?.trim() ? ` in ${scope.trim()}` : '';
  const ofChangeRequest = (e: TriggerEvent) =>
    subject !== 'CHANGE_REQUEST' && e.startsWith('CHANGE_REQUEST_');
  const clause = (what: string, list: typeof events) =>
    list.length ? [`${what}${where} ${joinOr(list.map((e) => happens(e.event, e.value)))}`] : [];
  return capitalised(
    [
      ...clause(
        SUBJECTS[subject],
        events.filter((e) => !ofChangeRequest(e.event)),
      ),
      ...clause(
        SUBJECTS.CHANGE_REQUEST,
        events.filter((e) => ofChangeRequest(e.event)),
      ),
    ].join(', or '),
  );
}

/** "Every Monday at 09:00, Europe/Prague"; the cron itself where words cannot say it. */
export function scheduleWords(cron: string, zone: string): string {
  return `${cronText(cron) ?? cron.trim()}, ${zone.trim()}`;
}

/** The part of a trigger that says what starts it; a draft of one says it too. */
export type StartRule = Pick<Trigger, 'source' | 'systemName' | 'events' | 'subject' | 'scope'> & {
  readonly schedule?: Pick<TriggerSchedule, 'cron' | 'zone'> | null;
};

/** What starts a trigger, in words. */
export function whenWords(t: StartRule): string {
  switch (t.source) {
    case 'TRACKER':
      return trackerWords(t.events, t.subject, t.scope);
    case 'CHANNEL':
      return `Someone mentions it in a channel of ${t.systemName ?? 'its chat'}`;
    case 'WEBHOOK': {
      const events = t.events.map((e) => e.value).filter((v): v is string => !!v);
      return `${t.systemName ?? 'Its webhook'} delivers ${events.length ? joinOr(events) : 'anything'}`;
    }
    case 'FEED':
      return `${t.systemName ?? 'Its feed'} has a new item`;
    case 'SCHEDULE':
      return t.schedule ? scheduleWords(t.schedule.cron, t.schedule.zone) : 'On a schedule';
  }
}

/** One group of conditions: "Type is Story, made by people"; empty for a group that asks nothing. */
export function conditionWords(group: TriggerConditionGroup): string {
  const list = (name: string, is: readonly string[] = [], not: readonly string[] = []) => [
    ...(is.length ? [`${name} is ${joinOr(is)}`] : []),
    ...(not.length ? [`${name} is not ${joinOr(not)}`] : []),
  ];
  return capitalised(
    [
      ...list('status', group.statuses, group.notStatuses),
      ...list('label', group.labels, group.notLabels),
      ...list('type', group.types, group.notTypes),
      ...(group.authors ? [`made by ${group.authors === 'PEOPLE' ? 'people' : 'Tinfirm'}`] : []),
    ].join(', '),
  );
}

/** "/priority is one of High, Highest". */
export function webhookConditionWords(c: WebhookCondition): string {
  return [c.pointer, WEBHOOK_OP_LABELS[c.op], (c.values ?? []).join(', ')]
    .filter(Boolean)
    .join(' ');
}

/**
 * What must hold for a trigger to fire; empty: every event. One of an issue's groups of conditions
 * is enough, while a delivery meets every condition of its own.
 */
export function onlyWhenWords(t: Trigger): string {
  return t.source === 'TRACKER'
    ? t.conditions.map(conditionWords).filter(Boolean).join(', or ')
    : (t.webhookConditions ?? []).map(webhookConditionWords).join(', and ');
}

/** "Hears “Review each change request” too, and asks a person after 3 rounds"; empty: it hears none. */
export function hearsWords(hears: TriggerHears | null | undefined): string {
  if (!hears?.triggers.length) return '';
  const names = hears.triggers.map((h) => (h.name ? `“${h.name}”` : 'a trigger you do not see'));
  return `Hears ${joinWords(names)} too, and asks a person after ${plural(hears.maxRounds, 'round')}`;
}

/** What a busy or missed firing of a schedule does. */
export function overlapWords(s: Pick<TriggerSchedule, 'overlap' | 'catchUp'>): string {
  const busy = s.overlap === 'SKIP' ? 'Skips while the last one is busy' : 'Starts one anyway';
  return `${busy}. ${s.catchUp === 'ONE' ? 'Catches up once' : 'Skips'} after Tinfirm was down`;
}

/** Where the results go, a sentence for each thing it does with one. */
export function resultWords(t: Trigger): string[] {
  const words: string[] = [];
  if (t.source === 'TRACKER') {
    words.push(t.results.comment ? 'Comments on the issue' : 'Comments nothing on the issue');
  } else if (t.source === 'CHANNEL') {
    words.push('Answers in the thread');
  } else {
    words.push('Stay in Tinfirm');
  }
  if (t.results.review) words[0] += ', after a person’s review';
  if (t.results.onSuccess.length) {
    words.push(`When it succeeds: ${t.results.onSuccess.map(actionText).join(', ')}`);
  }
  if (t.results.onFailure.length) {
    words.push(`When it fails: ${t.results.onFailure.map(actionText).join(', ')}`);
  }
  return words;
}

/** "At most 30 firings an hour. 4 skipped over it. 2 changes read too late". */
export function limitWords(
  t: Pick<Trigger, 'maxFiringsPerHour' | 'rateSkippedCount' | 'missedCount'>,
): string {
  return [
    `At most ${plural(t.maxFiringsPerHour, 'firing')} an hour`,
    ...(t.rateSkippedCount ? [`${t.rateSkippedCount} skipped over it`] : []),
    ...(t.missedCount ? [`${plural(t.missedCount, 'change')} read too late`] : []),
  ].join('. ');
}
