import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { MockInstance } from 'vitest';
import type {
  AgentTestCase,
  AgentTestChange,
  AgentTestComparison,
  AgentTestResult,
} from '../../../api/generated/models';
import { anAgentTest, aTestCase, AT, IDS } from '../../../testing/fixtures';
import {
  fakeNotify,
  fakeScreen,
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
  let navigate: MockInstance<Router['navigate']>;

  async function open(
    items: AgentTestCase[],
    inputs: {
      trying?: boolean;
      change?: AgentTestChange;
      check?: () => boolean;
      caseId?: string;
      testId?: string;
      limit?: number;
      /** In rem: the open case beside the list, or a phone's 24. */
      screen?: number;
    } = {},
  ): Promise<void> {
    const { limit = 50, screen = 90, ...given } = inputs;
    fakeScreen(screen);
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      imports: [AgentTestCases],
      providers: [provideRouter([]), ...provideTestHttp(), notifier.provider],
    });
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AgentTestCases);
    const all = {
      companyId: 'c1',
      agentId: IDS.agent,
      agentName: 'Business analyst',
      version: 4,
      here: ['/c', 'c1', 'agents', IDS.agent, 'tests'],
      back: ['/c', 'c1', 'agents', IDS.agent],
      backLabel: 'Business analyst',
      ...given,
    };
    for (const [name, value] of Object.entries(all)) fixture.componentRef.setInput(name, value);
    el = fixture.nativeElement;
    await settle();
    http.expectOne({ method: 'GET', url: CASES }).flush({ items, limit });
    await settle();
  }

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const overlay = (selector: string) =>
    document.querySelector<HTMLElement>(`.cdk-overlay-container ${selector}`);
  const button = (id: string) => el.querySelector<HTMLButtonElement>(`[data-testid=${id}]`)!;
  const pick = (id: string) => el.querySelector<HTMLInputElement>(`#pick-${id}`)!.click();
  /** The button of a case's row, which opens it: its name and how it stands. */
  const row = (id: string) => el.querySelector<HTMLButtonElement>(`[data-case="${id}"] button`)!;
  const shown = (id: string) => el.querySelector<HTMLElement>(`[data-testid=${id}]`);
  async function openCase(id: string, answer: object): Promise<void> {
    row(id).click();
    await settle();
    http.expectOne({ method: 'GET', url: `${TESTS}/test-1` }).flush(answer);
    await settle();
  }
  async function menu(action: string): Promise<void> {
    button('test-case-menu').click();
    await settle();
    overlay(`[data-testid=${action}]`)!.click();
    await settle();
    await settle();
  }

  it('says how to get a first case, and offers no run', async () => {
    await open([]);
    expect(words(shown('no-test-cases'))).toBe(
      'No test cases yet Open a conversation of Business analyst that shows what it should handle, and pick “Save as a test case” in its menu. Or write a request here.',
    );
    expect(button('run-tests')).toBeNull();
    expect(button('add-test-case').disabled).toBe(false);
  });

  it('lists each case with how it stands, and opens one on what starts it', async () => {
    await open([
      aTestCase({
        attachments: 2,
        triggerName: 'Triage',
        subject: { systemId: IDS.jira, systemName: 'Jira', key: 'SHOP-241', url: null },
      }),
      WRITTEN,
    ]);
    expect(words(row('case-1'))).toBe('Guest checkout Not run yet · from the trigger Triage');
    expect(words(row('case-2'))).toBe('A vague bug Not run yet · written here');
    row('case-1').click();
    await settle();
    expect(row('case-1').getAttribute('aria-current')).toBe('true');
    // Beside the list they take each other's place in the address.
    expect(navigate).toHaveBeenLastCalledWith([], {
      queryParams: { caseId: 'case-1', testId: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
    const view = shown('test-comparison')!;
    expect(words(view.querySelector('h1'))).toBe('Guest checkout');
    expect(words(shown('test-case-source'))).toBe(
      'From the trigger Triage, about SHOP-241. Its 2 files are not part of a test',
    );
    expect(words(shown('test-case-request'))).toBe(
      'What started it Why does the checkout fail for guest users?',
    );
    expect(words(shown('no-result'))).toContain('Not run yet.');
    // Nothing to compare yet: the case is run from here.
    button('run-test-case-now').click();
    await settle();
    expect(http.expectOne({ method: 'POST', url: TESTS }).request.body).toEqual({
      caseIds: ['case-1'],
      change: null,
    });
  });

  it('starts nothing until a case is picked, says how many it starts, and shows them running', async () => {
    await open([aTestCase(), WRITTEN]);
    expect(button('run-tests').disabled).toBe(true);
    button('pick-all').click();
    await settle();
    expect(words(button('run-tests'))).toBe('Run 2');
    pick('case-2');
    await settle();
    expect(words(button('run-tests'))).toBe('Run 1');
    expect(el.textContent).toContain('1 of 2 picked');
    button('run-tests').click();
    await settle();
    const start = http.expectOne({ method: 'POST', url: TESTS });
    expect(start.request.body).toEqual({ caseIds: ['case-1'], change: null });
    start.flush({
      id: 'batch-1',
      tests: [anAgentTest({ state: 'RUNNING', changed: [], endedAt: null })],
    });
    await settle();
    expect(row('case-1').getAttribute('data-state')).toBe('RUNNING');
    expect(words(row('case-1'))).toContain('Running · version 4,');
    // Picked no longer: a second press starts nothing by accident.
    expect(button('run-tests').disabled).toBe(true);
  });

  it('runs on the change that is not saved, once its fields are checked', async () => {
    const check = vi.fn(() => false);
    await open([aTestCase()], {
      trying: true,
      change: { instructions: 'Answer in German.', skills: [] },
      check,
    });
    expect(words(shown('test-runs-on'))).toBe(
      'Runs your unsaved change of the instructions and skills. Nothing is saved, and nothing is written outside Tinfirm.',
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
    expect(words(button('run-tests'))).toBe('Run 1');
  });

  it('says so when nothing of the change is part of a test', async () => {
    await open([aTestCase()], { trying: true, screen: 24 });
    expect(words(shown('test-runs-on'))).toBe(
      'Nothing you changed is part of a test: it runs version 4, and writes nothing outside Tinfirm.',
    );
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
    expect(words(row('case-1'))).toContain('Better · version 4, changed,');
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
    expect(words(row('case-1'))).toContain('Waits for you');
    expect(row('case-1').querySelector('[data-tone=human]')).not.toBeNull();
    expect(words(row('case-2'))).toMatch(/Waits for Bob Svoboda .*by Bob Svoboda$/);
    expect(row('case-2').querySelector('[data-tone=human]')).toBeNull();

    await openCase('case-1', {
      ...COMPARISON,
      test: anAgentTest({ state: 'WAITING' }),
      after: aResult({ state: 'WAITING', conversationId: 'test-1', answer: null, version: 4 }),
    });
    expect(button('answer-test').getAttribute('href')).toBe('/c/c1/conversations/test-1');
    expect(shown('mark-BETTER')).toBeNull();

    // Another's test is not read: only who ran it may.
    row('case-2').click();
    await settle();
    expect(words(shown('no-result'))).toBe(
      'Bob Svoboda ran its last test, and only they read the result. Run it yourself to compare.',
    );
    expect(button('run-test-case-now')).not.toBeNull();
  });

  it('shows the two results side by side, and keeps how the tester judged them', async () => {
    await open([aTestCase({ latestTest: anAgentTest() })]);
    await openCase('case-1', COMPARISON);
    const before = shown('comparison-before')!;
    const after = shown('comparison-after')!;
    expect(words(before)).toContain('Before The conversation it was saved from,');
    expect(before.querySelector('[data-testid=result-answer] strong')?.textContent).toBe(
      'no session',
    );
    expect(words(before)).toContain('What it wrote 1 add_comment on Jira');
    expect(words(before)).toContain('1m 05s');
    expect(words(after)).toContain('This test Version 4 with other instructions,');
    expect(words(after)).toContain('What it would have written 1 add_comment on Jira');
    expect(after.querySelector('pre')?.textContent).toContain('"body": "Behoben."');
    expect(words(after.querySelector('[data-testid=result-output]'))).toBe('Brief');

    button('mark-BETTER').click();
    await settle();
    const mark = http.expectOne({ method: 'PUT', url: `${TESTS}/test-1/mark` });
    expect(mark.request.body).toEqual({ mark: 'BETTER' });
    mark.flush(anAgentTest({ mark: 'BETTER', markedAt: AT.finished }));
    await settle();
    expect(button('mark-BETTER').getAttribute('aria-pressed')).toBe('true');
    expect(words(shown('mark-hint'))).toBe(
      'Everyone who edits the agent sees it. Press it again to take it back.',
    );
    expect(row('case-1').getAttribute('data-mark')).toBe('BETTER');

    // The same mark again takes it back.
    button('mark-BETTER').click();
    await settle();
    const cleared = http.expectOne({ method: 'PUT', url: `${TESTS}/test-1/mark` });
    expect(cleared.request.body).toEqual({ mark: null });
    cleared.flush(anAgentTest());
    await settle();
    expect(row('case-1').getAttribute('data-mark')).toBe('');
  });

  it('on a phone opens a case over the list, on its test first', async () => {
    await open([aTestCase({ latestTest: anAgentTest() })], { screen: 24 });
    expect(el.textContent).toContain('A test reads with your accounts');
    await openCase('case-1', COMPARISON);
    expect(navigate).toHaveBeenLastCalledWith([], expect.objectContaining({ replaceUrl: false }));
    const narrow = 'hidden';
    const hides = (id: string) => shown(id)!.className.includes(narrow);
    expect([hides('comparison-before'), hides('comparison-after')]).toEqual([true, false]);
    el.querySelector<HTMLInputElement>('#comparison-side-before')!.click();
    await settle();
    expect([hides('comparison-before'), hides('comparison-after')]).toEqual([false, true]);
    expect(el.querySelector('a[aria-label="Back to the test cases"]')).not.toBeNull();
  });

  it('shows the list for a case that is gone, as an old address may name one', async () => {
    await open([WRITTEN], { caseId: 'case-deleted', screen: 24 });
    expect(el.querySelector('[data-testid=test-comparison]')).toBeNull();
    expect(el.querySelector('section.invisible')).toBeNull();
    expect(words(row('case-2'))).toContain('A vague bug');
  });

  it('says what is not known any more, and what there is nothing to compare with', async () => {
    await open([aTestCase({ latestTest: anAgentTest() })], { testId: 'test-1' });
    http
      .expectOne({ method: 'GET', url: `${TESTS}/test-1` })
      .flush({ ...COMPARISON, before: aResult({ writesKnown: false, answer: null }) });
    await settle();
    const before = shown('comparison-before')!;
    expect(words(before.querySelector('[data-testid=writes-unknown]'))).toContain(
      'Not known any more',
    );
    expect(words(before.querySelector('[data-testid=result-answer]'))).toBe('Nothing.');
    fixture.componentRef.setInput('testId', 'test-3');
    await settle();
    http.expectOne({ method: 'GET', url: `${TESTS}/test-3` }).flush({
      ...COMPARISON,
      test: anAgentTest({ id: 'test-3', state: 'FAILED' }),
      before: null,
      after: aResult({ state: 'FAILED', answer: null, problem: 'TIME_LIMIT', version: 4 }),
    });
    await settle();
    expect(shown('no-before')).not.toBeNull();
    // A test that is not the latest of its case: the case is known by it.
    expect(row('case-1').getAttribute('aria-current')).toBe('true');
    expect(words(shown('result-problem'))).toMatch(/^Failed: .*time limit/i);
  });

  it('tells someone who did not run a test that its result is the tester’s', async () => {
    await open([aTestCase()], { testId: 'test-9' });
    http
      .expectOne({ method: 'GET', url: `${TESTS}/test-9` })
      .flush(problem(404), { status: 404, statusText: 'Not Found' });
    await settle();
    expect(words(shown('comparison-error'))).toBe(
      'This test is gone, or someone else ran it: only its tester reads a test’s result.',
    );
  });

  it('writes a case, renames one saved from a conversation without its words, and deletes one', async () => {
    await open([aTestCase()]);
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

    row('case-1').click();
    await settle();
    await menu('edit-test-case');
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

    row('case-2').click();
    await settle();
    await menu('delete-test-case');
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
    expect(shown('test-comparison')).toBeNull();
  });
});
