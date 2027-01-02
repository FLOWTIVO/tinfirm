import { HttpTestingController } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { ServiceIdentity } from '../../../api/generated/models';
import { ListChanges } from '../../../core/list-changes';
import { aServiceIdentity } from '../../../testing/fixtures';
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
import { ServiceIdentities } from './service-identities';

@Component({ selector: 'app-identity-stub', template: '<h1>Identity</h1>' })
class IdentityStub {}

const LIST = '/api/companies/c1/service-identities';

const TRIAGE = aServiceIdentity({
  id: 'svc-triage',
  name: 'Triage robot',
  actsIn: [
    { systemId: 'sys-jira', systemName: 'Jira', bot: false, status: 'RECONNECT', enabled: true },
  ],
});
const OLD = aServiceIdentity({
  id: 'svc-old',
  name: 'Old crawler',
  status: 'SUSPENDED',
  suspensionReason: 'A leaked token',
  userGroups: [],
});

describe('ServiceIdentities', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;

  async function open(items: ServiceIdentity[], url = '/c/c1/service-identities', rem = 64) {
    fakeScreen(rem);
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [
            {
              path: 'c/:companyId/service-identities',
              component: ServiceIdentities,
              children: [{ path: ':principalId', component: IdentityStub }],
            },
          ],
          withComponentInputBinding(),
        ),
        ...provideTestHttp(),
        fakeCurrentCompany('ADMIN').provider,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    await settle();
    await flushList(items);
  }

  async function flushList(items: ServiceIdentity[]) {
    http.expectOne((r) => r.url === LIST && r.method === 'GET').flush({ items });
    await settle();
    harness.detectChanges();
  }

  const el = () => harness.fixture.nativeElement as HTMLElement;
  const q = (testId: string, root: Element = el()) =>
    root.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  const overlay = () => document.querySelector('.cdk-overlay-container') as HTMLElement;

  afterEach(() => {
    http.verify();
    overlay()?.replaceChildren();
    vi.unstubAllGlobals();
  });

  it('puts those that need somebody first, then the active, then the suspended', async () => {
    await open([aServiceIdentity(), OLD, TRIAGE]);
    expect([...el().querySelectorAll('app-row-group h2')].map((h) => words(h))).toEqual([
      'Needs you 1',
      'Active 1',
      'Suspended 1',
    ]);
    const triage = q('identity-row-Triage robot')!;
    expect(triage.getAttribute('href')).toBe('/c/c1/service-identities/svc-triage');
    expect(words(q('identity-state', triage))).toBe('Sign in again');
    expect(words(q('identity-note', triage))).toBe('Its Jira account');
    const reader = q('identity-row-svc-reader')!;
    expect(q('identity-state', reader)).toBeNull();
    expect(words(q('identity-note', reader))).toBe('Acts in GitHub');
    expect(words(q('identity-users', reader))).toBe('Used by Analysts');
    expect(words(reader)).toContain('Reads the shop’s repositories for analysts');
    const old = q('identity-row-Old crawler')!;
    expect(words(q('identity-state', old))).toBe('Suspended');
    expect(words(q('identity-note', old))).toBe('A leaked token');
    expect(words(q('identity-users', old))).toBe('Used by the Owner only');
  });

  it('explains service accounts when there is none', async () => {
    await open([]);
    expect(words(q('identities-empty'))).toContain('No service account yet');
  });

  it('stands beside the page of one on a wide screen, and is read again after a change', async () => {
    await open([aServiceIdentity(), OLD], '/c/c1/service-identities/svc-old', 90);
    expect(words(el().querySelector('app-place-page h1'))).toBe('Service accounts');
    expect(q('identity-row-Old crawler')!.getAttribute('aria-current')).toBe('page');
    TestBed.inject(ListChanges).changed('service-accounts');
    await settle();
    await flushList([aServiceIdentity()]);
    expect(q('identity-row-Old crawler')).toBeNull();
  });

  it('creates one, with a duplicate name on its field, and opens its page', async () => {
    await open([]);
    q('new-identity')!.click();
    await settle();
    typeInto(overlay().querySelector('#identity-name'), 'svc-reader');
    submitForm(overlay().querySelector('#identity-form'));
    await settle();
    http
      .expectOne((r) => r.url === LIST && r.method === 'POST')
      .flush(problem(409, 'DUPLICATE_SERVICE_IDENTITY_NAME'), {
        status: 409,
        statusText: 'Conflict',
      });
    await settle();
    expect(words(overlay().querySelector('#identity-form'))).toContain(
      'A service account with this name already exists.',
    );

    typeInto(overlay().querySelector('#identity-name'), 'svc-support');
    typeInto(overlay().querySelector('#identity-description'), 'Answers support tickets');
    submitForm(overlay().querySelector('#identity-form'));
    await settle();
    const req = http.expectOne((r) => r.url === LIST && r.method === 'POST');
    expect(req.request.body).toEqual({
      name: 'svc-support',
      description: 'Answers support tickets',
    });
    req.flush(aServiceIdentity({ id: 'p-svc-support', name: 'svc-support' }));
    await settle();
    expect(TestBed.inject(Router).url).toBe('/c/c1/service-identities/p-svc-support');
    await flushList([aServiceIdentity({ id: 'p-svc-support', name: 'svc-support' })]);
  });

  it('opens the list for an old link to the grants tab', async () => {
    await open([aServiceIdentity()], '/c/c1/service-identities?tab=grants');
    expect(q('identity-row-svc-reader')).not.toBeNull();
  });
});
