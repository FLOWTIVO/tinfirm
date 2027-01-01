import {
  lucideBan,
  lucideKeyRound,
  lucidePencilLine,
  lucideShieldAlert,
  lucideTrendingUp,
} from '@ng-icons/lucide';
import type {
  RunFinding,
  RunFindingSeverity,
  RunFindingStatus,
  RunReviewJob,
} from '../../../api/generated/models';
import type { Tone } from '../../../shared/place/state-text';

/**
 * The words of the security review of runs (ADR-0125): a finding's severity and status, a job's
 * status and the list's filters as the URL keeps them. Pure functions, tested as tables.
 */

export const SEVERITIES: readonly RunFindingSeverity[] = ['HIGH', 'MEDIUM', 'LOW'];
export const STATUSES: readonly RunFindingStatus[] = ['OPEN', 'CONFIRMED', 'FALSE_POSITIVE'];

export const SEVERITY_LABELS: Record<RunFindingSeverity, string> = {
  HIGH: 'High',
  MEDIUM: 'Medium',
  LOW: 'Low',
};

/** The colour beside a severity's word; neither orange nor green, which say who must act. */
export const SEVERITY_TONES: Record<RunFindingSeverity, Tone> = {
  HIGH: 'fail',
  MEDIUM: 'warn',
  LOW: 'muted',
};

export const STATUS_LABELS: Record<RunFindingStatus, string> = {
  OPEN: 'Open',
  CONFIRMED: 'Confirmed',
  FALSE_POSITIVE: 'Not a problem',
};

/** The icon of each rule, which the pages provide (`RULE_GLYPHS`). */
const RULE_ICONS: Readonly<Record<string, string>> = {
  'denied-tools': 'lucideBan',
  'access-requests': 'lucideKeyRound',
  'tool-volume': 'lucideTrendingUp',
  'unusual-write': 'lucidePencilLine',
};
export const RULE_GLYPHS = {
  lucideBan,
  lucideKeyRound,
  lucidePencilLine,
  lucideShieldAlert,
  lucideTrendingUp,
};

export function ruleIcon(ruleId: string): string {
  return RULE_ICONS[ruleId] ?? 'lucideShieldAlert';
}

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
export const JOB_PERIODS = [
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
  { value: '365', label: 'Year' },
] as const;

/**
 * The period of a job: `days` back from a minute ago. The server takes only a period that has
 * ended, by its own clock, so the end is not this browser's exact now.
 */
export function jobPeriod(days: number, now: Date = new Date()): { from: string; to: string } {
  const to = new Date(now.getTime() - 60_000);
  const from = new Date(to.getTime() - days * 86_400_000);
  return { from: from.toISOString(), to: to.toISOString() };
}

/** The list's filters; an absent one filters nothing, but the list is of one status at a time. */
export interface FindingFilters {
  readonly status: RunFindingStatus;
  readonly severity?: RunFindingSeverity;
  readonly agentId?: string;
  readonly ruleId?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RULE = /^[a-z0-9-]{1,64}$/;

/** The filters a URL's query names, the open findings without one; what the API would refuse is left out. */
export function filtersFromQuery(query: {
  status?: string;
  severity?: string;
  agentId?: string;
  ruleId?: string;
}): FindingFilters {
  return {
    status: STATUSES.find((s) => s === query.status) ?? 'OPEN',
    severity: SEVERITIES.find((s) => s === query.severity),
    agentId: query.agentId && UUID.test(query.agentId) ? query.agentId : undefined,
    ruleId: query.ruleId && RULE.test(query.ruleId) ? query.ruleId : undefined,
  };
}

/** The query of the filters; null removes a parameter that is set. */
export function filtersToQuery(filters: FindingFilters): Record<string, string | null> {
  return {
    status: filters.status === 'OPEN' ? null : filters.status,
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

/** Whether the list is narrowed beyond its status, which its pills show. */
export function anyFilter(filters: FindingFilters): boolean {
  return !!(filters.severity || filters.agentId || filters.ruleId);
}

/** What a finding names its agent: the name now, else its short id. */
export function agentLabel(finding: Pick<RunFinding, 'agentId' | 'agentName'>): string {
  return finding.agentName || `Agent ${finding.agentId.slice(0, 8)}`;
}
