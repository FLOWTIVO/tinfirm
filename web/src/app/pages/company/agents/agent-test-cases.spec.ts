import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type {
  AgentTestCase,
  AgentTestChange,
  AgentTestComparison,
  AgentTestResult,
} from '../../../api/generated/models';
import { anAgentTest, aTestCase, AT, IDS } from '../../../testing/fixtures';
import {
  fakeNotify,
  problem,
  provideTestHttp,
  settle,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { AgentTestCases } from './agent-test-cases';

const AGENT = `/api/companies/c1/agents/${IDS.agent}`;
const CASES = `${AGENT}/test-cases`;
const TESTS = `${AGENT}/tests`;

const WRITTEN = aTestCase({
  id: 'case-2',
  name: 'A vague bug',
  source: 'WRITTEN',
  request: 'The shop is slow.',
  conversationId: null,
});

function aResult(overrides: Partial<AgentTestResult> = {}): AgentTestResult {
  return {
    at: AT.started,
    state: 'DONE',
    answer: 'The guest flow has **no session**.',
    conversationId: IDS.conversation,
    durationSeconds: 65,
    outputs: [],
    problem: null,
    version: null,
    changed: [],
    writes: [],
    writesKnown: true,
    ...overrides,
  };
}

const COMPARISON: AgentTestComparison = {
  test: anAgentTest(),
  request: 'Why does the checkout fail for guest users?',
  before: aResult({
    writes: [{ tool: 'add_comment', systemName: 'Jira', held: false }],
  }),
  after: aResult({
    answer: 'Gäste haben keine Sitzung.',
    conversationId: 'test-1',
    version: 4,
    changed: ['INSTRUCTIONS'],
    writes: [
      { tool: 'add_comment', systemName: 'Jira', held: true, arguments: { body: 'Behoben.' } },
    ],
    outputs: [{ kind: 'DOCUMENT', title: 'Brief', url: null }],
  }),
};

describe('AgentTestCases (ADR-0138)', () => {
  let fixture: ComponentFixture<AgentTestCases>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let notify: ReturnType<typeof fakeNotify>['notify'];

  async function open(
    items: AgentTestCase[],
    inputs: {
      manage?: boolean;
      change?: AgentTestChange | null;
      check?: () => boolean;
      test?: string;
      limit?: number;
    } = {},
  ): Promise<void> {
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      imports: [AgentTestCases],
      providers: [provideRouter([]), ...provideTestHttp(), notifier.provider],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AgentTestCases);
    fixture.componentRef.setInput('companyId', 'c1');
    fixture.componentRef.setInput('agentId', IDS.agent);
    fixture.componentRef.setInput('agentName', 'Business analyst');
    fixture.componentRef.setInput('version', 4);
    if (inputs.manage) fixture.componentRef.setInput('manage', true);
    if (inputs.change) fixture.componentRef.setInput('change', inputs.change);
    if (inputs.check) fixture.componentRef.setInput('check', inputs.check);
    if (inputs.test) fixture.componentRef.setInput('test', inputs.test);
    el = fixture.nativeElement;
    await settle();
    http.expectOne({ method: 'GET', url: CASES }).flush({ items, limit: inputs.limit ?? 50 });
    await settle();
  }

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
  });

  const overlay = (selector: string) =>
    document.querySelector<HTMLElement>(`.cdk-overlay-container ${selector}`);
  const button = (id: string) => el.querySelector<HTMLButtonElement>(`[data-testid=${id}]`)!;
  const pick = (id: string) => el.querySelector<HTMLInputElement>(`#pick-${id}`)!.click();

  it('says how to get a first case, and offers no run', async () => {
    await open([]);
    expect(words(el.querySelector('[data-testid=no-test-cases]'))).toBe(
      'No test cases yet Open a conversation of Business analyst that shows what it should handle, and pick “Save as a test case” in its menu.',
    );
    expect(button('run-tests')).toBeNull();
    expect(button('add-test-case')).toBeNull();
  });

  it('lists each case with what starts it, where that is from, and what a test leaves out', async () => {
    await open([
      aTestCase({
        attachments: 2,
        triggerName: 'Triage',
        subject: { systemId: IDS.jira, systemName: 'Jira', key: 'SHOP-241', url: null },
      }),
      WRITTEN,
    ]);
    const [first, second] = [...el.querySelectorAll('[data-testid=test-case]')];
    expect(words(first.querySelector('[data-testid=test-case-request]'))).toBe(
      'Why does the checkout fail for guest users?',
    );
    expect(words(first.querySelector('[data-testid=test-case-source]'))).toBe(
      'From the trigger Triage (opens in a new tab) · SHOP-241 · its 2 files are not part of a test',
    );
    expect(words(second.querySelector('[data-testid=test-case-source]'))).toBe('Written here');
    expect(second.querySelector('[data-testid=latest-test]')).toBeNull();
    expect(words(el.querySelector('[data-testid=test-runs-on]'))).toBe(
      'Runs on Business analyst as it is saved, version 4. Each case is one turn, with your accounts, and paid like your own conversations.',
    );
  });

  it('starts nothing until a case is picked, says how many it starts, and shows them running', async () => {
    await open([aTestCase(), WRITTEN]);
    expect(button('run-tests').disabled).toBe(true);
    button('pick-all').click();
    await settle();
    expect(words(button('run-tests'))).toBe('Run 2 cases');
    pick('case-2');
    await settle();
    expect(words(button('run-tests'))).toBe('Run 1 case');
    button('run-tests').click();
    await settle();
    const start = http.expectOne({ method: 'POST', url: TESTS });
    expect(start.request.body).toEqual({ caseIds: ['case-1'], change: null });
    start.flush({
      id: 'batch-1',
      tests: [anAgentTest({ state: 'RUNNING', changed: [], endedAt: null })],
    });
    await settle();
    const latest = el.querySelector('[data-testid=latest-test]')!;
    expect(latest.getAttribute('data-state')).toBe('RUNNING');
    expect(words(latest)).toContain('Running Version 4 ·');
    expect(latest.querySelector('[data-testid=compare-test]')).toBeNull();
    // Picked no longer: a second press starts nothing by accident.
    expect(button('run-tests').disabled).toBe(true);
  });

  it('runs on the change that is not saved, once its fields are checked', async () => {
    const check = vi.fn(() => false);
    await open([aTestCase()], { change: { instructions: 'Answer in German.', skills: [] }, check });
    expect(words(el.querySelector('[data-testid=test-runs-on]'))).toContain(
      'Runs on your unsaved change of the instructions and skills, over version 4.',
    );
    pick('case-1');
    await settle();
    button('run-tests').click();
    await settle();
    expect(check).toHaveBeenCalledTimes(1);
    http.expectNone(TESTS);

    check.mockReturnValue(true);
    button('run-tests').click();
    await settle();
    const start = http.expectOne({ method: 'POST', url: TESTS });
    expect(start.request.body).toEqual({
      caseIds: ['case-1'],
      change: { instructions: 'Answer in German.', skills: [] },
    });
    start.flush(problem(409, 'MODEL_REQUIRED'), { status: 409, statusText: 'Conflict' });
    await settle();
    expect(words(el.querySelector('[data-testid=tests-error]'))).toBe(
      'Nothing was started. Choose a model: a budget pays only for a model the company’s gateway serves.',
    );
    expect(words(button('run-tests'))).toBe('Run 1 case');
  });

  it('reads the list again while a test runs, and not once none does', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await open([aTestCase({ latestTest: anAgentTest({ state: 'RUNNING' }) })]);
    vi.advanceTimersByTime(5_000);
    await settle();
    http
      .expectOne({ method: 'GET', url: CASES })
      .flush({ items: [aTestCase({ latestTest: anAgentTest({ mark: 'BETTER' }) })], limit: 50 });
    await settle();
    const latest = el.querySelector('[data-testid=latest-test]')!;
    expect(words(latest)).toContain('Done Better than before Version 4 with other instructions ·');
    expect(words(latest.querySelector('[data-testid=compare-test]'))).toBe('Compare again');
    vi.advanceTimersByTime(20_000);
    await settle();
    http.expectNone(CASES);
  });

  it('sends its tester to answer a test that waits, and nobody else', async () => {
    await open([
      aTestCase({ latestTest: anAgentTest({ state: 'WAITING' }) }),
      {
        ...WRITTEN,
        latestTest: anAgentTest({
          id: 'test-2',
          caseId: 'case-2',
          state: 'WAITING',
          mine: false,
          testerName: 'Bob Svoboda',
        }),
      },
    ]);
    const [mine, theirs] = [...el.querySelectorAll('[data-testid=latest-test]')];
    expect(mine.querySelector('[data-testid=answer-test]')?.getAttribute('href')).toBe(
      '/c/c1/conversations/test-1',
    );
    expect(words(theirs)).toContain('Waits for Bob Svoboda');
    expect(words(theirs)).toContain('by Bob Svoboda');
    expect(theirs.querySelector('a, button')).toBeNull();
  });

  it('shows the two results side by side, and keeps how the tester judged them', async () => {
    await open([aTestCase({ latestTest: anAgentTest() })]);
    button('compare-test').click();
    await settle();
    http.expectOne({ method: 'GET', url: `${TESTS}/test-1` }).flush(COMPARISON);
    await settle();
    const before = overlay('[data-testid=comparison-before]')!;
    const after = overlay('[data-testid=comparison-after]')!;
    expect(words(before)).toContain('Before the conversation it was saved from');
    expect(before.querySelector('[data-testid=result-answer] strong')?.textContent).toBe(
      'no session',
    );
    expect(words(before)).toContain('What it wrote (1) add_comment on Jira');
    expect(words(before)).toContain('1m 05s');
    expect(words(after)).toContain('This test version 4 with other instructions');
    expect(words(after)).toContain('What it would have written (1) add_comment on Jira');
    expect(after.querySelector('pre')?.textContent).toContain('"body": "Behoben."');
    expect(words(after.querySelector('[data-testid=result-output]'))).toBe('Brief');

    overlay('[data-testid=mark-BETTER]')!.click();
    await settle();
    const mark = http.expectOne({ method: 'PUT', url: `${TESTS}/test-1/mark` });
    expect(mark.request.body).toEqual({ mark: 'BETTER' });
    mark.flush(anAgentTest({ mark: 'BETTER', markedAt: AT.finished }));
    await settle();
    expect(overlay('[data-testid=mark-BETTER]')!.getAttribute('aria-pressed')).toBe('true');
    expect(el.querySelector('[data-testid=latest-test]')?.getAttribute('data-mark')).toBe('BETTER');

    // The same mark again takes it back.
    overlay('[data-testid=mark-BETTER]')!.click();
    await settle();
    const cleared = http.expectOne({ method: 'PUT', url: `${TESTS}/test-1/mark` });
    expect(cleared.request.body).toEqual({ mark: null });
    cleared.flush(anAgentTest());
    await settle();
    expect(el.querySelector('[data-testid=latest-test]')?.getAttribute('data-mark')).toBe('');
  });

  it('says what is not known any more, and what there is nothing to compare with', async () => {
    await open([aTestCase({ latestTest: anAgentTest() })], { test: 'test-1' });
    http
      .expectOne({ method: 'GET', url: `${TESTS}/test-1` })
      .flush({ ...COMPARISON, before: aResult({ writesKnown: false, answer: null }) });
    await settle();
    const before = overlay('[data-testid=comparison-before]')!;
    expect(words(before.querySelector('[data-testid=writes-unknown]'))).toContain(
      'Not known any more',
    );
    expect(words(before.querySelector('[data-testid=result-answer]'))).toBe('Nothing.');
    fixture.componentRef.setInput('test', 'test-3');
    await settle();
    http.expectOne({ method: 'GET', url: `${TESTS}/test-3` }).flush({
      ...COMPARISON,
      test: anAgentTest({ id: 'test-3', state: 'FAILED' }),
      before: null,
      after: aResult({ state: 'FAILED', answer: null, problem: 'TIME_LIMIT', version: 4 }),
    });
    await settle();
    expect(overlay('[data-testid=no-before]')).not.toBeNull();
    expect(words(overlay('[data-testid=result-problem]'))).toMatch(/^Failed: .*time limit/i);
  });

  it('tells someone who did not run a test that its result is the tester’s', async () => {
    await open([aTestCase()], { test: 'test-9' });
    http
      .expectOne({ method: 'GET', url: `${TESTS}/test-9` })
      .flush(problem(404), { status: 404, statusText: 'Not Found' });
    await settle();
    expect(words(overlay('[data-testid=comparison-error]'))).toBe(
      'This test is gone, or someone else ran it: only its tester reads a test’s result.',
    );
  });

  it('writes a case, renames one saved from a conversation without its words, and deletes one', async () => {
    await open([aTestCase()], { manage: true });
    button('add-test-case').click();
    await settle();
    expect(overlay('[data-testid=test-case-save]')!.hasAttribute('disabled')).toBe(true);
    typeInto(overlay('#test-case-name'), 'A vague bug');
    typeInto(overlay('#test-case-request'), 'The shop is slow.');
    await settle();
    overlay('[data-testid=test-case-save]')!.click();
    await settle();
    const create = http.expectOne({ method: 'POST', url: CASES });
    expect(create.request.body).toEqual({ name: 'A vague bug', request: 'The shop is slow.' });
    create.flush(problem(409, 'AGENT_TEST_CASE_EXISTS'), { status: 409, statusText: 'Conflict' });
    await settle();
    expect(words(overlay('[data-testid=test-case-error]'))).toContain('with this name');
    overlay('[data-testid=test-case-save]')!.click();
    await settle();
    http.expectOne({ method: 'POST', url: CASES }).flush(WRITTEN);
    await settle();
    http
      .expectOne({ method: 'GET', url: CASES })
      .flush({ items: [WRITTEN, aTestCase()], limit: 2 });
    await settle();
    expect(overlay('[data-testid=test-case-dialog]')).toBeNull();
    // The most an agent has: nothing more is written.
    expect(button('add-test-case').disabled).toBe(true);

    el.querySelector<HTMLButtonElement>('[aria-label="Change Guest checkout"]')!.click();
    await settle();
    expect(overlay('#test-case-request')).toBeNull();
    typeInto(overlay('#test-case-name'), 'Guests');
    await settle();
    overlay('[data-testid=test-case-save]')!.click();
    await settle();
    const change = http.expectOne({ method: 'PATCH', url: `${CASES}/case-1` });
    expect(change.request.body).toEqual({ name: 'Guests' });
    change.flush(aTestCase({ name: 'Guests' }));
    await settle();
    http
      .expectOne({ method: 'GET', url: CASES })
      .flush({ items: [WRITTEN, aTestCase({ name: 'Guests' })], limit: 50 });
    await settle();

    el.querySelector<HTMLButtonElement>('[aria-label="Delete A vague bug"]')!.click();
    await settle();
    overlay('[data-testid=confirm-delete-test-case]')!.click();
    await settle();
    http.expectOne({ method: 'DELETE', url: `${CASES}/case-2` }).flush(null);
    await settle();
    http
      .expectOne({ method: 'GET', url: CASES })
      .flush({ items: [aTestCase({ name: 'Guests' })], limit: 50 });
    await settle();
    expect(notify.success).toHaveBeenCalledWith('A vague bug deleted');
    expect(el.querySelectorAll('[data-testid=test-case]')).toHaveLength(1);
  });
});
