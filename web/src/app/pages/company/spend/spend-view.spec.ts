import { HttpTestingController, type TestRequest } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Role, SpendReport } from '../../../api/generated/models';
import {
  aMember,
  aModelAccess,
  aModelSettings,
  anAmounts,
  aServiceIdentity,
  aSpendReport,
  aSpendRow,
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
import { MySpend } from './my-spend';
import { SpendPage } from './spend-page';

const API = '/api/companies/c1';
const SPEND = `${API}/spend`;

const ROUTES: Record<string, Answer> = {
  [`GET ${API}/agents`]: { items: [{ id: 'a-ba', name: 'Business analyst' }] },
  [`GET ${API}/triggers`]: { items: [{ id: 't-1', name: 'Triage new issues' }] },
  [`GET ${API}/members`]: {
    items: [
      aMember({ userId: 'u-bob', principalId: 'p-bob', displayName: 'Bob' }),
      aMember({ userId: 'u-x', principalId: null, displayName: 'Xavier' }),
    ],
  },
  [`GET ${API}/service-identities`]: {
    items: [aServiceIdentity({ id: 'p-svc', name: 'svc-reader' })],
  },
  [`GET ${API}/model-settings`]: aModelSettings({ monthlyAlertUsd: 2000 }),
  [`GET ${API}/me/model-access`]: aModelAccess({ principalId: 'p-me' }),
};

/** A row by conversation, its key as the caller may see it. */
const conversation = (key: Record<string, unknown>) => ({
  keys: [{ dimension: 'conversation' as const, folded: false, ...key }],
  amounts: anAmounts(),
});

describe('the spend', () => {
  let fixture: ComponentFixture<unknown>;
  let http: HttpTestingController;
  let company: ReturnType<typeof fakeCurrentCompany>;
  let el: HTMLElement;
  let routes: Record<string, Answer>;

  /** Opens a page with its first report, and returns what it asked for. */
  async function open(
    report: Answer = aSpendReport(),
    {
      role = 'ADMIN' as Role,
      rem = 64,
      page = SpendPage as typeof SpendPage | typeof MySpend,
    } = {},
  ): Promise<TestRequest[]> {
    fakeScreen(rem);
    company = fakeCurrentCompany(role);
    routes = { ...ROUTES, [`GET ${SPEND}`]: report };
    TestBed.configureTestingModule({
      providers: [provideRouter([]), ...provideTestHttp(), company.provider, fakeNotify().provider],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent<unknown>(page);
    el = fixture.nativeElement;
    return asked();
  }

  /** What the page asks the spend for, each request answered. */
  async function asked(extra: Record<string, Answer> = {}): Promise<TestRequest[]> {
    const sent = await serve(http, { ...routes, ...extra });
    await fixture.whenStable();
    return sent.filter((r) => r.request.url === SPEND);
  }

  const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
    document.querySelector<T>(selector)!;
  const by = (testId: string) => $(`[data-testid="${testId}"]`);
  const click = async (selector: string) => {
    $(selector).click();
    return asked();
  };
  const pick = (selector: string, value: string) => {
    const select = $<HTMLSelectElement>(selector);
    select.value = value;
    select.dispatchEvent(new Event('change'));
  };
  const show = async () => {
    submitForm($('#spend-filter-form'));
    return asked();
  };
  const rows = () => Array.from(el.querySelectorAll('[data-testid=spend-row]'), (r) => words(r));
  const grouped = (sent: TestRequest[]) => sent.map((r) => r.request.params.get('groupBy'));

  afterEach(() => {
    http.verify();
    $('.cdk-overlay-container')?.replaceChildren();
    fixture.destroy();
    vi.unstubAllGlobals();
  });

  it('asks for this month by person, in the browser’s zone, and for its days', async () => {
    const sent = await open();
    expect(grouped(sent)).toEqual(['payer', 'period']);
    const params = sent[0].request.params;
    expect(params.get('from')).toMatch(/^\d{4}-\d{2}-01$/);
    expect(params.get('zone')).toBeTruthy();
    expect(words(by('spend-total'))).toBe('$4.70');
    expect(rows()).toEqual([
      expect.stringContaining('Alice $4.20 3 turns · 12.4K tokens'),
      expect.stringContaining('Bob $0.50 1 turn · 12.4K tokens'),
    ]);
    expect(words(el)).toContain('Admins are told at $2,000 a month.');
    expect(by('spend-alert').getAttribute('href')).toBe('/c/c1/budgets?open=alerts');
  });

  it('asks for no days on a phone, which shows none', async () => {
    expect(grouped(await open(aSpendReport(), { rem: 24 }))).toEqual(['payer']);
    expect($('app-columns')).toBeNull();
  });

  it('shows the relay’s share, and the subscriptions in a row of their own', async () => {
    await open(
      aSpendReport({
        rows: [
          aSpendRow('Alice', { amounts: anAmounts({ relayCostUsd: 1 }) }),
          aSpendRow('Bob', { amounts: anAmounts({ costUsd: 0, subscriptionTokens: 5000 }) }),
        ],
        totals: anAmounts({ costUsd: 4.2, relayCostUsd: 1, subscriptionTokens: 5000 }),
      }),
    );
    expect(words(by('spend-sources'))).toContain('$1.00 of it is Tinfirm’s own count');
    expect(words(by('spend-sources'))).toContain('Turns on a subscription show the tokens');
    expect(words(by('spend-subscriptions'))).toContain('On members’ subscriptions No cost');
    const only = await click('[data-testid=spend-subscriptions]');
    expect(only[0].request.params.get('source')).toBe('SUBSCRIPTION');
  });

  it('links a conversation the reader may open, and folds those of others', async () => {
    await open(
      aSpendReport({
        groupBy: ['conversation'],
        rows: [
          conversation({ id: 'cv-bob', key: 'BOB-3', title: 'Mine' }),
          conversation({ folded: true, personPrincipalId: 'p-bob' }),
        ],
      }),
      { role: 'OWNER' },
    );
    expect(rows()[0]).toContain('BOB-3 · Mine');
    expect(rows()[1]).toContain('Their personal conversations');
    const links = el.querySelectorAll('[data-testid=spend-row] a');
    expect(Array.from(links, (a) => a.getAttribute('href'))).toEqual([
      '/c/c1/conversations/cv-bob',
    ]);
  });

  it('opens a person’s own spend by agent, and goes back with the chip', async () => {
    await open();
    const opened = await click('[data-testid=spend-row] button');
    expect(grouped(opened)).toContain('agent');
    expect(
      opened.every((r) => r.request.params.get('payerId') === aSpendRow('Alice').keys[0].id),
    ).toBe(true);
    expect(words(by('spend-chips'))).toBe('Alice');
    const back = await click('[data-testid=spend-chip-payerId]');
    expect(back[0].request.params.has('payerId')).toBe(false);
  });

  it('groups by a second thing under each row, and per week over time', async () => {
    await open();
    await click('[data-testid=spend-then]');
    pick('select#spend-then', 'agent');
    const alice = aSpendRow('Alice').keys[0];
    const both = await serveShow({
      'payer,agent': aSpendReport({
        groupBy: ['payer', 'agent'],
        rows: [
          {
            keys: [
              alice,
              { dimension: 'agent', id: 'a-ba', label: 'Business analyst', folded: false },
            ],
            amounts: anAmounts({ costUsd: 3 }),
          },
        ],
      }),
    });
    expect(grouped(both)).toContain('payer,agent');
    expect(words(by('spend-part'))).toContain('Business analyst $3.00');

    routes[`GET ${SPEND}`] = aSpendReport({ rows: [] });
    await click('#spend-group-period');
    const weekly = await click('#spend-bucket-WEEK');
    expect(weekly.every((r) => r.request.params.get('bucket') === 'WEEK')).toBe(true);
  });

  it('forgets the second grouping once it is the first', async () => {
    await open(aSpendReport({ rows: [] }));
    await click('[data-testid=spend-then]');
    pick('select#spend-then', 'agent');
    await show();
    expect(words(by('spend-then'))).toBe('Then by agent');
    await click('#spend-group-agent');
    expect(words(by('spend-then'))).toBe('Then by');
    await click('#spend-group-model');
    expect(words(by('spend-then'))).toBe('Then by');
  });

  it('shows nothing of one company in another, and keeps the last report while it reads', async () => {
    await open();
    await click('[data-testid=spend-row] button');
    expect(words(by('spend-chips'))).toBe('Alice');
    $('#spend-group-model').click();
    TestBed.tick();
    expect(words(by('spend-total'))).toBe('$4.70');
    await asked();

    company.fake.id.set('c2');
    TestBed.tick();
    expect(words(by('spend-total'))).toBe('…');
    expect(words(by('spend-chips'))).toBe('');
    expect(rows()).toEqual([]);
    http.match(() => true).forEach((r) => r.flush(null, { status: 500, statusText: 'Down' }));
    await fixture.whenStable();
    expect(words(by('spend-total'))).toBe('…');
    expect(words(el)).toContain("Couldn't load the spend");
  });

  /** Presses "Show", with an answer by what is grouped. */
  async function serveShow(reports: Record<string, SpendReport>): Promise<TestRequest[]> {
    submitForm($('#spend-filter-form'));
    return asked({
      [`GET ${SPEND}`]: (r: TestRequest) =>
        reports[r.request.params.get('groupBy') ?? ''] ?? aSpendReport(),
    });
  }

  it('filters by who paid, the agent and the source once “Show” is pressed, and clears', async () => {
    await open();
    await click('[data-testid=spend-filter]');
    // A member without a principal here is no one to filter by.
    expect(Array.from($<HTMLSelectElement>('#spend-payer').options, (o) => o.text)).toEqual([
      'Everyone',
      'Bob',
      'svc-reader',
    ]);
    pick('#spend-payer', 'p-bob');
    pick('#spend-agent', 'a-ba');
    pick('#spend-source', 'RELAY');
    expect(await asked()).toEqual([]);
    const sent = await show();
    const params = sent[0].request.params;
    expect([params.get('payerId'), params.get('agentId'), params.get('source')]).toEqual([
      'p-bob',
      'a-ba',
      'RELAY',
    ]);
    expect(Array.from(by('spend-chips').querySelectorAll('button'), (b) => words(b))).toEqual([
      'Bob',
      'Business analyst',
      expect.any(String),
    ]);
    await click('[data-testid=spend-filter]');
    const cleared = await click('[data-testid=spend-clear-filters]');
    expect(cleared[0].request.params.has('payerId')).toBe(false);
    expect(by('spend-chips').querySelector('button')).toBeNull();
  });

  it('offers a member no people to filter by, and no alert', async () => {
    await open(aSpendReport(), { role: 'MEMBER' });
    await click('[data-testid=spend-filter]');
    expect($('#spend-payer')).toBeNull();
    expect(Array.from($<HTMLSelectElement>('#spend-trigger').options, (o) => o.text)).toEqual([
      'Any, or none',
      'Triage new issues',
    ]);
    expect(by('spend-alert')).toBeNull();
  });

  it('refuses a range the server would refuse, before asking', async () => {
    await open();
    await click('[data-testid=spend-days]');
    const from = $<HTMLInputElement>('#spend-from');
    from.value = '2024-01-01';
    from.dispatchEvent(new Event('change'));
    await asked();
    expect(words(by('spend-range-error'))).toBe('A range covers at most 366 days.');
    expect((by('spend-show') as HTMLButtonElement).disabled).toBe(true);
    expect(await show()).toEqual([]);
  });

  it('says when nothing was spent, and when the filters match nothing', async () => {
    const nothing = aSpendReport({ rows: [], totals: anAmounts({ runs: 0, costUsd: 0 }) });
    await open(nothing);
    expect(words(by('spend-empty'))).toContain('Nothing spent on these days');
    await click('[data-testid=spend-filter]');
    typeInto($('#spend-model'), 'gpt-5.4');
    await show();
    expect(words(by('spend-empty'))).toContain('Take one away to see more');
  });

  it('explains SPEND_RANGE_INVALID from the server', async () => {
    await open(new Refuse(400, 'SPEND_RANGE_INVALID'));
    expect(words(el)).toContain('cover at most 366 days');
  });

  it('downloads the same rows as CSV', async () => {
    await open();
    const created = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    const saved = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    by('spend-csv').click();
    const sent = await asked({ [`GET ${SPEND}`]: 'payer,runs\nAlice,3\n' });
    expect(grouped(sent)).toEqual(['payer']);
    expect(sent[0].request.headers.get('Accept')).toBe('text/csv');
    expect(created).toHaveBeenCalled();
    expect(saved).toHaveBeenCalled();
    created.mockRestore();
    saved.mockRestore();
  });

  describe('of the reader alone', () => {
    it('asks an admin’s only for what they pay, by agent, beside their budget', async () => {
      const sent = await open(aSpendReport({ groupBy: ['agent'] }), { page: MySpend });
      expect(grouped(sent)).toEqual(['agent', 'period']);
      expect(sent.every((r) => r.request.params.get('payerId') === 'p-me')).toBe(true);
      expect(words(el)).toContain('Of your $50, resets 1 Nov');
      expect($('#spend-group-payer')).toBeNull();
    });

    it('is a page over the accounts on a phone, and over the inbox for a Viewer', async () => {
      await open(aSpendReport({ groupBy: ['agent'] }), { page: MySpend, rem: 24, role: 'VIEWER' });
      expect(el.querySelector('header a')?.getAttribute('href')).toBe('/c/c1/inbox');
      await click('[data-testid=spend-open-filter]');
      expect(by('spend-filters')).not.toBeNull();
    });
  });
});
