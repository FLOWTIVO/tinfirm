import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { Conversation, Output, Role, Run } from '../../../api/generated/models';
import { fakeEventSources } from '../../../testing/fake-event-source';
import {
  aConversation,
  aModelAccess,
  aRun as run,
  aRunEvent as runEvent,
} from '../../../testing/fixtures';
import {
  fakeCurrentCompany,
  fakeNotify,
  fakeScreen,
  problem,
  provideTestHttp,
  settle,
} from '../../../testing/test-helpers';
import { RunPage } from './run';

const URL = '/api/companies/c1/runs/run2';

const RUNNING: Run = run({
  id: 'run2',
  status: 'RUNNING',
  turnNumber: 2,
  turnReason: 'MESSAGE',
  finishedAt: null,
  result: null,
  summary: null,
  branch: 'agent/SHOP-241-1',
  repositories: [
    { repositoryId: 'r1', repositoryName: 'shop-api', dir: 'shop-api', readOnly: false },
    { repositoryId: 'r2', repositoryName: 'shop-docs', dir: 'shop-docs', readOnly: true },
  ],
});

describe('RunPage', () => {
  let fixture: ComponentFixture<RunPage>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let fake: ReturnType<typeof fakeEventSources>;
  let notify: ReturnType<typeof fakeNotify>['notify'];

  async function open(
    r: Run | null,
    role: Role = 'OWNER',
    conversation: Conversation = aConversation(),
  ): Promise<void> {
    fake = fakeEventSources();
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      imports: [RunPage],
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        ...fake.providers,
        fakeCurrentCompany(role).provider,
        notifier.provider,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(RunPage);
    fixture.componentRef.setInput('runId', 'run2');
    fixture.componentRef.setInput('conversationId', 'cv1');
    el = fixture.nativeElement;
    await settle();
    for (const access of http.match('/api/companies/c1/me/model-access')) {
      access.flush(aModelAccess());
    }
    const req = http.expectOne({ method: 'GET', url: URL });
    if (r) req.flush(r);
    else req.flush(problem(404), { status: 404, statusText: 'Not Found' });
    await settle();
    if (r) {
      http
        .expectOne({ method: 'GET', url: '/api/companies/c1/conversations/cv1' })
        .flush(conversation);
      await settle();
    }
  }

  /** A run that ended while the page was open: the page reads its conversation again. */
  async function readAgain(): Promise<void> {
    http
      .expectOne({ method: 'GET', url: '/api/companies/c1/conversations/cv1' })
      .flush(aConversation());
    await settle();
  }

  const text = (testId: string) =>
    el.querySelector(`[data-testid=${testId}]`)?.textContent?.replace(/\s+/g, ' ').trim();

  afterEach(() => http.verify());

  it('names the conversation, the turn and the agent, and follows the steps live', async () => {
    await open(RUNNING);
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('Checkout fails for guest users');
    expect(text('run-state')).toBe('Working');
    expect(text('run-summary')).toMatch(/^· turn 2 · /);
    expect(text('run-turn')).toBe('Turn 2 of SHOP-241-1, a new message');
    expect(text('run-facts')).toContain('Business analyst');
    expect(el.querySelector('[data-testid=run-conversation]')?.getAttribute('href')).toBe(
      '/c/c1/conversations/cv1',
    );
    expect(el.querySelector('[data-testid=page-back]')?.getAttribute('href')).toBe(
      '/c/c1/conversations/cv1',
    );
    const repos = el.querySelectorAll('[data-testid=run-repository]');
    expect(repos).toHaveLength(2);
    expect(repos[0].textContent).toContain('Working');
    expect(repos[1].querySelector('[data-testid=read-only]')).not.toBeNull();
    expect(el.textContent).toContain('agent/SHOP-241-1');
    expect(el.querySelector('[data-testid=run-queue-reason]')).toBeNull();

    // The transcript follows the run over SSE.
    const source = fake.latest()!;
    expect(source.url).toBe('/api/companies/c1/runs/run2/events/stream');
    source.open();
    source.send('run-event', runEvent(1, 'AGENT_MESSAGE', { text: 'Reading the checkout.' }));
    await new Promise((resolve) => setTimeout(resolve, 5));
    await settle();
    expect(el.querySelector('[role=log]')?.textContent).toContain('Reading the checkout.');

    // Its final status ends the page's run too.
    source.send('run-status', { ...RUNNING, status: 'SUCCEEDED', lastEventSeq: 1 });
    await settle();
    expect(text('run-state')).toBe('Completed');
    expect(el.querySelector('[data-testid=cancel-run]')).toBeNull();
    // Its conversation may have a pull request now.
    await readAgain();
  });

  it('says for whom it runs, who pays, and on which host', async () => {
    await open(RUNNING);
    expect(text('run-person')).toBe('ForYou');
    expect(text('run-payer')).toBe('Paid fromYour budget');
    expect(text('run-facts')).toContain('Claude Code');
    expect(el.querySelector('[data-testid=run-host] dd')?.textContent?.trim()).toBe(
      'office, a company host',
    );
  });

  it('says at which level of isolation it was placed, and why there (ADR-0113)', async () => {
    await open({ ...RUNNING, isolationLevel: 'CONTAINER', placementNote: 'STAYED_ON_WEAKER_HOST' });
    expect(el.querySelector('[data-testid=run-placement] dd')?.textContent?.trim()).toBe(
      'Placed on a host that reports container. It stayed on the host that holds the conversation’s session; the agent’s new conversations go to a stronger level.',
    );
  });

  it('says nothing of a level for a run placed before levels', async () => {
    await open(RUNNING);
    expect(el.querySelector('[data-testid=run-placement]')).toBeNull();
  });

  it('cancels a running run', async () => {
    await open(RUNNING);
    el.querySelector<HTMLButtonElement>('[data-testid=cancel-run]')!.click();
    await settle();
    http
      .expectOne({ method: 'POST', url: `${URL}/cancel` })
      .flush({ ...RUNNING, status: 'CANCELLED', finishedAt: '2026-10-05T08:20:00Z' });
    await settle();
    expect(notify.success).toHaveBeenCalledWith('Cancelling the run');
    await readAgain();
    expect(text('run-state')).toBe('Cancelled');
    expect(el.querySelector('[data-testid=cancel-run]')).toBeNull();
  });

  it('says why a queued run waits, with the link that fixes it', async () => {
    await open(
      run({
        ...RUNNING,
        status: 'QUEUED',
        startedAt: null,
        runnerHostId: null,
        runnerHostName: null,
        runnerHostKind: null,
        queueReason: {
          code: 'BUDGET_SPENT',
          text: 'Your budget is spent',
          since: '2026-10-05T08:13:00Z',
          retryAt: '2026-11-01T00:00:00Z',
        },
      }),
      'MEMBER',
    );
    expect(text('run-queue-reason')).toContain('Your budget is spent. Resets');
    expect(el.querySelector('[data-testid=run-queue-reason] a')?.getAttribute('href')).toBe(
      '/c/c1/accounts?tab=budget',
    );
    // Whoever sees the run may cancel it.
    expect(el.querySelector('[data-testid=cancel-run]')).not.toBeNull();
  });

  it('sends an admin to the runner hosts when a host holds the run', async () => {
    await open(
      run({
        ...RUNNING,
        status: 'QUEUED',
        startedAt: null,
        queueReason: {
          code: 'RUNNER_HOST_OFFLINE',
          text: 'Runner host office is offline',
          since: '2026-10-05T08:13:00Z',
          runnerHostId: 'h-office',
          runnerHostName: 'office',
          lastSeenAt: null,
        },
      }),
      'ADMIN',
    );
    expect(text('run-queue-reason')).toBe('Runner host office is offline. Runner hosts');
    expect(el.querySelector('[data-testid=run-queue-reason] a')?.getAttribute('href')).toBe(
      '/c/c1/runner-hosts#host-h-office',
    );
  });

  it('shows a finished run with its failure, or with the result of its finish', async () => {
    const failed = run({
      ...RUNNING,
      status: 'FAILED',
      finishedAt: '2026-10-05T08:20:00Z',
      failureClass: 'USAGE_LIMIT',
      failureMessage: 'Quota exhausted',
    });
    await open(failed);
    expect(text('run-failure')).toBe('Usage limit reached. Quota exhausted Nothing was pushed.');
    expect(el.querySelector('[data-testid=cancel-run]')).toBeNull();
    // A finished run is read page by page, not streamed.
    expect(fake.sources).toHaveLength(0);
    http
      .expectOne((r) => r.url === `${URL}/events`)
      .flush({ items: [runEvent(1, 'ERROR', { message: 'Quota exhausted' })], complete: true });
    http.expectOne({ method: 'GET', url: URL }).flush(failed);
    await settle();
    expect(el.querySelector('[role=log] [data-kind=error]')).not.toBeNull();

    TestBed.resetTestingModule();
    const blocked = run({
      ...RUNNING,
      status: 'SUCCEEDED',
      finishedAt: '2026-10-05T08:20:00Z',
      result: {
        outcome: 'BLOCKED',
        summary: 'I need to know the **provider**.',
        nextSteps: ['Fix the button'],
        openQuestions: ['Which provider?'],
      },
    });
    await open(blocked);
    http.expectOne((r) => r.url === `${URL}/events`).flush({ items: [], complete: true });
    http.expectOne({ method: 'GET', url: URL }).flush(blocked);
    await settle();
    const result = el.querySelector('[data-testid=run-result]')!;
    expect(result.getAttribute('data-outcome')).toBe('BLOCKED');
    expect(result.querySelector('strong')?.textContent).toBe('provider');
    expect(text('run-result-next-steps')).toContain('Fix the button');
    expect(text('run-result-open-questions')).toContain('Which provider?');
    expect(result.querySelector('a')?.getAttribute('href')).toBe('/c/c1/conversations/cv1');
  });

  it('asks the Setup assistant to review a finished run, for whoever may work (ADR-0130)', async () => {
    await open(RUNNING);
    // Not while it runs: the Cancel button is there.
    expect(el.querySelector('[data-testid=run-ask-assistant]')).toBeNull();

    TestBed.resetTestingModule();
    const failed = run({ ...RUNNING, status: 'FAILED', finishedAt: '2026-10-05T08:20:00Z' });
    await open(failed, 'MEMBER');
    http.expectOne((r) => r.url === `${URL}/events`).flush({ items: [], complete: true });
    http.expectOne({ method: 'GET', url: URL }).flush(failed);
    await settle();
    const ask = el.querySelector('[data-testid=run-ask-assistant]');
    expect(ask?.textContent?.trim()).toBe('Ask why');
    expect(ask?.getAttribute('href')).toBe('/c/c1/assistant?review=run2');

    TestBed.resetTestingModule();
    await open(failed, 'VIEWER');
    http.expectOne((r) => r.url === `${URL}/events`).flush({ items: [], complete: true });
    http.expectOne({ method: 'GET', url: URL }).flush(failed);
    await settle();
    expect(el.querySelector('[data-testid=run-ask-assistant]')).toBeNull();
  });

  it('shows the cache reads and writes of the run apart from its input', async () => {
    await open(
      run({
        ...RUNNING,
        usage: {
          inputTokens: 1200,
          outputTokens: 340,
          cachedInputTokens: 18_000,
          cacheWriteTokens: 1500,
          costUsd: 0.42,
        },
      }),
    );
    const tokens = el.querySelector('[data-testid=run-tokens] dd')!;
    // The runtime's own figure is not a cost, and is not shown (ADR-0121).
    expect(tokens.textContent?.trim()).toBe(
      '1,200 in · 18K cache read · 1,500 cache write · 340 out',
    );
    expect(tokens.querySelector('span')?.title).toBe(
      'Uncached input 1,200 · cache read 18K · cache write 1,500 · output 340 tokens',
    );
    expect(el.querySelector('[data-testid=run-cost]')).toBeNull();
  });

  it.each<[string, Run['cost'], string | undefined, string | null]>([
    [
      'the server’s estimate as an estimate',
      { source: 'ESTIMATE', settled: false, costUsd: 0.0207 },
      '~$0.021Estimate: the relay’s tokens at the gateway’s prices; the gateway’s figure follows within minutes',
      'Estimate: the relay’s tokens at the gateway’s prices; the gateway’s figure follows within minutes',
    ],
    [
      'a settled cost as it is',
      { source: 'GATEWAY', settled: true, costUsd: 0.38 },
      '$0.380',
      'Settled from the gateway’s records',
    ],
    [
      'a subscription’s run without an amount',
      { source: 'SUBSCRIPTION', settled: false },
      'subscription',
      null,
    ],
    // Not priced yet: no amount rather than a wrong one.
    [
      'no amount before the prices',
      { source: 'ESTIMATE', settled: false, costUsd: null },
      undefined,
      null,
    ],
  ])('shows %s', async (_, cost, shown, title) => {
    await open(
      run({ ...RUNNING, usage: { inputTokens: 1, outputTokens: 1, costUsd: 9.99 }, cost }),
    );
    expect(text('run-cost')?.replace(/^Cost ?/, '')).toBe(shown);
    if (title) {
      expect(el.querySelector('[data-testid=run-cost] dd span')?.getAttribute('title')).toBe(title);
    }
    expect(el.textContent).not.toContain('$9.99');
  });

  it.each<[string, Partial<Run>, string]>([
    [
      'before a runner host took it',
      { startedAt: null },
      'This turn was cancelled before a runner host took it. Messages that waited for it stay unanswered until the conversation goes on.',
    ],
    [
      'while it ran',
      {},
      'This turn was cancelled. Messages that waited for it stay unanswered until the conversation goes on.',
    ],
  ])('says a run was cancelled %s, and that its messages wait', async (_, at, says) => {
    const cancelled = run({
      ...RUNNING,
      ...at,
      status: 'CANCELLED',
      finishedAt: '2026-10-12T08:20:00Z',
    });
    await open(cancelled);
    http.expectOne((r) => r.url === `${URL}/events`).flush({ items: [], complete: true });
    http.expectOne({ method: 'GET', url: URL }).flush(cancelled);
    await settle();
    expect(text('run-state')).toBe('Cancelled');
    expect(text('run-cancelled')).toBe(says);
    expect(el.querySelector('[data-testid=cancel-run]')).toBeNull();
  });

  it('says what retention removed: its texts, and its transcript without asking for it', async () => {
    const purged = run({
      ...RUNNING,
      status: 'FAILED',
      finishedAt: '2026-10-12T08:20:00Z',
      failureClass: 'INFRA',
      failureMessage: null,
      summary: null,
      result: null,
      textsPurgedAt: '2026-10-12T09:00:00Z',
      eventsPurgedAt: '2026-10-12T09:00:00Z',
      counts: { messages: 4, toolCalls: 14, thoughts: 1 },
    });
    await open(purged);
    expect(text('run-failure')).toBe('Infrastructure error. Nothing was pushed.');
    expect(text('run-texts-purged')).toBe(
      'Its summary, result and failure message were removed on Oct 12, 2026 under the company’s retention.',
    );
    expect(text('run-events-purged')).toBe(
      'Its steps were removed on Oct 12, 2026 under the company’s retention. They held 4 messages, 14 tool calls and 1 thought.',
    );
    // No transcript: neither a stream nor a page of events is asked for.
    expect(el.querySelector('app-run-steps')).toBeNull();
    expect(fake.sources).toHaveLength(0);
  });

  it('tries a failed turn again, which leads back to its conversation', async () => {
    const failed = run({ ...RUNNING, status: 'FAILED', finishedAt: '2026-10-12T08:20:00Z' });
    const conversation = aConversation({
      turnStatus: 'FAILED',
      activeRunId: null,
      turns: [failed],
    });
    await open(failed, 'OWNER', conversation);
    http.expectOne((r) => r.url === `${URL}/events`).flush({ items: [], complete: true });
    http.expectOne({ method: 'GET', url: URL }).flush(failed);
    await settle();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    el.querySelector<HTMLButtonElement>('[data-testid=retry-run]')!.click();
    await settle();
    const retry = http.expectOne('/api/companies/c1/conversations/cv1/retry');
    expect(retry.request.headers.get('Idempotency-Key')).toBeTruthy();
    retry.flush(conversation);
    await settle();
    expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'conversations', 'cv1']);
  });

  it('says that nothing was pushed by a run that failed before', async () => {
    const failed = run({
      ...RUNNING,
      status: 'FAILED',
      finishedAt: '2026-10-12T08:20:00Z',
      failureClass: 'INFRA',
    });
    await open(failed);
    http.expectOne((r) => r.url === `${URL}/events`).flush({ items: [], complete: true });
    http.expectOne({ method: 'GET', url: URL }).flush(failed);
    await settle();
    expect(text('run-failure')).toBe('Infrastructure error. Nothing was pushed.');
  });

  it('shows the change requests of the run with what came of it', async () => {
    const done = run({
      ...RUNNING,
      status: 'SUCCEEDED',
      finishedAt: '2026-10-12T08:20:00Z',
      summary: 'Done.',
    });
    const request = (id: string, runId: string, n: number): Output => ({
      id,
      runId,
      conversationId: 'cv1',
      kind: 'CHANGE_REQUEST',
      title: 'Guest checkout',
      url: `https://github.com/acme/shop/pull/${n}`,
      changeRequestState: 'OPEN',
      createdAt: '2026-10-12T08:19:00Z',
    });
    await open(
      done,
      'OWNER',
      aConversation({ outputs: [request('o1', 'run1', 1), request('o2', 'run2', 2)] }),
    );
    http.expectOne((r) => r.url === `${URL}/events`).flush({ items: [], complete: true });
    http.expectOne({ method: 'GET', url: URL }).flush(done);
    await settle();
    const requests = [...el.querySelectorAll('[data-testid=run-change-request]')];
    expect(requests.map((a) => a.getAttribute('href'))).toEqual([
      'https://github.com/acme/shop/pull/2',
    ]);
    expect(requests[0].textContent).toContain('acme/shop#2');
  });

  it('leads from the address in a mail to the run under its conversation', async () => {
    await open(RUNNING);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    fixture.componentRef.setInput('conversationId', undefined);
    await settle();
    expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'conversations', 'cv1', 'runs', 'run2'], {
      replaceUrl: true,
    });
  });

  it('shows the details as a tab on a phone, with the main action at its foot', async () => {
    fakeScreen(24);
    try {
      await open(RUNNING);
      expect(el.querySelector('[data-testid=run-facts]')).toBeNull();
      expect(text('page-foot')).toContain('Cancel the run');
      el.querySelector<HTMLElement>('[data-testid=tab-details]')!.click();
      await settle();
      expect(text('run-payer')).toContain('Your budget');
      expect(el.querySelector<HTMLElement>('app-run-steps')!.hidden).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('says when the run does not exist', async () => {
    await open(null);
    expect(el.querySelector('[role=alert]')?.textContent).toContain('Run not found');
  });
});
