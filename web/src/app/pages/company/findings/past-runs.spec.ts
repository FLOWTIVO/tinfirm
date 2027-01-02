import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { RunReviewJob } from '../../../api/generated/models';
import { aRunReviewJob, aRunReviewRule } from '../../../testing/fixtures';
import {
  fakeCurrentCompany,
  fakeNotify,
  problem,
  provideTestHttp,
  settle,
  submitForm,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { PastRuns } from './past-runs';

const JOBS = '/api/companies/c1/run-review/jobs';
const RULES = '/api/companies/c1/run-review/rules';

describe('PastRuns', () => {
  let fixture: ComponentFixture<PastRuns>;
  let http: HttpTestingController;
  let notify: ReturnType<typeof fakeNotify>['notify'];

  async function open(jobs: RunReviewJob[] = [], asked = false) {
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      providers: [...provideTestHttp(), fakeCurrentCompany('ADMIN').provider, notifier.provider],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(PastRuns);
    fixture.componentRef.setInput('asked', asked);
    await settle();
    http.expectOne(RULES).flush([aRunReviewRule()]);
    http.expectOne(JOBS).flush(jobs);
    await settle();
    await fixture.whenStable();
  }

  // The panel stands outside the page.
  const q = (id: string) => document.querySelector<HTMLElement>(`[data-testid=${id}]`);
  const all = (id: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid=${id}]`)];
  const openPanel = async () => {
    q('open-past-runs')!.click();
    await settle();
    await fixture.whenStable();
  };
  const start = async () => {
    submitForm(document.querySelector('#past-runs-form'));
    await settle();
    return http.expectOne({ method: 'POST', url: JOBS });
  };
  const jobsAgain = async (jobs: RunReviewJob[]) => {
    http.expectOne({ method: 'GET', url: JOBS }).flush(jobs);
    await settle();
  };

  afterEach(() => {
    http.verify();
    TestBed.resetTestingModule();
  });

  it('says what the last ones did, and folds the earlier ones', async () => {
    await open([
      aRunReviewJob({ runsFailed: 2 }),
      aRunReviewJob({ id: 'j2' }),
      aRunReviewJob({ id: 'j3' }),
    ]);
    expect(words(q('open-past-runs'))).toMatch(/Last on .+, 2 findings/);
    const job = all('review-job')[0];
    expect(job.dataset['status']).toBe('DONE');
    expect(words(job)).toContain('Many denied tools in one run');
    expect(words(job)).toContain(
      'Done: 1,204 runs checked, 2 findings, 2 could not be checked. Runs from',
    );
    expect(words(job)).toContain('by Adam Admin.');
    expect(words(fixture.nativeElement.querySelector('summary'))).toBe('Earlier 1');
    expect(all('cancel-job')).toHaveLength(0);
  });

  it('runs a rule over the time picked, then reads the jobs again', async () => {
    await open();
    expect(words(q('open-past-runs'))).toContain('Not done yet');
    await openPanel();
    expect(words(q('past-runs'))).toContain('A run was denied at least 5 different tools.');
    document.querySelector<HTMLInputElement>('#job-period-30')!.click();
    await settle();
    const req = await start();
    expect(req.request.body.ruleId).toBe('denied-tools');
    const days = (Date.parse(req.request.body.to) - Date.parse(req.request.body.from)) / 86_400_000;
    expect(days).toBe(30);
    expect(Date.parse(req.request.body.to)).toBeLessThan(Date.now());
    req.flush(aRunReviewJob({ status: 'QUEUED' }), { status: 201, statusText: 'Created' });
    await settle();
    await jobsAgain([aRunReviewJob({ status: 'QUEUED' })]);
    expect(notify.success).toHaveBeenCalledWith('The rule is running over past runs');
    expect(words(q('open-past-runs'))).toContain('One is running now');
    // One at a time: no second while this one is queued.
    await openPanel();
    expect(q('job-active')).not.toBeNull();
    expect(q('start-job')!.hasAttribute('disabled')).toBe(true);
  });

  it('opens the panel for who came to check the runs that were not', async () => {
    await open([], true);
    expect(q('past-runs')).not.toBeNull();
  });

  it('words one refused because another is running', async () => {
    await open();
    await openPanel();
    (await start()).flush(problem(409, 'RUN_REVIEW_JOB_ACTIVE'), {
      status: 409,
      statusText: 'Conflict',
    });
    await settle();
    await jobsAgain([]);
    expect(words(q('job-error'))).toContain('A rule is already running over past runs.');
    expect(notify.success).not.toHaveBeenCalled();
  });

  it('stops one that waits or runs', async () => {
    const running = aRunReviewJob({ status: 'RUNNING', finishedAt: null });
    await open([running, aRunReviewJob({ id: 'done' })]);
    expect(all('cancel-job')).toHaveLength(1);
    q('cancel-job')!.click();
    await settle();
    http
      .expectOne({ method: 'POST', url: `${JOBS}/${running.id}/cancel` })
      .flush(aRunReviewJob({ status: 'CANCELLED' }));
    await settle();
    await jobsAgain([aRunReviewJob({ status: 'CANCELLED' })]);
    expect(notify.success).toHaveBeenCalledWith('The check of past runs is stopped');
    expect(words(q('review-job'))).toContain('Cancelled:');
    expect(q('cancel-job')).toBeNull();
  });

  it('reads the jobs again while one runs', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      await open([aRunReviewJob({ status: 'RUNNING', runsChecked: 200 })]);
      vi.advanceTimersByTime(5000);
      await settle();
      await jobsAgain([aRunReviewJob({ status: 'DONE', runsChecked: 1204 })]);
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
