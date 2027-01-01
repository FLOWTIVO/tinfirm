import { joinWords } from '../../../shared/words';
import type { RunPhase } from '../../../api/run-events';
import { rowTarget, sameVerb } from './transcript-items';
import {
  type ActivityItem,
  groupActivity,
  type ToolItem,
  type TranscriptItem,
  type TranscriptRowItem,
} from './transcript-model';

/** How long after the start something happened: "0:12", "1:02:05". */
export function clockBetween(start: number, at: number): string | null {
  if (!Number.isFinite(start) || !Number.isFinite(at)) return null;
  const s = Math.max(0, Math.floor((at - start) / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  return hours > 0 ? `${hours}:${two(minutes)}:${two(s % 60)}` : `${minutes}:${two(s % 60)}`;
}

/** As short as a header needs it: "42 s", "3 min", "1 h 5 min". */
export function shortDuration(ms: number): string | null {
  if (!Number.isFinite(ms)) return null;
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const min = Math.round(s / 60);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}

/** The last lines of an output that say something, where its result stands. */
export function lastLines(output: string | null, count: number): string | null {
  const lines = (output ?? '')
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0);
  return lines.length > 0 ? lines.slice(-count).join('\n') : null;
}

/** The first places some calls worked on: "src/a.ts, src/b.ts and 7 more". */
export function placesOf(tools: readonly ToolItem[]): string | null {
  const places = [...new Set(tools.map((t) => t.locations[0]?.path ?? rowTarget(t)))];
  if (places.length === 0) return null;
  const shown = places.slice(0, places.length > 3 ? 2 : 3);
  const more = places.length - shown.length;
  return joinWords(more > 0 ? [...shown, `${more} more`] : shown);
}

/** Calls of the same kind, and log lines among themselves, are one step. */
function together(one: ActivityItem, next: ActivityItem): boolean {
  if (one.kind !== 'tool' || next.kind !== 'tool') return one.kind === next.kind;
  return sameVerb(one, next);
}

/**
 * The steps of a run, from the rows of its transcript: a phase of the run is a step only where it
 * says something of its own, since the bars above the steps show the phases.
 */
export function runSteps(
  items: readonly TranscriptItem[],
  previous: readonly TranscriptRowItem[] = [],
): TranscriptRowItem[] {
  return groupActivity(
    items.filter((i) => i.kind !== 'status' || !!i.message || i.phase === 'cancelling'),
    previous,
    together,
  );
}

/** What a run goes through, as its reader follows it, and the runner's phases of each. */
const STAGES: readonly { readonly label: string; readonly phases: readonly RunPhase[] }[] = [
  { label: 'Preparing', phases: ['preparing', 'cloning', 'starting'] },
  { label: 'Working', phases: ['running'] },
  { label: 'Pushing', phases: ['finalizing', 'pushing'] },
];

export interface RunStage {
  readonly label: string;
  readonly state: 'done' | 'current' | 'todo';
}

/** The stages with where the run is now; none before the runner said a phase, or while cancelling. */
export function runStages(phase: RunPhase | null): RunStage[] {
  const at = STAGES.findIndex((s) => phase !== null && s.phases.includes(phase));
  if (at < 0) return [];
  return STAGES.map(({ label }, i) => ({
    label,
    state: i < at ? 'done' : i === at ? 'current' : 'todo',
  }));
}
