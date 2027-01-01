import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { Licence, RunnerHost } from '../../../api/generated/models';
import { browserTimeZone } from '../../../shared/cron';
import { poolNow } from '../../../shared/runner-hosts/pool-view';
import {
  aCommunityLicence,
  aPersonalRunnerHost,
  aPoolRunnerHost,
  aRunnerHost,
  AT,
  IDS,
} from '../../../testing/fixtures';
import {
  fakeCurrentCompany,
  fakeLicence,
  fakeNotify,
  fakeScreen,
  problem,
  provideTestHttp,
  settle,
  submitForm,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { RunnerHostPage } from './runner-host-page';
import { RunnerHosts } from './runner-hosts';

const HOSTS = '/api/companies/c1/runner-hosts';
const HOST = `${HOSTS}/${IDS.companyHost}`;

describe('RunnerHostPage', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  let notify: ReturnType<typeof fakeNotify>['notify'];

  async function open(
    host: RunnerHost,
    { licence = null as Licence | null, hostId = IDS.companyHost as string } = {},
  ) {
    fakeScreen(64);
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [
            {
              path: 'c/:companyId/runner-hosts',
              component: RunnerHosts,
              children: [{ path: ':hostId', component: RunnerHostPage }],
            },
          ],
          withComponentInputBinding(),
        ),
        ...provideTestHttp(),
        fakeCurrentCompany('ADMIN').provider,
        fakeLicence(licence).provider,
        notifier.provider,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(`/c/c1/runner-hosts/${hostId}`);
    await settle();
    http.expectOne((r) => r.url === HOSTS && r.method === 'GET').flush({ items: [host] });
    await update();
  }

  async function update() {
    await settle();
    harness.detectChanges();
  }

  const page = () =>
    harness.fixture.nativeElement.querySelector('app-runner-host-page') as HTMLElement;
  const q = (testId: string, root: ParentNode = page()) =>
    root.querySelector<HTMLElement>(`[data-testid=${testId}]`);
  const overlay = () => document.querySelector('.cdk-overlay-container') as HTMLElement;
  const inOverlay = (testId: string) => q(testId, overlay())!;
  const field = (id: string) => overlay().querySelector<HTMLInputElement>(`#${id}`)!;

  async function answer(method: string, url: string, body: unknown, status = 200) {
    const req = http.expectOne({ method, url });
    req.flush(body as never, { status, statusText: status < 400 ? 'OK' : 'Refused' });
    await update();
    return req.request.body;
  }

  afterEach(() => {
    http.verify();
    overlay()?.replaceChildren();
    vi.unstubAllGlobals();
  });

  it('shows how it stands, its runs, and its machine', async () => {
    await open(aRunnerHost({ hostname: 'office.acme.test' }));
    expect(words(page().querySelector('h1'))).toBe('office');
    expect(words(q('host-state'))).toBe('Online');
    expect(words(q('host-kind'))).toBe('· Linux · version 0.2.0');
    expect(words(q('host-slots'))).toBe('1 of 2 runs at work now');
    expect(words(q('host-capacity'))).toContain('Up to 4 on this machine');
    expect(words(q('host-machine'))).toBe('Machine office.acme.test, linux/amd64');
    for (const absent of ['host-problems', 'host-pool', 'host-isolation', 'host-pending'])
      expect(q(absent)).toBeNull();
  });

  it('says what an offline host and a stopping one do', async () => {
    await open(aRunnerHost({ online: false, lastSeenAt: null, activeRuns: 0, version: null }));
    expect(words(q('host-state'))).toBe('Offline');
    expect(words(q('host-kind'))).toContain('not connected yet');
    expect(q('host-slots')).toBeNull();
    TestBed.resetTestingModule();
    await open(aRunnerHost({ draining: true }));
    expect(words(q('host-slots'))).toBe('1 run to finish before it stops; it takes no new ones');
  });

  it('says why it takes no runs, in its own words as text (ADR-0117)', async () => {
    await open(
      aRunnerHost({
        problems: [
          {
            code: 'VM_DRIVER_NO_VM',
            message: 'node node-1: the firewall table <b>inet tinfirm_node</b> is not loaded',
          },
        ],
        problemsSince: AT.earlier,
      }),
    );
    expect(words(q('host-state'))).toBe('Takes no runs');
    const item = q('host-problem')!;
    expect(words(item)).toContain('Its VM driver can make no VM');
    // The host's text is shown as text, never as markup.
    expect(item.textContent).toContain('<b>inet tinfirm_node</b>');
    expect(item.querySelector('b')).toBeNull();
    expect(words(q('host-problems-since'))).toContain('as the host reports');
  });

  it('sets the runs at a time, and says the host has not confirmed it yet', async () => {
    const offline = { online: false, lastSeenAt: AT.earlier };
    await open(aRunnerHost(offline));
    const select = page().querySelector<HTMLSelectElement>(`#host-capacity-${IDS.companyHost}`)!;
    select.value = '3';
    select.dispatchEvent(new Event('change'));
    await settle();
    const body = await answer(
      'PATCH',
      HOST,
      aRunnerHost({ ...offline, desiredMaxConcurrentRuns: 3, configPending: true }),
    );
    expect(body).toEqual({ desiredMaxConcurrentRuns: 3 });
    expect(words(q('host-pending'))).toBe('office applies the change when it connects.');

    select.value = '';
    select.dispatchEvent(new Event('change'));
    await settle();
    expect(await answer('PATCH', HOST, problem(403), 403)).toEqual({
      clearDesiredMaxConcurrentRuns: true,
    });
    expect(words(q('host-capacity-error'))).toBe(
      'Only owners and admins change a company runner host.',
    );
    expect(select.value).toBe('3');
  });

  it.each<[string, RunnerHost['isolation'], string, string, string]>([
    [
      'a machine of its own',
      { level: 'MACHINE', gvisor: false, hardened: 'NONE', stated: false },
      'machine, no machine of its own',
      'Reports machine.',
      'credentials are on another machine',
    ],
    [
      'a jail, as its operator states',
      { level: 'VM_JAIL', gvisor: false, hardened: 'YES', stated: true },
      'vm-jail, hardened',
      'Reports vm-jail, stated by the operator.',
      'reads none and reaches no other run',
    ],
    [
      'gVisor',
      { level: 'CONTAINER', gvisor: true, hardened: 'NO', stated: false },
      'container with gVisor, not hardened',
      'Reports container with gVisor.',
      'behind gVisor and the kernel',
    ],
  ])(
    'folds what it reports about its isolation: %s',
    async (_, isolation, short, reports, reach) => {
      await open(aRunnerHost({ isolation }));
      const fold = q('host-isolation')!;
      expect(words(fold)).toBe(`Isolation ${short}`);
      fold.querySelector('button')!.click();
      await update();
      expect(words(q('isolation-reports'))).toBe(reports);
      expect(words(q('isolation-reaches'))).toContain(reach);
    },
  );

  it.each<[string, number, string | undefined, string]>([
    [
      'a host that took a run meanwhile',
      409,
      'RUNNER_HOST_HAS_ACTIVE_RUNS',
      'Runs are queued for or running on this runner host. Cancel them or wait for them to finish, then try again.',
    ],
    ['without the right', 403, undefined, 'Only owners and admins remove company runner hosts.'],
  ])('refuses to remove %s, in words', async (_, status, code, message) => {
    await open(aRunnerHost({ activeRuns: 0 }));
    q('host-remove')!.click();
    await settle();
    inOverlay('confirm-remove-host').click();
    await settle();
    await answer('DELETE', HOST, problem(status, code), status);
    expect(words(inOverlay('remove-host-error'))).toBe(message);
  });

  it('removes a host with no run on it, and goes back to the list', async () => {
    await open(aRunnerHost({ activeRuns: 0 }));
    q('host-remove')!.click();
    await settle();
    expect(words(inOverlay('remove-host-dialog'))).toContain('its token stops working');
    inOverlay('confirm-remove-host').click();
    await settle();
    await answer('DELETE', HOST, null, 204);
    expect(TestBed.inject(Router).url).toBe('/c/c1/runner-hosts');
    expect(notify.success).toHaveBeenCalledWith('office is removed', 'Its token no longer works.');
    expect(q('host-row-office', harness.fixture.nativeElement)).toBeNull();
  });

  it('asks to wait for the runs on a host before it is removed', async () => {
    await open(aRunnerHost({ activeRuns: 2 }));
    q('host-remove')!.click();
    await settle();
    expect(words(inOverlay('remove-host-dialog'))).toContain('2 runs are at work on it.');
    expect((inOverlay('confirm-remove-host') as HTMLButtonElement).disabled).toBe(true);
  });

  it.each([
    ['there is none', 'h-none'],
    ['it is a person’s own', IDS.personalHost],
  ])('is the not-found page when %s', async (_, hostId) => {
    await open(aPersonalRunnerHost(), { hostId });
    expect(words(page())).toContain('Page not found');
  });

  describe('ready sandboxes (ADR-0099)', () => {
    async function openSchedule() {
      q('pool-edit')!.click();
      await settle();
    }

    async function save() {
      submitForm(overlay().querySelector('#pool-schedule-form'));
      await settle();
    }

    it('shows the count now and next, the day, and the host’s report', async () => {
      const pooled = aPoolRunnerHost();
      await open(pooled);
      expect(words(q('pool-now'))).toBe(poolNow(pooled.pool!, browserTimeZone()));
      expect(words(q('pool-served'))).toMatch(
        /^Last 24 hours: 7 runs took a ready one, 2 started cold\. Cold starts take up to 1 min 35 s \(9 in 10\)\. Now 0 ready, 1 starting, 2 busy, reported /,
      );
      expect(q('pool-day')!.querySelectorAll('[title]').length).toBeGreaterThanOrEqual(23);
      expect(page().querySelectorAll('[aria-label="The week ahead on droplets"] li')).toHaveLength(
        3,
      );
      expect(q('pool-ceiling')).toBeNull();
      expect(words(q('pool-edit'))).toBe('Change the ready sandboxes of droplets');
    });

    it('says the schedule needs Pro when the licence does not hold elastic runners', async () => {
      await open(aPoolRunnerHost(), { licence: aCommunityLicence() });
      expect(q('pool-edit')).toBeNull();
      expect(words(q('edition-badge-ELASTIC_RUNNERS'))).toContain('Pro');
      expect(q('pool-now')).not.toBeNull();
    });

    it('notes a count above the operator’s limit', async () => {
      const { pool } = aPoolRunnerHost();
      await open(
        aPoolRunnerHost({
          pool: { ...pool!, settings: { ...pool!.settings!, readyDefault: 6 } },
        }),
      );
      expect(words(q('pool-ceiling'))).toBe(
        'Applies up to 4 on this host, its operator’s limit (--pool-max-ready).',
      );
    });

    it('sets up a schedule from the working days preset', async () => {
      const { pool } = aPoolRunnerHost();
      const fresh = { ...pool!, settings: null, next: null, readyTarget: 0, status: null };
      await open(aPoolRunnerHost({ pool: fresh }));
      expect(words(q('pool-edit'))).toBe('Ready sandboxes Not set up: each run starts its own.');
      await openSchedule();
      expect(words(inOverlay('pool-dialog'))).toContain('Ready sandboxes on droplets');
      const windows = () => overlay().querySelectorAll<HTMLElement>('[data-testid=pool-window]');
      expect(windows()).toHaveLength(1);
      expect(q('pool-clear', overlay())).toBeNull();
      expect(field('pool-zone').value).toBe(browserTimeZone());

      typeInto(field('pool-zone'), 'Europe/Prague');
      typeInto(field('pool-default'), '1');
      // Saturday too, for a night that ends on Sunday, in a zone of its own.
      inOverlay('pool-add-window').click();
      await settle();
      const night = windows()[1];
      night.querySelector<HTMLButtonElement>('[data-day=SAT]')!.click();
      typeInto(field('pool-from-1'), '22:00');
      typeInto(field('pool-to-1'), '06:00');
      await settle();
      expect(words(inOverlay('pool-overnight'))).toBe('Ends at 06:00 the next day.');
      q('pool-window-zone', night)!.click();
      await settle();
      const zone = field('pool-window-zone-1');
      expect(zone.value).toBe('Europe/Prague');
      zone.value = 'Asia/Tokyo';
      zone.dispatchEvent(new Event('change'));
      await settle();
      await save();
      const body = await answer('PATCH', HOST, aPoolRunnerHost());
      expect(body).toEqual({
        pool: {
          zone: 'Europe/Prague',
          readyDefault: 1,
          windows: [
            { days: ['MON', 'TUE', 'WED', 'THU', 'FRI'], from: '08:00', to: '18:00', ready: 2 },
            { days: ['SAT'], from: '22:00', to: '06:00', ready: 1, zone: 'Asia/Tokyo' },
          ],
        },
      });
      expect(notify.success).toHaveBeenCalledWith(
        'The ready sandboxes of droplets are saved',
        'The host follows it within a minute.',
      );
      expect(q('pool-day')).not.toBeNull();
    });

    it('checks the schedule before it sends it, and shows the server’s reason', async () => {
      await open(aPoolRunnerHost({ desiredMaxConcurrentRuns: 3 }));
      await openSchedule();
      typeInto(field('pool-default'), '4');
      inOverlay('pool-window-remove').click();
      await settle();
      expect(words(inOverlay('pool-no-windows'))).toContain('applies at all times');
      await save();
      // Three runs at a time set in Tinfirm: four cannot wait.
      expect(words(inOverlay('pool-dialog'))).toContain(
        'Choose a number from 0 to 3, the runs it takes at a time.',
      );
      http.expectNone({ method: 'PATCH' });

      typeInto(field('pool-default'), '2');
      await save();
      const detail = 'The time zone Europe/Prague is unknown; give an IANA time zone';
      await answer('PATCH', HOST, problem(400, 'VALIDATION_FAILED', detail), 400);
      expect(words(inOverlay('pool-error'))).toBe(detail);
    });

    it('turns ready sandboxes off, and says when the host keeps none', async () => {
      await open(aPoolRunnerHost());
      await openSchedule();
      inOverlay('pool-clear').click();
      await settle();
      const refused = problem(409, 'RUNNER_HOST_POOL_UNSUPPORTED');
      expect(await answer('PATCH', HOST, refused, 409)).toEqual({ clearPool: true });
      expect(words(inOverlay('pool-error'))).toBe(
        'This runner host keeps no ready sandboxes: only a company host with a VM per run does.',
      );

      inOverlay('pool-clear').click();
      await settle();
      const { pool } = aPoolRunnerHost();
      await answer(
        'PATCH',
        HOST,
        aPoolRunnerHost({ pool: { ...pool!, settings: null, next: null } }),
      );
      expect(notify.success).toHaveBeenCalledWith(
        'No sandbox waits on droplets',
        'The host follows it within a minute.',
      );
    });
  });
});
