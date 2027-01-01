import type { SpendDimension, SpendRow, SpendSource } from '../../../api/generated/models';
import { isoDay } from '../../../shared/governance-labels';

/** What the spend pages ask for, and the words of their answer. Pure functions, tested as tables. */

export type Bucket = 'DAY' | 'WEEK' | 'MONTH';

/** The filters as the form holds them; empty is no filter. */
export interface SpendFilters {
  payerId: string;
  actorId: string;
  agentId: string;
  triggerId: string;
  model: string;
  source: string;
}

export const NO_FILTERS: SpendFilters = {
  payerId: '',
  actorId: '',
  agentId: '',
  triggerId: '',
  model: '',
  source: '',
};

export const SPEND_SOURCES: readonly SpendSource[] = ['GATEWAY', 'RELAY', 'SUBSCRIPTION'];

/** The filters a query sends: only those set, the model trimmed (the package 6 contract, §5.2). */
export function filterParams(f: SpendFilters): Partial<SpendFilters> & { source?: SpendSource } {
  const params: Record<string, string> = {};
  for (const key of ['payerId', 'actorId', 'agentId', 'triggerId', 'source'] as const) {
    if (f[key]) params[key] = f[key];
  }
  if (f.model.trim()) params['model'] = f.model.trim();
  return params as Partial<SpendFilters> & { source?: SpendSource };
}

/** How many filters are set. */
export function filterCount(f: SpendFilters): number {
  return Object.keys(filterParams(f)).length;
}

/** The day `days` after an ISO day. */
export function addDays(day: string, days: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return isoDay(new Date(y, m - 1, d + days));
}

const parse = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', options);
const DAY_MONTH = format({ day: 'numeric', month: 'short' });
const DAY_MONTH_YEAR = format({ day: 'numeric', month: 'short', year: 'numeric' });
const DAY_LONG_MONTH = format({ day: 'numeric', month: 'long' });
const WEEKDAY = format({ weekday: 'short', day: 'numeric', month: 'long' });
const MONTH = format({ month: 'long' });
const MONTH_YEAR = format({ month: 'long', year: 'numeric' });

/**
 * The days from `from` until `to` (not included) in words, up to today: "1 to 15 December",
 * "28 Nov to 15 Dec", "1 Nov 2025 to 31 Jan 2026".
 */
export function rangePhrase(from: string, to: string, today: string): string {
  const last = addDays(to, -1);
  const end = from <= today && today < last ? today : last;
  if (end <= from) return DAY_LONG_MONTH.format(parse(from));
  const a = parse(from);
  const b = parse(end);
  if (from.slice(0, 7) === end.slice(0, 7)) return `${a.getDate()} to ${DAY_LONG_MONTH.format(b)}`;
  const short = from.slice(0, 4) === end.slice(0, 4) ? DAY_MONTH : DAY_MONTH_YEAR;
  return `${short.format(a)} to ${short.format(b)}`;
}

/** A period's row by its first day: "Tue 15 December", "Week of 14 December", "December 2026". */
export function periodPhrase(day: string, bucket: Bucket): string {
  const date = parse(day);
  if (Number.isNaN(date.getTime())) return day;
  if (bucket === 'MONTH') return MONTH_YEAR.format(date);
  return bucket === 'WEEK'
    ? `Week of ${DAY_LONG_MONTH.format(date)}`
    : WEEKDAY.format(date).replace(',', '');
}

/** What one column of a range stands for: days of up to ten weeks, then weeks, then months. */
export function bucketOf(from: string, to: string): Bucket {
  const days = Math.round((parse(to).getTime() - parse(from).getTime()) / 86_400_000);
  return days <= 70 ? 'DAY' : days <= 300 ? 'WEEK' : 'MONTH';
}

/** The first day of the bucket a day is in, as the server cuts them: a week starts on a Monday. */
function bucketStart(day: string, bucket: Bucket): string {
  if (bucket === 'DAY') return day;
  if (bucket === 'MONTH') return `${day.slice(0, 7)}-01`;
  return addDays(day, -((parse(day).getDay() + 6) % 7));
}

/** Every bucket of a range up to today, also those in which nothing was spent. */
export function bucketsOf(from: string, to: string, bucket: Bucket, today: string): string[] {
  const last = addDays(to, -1);
  const end = from <= today && today < last ? today : last;
  const days: string[] = [];
  let day = bucketStart(from, bucket);
  while (day <= end && days.length < 400) {
    days.push(day);
    day =
      bucket === 'MONTH'
        ? isoDay(new Date(+day.slice(0, 4), +day.slice(5, 7), 1))
        : addDays(day, bucket === 'WEEK' ? 7 : 1);
  }
  return days;
}

/** A column's name under the chart: "8 Dec", or "December". */
export function columnPhrase(day: string, bucket: Bucket): string {
  return bucket === 'MONTH' ? MONTH.format(parse(day)) : DAY_MONTH.format(parse(day));
}

/** A row's own value, by which the rows of a second grouping find the one they are part of. */
export function rowKey(row: SpendRow): string {
  const key = row.keys[0];
  return key?.folded ? `folded:${key.personPrincipalId ?? ''}` : (key?.id ?? '');
}

/** What a row opens: its own spend, grouped by what comes next to ask. */
export function nextGrouping(
  dimension: SpendDimension,
  manages: boolean,
): { filter: keyof SpendFilters; by: SpendDimension } | null {
  switch (dimension) {
    case 'payer':
      return { filter: 'payerId', by: 'agent' };
    case 'agent':
      return { filter: 'agentId', by: manages ? 'payer' : 'model' };
    case 'trigger':
      return { filter: 'triggerId', by: 'period' };
    case 'model':
      return { filter: 'model', by: 'agent' };
    default:
      return null;
  }
}
