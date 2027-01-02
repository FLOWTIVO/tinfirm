import type { RunnerHost, RunnerHostProblem } from '../../api/generated/models';
import type { Tone } from '../place/state-text';
import { formatDay } from '../time';
import { plural } from '../words';

/**
 * Whether a company host takes turns now: online, not draining, and reporting no problem
 * (ADR-0117). Its runner version decides nothing (ADR-0109): every host that speaks runner
 * protocol 2 has the always-on model proxy.
 */
export function takesTurns(host: RunnerHost): boolean {
  return host.online && !host.draining && !host.problems?.length;
}

/** What a host's problem code means, in words; the host's own message follows it. */
export const HOST_PROBLEM_LABELS: Record<RunnerHostProblem['code'], string> = {
  VM_DRIVER_NO_VM: 'Its VM driver can make no VM',
};

/** Where a host stands among the others: one that reports a problem comes first. */
export type HostStanding = 'NEEDS_YOU' | 'ONLINE' | 'OFFLINE';

/** How a host stands, for the last line of its row and under its name. */
export interface HostState {
  readonly standing: HostStanding;
  readonly tone: Tone;
  /** "Online", "Takes no runs". */
  readonly word: string;
  /** What about it: "3 of 8 runs now", "since 2 Dec". */
  readonly text: string;
}

/** How a host stands: a problem it reports (ADR-0117) needs somebody while it is online. */
export function hostState(host: RunnerHost): HostState {
  if (!host.online) {
    return {
      standing: 'OFFLINE',
      tone: 'muted',
      word: 'Offline',
      text: host.lastSeenAt ? `since ${formatDay(host.lastSeenAt)}` : 'not connected yet',
    };
  }
  const problem = host.problems?.[0];
  if (problem) {
    return {
      standing: 'NEEDS_YOU',
      tone: 'human',
      word: 'Takes no runs',
      text: HOST_PROBLEM_LABELS[problem.code] ?? problem.code,
    };
  }
  if (host.draining) {
    return {
      standing: 'ONLINE',
      tone: 'muted',
      word: 'Stopping',
      text: host.activeRuns
        ? `after ${plural(host.activeRuns, 'run')}, takes no new ones`
        : 'takes no new runs',
    };
  }
  return { standing: 'ONLINE', tone: 'good', word: 'Online', text: `${hostRuns(host)} runs now` };
}

/** "3 of 8": the runs at work of those it takes at a time. */
export function hostRuns(host: RunnerHost): string {
  return `${host.activeRuns} of ${host.maxConcurrentRuns}`;
}

const SYSTEMS: Record<string, string> = { linux: 'Linux', darwin: 'macOS', windows: 'Windows' };

/** "Linux · version 1.0.3"; empty before its first hello. */
export function hostKind(host: RunnerHost): string {
  return [
    host.os ? (SYSTEMS[host.os] ?? host.os) : '',
    host.version ? `version ${host.version}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** "build-01.acme.test, linux/amd64": the machine it runs on; empty before its first hello. */
export function hostMachine(host: RunnerHost): string {
  const platform = [host.os, host.arch].filter(Boolean).join('/');
  return [host.hostname ?? '', platform].filter(Boolean).join(', ');
}
