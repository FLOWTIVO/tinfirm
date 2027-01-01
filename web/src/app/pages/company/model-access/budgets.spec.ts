import { HttpTestingController, type TestRequest } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { ModelAccessView, ModelSettings } from '../../../api/generated/models';
import {
  aMember,
  aModelAccess,
  aModelSettings,
  aServiceIdentity,
  aSpendReport,
  IDS,
} from '../../../testing/fixtures';
import { type Answer, Refuse, serve } from '../../../testing/serve';
import {
  fakeCurrentCompany,
  fakeNotify,
  fakeScreen,
  provideTestHttp,
  submitForm,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { Budgets } from './budgets';

const BASE = '/api/companies/c1';
const SETTINGS = `${BASE}/model-settings`;
const OPS = 'p-svc-ops';

const accessOf = (id: string) => `GET ${BASE}/principals/${id}/model-access`;
/** The company's own key (ADR-0065): no principal's. */
const aCompanyKey = (overrides: Partial<ModelAccessView> = {}): ModelAccessView => ({
  ...aModelAccess({ spentUsd: 0.5, ...overrides }),
  principalId: undefined,
});

const ROUTES: Record<string, Answer> = {
  [`GET ${SETTINGS}`]: aModelSettings(),
  [`GET ${SETTINGS}/models`]: {
    models: ['claude-sonnet-4-5', 'claude-haiku-4-5', 'gpt-5.4'],
    hosting: [],
    withoutPrice: [],
    withoutPriceAllowed: [],
    decisionModels: [],
  },
  [`GET ${BASE}/members`]: {
    items: [
      aMember({ principalId: IDS.alice }),
      aMember({
        userId: IDS.bobUser,
        displayName: 'Bob Marek',
        email: 'bob@acme.test',
        principalId: IDS.bob,
        suspended: true,
      }),
      // Without a principal there is no key, so no budget to show.
      aMember({ userId: IDS.carolUser, email: 'carol@acme.test', principalId: null }),
    ],
  },
  [`GET ${BASE}/service-identities`]: {
    items: [aServiceIdentity(), aServiceIdentity({ id: OPS, name: 'svc-ops' })],
  },
  [`GET ${BASE}/model-access/company-key`]: aCompanyKey(),
  [accessOf(IDS.alice)]: aModelAccess({ principalId: IDS.alice, spentUsd: 45 }),
  [accessOf(IDS.bob)]: aModelAccess({
    principalId: IDS.bob,
    budgetUsd: 5,
    budgetOverridden: true,
    keyStatus: 'BLOCKED',
    spentUsd: 1,
  }),
  [accessOf(IDS.svcReader)]: aModelAccess({ principalId: IDS.svcReader, spentUsd: 4.2 }),
  [accessOf(OPS)]: aModelAccess({
    principalId: OPS,
    budgetUsd: 10,
    budgetOverridden: true,
    spentUsd: 10,
    keyStatus: 'BUDGET_SPENT',
    models: ['gpt-5.4'],
    modelsOverridden: true,
  }),
};

describe('Budgets', () => {
  let fixture: ComponentFixture<Budgets>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let notify: ReturnType<typeof fakeNotify>['notify'];
  let routes: Record<string, Answer>;

  async function open(extra: Record<string, Answer> = {}, what?: string) {
    const notifier = fakeNotify();
    notify = notifier.notify;
    routes = { ...ROUTES, ...extra };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany('ADMIN').provider,
        notifier.provider,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(Budgets);
    if (what) fixture.componentRef.setInput('open', what);
    el = fixture.nativeElement;
    await answer();
  }

  const answer = async (extra: Record<string, Answer> = {}): Promise<TestRequest[]> => {
    const sent = await serve(http, { ...routes, ...extra });
    await fixture.whenStable();
    return sent;
  };
  const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
    document.querySelector<T>(selector)!;
  const by = (testId: string) => $(`[data-testid="${testId}"]`);
  const click = async (selector: string) => {
    $(selector).click();
    await answer();
  };
  const listed = () =>
    Array.from(el.querySelectorAll('li[data-state]')).map((li) => li.getAttribute('data-testid'));
  const bodies = (sent: TestRequest[]) =>
    sent.filter((r) => r.request.method !== 'GET').map((r) => [r.request.url, r.request.body]);

  afterEach(() => {
    http.verify();
    $('.cdk-overlay-container')?.replaceChildren();
    fixture.destroy();
    vi.unstubAllGlobals();
  });

  it('says what everyone gets and who is told, then lists who is near the limit first', async () => {
    await open({ [`GET ${SETTINGS}`]: aModelSettings({ monthlyAlertUsd: 2000 }) });
    expect(words(by('open-default-budget'))).toBe(
      'Everyone gets $50 every 30 days Every model. 1 person is on it',
    );
    expect(words(by('open-alerts'))).toBe('Alerts at 80% and 100% Admins at $2,000 a month');
    expect(listed()).toEqual([
      'identity-budget-svc-ops',
      'member-budget-alice@acme.test',
      'member-budget-bob@acme.test',
      'company-budget',
      'identity-budget-svc-reader',
    ]);
    expect(words(by('identity-budget-svc-ops'))).toBe(
      'svc-ops $10.00 of $10 Spent · service account · own budget · only gpt-5.4 · resets 1 Nov',
    );
    expect(words(by('member-budget-alice@acme.test'))).toContain('$45.00 of $50 90%');
    expect(words(by('member-budget-bob@acme.test'))).toContain('Blocked while suspended');
    expect(words(by('company-budget'))).toContain('Pays Tinfirm’s own requests');
  });

  it('filters the budgets and finds a name', async () => {
    await open();
    expect(Array.from(by('budget-filter').querySelectorAll('label')).map(words)).toEqual([
      'All 5',
      'Near or spent 2',
      'Own budget 2',
    ]);
    await click('#budget-filter-own');
    expect(listed()).toEqual(['identity-budget-svc-ops', 'member-budget-bob@acme.test']);
    await click('#budget-filter-all');
    typeInto(by('budget-search'), 'alice');
    await answer();
    expect(listed()).toEqual(['member-budget-alice@acme.test']);
    typeInto(by('budget-search'), 'nobody');
    await answer();
    expect(words(by('budgets-filtered-empty'))).toBe('No budget matches Show everyone');
    await click('[data-testid=budgets-filtered-empty] button');
    expect(listed()).toHaveLength(5);
  });

  it('shows the search of a phone once it is asked for', async () => {
    fakeScreen(24);
    await open();
    expect(by('budget-search')).toBeNull();
    await click('[data-testid=budget-find]');
    typeInto(by('budget-search'), 'ops');
    await answer();
    expect(listed()).toEqual(['identity-budget-svc-ops']);
    // Closing it shows everyone again.
    await click('[data-testid=budget-find]');
    expect(listed()).toHaveLength(5);
  });

  it('gives a service account a budget of its own', async () => {
    await open();
    await click('[data-testid="identity-budget-svc-reader"] button');
    expect(words($('[data-testid=budget-panel] h2'))).toBe('Budget of svc-reader');
    await click('#budget-own');
    typeInto($('#budget-amount'), '25');
    submitForm($('#budget-form'));
    const sent = await answer({
      [`PATCH ${BASE}/principals/${IDS.svcReader}/model-access`]: aModelAccess({
        principalId: IDS.svcReader,
        budgetUsd: 25,
        budgetOverridden: true,
        spentUsd: 4.2,
      }),
    });
    expect(bodies(sent)).toEqual([
      [`${BASE}/principals/${IDS.svcReader}/model-access`, { budgetUsd: 25 }],
    ]);
    expect(words(by('identity-budget-svc-reader'))).toContain('$4.20 of $25');
    expect(notify.success).toHaveBeenCalledWith('Budget of svc-reader saved', '$25 every 30 days.');
  });

  it('opens the budget a link names, and the company key’s', async () => {
    await open({}, 'company');
    expect(words($('[data-testid=budget-panel] h2'))).toBe('Budget of the company key');
    await click('#budget-own');
    typeInto($('#budget-amount'), '5');
    submitForm($('#budget-form'));
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const sent = await answer({
      [`PATCH ${BASE}/model-access/company-key`]: aCompanyKey({
        budgetUsd: 5,
        budgetOverridden: true,
      }),
    });
    expect(bodies(sent)).toEqual([[`${BASE}/model-access/company-key`, { budgetUsd: 5 }]]);
    expect(words(by('company-budget'))).toContain('$0.50 of $5');
    // The address no longer opens it.
    expect(navigate).toHaveBeenCalledWith([], { queryParams: { open: null }, replaceUrl: true });
  });

  it('changes everyone’s budget, and says first whose key that reaches', async () => {
    await open();
    await click('[data-testid=open-default-budget]');
    expect(words(by('reach'))).toContain('For every member and service account');
    typeInto($('#default-budget'), 'lots');
    submitForm($('#default-budget-form'));
    await answer();
    expect(words(by('default-budget-panel'))).toContain('Enter an amount from 0 to 1,000,000');
    typeInto($('#default-budget'), '20');
    await click('#default-models-only');
    $('[aria-label="Models it may use"] li:last-child input').click();
    await answer();
    expect(words(by('reach'))).toBe(
      'Changes the keys of Alice Novak, Bob Marek, svc-reader and Company key at once. svc-ops keeps its own.',
    );
    submitForm($('#default-budget-form'));
    const saved = aModelSettings({ defaultBudgetUsd: 20, defaultModels: ['gpt-5.4'] });
    const sent = await answer({ [`PUT ${SETTINGS}`]: saved });
    expect(bodies(sent)).toEqual([
      [
        SETTINGS,
        {
          gateway: 'BUNDLED',
          defaultBudgetUsd: 20,
          budgetPeriod: '30d',
          defaultModels: ['gpt-5.4'],
        },
      ],
    ]);
    // Each key follows at once, so each is read again.
    expect(sent.map((r) => `GET ${r.request.url}`)).toContain(accessOf(IDS.alice));
    expect(notify.success).toHaveBeenCalledWith('Everyone’s budget saved');
    expect(words(by('open-default-budget'))).toContain('Everyone gets $20 every 30 days');
  });

  it('changes the alerts, and shows the month so far beside the amount', async () => {
    const report = aSpendReport();
    const settings: ModelSettings = aModelSettings({
      budgetAlertThresholds: [80, 100],
      monthlyAlertUsd: 2000,
    });
    await open({
      [`GET ${SETTINGS}`]: settings,
      [`GET ${BASE}/spend`]: { ...report, totals: { ...report.totals, costUsd: 212.8 } },
    });
    await click('[data-testid=open-alerts]');
    expect(words(by('alerts-panel'))).toContain('so far: $212.80.');
    await click('[data-percent="80"]');
    await click('[data-testid=alert-add]');
    typeInto($('#alert-add'), '120');
    await answer();
    expect(words(by('alerts-panel'))).toContain('Enter a whole percentage from 1 to 100.');
    typeInto($('#alert-add'), '50');
    typeInto($('#monthly-alert'), '');
    submitForm($('#alerts-form'));
    const sent = await answer({
      [`PUT ${SETTINGS}`]: aModelSettings({
        budgetAlertThresholds: [50, 100],
        monthlyAlertUsd: null,
      }),
    });
    expect(bodies(sent)[0][1]).toMatchObject({
      budgetAlertThresholds: [50, 100],
      clearMonthlyAlert: true,
    });
    expect(words(by('open-alerts'))).toBe('Alerts at 50% and 100% None for the company’s month');
  });

  it('asks for keys instead of budgets where the company’s gateway team makes them', async () => {
    await open({
      [`GET ${SETTINGS}`]: aModelSettings({
        gateway: 'PROVIDED',
        vendor: 'GENERIC',
        adminKeySet: false,
        modelUrl: 'https://ai-gateway.acme.test',
      }),
    });
    expect(words(el)).toContain('Your gateway holds the budgets');
    expect(by('open-default-budget')).toBeNull();
    expect(words(by('member-budget-alice@acme.test').querySelector('[data-testid=amount]'))).toBe(
      '',
    );
    await click('[data-testid="member-budget-alice@acme.test"] button');
    expect(words($('[data-testid=budget-panel] h2'))).toBe('Key of Alice Novak');
  });

  it('leads to the gateway while there is none', async () => {
    await open({
      [`GET ${SETTINGS}`]: aModelSettings({
        configured: false,
        relayEnabled: false,
        testedAt: null,
      }),
      [`GET ${SETTINGS}/models`]: new Refuse(409, 'GATEWAY_NOT_CONFIGURED'),
    });
    expect(words(el)).toContain('No model gateway yet');
    expect($('a[noticeAction]').getAttribute('href')).toBe('/c/c1/models');
  });

  it('keeps the rest when a budget or the settings cannot be read', async () => {
    await open({
      [`GET ${SETTINGS}`]: new Refuse(403, 'FORBIDDEN'),
      [accessOf(IDS.alice)]: new Refuse(404, 'NOT_FOUND'),
    });
    expect(words(el)).toContain('Only owners and admins set up the models.');
    expect(by('member-budget-alice@acme.test').getAttribute('data-state')).toBe('unread');
    expect(by('member-budget-alice@acme.test').querySelector('[role=alert]')).not.toBeNull();
    expect(listed()).toHaveLength(5);
  });
});
