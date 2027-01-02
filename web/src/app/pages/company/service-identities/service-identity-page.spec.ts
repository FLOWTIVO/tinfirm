import { HttpTestingController } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { KillSwitch } from '../../../api/generated/models';
import { KillSwitchState } from '../../../core/kill-switch-state';
import { ListChanges } from '../../../core/list-changes';
import {
  aBorrowedCredential,
  aModelAccess,
  aServiceIdentity,
  aSystemRef,
  aTriggerSummary,
  AT,
  IDS,
} from '../../../testing/fixtures';
import { type Answer, Refuse, serve } from '../../../testing/serve';
import {
  fakeCurrentCompany,
  fakeNotify,
  fakeScreen,
  provideTestHttp,
  settle,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { ServiceIdentityPage } from './service-identity-page';

@Component({ selector: 'app-list-stub', template: '<h1>List</h1>' })
class ListStub {}

const API = '/api/companies/c1';
const IDENTITY = `${API}/service-identities/${IDS.svcReader}`;
const SUSPENDED = aServiceIdentity({
  status: 'SUSPENDED',
  suspendedAt: AT.start,
  suspensionReason: 'A leaked token',
});

describe('ServiceIdentityPage', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  let notify: ReturnType<typeof fakeNotify>['notify'];
  let routes: Record<string, Answer>;

  async function open(
    answers: Record<string, Answer> = {},
    { rem = 64, switches = [] as KillSwitch[] } = {},
  ) {
    fakeScreen(rem);
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [
            { path: 'c/:companyId/service-identities', component: ListStub },
            {
              path: 'c/:companyId/service-identities/:principalId',
              component: ServiceIdentityPage,
            },
          ],
          withComponentInputBinding(),
        ),
        ...provideTestHttp(),
        fakeCurrentCompany('ADMIN').provider,
        notifier.provider,
        {
          provide: KillSwitchState,
          useValue: {
            switches: { hasValue: () => true, value: () => ({ switches }) },
            reload: vi.fn(),
          },
        },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(`/c/c1/service-identities/${IDS.svcReader}`);
    routes = {
      [`GET ${IDENTITY}`]: aServiceIdentity(),
      [`GET ${IDENTITY}/credentials`]: { items: [aBorrowedCredential()] },
      [`GET ${API}/principals/${IDS.svcReader}/model-access`]: aModelAccess({
        principalId: IDS.svcReader,
      }),
      [`GET ${API}/triggers`]: { items: [] },
      ...answers,
    };
    await answer();
  }

  async function answer(more: Record<string, Answer> = {}) {
    const served = await serve(http, { ...routes, ...more });
    harness.detectChanges();
    return served;
  }

  const el = () => harness.fixture.nativeElement as HTMLElement;
  const q = (testId: string, root: ParentNode = el()) =>
    root.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  const overlay = () => document.querySelector('.cdk-overlay-container') as HTMLElement;
  const inOverlay = (testId: string) => q(testId, overlay())!;
  const borrowed = (system: string) =>
    el().querySelector<HTMLElement>(`[data-testid=borrowed-credential][data-system=${system}]`)!;

  async function pick(action: string) {
    q('identity-menu')!.click();
    await settle();
    inOverlay(action).click();
    await settle();
  }

  afterEach(() => {
    http.verify();
    overlay()?.replaceChildren();
    vi.unstubAllGlobals();
  });

  it('shows what it acts with, its budget, and who and what uses it', async () => {
    await open({
      [`GET ${API}/triggers`]: {
        items: [aTriggerSummary({ id: 't-1' }), aTriggerSummary({ id: 't-2', name: 'Two' })],
      },
    });
    expect(words(el().querySelector('h1'))).toBe('svc-reader');
    expect(words(q('identity-status'))).toBe('Active');
    expect(words(q('identity-description'))).toBe('· Reads the shop’s repositories for analysts');
    const github = borrowed('github');
    expect(words(q('borrowed-state', github))).toBe('Working');
    expect(words(q('borrowed-with', github))).toBe('svc-reader, read and write');
    expect(q('borrowed-with', github)!.title).toContain('signed in as svc-reader');
    expect(words(q('borrowed-since', github))).toMatch(/^Since \S.*, 2 triggers$/);
    // Read-only here: its account is lent and changed on the system's page.
    expect(github.querySelector('a')!.getAttribute('href')).toBe(
      `/c/c1/systems/${IDS.github}#credential-${IDS.readerGithubAccount}`,
    );
    expect(words(q('identity-budget-line'))).toContain('$11.80 of $50.00 per 30 days');
    expect(q('identity-budget-line')!.getAttribute('href')).toBe(
      `/c/c1/budgets?open=${IDS.svcReader}`,
    );
    expect(words(q('edit-users'))).toBe('Groups that may use it Analysts');
    expect(words(q('identity-triggers-open'))).toBe('Triggers 2 act as it or pay with it');
    expect(q('identity-suspended')).toBeNull();
    expect(q('resume-identity')).toBeNull();

    q('identity-triggers-open')!.click();
    await settle();
    expect(words(inOverlay('identity-triggers-dialog'))).toContain('Two');
  });

  it('says it acts with nothing yet, and where accounts are lent', async () => {
    await open({ [`GET ${IDENTITY}/credentials`]: { items: [] } });
    expect(words(q('borrowed-empty'))).toContain('Nothing yet. Lend it an account');
    expect(q('borrowed-empty')!.querySelector('a')!.getAttribute('href')).toBe('/c/c1/systems');
    expect(words(q('identity-triggers-open'))).toBe('Triggers None');
  });

  it('names its triggers that anyone may start (D2)', async () => {
    await open({
      [`GET ${IDENTITY}/credentials`]: {
        items: [
          aBorrowedCredential({
            openTriggers: [
              {
                id: 't-mentioned',
                name: 'Mentioned',
                source: 'CHANNEL',
                serviceIdentityId: IDS.svcReader,
                serviceIdentityName: 'svc-reader',
              },
            ],
          }),
        ],
      },
    });
    expect(words(q('credential-open-triggers'))).toBe(
      'A trigger anyone may start acts with it Mentioned: anyone who may write to its channels starts it',
    );
    expect(q('open-trigger')!.querySelector('a')!.getAttribute('href')).toBe(
      '/c/c1/triggers/t-mentioned',
    );
  });

  it('says what of its budget cannot be told', async () => {
    const access = `GET ${API}/principals/${IDS.svcReader}/model-access`;
    await open({ [access]: aModelAccess({ gatewayConfigured: false }) });
    expect(words(q('identity-budget-line'))).toContain('model gateway is not set up yet');
  });

  it('marks a chat’s bot among what it acts with, which keeps it from being deleted', async () => {
    await open({
      [`GET ${IDENTITY}/credentials`]: {
        items: [
          aBorrowedCredential({
            system: aSystemRef({ id: IDS.slack, name: 'Slack', handle: 'slack', kind: 'SLACK' }),
            bot: true,
          }),
        ],
      },
    });
    expect(words(q('borrowed-with', borrowed('slack')))).toBe(
      'Its bot, which receives and posts in the chat',
    );
    expect(words(q('borrowed-since', borrowed('slack')))).not.toContain('trigger');
    expect(borrowed('slack').querySelector('a')!.getAttribute('href')).toBe(
      `/c/c1/systems/${IDS.slack}?tab=setup`,
    );
    await pick('delete-identity');
    expect(words(inOverlay('delete-identity-dialog'))).toContain('It is the bot of Slack.');
    expect((inOverlay('confirm-delete-identity') as HTMLButtonElement).disabled).toBe(true);
  });

  it('suspends it with a reason after saying what stops, and resumes it', async () => {
    await open();
    const changes = TestBed.inject(ListChanges);
    await pick('suspend-identity');
    expect(words(inOverlay('suspend-dialog'))).toContain('Turns running as it or on its budget');
    typeInto(overlay().querySelector('#suspend-dialog-reason'), 'A leaked token');
    inOverlay('suspend-dialog-confirm').click();
    const [suspend] = await answer({ [`POST ${IDENTITY}/suspend`]: SUSPENDED });
    expect(suspend.request.body).toEqual({ reason: 'A leaked token' });
    expect(words(q('identity-status'))).toBe('Suspended');
    expect(words(q('identity-suspension-reason'))).toBe('“A leaked token”');
    expect(changes.count('service-accounts')).toBe(1);

    q('resume-identity')!.click();
    await answer({ [`POST ${IDENTITY}/resume`]: aServiceIdentity() });
    expect(words(q('identity-status'))).toBe('Active');
    expect(q('identity-suspended')).toBeNull();
    expect(notify.success).toHaveBeenLastCalledWith('svc-reader is active again');
  });

  it('suspends it without a reason, and keeps the panel with what the server refused', async () => {
    await open();
    await pick('suspend-identity');
    inOverlay('suspend-dialog-confirm').click();
    const [suspend] = await answer({ [`POST ${IDENTITY}/suspend`]: new Refuse(403, 'FORBIDDEN') });
    expect(suspend.request.body).toEqual({});
    expect(words(inOverlay('suspend-dialog'))).toContain(
      'Only owners and admins can manage service accounts.',
    );
    expect(words(q('identity-status'))).toBe('Active');
  });

  it('says who suspended it, when and why; on a phone Resume stands at the foot', async () => {
    await open(
      { [`GET ${IDENTITY}`]: SUSPENDED },
      {
        rem: 24,
        switches: [
          {
            kind: 'SERVICE_IDENTITY_SUSPENDED',
            targetId: IDS.svcReader,
            byName: 'Ana Dvorak',
            since: AT.start,
          } as KillSwitch,
        ],
      },
    );
    expect(words(q('identity-suspended'))).toMatch(
      /^Suspended by Ana Dvorak on .+ “A leaked token” It acts for nothing and pays nothing\./,
    );
    expect(q('identity-suspended')!.querySelector('time')!.getAttribute('datetime')).toBe(AT.start);
    expect(el().querySelectorAll('[data-testid=resume-identity]')).toHaveLength(1);
    // It is not orange: nobody else waits on it.
    expect(el().querySelector('.text-human')).toBeNull();
    q('identity-menu')!.click();
    await settle();
    expect(q('suspend-identity', overlay())).toBeNull();
  });

  it('changes its name and what it is for', async () => {
    await open();
    await pick('edit-identity');
    expect(words(inOverlay('identity-dialog'))).toContain('Change svc-reader');
    typeInto(overlay().querySelector('#identity-name'), 'Reader');
    inOverlay('identity-save').click();
    const [update] = await answer({
      [`PATCH ${IDENTITY}`]: aServiceIdentity({ name: 'Reader' }),
    });
    expect(update.request.body).toEqual({ name: 'Reader' });
    expect(words(el().querySelector('h1'))).toBe('Reader');
    expect(notify.success).toHaveBeenCalledWith('Reader is saved');
  });

  it('replaces the groups that may use it', async () => {
    await open();
    q('edit-users')!.click();
    await answer({
      [`GET ${API}/groups`]: {
        items: [
          { id: IDS.analysts, name: 'Analysts', memberCount: 2 },
          { id: 'g-ops', name: 'Ops', memberCount: 0 },
        ],
      },
    });
    expect(words(inOverlay('users-picker'))).toBe('Analysts 2 people Ops Nobody yet');
    const boxes = inOverlay('users-picker').querySelectorAll('input');
    expect([...boxes].map((b) => b.checked)).toEqual([true, false]);
    boxes[0].click();
    boxes[1].click();
    await settle();
    inOverlay('users-save').click();
    const [put] = await answer({
      [`PUT ${IDENTITY}/users`]: aServiceIdentity({ userGroups: [{ id: 'g-ops', name: 'Ops' }] }),
    });
    expect(put.request.body).toEqual({ groupIds: ['g-ops'] });
    expect(words(q('edit-users'))).toBe('Groups that may use it Ops');
    expect(notify.success).toHaveBeenCalledWith('svc-reader may be used by Ops');
  });

  it('deletes it after a confirmation, and goes back to the list', async () => {
    await open({ [`GET ${API}/triggers`]: { items: [aTriggerSummary()] } });
    await pick('delete-identity');
    const dialog = words(inOverlay('delete-identity-dialog'));
    expect(dialog).toContain('1 trigger uses it: it cannot be deleted while one of them is on.');
    expect(dialog).toContain('What it borrowed stays on each system');
    inOverlay('confirm-delete-identity').click();
    await answer({ [`DELETE ${IDENTITY}`]: null });
    expect(TestBed.inject(Router).url).toBe('/c/c1/service-identities');
    expect(TestBed.inject(ListChanges).count('service-accounts')).toBe(1);
  });

  it('is the not-found page and nothing more for one the server does not show', async () => {
    await open({ [`GET ${IDENTITY}`]: new Refuse(404, 'NOT_FOUND') });
    expect(words(el())).toContain('Page not found');
    expect(q('identity-menu')).toBeNull();
  });
});
