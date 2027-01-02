import { HttpTestingController } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { Role, RunnerHost } from '../../../api/generated/models';
import { aPersonalRunnerHost, aRunnerHost, AT, IDS } from '../../../testing/fixtures';
import {
  fakeCurrentCompany,
  fakeScreen,
  problem,
  provideTestHttp,
  settle,
  submitForm,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { RunnerHosts } from './runner-hosts';

@Component({ selector: 'app-host-stub', template: '<h1>Host</h1>' })
class HostStub {}

const HOSTS = '/api/companies/c1/runner-hosts';
const TOKEN = 'tfr_0123456789abcdefghijklmnopqrstuvwxyzABCDEFG'; // gitleaks:allow (test fixture)
const PROBLEM = { code: 'VM_DRIVER_NO_VM', message: 'the table is missing' } as const;

describe('RunnerHosts', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;

  async function open(
    items: RunnerHost[],
    {
      role = 'ADMIN' as Role | null,
      instanceAdmin = false,
      url = '/c/c1/runner-hosts',
      rem = 64,
    } = {},
  ) {
    fakeScreen(rem);
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [
            {
              path: 'c/:companyId/runner-hosts',
              component: RunnerHosts,
              children: [{ path: ':hostId', component: HostStub }],
            },
          ],
          withComponentInputBinding(),
        ),
        ...provideTestHttp(),
        fakeCurrentCompany(role, instanceAdmin).provider,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    await settle();
    await flushList(items);
  }

  async function flushList(items: RunnerHost[]) {
    http.expectOne((r) => r.url === HOSTS && r.method === 'GET').flush({ items });
    await settle();
    harness.detectChanges();
  }

  const el = () => harness.fixture.nativeElement as HTMLElement;
  const q = (testId: string, root: ParentNode = el()) =>
    root.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  const overlay = () => document.querySelector('.cdk-overlay-container') as HTMLElement;

  afterEach(() => {
    http.verify();
    overlay()?.replaceChildren();
    vi.unstubAllGlobals();
  });

  it('lists the company’s hosts by how they stand, each with its page', async () => {
    await open([
      aRunnerHost(),
      aRunnerHost({ id: 'h-2', name: 'build-02', problems: [PROBLEM] }),
      aRunnerHost({ id: 'h-0', name: 'build-00', online: false, lastSeenAt: AT.earlier }),
      aPersonalRunnerHost(),
    ]);
    expect([...el().querySelectorAll('app-row-group h2')].map((h) => words(h))).toEqual([
      'Needs you 1',
      'Online 1',
      'Offline 1',
    ]);
    const office = q('host-row-office')!;
    expect(office.getAttribute('href')).toBe(`/c/c1/runner-hosts/${IDS.companyHost}`);
    expect(words(office)).toContain('Linux · version 0.2.0');
    expect(q('host-state', office)).toBeNull();
    expect(words(q('host-note', office))).toBe('1 of 2 runs now');
    const broken = q('host-row-build-02')!;
    expect(words(q('host-state', broken))).toBe('Takes no runs');
    expect(words(q('host-note', broken))).toBe('Its VM driver can make no VM');
    expect(words(q('host-state', q('host-row-build-00')!))).toBe('Offline');
    // A person's own are not the company's.
    expect(q('host-row-alice-macbook')).toBeNull();
    expect(words(q('own-hosts'))).toBe(
      'Your own runner hosts, which run only your work, are under You, Accounts.',
    );
    expect(q('none-takes-turns')).toBeNull();
  });

  it('leaves the pointer out for an instance admin who is no member', async () => {
    await open([aRunnerHost()], { role: null, instanceAdmin: true });
    expect(q('own-hosts')).toBeNull();
    expect(q('open-register-host')).not.toBeNull();
  });

  it.each<[string, Partial<RunnerHost>]>([
    ['offline', { online: false, lastSeenAt: AT.earlier }],
    ['stopping', { draining: true }],
    ['reporting a problem', { problems: [PROBLEM], problemsSince: AT.earlier }],
  ])('warns when no host takes runs: the only one is %s', async (_, overrides) => {
    await open([aRunnerHost(overrides)]);
    expect(words(q('none-takes-turns'))).toContain('No host takes runs now');
  });

  it('says what a host is for when the company has none', async () => {
    await open([aPersonalRunnerHost()]);
    expect(words(q('hosts-empty'))).toContain('No runner host yet');
  });

  it('opens the page of a host for an address from before the hosts had pages', async () => {
    await open([aRunnerHost()], { url: `/c/c1/runner-hosts#host-${IDS.companyHost}`, rem: 90 });
    expect(TestBed.inject(Router).url).toBe(`/c/c1/runner-hosts/${IDS.companyHost}`);
    expect(words(el().querySelector('app-place-page h1'))).toBe('Runner hosts');
    expect(q('host-row-office')!.getAttribute('aria-current')).toBe('page');
  });

  it('says what went wrong when the hosts cannot be read', async () => {
    await open([]);
    TestBed.resetTestingModule();
    fakeScreen(64);
    TestBed.configureTestingModule({
      imports: [RunnerHosts],
      providers: [provideRouter([]), ...provideTestHttp(), fakeCurrentCompany('ADMIN').provider],
    });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(RunnerHosts);
    await settle();
    http
      .expectOne((r) => r.url === HOSTS)
      .flush(problem(403), { status: 403, statusText: 'Forbidden' });
    await settle();
    expect(words(fixture.nativeElement)).toContain(
      'Only owners and admins see the company’s runner hosts.',
    );
  });

  it('adds a host in two steps, and shows its token once, in the first command', async () => {
    await open([]);
    q('open-register-host')!.click();
    await settle();
    expect(words(q('register-host', overlay()))).toContain('Add a runner host');
    const added = aRunnerHost({ id: 'h-new', name: 'build-02', online: false, lastSeenAt: null });
    typeInto(overlay().querySelector('#runner-host-name'), 'build-02');
    submitForm(overlay().querySelector('#register-runner-host-form'));
    await settle();
    const req = http.expectOne({ method: 'POST', url: HOSTS });
    expect(req.request.body).toEqual({ name: 'build-02', scope: 'COMPANY' });
    req.flush(
      {
        runnerHost: added,
        token: TOKEN,
        connectUrl: 'wss://tinfirm.acme.test/api/runner/v1/connect',
      },
      { status: 201, statusText: 'Created' },
    );
    await settle();
    await flushList([added]);
    const panel = q('register-host', overlay())!;
    expect(words(panel)).toContain('Set up build-02');
    expect(words(q('token-once', panel))).toContain('shown only now');
    const commands = [...panel.querySelectorAll('ol code')].map((c) => c.textContent?.trim());
    expect(commands).toEqual([
      `tinfirm-runner-host login --server https://tinfirm.acme.test --token ${TOKEN}`,
      'tinfirm-runner-host images build',
      'tinfirm-runner-host doctor',
      'tinfirm-runner-host run',
    ]);
    q('runner-host-done', panel)!.click();
    await settle();
    expect(words(q('host-note', q('host-row-build-02')!))).toBe('not connected yet');

    // The token is gone for good: opening it again asks for another name.
    q('open-register-host')!.click();
    await settle();
    expect(overlay().textContent).not.toContain(TOKEN);
    expect(overlay().querySelector<HTMLInputElement>('#runner-host-name')!.value).toBe('');
  });

  it('puts a name that is taken on its field', async () => {
    await open([aRunnerHost()]);
    q('open-register-host')!.click();
    await settle();
    typeInto(overlay().querySelector('#runner-host-name'), 'office');
    submitForm(overlay().querySelector('#register-runner-host-form'));
    await settle();
    http
      .expectOne({ method: 'POST', url: HOSTS })
      .flush(problem(409, 'DUPLICATE_RUNNER_HOST_NAME'), { status: 409, statusText: 'Conflict' });
    await settle();
    const field = overlay().querySelector('#runner-host-name')!.closest('app-field');
    expect(words(field)).toMatch(/already/);
  });
});
