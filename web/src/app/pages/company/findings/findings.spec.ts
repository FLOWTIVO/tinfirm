import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { Licence, Role, RunFinding, RunReviewJob } from '../../../api/generated/models';
import {
  aCommunityLicence,
  anAgentSummary,
  aRunFinding,
  aRunReviewRule,
} from '../../../testing/fixtures';
import {
  fakeCurrentCompany,
  fakeLicence,
  provideTestHttp,
  settle,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { FindingDecisions } from './finding-decisions';
import { Findings } from './findings';
import { filtersFromQuery, filtersToQuery, jobActive, jobPeriod } from './findings-view';

const FINDINGS = '/api/companies/c1/run-findings';
const RULES = '/api/companies/c1/run-review/rules';
const STATUS = '/api/companies/c1/run-review/status';
const AGENTS = '/api/companies/c1/agents';
const AGENT = '3b9d6e2c-0000-7c3a-9b4e-2f1a3c5d7e9f';

describe('the findings’ words', () => {
  it('keeps only the filters the API takes', () => {
    expect(
      filtersFromQuery({
        status: 'OPEN',
        severity: 'URGENT',
        agentId: 'x',
        ruleId: 'denied-tools',
      }),
    ).toEqual({ status: 'OPEN', severity: undefined, agentId: undefined, ruleId: 'denied-tools' });
    // The open ones are what the address without a status means.
    expect(filtersFromQuery({}).status).toBe('OPEN');
    expect(filtersToQuery({ status: 'OPEN' })['status']).toBeNull();
    expect(filtersToQuery({ status: 'CONFIRMED' })).toEqual({
      status: 'CONFIRMED',
      severity: null,
      agentId: null,
      ruleId: null,
    });
  });

  it('ends a job’s period a minute ago, the days before it', () => {
    const period = jobPeriod(30, new Date('2026-12-08T12:00:00Z'));
    expect(period).toEqual({ from: '2026-11-08T11:59:00.000Z', to: '2026-12-08T11:59:00.000Z' });
  });

  it.each<[RunReviewJob['status'], boolean]>([
    ['QUEUED', true],
    ['RUNNING', true],
    ['DONE', false],
    ['FAILED', false],
  ])('knows a %s job is active: %s', (status, active) => {
    expect(jobActive({ status })).toBe(active);
  });
});

describe('Findings', () => {
  let fixture: ComponentFixture<Findings>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let navigate: ReturnType<typeof vi.spyOn>;

  async function open(
    options: {
      role?: Role | null;
      licence?: Licence | null;
      query?: Record<string, string>;
      findings?: RunFinding[];
      nextCursor?: string | null;
      skipped?: number;
    } = {},
  ) {
    TestBed.configureTestingModule({
      imports: [Findings],
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany(options.role === undefined ? 'ADMIN' : options.role).provider,
        fakeLicence(options.licence ?? undefined).provider,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    fixture = TestBed.createComponent(Findings);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      fixture.componentRef.setInput(key, value);
    }
    el = fixture.nativeElement;
    await settle();
    const list = http.match((r) => r.url === FINDINGS);
    for (const req of list) {
      req.flush({ items: options.findings ?? [aRunFinding()], nextCursor: options.nextCursor });
    }
    for (const req of http.match(RULES)) {
      req.flush([
        aRunReviewRule(),
        aRunReviewRule({ id: 'tool-volume', title: 'Tool calls far above the agent’s usual' }),
      ]);
    }
    for (const req of http.match((r) => r.url === AGENTS)) {
      req.flush({ items: [anAgentSummary({ id: AGENT, name: 'Analyst' })] });
    }
    for (const req of http.match(STATUS)) req.flush({ runsSkipped: options.skipped ?? 0 });
    await settle();
    await fixture.whenStable();
    return list[0];
  }

  const q = (id: string) => el.querySelector<HTMLElement>(`[data-testid=${id}]`);
  const all = (id: string) => [...el.querySelectorAll<HTMLElement>(`[data-testid=${id}]`)];
  /** The filter opens over the page. */
  const openFilter = async () => {
    q('open-filter')!.click();
    await settle();
    await fixture.whenStable();
  };
  const select = (id: string) => document.querySelector<HTMLSelectElement>(`#finding-${id}`)!;

  afterEach(() => {
    http.verify();
    TestBed.resetTestingModule();
  });

  it('lists the open findings: agent, rule, how serious, when the run ended, each a link', async () => {
    const req = await open({
      findings: [aRunFinding(), aRunFinding({ id: 'f2', severity: 'HIGH', agentName: null })],
    });
    expect(req.request.params.get('limit')).toBe('50');
    expect(req.request.params.get('status')).toBe('OPEN');
    expect(req.request.params.keys().sort()).toEqual(['limit', 'status']);
    const rows = all('finding');
    expect(rows).toHaveLength(2);
    expect(words(rows[0])).toContain('Analyst');
    expect(words(rows[0])).toContain('Many denied tools in one run');
    expect(words(rows[0].querySelector('[data-testid=finding-severity]'))).toBe('Medium');
    expect(rows[0].querySelector('a')?.getAttribute('href')).toBe(
      '/c/c1/findings/7a0c1f5e-0000-7c3a-9b4e-2f1a3c5d7e9f',
    );
    expect(words(rows[1])).toContain('High');
    expect(words(rows[1])).toContain('Agent 3b9d6e2c');
    expect(words(q('finding-status-pills'))).toBe('Open 2 Confirmed Not a problem');
    expect(words(q('findings-end'))).toBe('Every run is checked when it ends.');
  });

  it('says who decided the ones that are not open', async () => {
    await open({
      query: { status: 'CONFIRMED' },
      findings: [aRunFinding({ status: 'CONFIRMED', statusByName: 'Adam Admin' })],
    });
    expect(words(all('finding')[0])).toContain('Medium · by Adam Admin');
  });

  it('sends the URL’s filters to the server, and shows them', async () => {
    const req = await open({
      query: { severity: 'HIGH', agentId: AGENT, ruleId: 'tool-volume' },
    });
    const params = req.request.params;
    expect(params.get('status')).toBe('OPEN');
    expect(params.get('severity')).toBe('HIGH');
    expect(params.get('agentId')).toBe(AGENT);
    expect(params.get('ruleId')).toBe('tool-volume');
    expect(words(q('severity-chip'))).toBe('High');
    expect(words(q('agentId-chip'))).toBe('Analyst');
    expect(words(q('ruleId-chip'))).toBe('Tool calls far above the agent’s usual');
    await openFilter();
    expect(select('agent').value).toBe(AGENT);
    expect(select('rule').value).toBe('tool-volume');
    q('severity-chip')!.click();
    expect(navigate).toHaveBeenCalledWith([], {
      queryParams: { status: null, severity: null, agentId: AGENT, ruleId: 'tool-volume' },
      queryParamsHandling: 'merge',
    });
  });

  it('keeps the pill and the filters picked in the URL', async () => {
    await open();
    el.querySelector<HTMLInputElement>('#findings-status-FALSE_POSITIVE')!.click();
    await settle();
    expect(navigate).toHaveBeenCalledWith([], {
      queryParams: { status: 'FALSE_POSITIVE', severity: null, agentId: null, ruleId: null },
      queryParamsHandling: 'merge',
    });
    await openFilter();
    select('severity').value = 'LOW';
    select('severity').dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(navigate).toHaveBeenLastCalledWith([], {
      queryParams: { status: null, severity: 'LOW', agentId: null, ruleId: null },
      queryParamsHandling: 'merge',
    });
  });

  it('loads the next page on "Load more", and says there are more than it counted', async () => {
    await open({ nextCursor: 'c2' });
    expect(words(q('finding-status-pills'))).toContain('Open 1+');
    q('load-more')!.click();
    await settle();
    const more = http.expectOne((r) => r.url === FINDINGS);
    expect(more.request.params.get('cursor')).toBe('c2');
    more.flush({ items: [aRunFinding({ id: 'f2' })] });
    await settle();
    expect(all('finding')).toHaveLength(2);
  });

  it.each<[Record<string, string>, string]>([
    [{}, 'Nothing to look at'],
    [{ status: 'CONFIRMED' }, 'Nothing confirmed'],
    [{ status: 'FALSE_POSITIVE' }, 'Nothing set aside'],
    [{ severity: 'LOW' }, 'No finding matches'],
  ])('says so when it has nothing for %o', async (query, title) => {
    await open({ findings: [], query });
    expect(words(q('findings-empty'))).toContain(title);
    expect(!!q('clear-filters')).toBe('severity' in query);
  });

  it('shows what Community lacks, and asks the server nothing', async () => {
    await open({ licence: aCommunityLicence() });
    expect(words(q('findings-edition'))).toContain('Findings need a Pro licence');
    expect(q('finding-status-pills')).toBeNull();
    expect(q('open-checks')).toBeNull();
  });

  it('shows a member nothing, and asks the server nothing', async () => {
    await open({ role: 'MEMBER' });
    expect(q('findings-forbidden')).not.toBeNull();
    expect(q('open-filter')).toBeNull();
  });

  it('leads to what is checked, and says how many runs the review gave up on', async () => {
    await open({ skipped: 3 });
    expect(q('open-checks')?.getAttribute('href')).toBe('/c/c1/findings/checks');
    expect(words(q('runs-skipped'))).toContain('3 runs are not checked.');
    expect(q('check-skipped')?.getAttribute('href')).toBe('/c/c1/findings/checks?past=');
    TestBed.resetTestingModule();
    await open();
    expect(q('runs-skipped')).toBeNull();
  });

  it('reads the list again once the finding open beside it is decided', async () => {
    await open();
    fixture.debugElement.injector.get(FindingDecisions).made.set(1);
    await settle();
    http.expectOne((r) => r.url === FINDINGS).flush({ items: [] });
    await settle();
    expect(q('findings-empty')).not.toBeNull();
  });
});
