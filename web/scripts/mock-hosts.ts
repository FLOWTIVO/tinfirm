import type { RunnerHost, RunnerHostPoolChange } from '../src/app/api/generated/models';
import { aPersonalRunnerHost, aPoolRunnerHost, aRunnerHost } from '../src/app/testing/fixtures';

/** The time the given minutes before now, as the API writes it. */
function ago(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

/** A week of ready sandboxes from now, in UTC: four on working days from 08:00 to 18:00, else one. */
function week(): RunnerHostPoolChange[] {
  const count = (at: Date) => {
    const working = at.getUTCDay() > 0 && at.getUTCDay() < 6;
    return working && at.getUTCHours() >= 8 && at.getUTCHours() < 18 ? 4 : 1;
  };
  const now = new Date();
  const changes: RunnerHostPoolChange[] = [{ at: now.toISOString(), readyTarget: count(now) }];
  const hour = new Date(now);
  hour.setUTCMinutes(0, 0, 0);
  for (let i = 1; i < 7 * 24; i++) {
    const at = new Date(hour.getTime() + i * 3_600_000);
    const readyTarget = count(at);
    if (readyTarget !== changes[changes.length - 1].readyTarget)
      changes.push({ at: at.toISOString(), readyTarget });
  }
  return changes;
}

const WEEK = week();
const isolation = { level: 'VM_JAIL', gvisor: false, hardened: 'YES', stated: false } as const;
const pooled = aPoolRunnerHost().pool!;

/** A runner host in each state its list and page show, and one of the reader's own. */
export const HOSTS: readonly RunnerHost[] = [
  aPoolRunnerHost({
    id: 'host-build-02',
    name: 'build-02',
    version: '1.0.3',
    hostname: 'build-02.acme.test',
    activeRuns: 0,
    maxConcurrentRuns: 6,
    desiredMaxConcurrentRuns: 6,
    isolation,
    problems: [
      {
        code: 'VM_DRIVER_NO_VM',
        message: '/dev/kvm: permission denied for the user tinfirm',
      },
    ],
    problemsSince: ago(95),
    pool: { ...pooled, settings: null, next: null, readyTarget: 0, week: [], status: null },
  }),
  aPoolRunnerHost({
    id: 'host-build-01',
    name: 'build-01',
    version: '1.0.3',
    hostname: 'build-01.acme.test',
    activeRuns: 3,
    maxConcurrentRuns: 8,
    desiredMaxConcurrentRuns: 8,
    maxConcurrentRunsCeiling: 12,
    isolation,
    pool: {
      ...pooled,
      settings: {
        zone: 'UTC',
        readyDefault: 1,
        windows: [
          { days: ['MON', 'TUE', 'WED', 'THU', 'FRI'], from: '08:00', to: '18:00', ready: 4 },
        ],
      },
      maxReadyCeiling: 8,
      readyTarget: WEEK[0].readyTarget,
      next: WEEK[1],
      week: WEEK,
      status: {
        ready: 4,
        starting: 0,
        busy: 3,
        coldStartP90Seconds: 95,
        servedReady: 41,
        servedCold: 3,
        reportedAt: ago(1),
      },
    },
  }),
  aRunnerHost({
    id: 'host-build-00',
    name: 'build-00',
    version: '0.9.1',
    hostname: 'build-00.acme.test',
    online: false,
    activeRuns: 0,
    lastSeenAt: ago(13 * 24 * 60),
  }),
  aPersonalRunnerHost({
    name: 'alice-laptop',
    version: '1.0.3',
    hostname: 'alice-laptop.local',
    activeRuns: 1,
    maxConcurrentRuns: 2,
    maxConcurrentRunsCeiling: 4,
    desiredMaxConcurrentRuns: 2,
  }),
];
