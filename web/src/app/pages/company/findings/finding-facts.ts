import type { RunFinding } from '../../../api/generated/models';
import { formatCount } from '../../../shared/governance-labels';
import { formatAbsolute } from '../../../shared/time';
import { capitalised, plural } from '../../../shared/words';

/** One fact of a finding: a label and its value, or its values as a list. */
export interface FactRow {
  readonly key: string;
  readonly label: string;
  readonly value?: string;
  readonly items?: readonly string[];
}

/** The facts the rules of today keep (`RunRules`), where their key does not say it. */
const LABELS: Readonly<Record<string, string>> = {
  threshold: 'The rule’s limit',
  repositoryIds: 'Repositories',
  subjectSystemId: 'What it was about is on',
  usual95thPercentile: 'At most, in 95 of 100 runs',
  timesThe95thPercentile: 'Times what 95 of 100 runs make',
  factor: 'Times the usual',
  baselineRuns: 'Earlier runs to compare with',
  firstAt: 'First',
  lastAt: 'Last',
};

/** Why a tool was refused (`deniedTools`' step). */
const STEPS: Readonly<Record<string, string>> = {
  AGENT: 'not one of the agent’s tools',
  SETTINGS: 'switched off in the settings',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** The name of a system by its id; null for one that is gone or was not read. */
export type SystemName = (id: string) => string | null;

/** "deniedTools" and "denied_tools" as "Denied tools". */
export function factLabel(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase();
  return LABELS[key] ?? (capitalised(words) || key);
}

const isSystem = (key: string) => /systemId$/i.test(key);

function factText(value: unknown, systemName: SystemName, key = ''): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return formatCount(value);
  if (typeof value === 'string') {
    if (isSystem(key)) return systemName(value) ?? `system ${value.slice(0, 8)}`;
    if (MOMENT.test(value)) return formatAbsolute(value);
    return UUID.test(value) ? value.slice(0, 8) : value;
  }
  if (Array.isArray(value)) return value.map((one) => factText(one, systemName)).join(', ');
  return itemText(value as Record<string, unknown>, systemName);
}

/** "delete_issue on Jira, not one of the agent’s tools, 3 calls": a tool or a system a rule lists. */
function itemText(item: Record<string, unknown>, systemName: SystemName): string {
  const { tool, systemId, tools, step, calls, flags, unconfirmedEffect, ...rest } = item;
  const system = systemId == null ? '' : factText(systemId, systemName, 'systemId');
  const named = [tool ?? tools].flat().filter((name) => name != null);
  const what = named.join(', ');
  return [
    what && system ? `${what} on ${system}` : what || system,
    typeof step === 'string' ? (STEPS[step] ?? step.toLowerCase()) : '',
    typeof calls === 'number' ? plural(calls, 'call') : '',
    Array.isArray(flags) && flags.length > 0 ? `flagged: ${flags.join(', ')}` : '',
    unconfirmedEffect === true ? 'nobody confirmed what it does' : '',
    ...Object.entries(rest).map(
      ([key, value]) => `${factLabel(key).toLowerCase()}: ${factText(value, systemName, key)}`,
    ),
  ]
    .filter(Boolean)
    .join(', ');
}

/**
 * A finding's facts as rows, in the order its rule gave them: a list as a list, an object's fields
 * as a list of "label: value", anything else as text. The rule decides the keys: one that has no
 * words here reads as its key does. Systems go by their names, moments by the reader's clock.
 */
export function factRows(
  facts: RunFinding['facts'] | null | undefined,
  systemName: SystemName = () => null,
): FactRow[] {
  return Object.entries(facts ?? {}).map(([key, value]) => {
    const label = factLabel(key);
    if (Array.isArray(value)) {
      return { key, label, items: value.map((one) => factText(one, systemName)) };
    }
    if (value !== null && typeof value === 'object') {
      return {
        key,
        label,
        items: Object.entries(value as Record<string, unknown>).map(
          ([inner, v]) => `${factLabel(inner)}: ${factText(v, systemName, inner)}`,
        ),
      };
    }
    return { key, label, value: factText(value, systemName, key) };
  });
}

/** Whether a finding's facts name a system, so that the systems' names are needed. */
export function namesSystem(facts: RunFinding['facts'] | null | undefined): boolean {
  return /"(s|subjectS)ystemId":/.test(JSON.stringify(facts ?? {}));
}
