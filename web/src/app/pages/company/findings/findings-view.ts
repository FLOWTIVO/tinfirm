import type {
  RunFinding,
  RunFindingSeverity,
  RunFindingStatus,
  RunReviewJob,
} from '../../../api/generated/models';
import { capitalised } from '../../../shared/words';

/**
 * The words of the security review of runs (ADR-0125): a finding's severity and status, a job's
 * status, the list's filters as the URL keeps them, and a finding's facts as rows. Pure functions,
 * tested as tables.
 */

export const SEVERITIES: readonly RunFindingSeverity[] = ['HIGH', 'MEDIUM', 'LOW'];
export const STATUSES: readonly RunFindingStatus[] = ['OPEN', 'CONFIRMED', 'FALSE_POSITIVE'];

export const SEVERITY_LABELS: Record<RunFindingSeverity, string> = {
  HIGH: 'High',
  MEDIUM: 'Medium',
  LOW: 'Low',
};

/**
 * The chip of a severity: never by colour alone, the label says it. On the card's own background, so
 * that its text keeps its contrast wherever the chip sits (the list's card, the page's header).
 */
export const SEVERITY_TONES: Record<RunFindingSeverity, string> = {
  HIGH: 'border-destructive/40 bg-card text-destructive',
  MEDIUM: 'border-warning/40 bg-card text-warning',
  LOW: 'bg-card text-muted-foreground',
};

export const STATUS_LABELS: Record<RunFindingStatus, string> = {
  OPEN: 'Open',
  CONFIRMED: 'Confirmed',
  FALSE_POSITIVE: 'False positive',
};

export const STATUS_TONES: Record<RunFindingStatus, string> = {
  OPEN: 'border-warning/40 bg-card text-warning',
  CONFIRMED: 'border-destructive/40 bg-card text-destructive',
  FALSE_POSITIVE: 'bg-card text-muted-foreground',
};

export const JOB_STATUS_LABELS: Record<RunReviewJob['status'], string> = {
  QUEUED: 'Queued',
  RUNNING: 'Running',
  DONE: 'Done',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
};

/** Whether a job is still to finish: the page reads the jobs again while one is. */
export function jobActive(job: Pick<RunReviewJob, 'status'>): boolean {
  return job.status === 'QUEUED' || job.status === 'RUNNING';
}

/** The periods a rule is run over, in days back from now. */
export const JOB_PERIODS: readonly { days: number; label: string }[] = [
  { days: 30, label: 'Last 30 days' },
  { days: 90, label: 'Last 90 days' },
  { days: 365, label: 'Last 365 days' },
];

/**
 * The period of a job: `days` back from a minute ago. The server takes only a period that has
 * ended, by its own clock, so the end is not this browser's exact now.
 */
export function jobPeriod(days: number, now: Date = new Date()): { from: string; to: string } {
  const to = new Date(now.getTime() - 60_000);
  const from = new Date(to.getTime() - days * 86_400_000);
  return { from: from.toISOString(), to: to.toISOString() };
}

/** The list's filters; an absent one filters nothing. */
export interface FindingFilters {
  readonly status?: RunFindingStatus;
  readonly severity?: RunFindingSeverity;
  readonly agentId?: string;
  readonly ruleId?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RULE = /^[a-z0-9-]{1,64}$/;

/** The filters a URL's query names; whatever the API would refuse is left out. */
export function filtersFromQuery(query: {
  status?: string;
  severity?: string;
  agentId?: string;
  ruleId?: string;
}): FindingFilters {
  return {
    status: STATUSES.find((s) => s === query.status),
    severity: SEVERITIES.find((s) => s === query.severity),
    agentId: query.agentId && UUID.test(query.agentId) ? query.agentId : undefined,
    ruleId: query.ruleId && RULE.test(query.ruleId) ? query.ruleId : undefined,
  };
}

/** The query of the filters; null removes a parameter that is set. */
export function filtersToQuery(filters: FindingFilters): Record<string, string | null> {
  return {
    status: filters.status ?? null,
    severity: filters.severity ?? null,
    agentId: filters.agentId ?? null,
    ruleId: filters.ruleId ?? null,
  };
}

export function sameFilters(a: FindingFilters, b: FindingFilters): boolean {
  return (
    a.status === b.status &&
    a.severity === b.severity &&
    a.agentId === b.agentId &&
    a.ruleId === b.ruleId
  );
}

export function anyFilter(filters: FindingFilters): boolean {
  return !!(filters.status || filters.severity || filters.agentId || filters.ruleId);
}

/** One fact of a finding: a label and its value, or its values as a list. */
export interface FactRow {
  readonly key: string;
  readonly label: string;
  readonly value?: string;
  readonly items?: readonly string[];
}

/** "deniedTools" and "denied_tools" as "Denied tools". */
export function factLabel(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase();
  return capitalised(words) || key;
}

function factText(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(factText).join(', ');
  return Object.entries(value as Record<string, unknown>)
    .map(([key, inner]) => `${factLabel(key).toLowerCase()}: ${factText(inner)}`)
    .join(', ');
}

/**
 * A finding's facts as rows, in the order the rule gave them: a list as a list, an object's fields
 * as a list of "label: value", anything else as text. The rule decides the keys, so nothing here
 * knows them.
 */
export function factRows(facts: RunFinding['facts'] | null | undefined): FactRow[] {
  return Object.entries(facts ?? {}).map(([key, value]) => {
    const label = factLabel(key);
    if (Array.isArray(value)) return { key, label, items: value.map(factText) };
    if (value !== null && typeof value === 'object') {
      return {
        key,
        label,
        items: Object.entries(value as Record<string, unknown>).map(
          ([inner, v]) => `${factLabel(inner)}: ${factText(v)}`,
        ),
      };
    }
    return { key, label, value: factText(value) };
  });
}

/** What a finding names its agent: the name now, else its short id. */
export function agentLabel(finding: Pick<RunFinding, 'agentId' | 'agentName'>): string {
  return finding.agentName || `Agent ${finding.agentId.slice(0, 8)}`;
}
