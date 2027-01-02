import type { RunnerHost } from '../../api/generated/models';
import { aPersonalRunnerHost, aRunnerHost } from '../../testing/fixtures';
import { formatDay } from '../time';
import { hostKind, hostMachine, hostState, takesTurns } from './runner-host-view';

const PROBLEM = { code: 'VM_DRIVER_NO_VM', message: 'the table is missing' } as const;

describe('a runner host’s words', () => {
  it.each<[string, Partial<RunnerHost>, boolean]>([
    ['online', {}, true],
    ['offline', { online: false }, false],
    ['draining', { draining: true }, false],
    // ADR-0117: a host that reports a problem takes none.
    ['reporting a problem', { problems: [PROBLEM] }, false],
    ['reporting no problem', { problems: [] }, true],
    // Its version decides nothing, low or high (ADR-0109).
    ['online with runner 0.0.1', { version: '0.0.1' }, true],
    ['online with runner 9.9.9', { version: '9.9.9' }, true],
  ])('takes turns when %s: %s', (_, overrides, takes) => {
    expect(takesTurns(aRunnerHost(overrides))).toBe(takes);
  });

  const SEEN = '2026-10-05T09:00:00Z';
  it.each<[string, Partial<RunnerHost>, string, string]>([
    ['online', { activeRuns: 1, maxConcurrentRuns: 2 }, 'ONLINE', 'Online 1 of 2 runs now'],
    [
      'reporting a problem',
      { problems: [PROBLEM] },
      'NEEDS_YOU',
      'Takes no runs Its VM driver can make no VM',
    ],
    [
      'draining with runs',
      { draining: true, activeRuns: 2 },
      'ONLINE',
      'Stopping after 2 runs, takes no new ones',
    ],
    ['drained', { draining: true, activeRuns: 0 }, 'ONLINE', 'Stopping takes no new runs'],
    [
      'offline, whatever it reported',
      { online: false, lastSeenAt: SEEN, problems: [PROBLEM] },
      'OFFLINE',
      `Offline since ${formatDay(SEEN)}`,
    ],
    [
      'never connected',
      { online: false, lastSeenAt: null },
      'OFFLINE',
      'Offline not connected yet',
    ],
  ])('says how one stands: %s', (_, overrides, standing, said) => {
    const state = hostState(aRunnerHost(overrides));
    expect(state.standing).toBe(standing);
    expect(`${state.word} ${state.text}`).toBe(said);
  });

  it('names its system, its version and its machine, as far as it has said them', () => {
    expect(hostKind(aRunnerHost())).toBe('Linux · version 0.2.0');
    expect(hostKind(aPersonalRunnerHost({ version: '1.0.3' }))).toBe('macOS · version 1.0.3');
    expect(hostMachine(aRunnerHost({ hostname: 'office.acme.test' }))).toBe(
      'office.acme.test, linux/amd64',
    );
    const fresh = aRunnerHost({ os: null, arch: null, version: null, hostname: null });
    expect([hostKind(fresh), hostMachine(fresh)]).toEqual(['', '']);
  });
});
