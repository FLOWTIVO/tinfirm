import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

const DIVISIONS: { amount: number; unit: Intl.RelativeTimeFormatUnit }[] = [
  { amount: 60, unit: 'second' },
  { amount: 60, unit: 'minute' },
  { amount: 24, unit: 'hour' },
  { amount: 7, unit: 'day' },
  { amount: 4.34524, unit: 'week' },
  { amount: 12, unit: 'month' },
  { amount: Number.POSITIVE_INFINITY, unit: 'year' },
];

const relativeFormat = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const absoluteFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function formatRelative(date: Date, now: Date = new Date()): string {
  let duration = (date.getTime() - now.getTime()) / 1000;
  for (const division of DIVISIONS) {
    if (Math.abs(duration) < division.amount) {
      return relativeFormat.format(Math.round(duration), division.unit);
    }
    duration /= division.amount;
  }
  return absoluteFormat.format(date);
}

const clockFormat = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
const dayClockFormat = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

/** "14:12" today, "Sep 26, 14:12" on another day. */
export function formatClock(date: Date, now: Date = new Date()): string {
  return date.toDateString() === now.toDateString()
    ? clockFormat.format(date)
    : dayClockFormat.format(date);
}

const weekdayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
const shortDayFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

/** As short as a row needs it: "now", "5 min", "09:40" today, "Yesterday", "Wed", "Sep 26". */
export function formatShort(date: Date, now: Date = new Date()): string {
  const minutes = Math.round((now.getTime() - date.getTime()) / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes} min`;
  const midnight = (day: Date) => new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const days = Math.round((midnight(now).getTime() - midnight(date).getTime()) / 86_400_000);
  if (days === 0) return clockFormat.format(date);
  if (days === 1) return 'Yesterday';
  if (days < 7) return weekdayFormat.format(date);
  return date.getFullYear() === now.getFullYear()
    ? shortDayFormat.format(date)
    : dayFormat.format(date);
}

const dayFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

/** "Oct 1, 2026": the day of a timestamp, without the time. */
export function formatDay(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dayFormat.format(date);
}

export function formatAbsolute(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : absoluteFormat.format(date);
}

/**
 * A timestamp shown relative ("3 hours ago"), as a clock time ("14:12"), as its day ("Oct 1,
 * 2026") or in short for a row ("5 min", "Yesterday"), with the exact time on hover and for machines.
 */
@Component({
  selector: 'app-time',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<time class="tabular-nums" [attr.datetime]="value()" [title]="absolute()">{{
    text()
  }}</time>`,
})
export class Time {
  readonly value = input.required<string>();
  readonly mode = input<'relative' | 'absolute' | 'clock' | 'day' | 'short'>('relative');

  private readonly date = computed(() => new Date(this.value()));
  protected readonly absolute = computed(() => formatAbsolute(this.value()));
  protected readonly text = computed(() => {
    const date = this.date();
    if (Number.isNaN(date.getTime())) return this.value();
    switch (this.mode()) {
      case 'absolute':
        return this.absolute();
      case 'clock':
        return formatClock(date);
      case 'day':
        return dayFormat.format(date);
      case 'short':
        return formatShort(date);
      default:
        return formatRelative(date);
    }
  });
}
