import type { RunsStop } from '../api/generated/models';
import { dayPhrase } from './audit-event-view';
import { formatClock, formatShort } from './time';

const weekday = new Intl.DateTimeFormat('en', { weekday: 'long' });
const WEEK = 7 * 24 * 60 * 60_000;

/** When a switch was pulled: "5 min ago", "today at 10:04", "yesterday", "on Monday", "on 5 Oct". */
export function pulledWhen(since: string, now: Date = new Date()): string {
  const date = new Date(since);
  if (Number.isNaN(date.getTime())) return since;
  const ago = now.getTime() - date.getTime();
  if (ago < 30_000) return 'just now';
  if (ago < 59.5 * 60_000) return `${formatShort(date, now)} ago`;
  const day = dayPhrase(date, now);
  if (day === 'today') return `today at ${formatClock(date, now)}`;
  return day !== 'yesterday' && ago < WEEK - WEEK / 7 ? `on ${weekday.format(date)}` : day;
}

/** "Paused by Adam Admin yesterday: “a leaked key”": who pulled a switch, when and why, if known. */
export function pulledSentence(
  verb: string,
  since: string | null | undefined,
  by: string | null | undefined,
  reason: string | null | undefined,
): string {
  const text = [verb, by && `by ${by}`, since && pulledWhen(since)].filter(Boolean).join(' ');
  return reason ? `${text}: “${reason}”` : text;
}

/** "Alice Analyst, 2 min ago: “a leaked key”": the line over every page while all is stopped. */
export function stoppedBy(stop: RunsStop): string {
  const who = stop.byName ? `${stop.byName}, ` : '';
  const text = `${who}${pulledWhen(stop.stoppedAt)}: “${stop.reason}”`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The words as a whole sentence: a reason that ends with its own full stop needs no other. */
export function ended(text: string): string {
  return /[.!?]”$/.test(text) ? text : `${text}.`;
}
