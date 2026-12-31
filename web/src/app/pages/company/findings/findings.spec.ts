import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { Licence, Role, RunFinding, RunReviewJob } from '../../../api/generated/models';
import {
  aCommunityLicence,
  anAgentSummary,
  aRunFinding,
  aRunReviewJob,
  aRunReviewRule,
} from '../../../testing/fixtures';
import {
  fakeCurrentCompany,
  fakeLicence,
  fakeNotify,
  problem,
  provideTestHttp,
  settle,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { Findings } from './findings';
import {
  factLabel,
  factRows,
  filtersFromQuery,
  filtersToQuery,
  jobActive,
  jobPeriod,
} from './findings-view';

const FINDINGS = '/api/companies/c1/run-findings';
const RULES = '/api/companies/c1/run-review/rules';
const JOBS = '/api/companies/c1/run-review/jobs';
const STATUS = '/api/companies/c1/run-review/status';
const AGENTS = '/api/companies/c1/agents';
const AGENT = '3b9d6e2c-0000-7c3a-9b4e-2f1a3c5d7e9f';

describe('the findings’ words', () => {
  it.each<[string, string]>([
    ['deniedTools', 'Denied tools'],
    ['baseline_runs', 'Baseline runs'],
    ['p95', 'P95'],
  ])('labels the fact %s', (key, label) => {
    expect(factLabel(key)).toBe(label);
  });

  it('shows a fact as text, a list as a list and an object by its fields', () => {
    expect(
      factRows({
        calls: 180,
        tools: ['a', 'b'],
        write: { systemId: 's1', tool: 'post' },
        requests: [{ type: 'HOST', host: 'example.org' }],
        ok: true,
        none: null,
      }),
    ).toEqual([
      { key: 'calls', label: 'Calls', value: '180' },
      { key: 'tools', label: 'Tools', items: ['a', 'b'] },
      { key: 'write', label: 'Write', items: ['System id: s1', 'Tool: post'] },
      { key: 'requests', label: 'Requests', items: ['type: HOST, host: example.org'] },
      { key: 'ok', label: 'Ok', value: 'Yes' },
      { key: 'none', label: 'None', value: '—' },
    ]);
  });

  it('keeps only the filters the API takes', () => {
    expect(
      filtersFromQuery({
        status: 'OPEN',
        severity: 'URGENT',
        agentId: 'x',
        ruleId: 'denied-tools',
      }),
    ).toEqual({ status: 'OPEN', severity: undefined, agentId: undefined, ruleId: 'denied-tools' });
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
  let notify: ReturnType<typeof fakeNotify>['notify'];

  async function open(
    options: {
      role?: Role | null;
      licence?: Licence | null;
      query?: Record<string, string>;
      findings?: RunFinding[];
      nextCursor?: string | null;
      jobs?: RunReviewJob[];
      skipped?: number;
    } = {},
  ) {
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      imports: [Findings],
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany(options.role === undefined ? 'ADMIN' : options.role).provider,
        fakeLicence(options.licence ?? undefined).provider,
        notifier.provider,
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
    for (const req of http.match(JOBS)) req.flush(options.jobs ?? []);
    for (const req of http.match(STATUS)) req.flush({ runsSkipped: options.skipped ?? 0 });
    // The checks of tool calls have their own spec.
    for (const url of [
      'run-review/settings',
      'model-access/company-key',
      'model-settings/models',
    ]) {
      for (const req of http.match(`/api/companies/c1/${url}`)) {
        req.flush(problem(409, 'GATEWAY_NOT_CONFIGURED'), { status: 409, statusText: 'Conflict' });
      }
    }
    await settle();
    await fixture.whenStable();
    return list[0];
  }

  const q = (id: string) => el.querySelector<HTMLElement>(`[data-testid=${id}]`);
  const all = (id: string) => [...el.querySelectorAll<HTMLElement>(`[data-testid=${id}]`)];

  afterEach(() => http.verify());

  it('lists the findings: severity, rule, agent, when the run ended, status, each a link', async () => {
    const req = await open({
      findings: [
        aRunFinding(),
        aRunFinding({ id: 'f2', severity: 'HIGH', status: 'CONFIRMED', agentName: null }),
      ],
    });
    expect(req.request.params.get('limit')).toBe('50');
    expect(req.request.params.keys().sort()).toEqual(['limit']);
    const rows = all('finding');
    expect(rows).toHaveLength(2);
    expect(words(rows[0])).toContain('Medium');
    expect(words(rows[0])).toContain('Many denied tools in one run');
    expect(words(rows[0])).toContain('Analyst · run ended');
    expect(words(rows[0])).toContain('Open');
    expect(rows[0].querySelector('a')?.getAttribute('href')).toBe(
      '/c/c1/findings/7a0c1f5e-0000-7c3a-9b4e-2f1a3c5d7e9f',
    );
    expect(words(rows[1])).toContain('High');
    expect(words(rows[1])).toContain('Agent 3b9d6e2c');
    expect(words(rows[1])).toContain('Confirmed');
    expect(words(q('findings-end'))).toBe('2 findings');
  });

  it('sends the URL’s filters to the server, and shows them chosen', async () => {
    const req = await open({
      query: { status: 'OPEN', severity: 'HIGH', agentId: AGENT, ruleId: 'tool-volume' },
    });
    const params = req.request.params;
    expect(params.get('status')).toBe('OPEN');
    expect(params.get('severity')).toBe('HIGH');
    expect(params.get('agentId')).toBe(AGENT);
    expect(params.get('ruleId')).toBe('tool-volume');
    expect(el.querySelector<HTMLSelectElement>('#finding-agent')?.value).toBe(AGENT);
    expect(el.querySelector<HTMLSelectElement>('#finding-rule')?.value).toBe('tool-volume');
    expect(q('clear-filters')).not.toBeNull();
  });

  it('keeps a chosen filter in the URL', async () => {
    await open();
    const select = el.querySelector<HTMLSelectElement>('#finding-status')!;
    select.value = 'FALSE_POSITIVE';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(navigate).toHaveBeenCalledWith([], {
      queryParams: { status: 'FALSE_POSITIVE', severity: null, agentId: null, ruleId: null },
      queryParamsHandling: 'merge',
    });
  });

  it('loads the next page on "Load more"', async () => {
    await open({ nextCursor: 'c2' });
    q('load-more')!.click();
    await settle();
    const more = http.expectOne((r) => r.url === FINDINGS);
    expect(more.request.params.get('cursor')).toBe('c2');
    more.flush({ items: [aRunFinding({ id: 'f2' })] });
    await settle();
    expect(all('finding')).toHaveLength(2);
  });

  it('says so when nothing was found, and when no finding matches', async () => {
    await open({ findings: [] });
    expect(words(q('findings-empty'))).toContain('No findings');
    TestBed.resetTestingModule();
    await open({ findings: [], query: { status: 'CONFIRMED' } });
    expect(words(q('findings-empty'))).toContain('No finding matches');
  });

  it('shows what Community lacks, and asks the server nothing', async () => {
    await open({ licence: aCommunityLicence() });
    expect(words(q('findings-edition'))).toContain('need a Pro licence');
    expect(q('edition-badge-RUN_REVIEW')).not.toBeNull();
    expect(q('finding-filters')).toBeNull();
    expect(q('review-jobs')).toBeNull();
  });

  it('shows a member nothing, and asks the server nothing', async () => {
    await open({ role: 'MEMBER' });
    expect(q('findings-forbidden')).not.toBeNull();
    expect(q('finding-filters')).toBeNull();
  });

  it('lists the latest jobs with their counts', async () => {
    await open({ jobs: [aRunReviewJob()] });
    const job = q('review-job')!;
    expect(job.dataset['status']).toBe('DONE');
    expect(words(job)).toContain('Done');
    expect(words(job)).toContain('Many denied tools in one run · v1');
    expect(words(job)).toContain('1,204 runs checked, 2 findings raised');
    expect(words(job)).toContain('Adam Admin');
  });

  it('starts a job for the rule and the period, then reads the jobs again', async () => {
    await open();
    expect(words(q('job-rule-description'))).toBe('A run was denied at least 5 different tools.');
    const period = el.querySelector<HTMLSelectElement>('#job-period')!;
    period.value = '30';
    period.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    q('start-job')!.click();
    await settle();
    const req = http.expectOne({ method: 'POST', url: JOBS });
    expect(req.request.body.ruleId).toBe('denied-tools');
    const days = (Date.parse(req.request.body.to) - Date.parse(req.request.body.from)) / 86_400_000;
    expect(days).toBe(30);
    expect(Date.parse(req.request.body.to)).toBeLessThan(Date.now());
    req.flush(aRunReviewJob({ status: 'QUEUED' }), { status: 201, statusText: 'Created' });
    await settle();
    http.expectOne({ method: 'GET', url: JOBS }).flush([aRunReviewJob({ status: 'QUEUED' })]);
    await settle();
    expect(notify.success).toHaveBeenCalledWith('The rule is running over past runs');
    expect(q('review-job')!.dataset['status']).toBe('QUEUED');
    // One at a time: no second job while this one is queued.
    expect(q('start-job')!.hasAttribute('disabled')).toBe(true);
  });

  it('cancels a job that waits or runs, and says what a job could not check', async () => {
    const running = aRunReviewJob({ status: 'RUNNING', finishedAt: null });
    await open({ jobs: [running, aRunReviewJob({ id: 'done', runsFailed: 2 })] });
    expect(all('cancel-job')).toHaveLength(1);
    expect(words(all('review-job')[1])).toContain('2 could not be checked');
    q('cancel-job')!.click();
    await settle();
    http
      .expectOne({ method: 'POST', url: `${JOBS}/${running.id}/cancel` })
      .flush(aRunReviewJob({ status: 'CANCELLED' }));
    await settle();
    http.expectOne({ method: 'GET', url: JOBS }).flush([aRunReviewJob({ status: 'CANCELLED' })]);
    await settle();
    expect(notify.success).toHaveBeenCalledWith('The job is cancelled');
    expect(words(q('review-job'))).toContain('Cancelled');
    expect(q('cancel-job')).toBeNull();
    expect(q('start-job')!.hasAttribute('disabled')).toBe(false);
  });

  it('says how many runs the review gave up on, and nothing when none', async () => {
    await open({ skipped: 3 });
    expect(words(q('runs-skipped'))).toContain('3 runs could not be reviewed');
    TestBed.resetTestingModule();
    await open();
    expect(q('runs-skipped')).toBeNull();
  });

  it('words a job refused because one is running', async () => {
    await open();
    q('start-job')!.click();
    await settle();
    http
      .expectOne({ method: 'POST', url: JOBS })
      .flush(problem(409, 'RUN_REVIEW_JOB_ACTIVE'), { status: 409, statusText: 'Conflict' });
    await settle();
    http.expectOne({ method: 'GET', url: JOBS }).flush([]);
    await settle();
    expect(words(q('job-error'))).toContain('A rule is already running over past runs.');
    expect(notify.success).not.toHaveBeenCalled();
  });

  it('reads the jobs and the findings again while a job runs', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      await open({ jobs: [aRunReviewJob({ status: 'RUNNING', runsChecked: 200 })] });
      vi.advanceTimersByTime(5000);
      await settle();
      http
        .expectOne({ method: 'GET', url: JOBS })
        .flush([aRunReviewJob({ status: 'DONE', runsChecked: 1204 })]);
      http.expectOne((r) => r.url === FINDINGS).flush({ items: [aRunFinding()] });
      await settle();
      expect(words(q('review-job'))).toContain('1,204 runs checked');
      // Done: nothing is read again.
      vi.advanceTimersByTime(5000);
      await settle();
      http.expectNone({ method: 'GET', url: JOBS });
    } finally {
      vi.useRealTimers();
    }
  });
});
