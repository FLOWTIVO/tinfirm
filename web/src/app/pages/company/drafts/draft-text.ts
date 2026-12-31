import type {
  TriggerAction,
  TriggerConditionGroup,
  TriggerEvent,
  TriggerEventSpec,
  TriggerResults,
  TriggerScheduleInput,
  WebhookCondition,
} from '../../../api/generated/models';
import { cronText } from '../../../shared/cron';
import { actionText, EVENT_LABELS, WEBHOOK_OP_LABELS } from '../triggers/trigger-labels';

/**
 * The words of a draft's body where a person reviews it (ADR-0127, ADR-0132): an id by the name the
 * person may see, a list by its items' names, a trigger's events, conditions, schedule and results
 * as sentences. A body is what a model wrote: an unknown shape shows as it is, never as nothing.
 */

/** The names of what a body names by id (systems, repositories, groups), as the person may see them. */
export type DraftNames = ReadonlyMap<string, string>;

export const NO_NAMES: DraftNames = new Map();

/** An id by its name when the person may see it, else the id itself. */
export function named(id: unknown, names: DraftNames): string {
  const text = String(id);
  return names.get(text) ?? text;
}

/** One item of a list in a body: a name, a host, or the system or repository it names, with a repository's access. */
function itemText(item: unknown, names: DraftNames): string {
  if (typeof item !== 'object' || item === null) return named(item, names);
  const record = item as Record<string, unknown>;
  if (record['name'] !== undefined) return String(record['name']);
  if (record['host'] !== undefined) return String(record['host']);
  if (record['repositoryId'] !== undefined) {
    const access =
      typeof record['access'] === 'string' ? ` (${record['access'].toLowerCase()})` : '';
    return named(record['repositoryId'], names) + access;
  }
  if (record['systemId'] !== undefined) return named(record['systemId'], names);
  return JSON.stringify(item);
}

/** A short, readable value of a body's field: a list's names, an object's text, an id by its name. */
export function fieldText(value: unknown, names: DraftNames = NO_NAMES): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string') return named(value, names);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return null;
    return value.map((item) => itemText(item, names)).join(', ');
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record['cron'] === 'string') {
      return `${record['cron']}${record['zone'] ? ` (${String(record['zone'])})` : ''}`;
    }
    return JSON.stringify(value);
  }
  return String(value);
}

// --- A trigger's parts ---------------------------------------------------------------------------

function list(value: unknown): readonly Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter((v): v is Record<string, unknown> => typeof v === 'object' && v !== null)
    : [];
}

/** "Label added: ready", "Assigned to the trigger’s account"; null without events. */
export function eventsText(value: unknown): string | null {
  const events = list(value) as unknown as readonly TriggerEventSpec[];
  if (events.length === 0) return null;
  return events
    .map((e) => {
      const label = EVENT_LABELS[e.event as TriggerEvent] ?? String(e.event);
      return e.value ? `${label}: ${e.value}` : label;
    })
    .join('\n');
}

/** The other triggers it also hears (ADR-0140), one a line, and after how many rounds a person is asked. */
export function hearsText(value: unknown, names: DraftNames): string | null {
  if (typeof value !== 'object' || value === null) return null;
  const { triggerIds, maxRounds } = value as { triggerIds?: unknown; maxRounds?: unknown };
  const ids = Array.isArray(triggerIds) ? triggerIds : [];
  if (ids.length === 0) return null;
  const heard = ids.map((id) => `The agent of ${named(id, names)}`);
  if (typeof maxRounds !== 'number') return heard.join('\n');
  return [
    ...heard,
    `Asks a person after ${maxRounds} ${maxRounds === 1 ? 'round' : 'rounds'}`,
  ].join('\n');
}

const CONDITION_WORDS: readonly {
  key: Exclude<keyof TriggerConditionGroup, 'authors'>;
  text: string;
}[] = [
  { key: 'statuses', text: 'status is' },
  { key: 'notStatuses', text: 'status is not' },
  { key: 'labels', text: 'has label' },
  { key: 'notLabels', text: 'has no label' },
  { key: 'types', text: 'type is' },
  { key: 'notTypes', text: 'type is not' },
];

/** Each group of conditions on a line of its own, any of which holds: "type is Bug, and has label ready". */
export function conditionsText(value: unknown): string | null {
  const groups = list(value) as unknown as readonly TriggerConditionGroup[];
  const lines = groups
    .map((group) => {
      const parts = CONDITION_WORDS.flatMap(({ key, text }) => {
        const values = group[key];
        return values && values.length > 0 ? [`${text} ${values.join(' or ')}`] : [];
      });
      if (group.authors === 'PEOPLE') parts.push('made by a person');
      if (group.authors === 'TINFIRM') parts.push('made by Tinfirm');
      return parts.join(', and ');
    })
    .filter(Boolean);
  if (lines.length === 0) return null;
  return lines.map((line, i) => (i === 0 ? line : `or ${line}`)).join('\n');
}

/** Each condition on a delivery's body on a line of its own, all of which hold. */
export function bodyConditionsText(value: unknown): string | null {
  const conditions = list(value) as unknown as readonly WebhookCondition[];
  if (conditions.length === 0) return null;
  return conditions
    .map((c, i) => {
      const values = (c.values ?? []).join(', ');
      const text = [c.pointer, WEBHOOK_OP_LABELS[c.op] ?? c.op, values].filter(Boolean).join(' ');
      return i === 0 ? text : `and ${text}`;
    })
    .join('\n');
}

/** When a schedule fires, in words where they can say it, with what is not its default. */
export function scheduleText(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) return fieldText(value);
  const schedule = value as Partial<TriggerScheduleInput>;
  const cron = String(schedule.cron ?? '');
  const zone = schedule.zone ? ` (${schedule.zone})` : '';
  return [
    `${cronText(cron) ?? cron}${zone}`,
    ...(schedule.overlap === 'CREATE' ? ['starts another while the last one is open'] : []),
    ...(schedule.catchUp === 'ONE' ? ['catches up on one missed run'] : []),
  ].join('; ');
}

/** The channels it listens in, by id, as the body names them. */
export function channelsText(value: unknown): string | null {
  const channels = list(value);
  if (channels.length === 0) return null;
  return channels
    .map((c) => String(c['name'] ?? c['channelId']) + (c['default'] === true ? ' (default)' : ''))
    .join(', ');
}

/** What is written back: "Comments its result · the team reviews it first · on success: Close it". */
export function resultsText(value: unknown): string | null {
  if (typeof value !== 'object' || value === null) return null;
  const results = value as Partial<TriggerResults>;
  const actions = (when: string, items: readonly TriggerAction[] | undefined) =>
    items && items.length > 0 ? [`${when}: ${items.map(actionText).join(', ')}`] : [];
  const parts = [
    results.comment ? 'Comments its result on the issue' : 'Writes no comment',
    ...(results.review ? ['The team reviews it first'] : []),
    ...actions('On success', results.onSuccess),
    ...actions('On failure', results.onFailure),
  ];
  return parts.join('\n');
}
