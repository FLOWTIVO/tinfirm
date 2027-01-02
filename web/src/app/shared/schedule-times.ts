import { type Cron, parseCron } from './cron';

/** How often a schedule fires, as a form asks it; a cron these cannot say is `CUSTOM`. */
export type ScheduleEvery = 'DAY' | 'WEEK' | 'MONTH' | 'CUSTOM';

/** A schedule without cron: a time of every day, of some days of the week, or of a day of the month. */
export interface ScheduleTimes {
  readonly every: Exclude<ScheduleEvery, 'CUSTOM'>;
  /** "07:00". */
  readonly time: string;
  /** 0 (Sunday) to 6: the days of a week. */
  readonly weekdays: readonly number[];
  /** 1 to 31: the day of a month. */
  readonly day: number;
}

/** From Monday, as a week is read. */
export const WEEK: readonly {
  readonly day: number;
  readonly short: string;
  readonly name: string;
}[] = [
  { day: 1, short: 'Mo', name: 'Monday' },
  { day: 2, short: 'Tu', name: 'Tuesday' },
  { day: 3, short: 'We', name: 'Wednesday' },
  { day: 4, short: 'Th', name: 'Thursday' },
  { day: 5, short: 'Fr', name: 'Friday' },
  { day: 6, short: 'Sa', name: 'Saturday' },
  { day: 0, short: 'Su', name: 'Sunday' },
];

const two = (n: number) => String(n).padStart(2, '0');

function timeOf({ minutes, hours }: Cron): string | null {
  return minutes.length === 1 && hours.length === 1 ? `${two(hours[0])}:${two(minutes[0])}` : null;
}

/** What a cron says in these words; null where it says more than they can. */
export function timesOf(expression: string): ScheduleTimes | null {
  const parsed = parseCron(expression);
  if ('error' in parsed) return null;
  const { cron } = parsed;
  const time = timeOf(cron);
  if (!time || cron.months.size !== 12) return null;
  const everyWeekday = cron.weekdays.size === 7;
  if (cron.days.size === 31) {
    return {
      every: everyWeekday ? 'DAY' : 'WEEK',
      time,
      weekdays: everyWeekday ? [1, 2, 3, 4, 5] : [...cron.weekdays],
      day: 1,
    };
  }
  if (!everyWeekday || cron.days.size !== 1) return null;
  return { every: 'MONTH', time, weekdays: [1, 2, 3, 4, 5], day: [...cron.days][0] };
}

/** The cron of a schedule in words. */
export function cronOf({ every, time, weekdays, day }: ScheduleTimes): string {
  const [hour, minute] = time.split(':').map(Number);
  const at = `${minute || 0} ${hour || 0}`;
  switch (every) {
    case 'DAY':
      return `${at} * * *`;
    case 'WEEK':
      return `${at} * * ${[...new Set(weekdays)].sort((a, b) => a - b).join(',')}`;
    case 'MONTH':
      return `${at} ${day} * *`;
  }
}
