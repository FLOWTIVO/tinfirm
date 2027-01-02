import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Decision, DecisionSubject, DecisionSubjectType } from '../api/generated/models';
import { aDecision, anApproval, IDS } from '../testing/fixtures';
import { fakeNotify, problem, provideTestHttp, settle, typeInto } from '../testing/test-helpers';
import { words } from '../testing/words';
import {
  approverText,
  DecisionCard,
  decidedLabel,
  decisionActions,
  decisionTitle,
  prettyArguments,
  writtenText,
} from './decision-card';
import { OwnAnswer } from './own-answer';

const URL = '/api/companies/c1/decisions/d2/decide';
const AT_PURGED = '2026-10-12T09:00:00Z';

const subject = (s: Partial<DecisionSubject> & Pick<DecisionSubject, 'type'>): Decision =>
  anApproval({ subject: s });

const REPOSITORY = subject({ type: 'REPOSITORY', repositoryName: 'acme/docs', access: 'WRITE' });
const HOST = subject({ type: 'HOST', host: '*.pypi.org' });
const CHANGE_REQUEST = subject({ type: 'CHANGE_REQUEST', repositoryName: 'acme/docs' });
const RESULT = subject({
  type: 'RESULT',
  runId: 'run1',
  summary: 'The checkout fails for guests because the **session** expires.',
  writes: [
    'The checkout fails for guests because the session expires.',
    'Move SHOP-241 to *In review*',
  ],
});
/** A trigger's team decides it (package 4). */
const TEAM = anApproval({
  approverPrincipalId: null,
  approverName: null,
  approverGroupId: 'g-analysts',
  approverGroupName: 'Analysts',
});

/**
 * Every subject of an approval, and a question, with the part of the card that shows it: a subject
 * the API adds and this table lacks breaks the build (plan §8).
 */
const EVERY_SUBJECT: Record<
  DecisionSubjectType | 'QUESTION',
  { decision: Decision; part: string }
> = {
  QUESTION: { decision: aDecision(), part: 'decision-options' },
  TOOL_CALL: { decision: anApproval(), part: 'decision-what' },
  REPOSITORY: { decision: REPOSITORY, part: 'decision-repository' },
  HOST: { decision: HOST, part: 'decision-host' },
  CHANGE_REQUEST: { decision: CHANGE_REQUEST, part: 'decision-repository' },
  RESULT: { decision: RESULT, part: 'decision-writes' },
};
const SUBJECT_CASES = Object.entries(EVERY_SUBJECT).map(([type, c]) => ({ type, ...c }));

describe('decision words (plan §4.1)', () => {
  it.each`
    decision                                                                   | title
    ${aDecision()}                                                             | ${'Business analyst asks'}
    ${anApproval()}                                                            | ${'Business analyst wants to comment on SHOP-241'}
    ${subject({ type: 'TOOL_CALL', tool: 'add_comment', systemName: 'Jira' })} | ${'Business analyst wants to call add_comment on Jira'}
    ${REPOSITORY}                                                              | ${'Business analyst wants repository acme/docs'}
    ${HOST}                                                                    | ${'Business analyst wants to reach *.pypi.org'}
    ${CHANGE_REQUEST}                                                          | ${'Business analyst wants to open a change request on acme/docs'}
    ${RESULT}                                                                  | ${'Business analyst’s result waits for a review before anything is written'}
  `('titles $decision.subject.type', ({ decision, title }) => {
    expect(decisionTitle(decision)).toBe(title);
  });

  it('says what was decided', () => {
    expect(decidedLabel(aDecision({ status: 'DECIDED', outcome: 'ANSWERED' }))).toBe('Answered');
    expect(decidedLabel(anApproval({ status: 'DECIDED', outcome: 'DENIED' }))).toBe('Denied');
    expect(decidedLabel({ ...HOST, status: 'DECIDED', outcome: 'APPROVED', scope: 'AGENT' })).toBe(
      'Allowed for the agent, for good',
    );
    expect(decidedLabel(anApproval({ status: 'CANCELLED' }))).toBe('Cancelled');
    expect(decidedLabel({ ...RESULT, status: 'DECIDED', outcome: 'APPROVED' })).toBe(
      'Approved, written',
    );
    expect(decidedLabel({ ...RESULT, status: 'DECIDED', outcome: 'DENIED' })).toBe('Sent back');
  });

  it('names who decides, as the server says', () => {
    expect(approverText(anApproval())).toBe('Alice Novak');
    expect(approverText(TEAM)).toBe('the team Analysts');
    expect(
      approverText(
        aDecision({ approverPrincipalId: null, approverName: null, approverGroupId: null }),
      ),
    ).toBe('an answer from the trigger’s author or team, or on the issue');
  });

  it('sends a result back only with a note', () => {
    expect(decisionActions(RESULT, true)).toEqual([
      expect.objectContaining({ id: 'APPROVED', outcome: 'APPROVED' }),
      expect.objectContaining({ id: 'DENIED', outcome: 'DENIED', needsText: true }),
    ]);
  });

  it('offers “for good” only to whoever may edit the agent', () => {
    expect(decisionActions(HOST, false).map((a) => a.id)).toEqual([
      'APPROVED-CONVERSATION',
      'DENIED',
    ]);
    expect(decisionActions(REPOSITORY, true).map((a) => a.id)).toEqual([
      'APPROVED-CONVERSATION',
      'APPROVED-AGENT',
      'DENIED',
    ]);
    expect(decisionActions(anApproval(), true).map((a) => a.id)).toEqual(['APPROVED', 'DENIED']);
    expect(decisionActions(aDecision(), true).map((a) => a.id)).toEqual(['ANSWERED']);
  });

  it('prints a tool call’s arguments', () => {
    expect(prettyArguments({ issue: 'SHOP-241' })).toBe('{\n  "issue": "SHOP-241"\n}');
    expect(prettyArguments('not json')).toBe('not json');
    expect(prettyArguments(null)).toBeNull();
  });
});

describe('DecisionCard', () => {
  let fixture: ComponentFixture<DecisionCard>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let decided: Decision[];
  let notify: ReturnType<typeof fakeNotify>['notify'];
  /** The conversation's message box: there is none unless a test says so. */
  let box: OwnAnswer;

  const button = (label: string) =>
    Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find((b) => words(b) === label);

  async function render(decision: Decision, inputs: Record<string, unknown> = {}) {
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      imports: [DecisionCard],
      providers: [provideRouter([]), ...provideTestHttp(), notifier.provider, OwnAnswer],
    });
    http = TestBed.inject(HttpTestingController);
    box = TestBed.inject(OwnAnswer);
    fixture = TestBed.createComponent(DecisionCard);
    fixture.componentRef.setInput('decision', decision);
    fixture.componentRef.setInput('companyId', 'c1');
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    decided = [];
    fixture.componentInstance.decided.subscribe((d) => decided.push(d));
    el = fixture.nativeElement;
    await fixture.whenStable();
  }

  const q = (testId: string) => el.querySelector<HTMLElement>(`[data-testid=${testId}]`);

  afterEach(() => http.verify());

  it.each(SUBJECT_CASES)(
    'draws an open $type in orange, answerable by its approver',
    async ({ decision, part }) => {
      await render(decision);
      expect(q('decision')?.className).toContain('border-human');
      expect(q(part)).not.toBeNull();
      expect(q('decision-read-only')).toBeNull();
      expect(el.querySelectorAll('[data-testid^=decide-]').length).toBeGreaterThan(0);
    },
  );

  it.each(SUBJECT_CASES)(
    'waits for its approver without mayDecide, without orange ($type)',
    async ({ decision, part }) => {
      await render({ ...decision, mayDecide: false });
      expect(q('decision')?.className).not.toContain('border-human');
      expect(q(part)).not.toBeNull();
      expect(q('decision-read-only')?.textContent?.trim()).toBe('Waiting for Alice Novak.');
      expect(el.querySelector('[data-testid^=decide-]')).toBeNull();
      expect(el.querySelector('textarea')).toBeNull();
    },
  );

  it('names the system and the account a tool call runs as', async () => {
    await render(anApproval());
    expect(q('decision-what')?.textContent?.trim()).toBe('comment on SHOP-241');
    expect(q('decision-system')?.textContent?.trim()).toBe('Jira');
    expect(q('decision-account')?.textContent?.trim()).toBe(
      'Jira: the account this conversation uses there',
    );
  });

  it('waits for a trigger’s team, and tells a member of it that it is decided here', async () => {
    await render({ ...TEAM, mayDecide: false });
    expect(q('decision-read-only')?.textContent?.trim()).toBe('Waiting for the team Analysts.');
    fixture.destroy();
    TestBed.resetTestingModule();
    await render(TEAM);
    expect(q('decision-team')?.textContent).toContain('whoever decides first decides for everyone');
    expect(q('decision-team')?.textContent).toContain('never through an AI client');
  });

  describe('a call that needs two approvers (ADR-0124)', () => {
    const TWO: Decision = {
      ...anApproval(),
      twoApprovers: true,
      approvals: [],
      approverPrincipalId: null,
      approverName: null,
    };

    it('tells the person who started the conversation who approves, and offers no button', async () => {
      await render({ ...TWO, mayDecide: false });
      expect(q('decision-approvals')?.textContent).toContain('Needs two approvers');
      expect(q('decision-approvals')?.textContent).toContain('0 of 2');
      expect(q('decision-read-only')?.textContent?.trim()).toBe(
        'Waiting for two approvers among the company’s Owners and Admins.',
      );
      expect(el.querySelector('[data-testid^=decide-]')).toBeNull();
    });

    it('sends an approval without a note, and stays open for the second approver', async () => {
      await render(TWO);
      expect(q('decision-hint')?.textContent).toContain('Your approval is one of two');
      const note = el.querySelector('textarea')!;
      note.value = 'Looks fine';
      note.dispatchEvent(new Event('input'));
      q('decide-APPROVED')!.click();
      const request = http.expectOne((r) => r.url.endsWith('/decide'));
      expect(request.request.body).toEqual({ outcome: 'APPROVED' });
      const first: Decision = {
        ...TWO,
        mayDecide: false,
        approvals: [
          { principalId: 'p-ada', name: 'Ada Admin', approvedAt: '2026-12-08T10:00:00Z' },
        ],
      };
      request.flush(first);
      await fixture.whenStable();
      expect(decided).toEqual([first]);
      fixture.componentRef.setInput('decision', first);
      await fixture.whenStable();
      expect(q('decision-approvals')?.textContent).toContain('1 of 2: Ada Admin approved');
      expect(q('decision-read-only')?.textContent?.trim()).toBe(
        'Waiting for a second approver among the company’s Owners and Admins.',
      );
    });

    describe('for the member whose approval counts (mayTakeBack)', () => {
      const MINE: Decision = {
        ...TWO,
        mayDecide: false,
        mayTakeBack: true,
        approvals: [
          {
            principalId: 'p-ada',
            name: 'Ada Admin',
            approvedAt: '2026-12-08T10:00:00Z',
            mine: true,
          },
        ],
        approvalLapsesAt: '2026-12-09T10:00:00Z',
      };

      it.each(['card', 'inline'])(
        'says that they approved and when, that it waits for a second approver, and offers one action (%s)',
        async (appearance) => {
          await render(MINE, { appearance });
          expect(q('decision-approvals')?.textContent).toContain('1 of 2: you approved');
          const own = q('decision-own-approval')!;
          expect(own.textContent?.replace(/\s+/g, ' ')).toContain('You approved this call');
          expect(own.querySelector('time')?.getAttribute('datetime')).toBe('2026-12-08T10:00:00Z');
          expect(own.textContent?.replace(/\s+/g, ' ')).toContain(
            'It waits for a second approver among the company’s Owners and Admins, and nothing runs until then.',
          );
          // Not theirs to decide: no approve, no deny, no orange, and no "Waiting for" line twice.
          expect(q('decide-APPROVED')).toBeNull();
          expect(q('decide-DENIED')).toBeNull();
          expect(q('decision-read-only')).toBeNull();
          expect(el.querySelector('.border-human')).toBeNull();
          // One action, folded: nothing is sent by opening it.
          expect(el.querySelectorAll('[data-testid=decision-own-approval] button')).toHaveLength(1);
          expect(q('take-back-open')?.textContent?.trim()).toBe('Take back my approval…');
          expect(q('take-back-open')?.getAttribute('aria-expanded')).toBe('false');
          expect(q('decide-TAKE_BACK')).toBeNull();
        },
      );

      it('takes the approval back as a denial with a note, after saying what that does', async () => {
        await render(MINE);
        q('take-back-open')!.click();
        await fixture.whenStable();
        const hint = q('take-back-hint')?.textContent?.replace(/\s+/g, ' ');
        expect(hint).toContain('denies the call for everyone');
        expect(hint).toContain('nobody else can approve it');
        expect(hint).toContain('It does not go back to waiting for two approvers');
        expect(q('decide-TAKE_BACK')?.textContent?.trim()).toBe('Take it back and deny the call');
        typeInto(el.querySelector('textarea'), 'I misread the amount');
        q('decide-TAKE_BACK')!.click();
        const request = http.expectOne((r) => r.url.endsWith('/decide'));
        expect(request.request.body).toEqual({ outcome: 'DENIED', note: 'I misread the amount' });
        // As the server answers it: denied, with the approval that released nothing still named.
        const denied: Decision = {
          ...MINE,
          status: 'DECIDED',
          outcome: 'DENIED',
          mayTakeBack: false,
        };
        request.flush(denied);
        await fixture.whenStable();
        expect(decided).toEqual([denied]);
        fixture.componentRef.setInput('decision', denied);
        await fixture.whenStable();
        expect(q('decision-own-approval')).toBeNull();
        expect(q('decision-approvals')).toBeNull();
        expect(q('decision-status')?.textContent?.trim()).toBe('Denied');
      });

      it('moves the focus into the step, says what it does, and gives the focus back', async () => {
        await render(MINE);
        const trigger = q('take-back-open')!;
        trigger.focus();
        trigger.click();
        await settle();
        await fixture.whenStable();
        expect(trigger.isConnected).toBe(true);
        expect(trigger.getAttribute('aria-expanded')).toBe('true');
        const step = q('take-back-step')!;
        expect(trigger.getAttribute('aria-controls')).toBe(step.id);
        expect(step.getAttribute('role')).toBe('group');
        // The consequence has the focus, so it is read; the action is described by it.
        const hint = q('take-back-hint')!;
        expect(document.activeElement).toBe(hint);
        expect(q('decide-TAKE_BACK')?.getAttribute('aria-describedby')).toBe(hint.id);
        // In order after it: the note, the action, "Keep my approval".
        const order = Array.from(step.querySelectorAll('textarea, button')).map(
          (e) => e.getAttribute('data-testid') ?? e.tagName,
        );
        expect(order).toEqual(['TEXTAREA', 'decide-TAKE_BACK', 'take-back-cancel']);
        q('take-back-cancel')!.click();
        await settle();
        await fixture.whenStable();
        expect(q('take-back-step')).toBeNull();
        expect(q('take-back-open')?.getAttribute('aria-expanded')).toBe('false');
        expect(document.activeElement).toBe(q('take-back-open'));
      });

      it.each`
        status | code                     | rereads
        ${409} | ${'DECISION_DECIDED'}    | ${true}
        ${409} | ${'CONVERSATION_BOUND'}  | ${true}
        ${409} | ${'PRINCIPAL_SUSPENDED'} | ${true}
        ${404} | ${'NOT_FOUND'}           | ${true}
        ${503} | ${undefined}             | ${false}
      `(
        'a take-back refused with $status $code is said, and the parent reads again: $rereads',
        async ({ status, code, rereads }) => {
          await render(MINE);
          let outdated = 0;
          fixture.componentInstance.outdated.subscribe(() => outdated++);
          q('take-back-open')!.click();
          await fixture.whenStable();
          q('decide-TAKE_BACK')!.click();
          await settle();
          http
            .expectOne((r) => r.url.endsWith('/decide'))
            .flush(problem(status, code, 'Refused.'), { status, statusText: 'Refused' });
          await settle();
          expect(notify.error).toHaveBeenCalled();
          expect(decided).toEqual([]);
          expect(outdated).toBe(rereads ? 1 : 0);
        },
      );

      it('folds the take-back when their approval changes under it, or is no longer theirs to take back', async () => {
        await render(MINE);
        q('take-back-open')!.click();
        await fixture.whenStable();
        // After a lapse and a new approval: another approval of theirs.
        fixture.componentRef.setInput('decision', {
          ...MINE,
          approvals: [{ ...MINE.approvals![0], approvedAt: '2026-12-09T11:00:00Z' }],
        });
        await fixture.whenStable();
        expect(q('decide-TAKE_BACK')).toBeNull();
        q('take-back-open')!.click();
        await fixture.whenStable();
        expect(q('decide-TAKE_BACK')).not.toBeNull();
        // The same poll answer again changes nothing under the reader.
        fixture.componentRef.setInput('decision', {
          ...MINE,
          approvals: [{ ...MINE.approvals![0], approvedAt: '2026-12-09T11:00:00Z' }],
        });
        await fixture.whenStable();
        expect(q('decide-TAKE_BACK')).not.toBeNull();
        fixture.componentRef.setInput('decision', { ...MINE, mayTakeBack: false, approvals: [] });
        await fixture.whenStable();
        expect(q('decision-own-approval')).toBeNull();
        expect(q('decide-TAKE_BACK')).toBeNull();
      });

      it('sends no note when none is written, and nothing when they keep the approval', async () => {
        await render(MINE);
        q('take-back-open')!.click();
        await fixture.whenStable();
        q('take-back-cancel')!.click();
        await fixture.whenStable();
        expect(q('decide-TAKE_BACK')).toBeNull();
        http.expectNone((r) => r.url.endsWith('/decide'));
        q('take-back-open')!.click();
        await fixture.whenStable();
        q('decide-TAKE_BACK')!.click();
        const request = http.expectOne((r) => r.url.endsWith('/decide'));
        expect(request.request.body).toEqual({ outcome: 'DENIED' });
        request.flush({ ...MINE, status: 'DECIDED', outcome: 'DENIED', mayTakeBack: false });
        await fixture.whenStable();
      });

      it('folds the take-back again when the card is given another decision', async () => {
        await render(MINE);
        q('take-back-open')!.click();
        await fixture.whenStable();
        expect(q('decide-TAKE_BACK')).not.toBeNull();
        fixture.componentRef.setInput('decision', { ...MINE, id: 'd-other' });
        await fixture.whenStable();
        expect(q('decide-TAKE_BACK')).toBeNull();
        expect(q('take-back-open')).not.toBeNull();
      });

      it('says what happened, and offers nothing, once its conversation went into shadow mode', async () => {
        await render(MINE);
        q('take-back-open')!.click();
        await fixture.whenStable();
        // ADR-0126: with one approval it is cancelled as the conversation's proposal.
        fixture.componentRef.setInput('decision', {
          ...MINE,
          status: 'CANCELLED',
          cancelCause: 'SHADOW_MODE',
          mayTakeBack: false,
          conversationShadow: true,
        });
        await fixture.whenStable();
        expect(q('decision-own-approval')).toBeNull();
        expect(q('take-back-open')).toBeNull();
        expect(q('decide-TAKE_BACK')).toBeNull();
        expect(q('decision-approvals')).toBeNull();
        expect(q('decision-status')?.textContent?.trim()).toBe('Cancelled');
        expect(q('decision-cancelled')?.textContent?.trim()).toBe(
          'Its conversation is in shadow mode: the call did not run and is kept as a proposal. No second approver is waited for, and there is no approval left to take back.',
        );
      });

      it('offers it to nobody the server does not name', async () => {
        // The person who started the conversation, or a member who is no approver: read only.
        await render({
          ...MINE,
          mayTakeBack: false,
          approvals: [{ ...MINE.approvals![0], mine: false }],
        });
        expect(q('decision-own-approval')).toBeNull();
        expect(q('take-back-open')).toBeNull();
        expect(q('decision-approvals')?.textContent).toContain('1 of 2: Ada Admin approved');
        expect(q('decision-read-only')?.textContent).toContain('Waiting for a second approver');
        fixture.destroy();
        TestBed.resetTestingModule();
        // A second approver decides it: Approve and Deny, no take-back.
        await render({ ...MINE, mayDecide: true, mayTakeBack: false });
        expect(q('decision-own-approval')).toBeNull();
        expect(q('decide-APPROVED')).not.toBeNull();
        fixture.destroy();
        TestBed.resetTestingModule();
        // Decided: nothing is left to take back, whatever a stale field says.
        await render({ ...MINE, status: 'DECIDED', outcome: 'DENIED' });
        expect(q('decision-own-approval')).toBeNull();
      });
    });

    it('sends a denial with its note, and names both approvers once decided', async () => {
      await render(TWO);
      const note = el.querySelector('textarea')!;
      note.value = 'Not this month';
      note.dispatchEvent(new Event('input'));
      q('decide-DENIED')!.click();
      const request = http.expectOne((r) => r.url.endsWith('/decide'));
      expect(request.request.body).toEqual({ outcome: 'DENIED', note: 'Not this month' });
      request.flush({ ...TWO, status: 'DECIDED', outcome: 'DENIED', mayDecide: false });
      await fixture.whenStable();
      fixture.destroy();
      TestBed.resetTestingModule();
      await render({
        ...TWO,
        status: 'DECIDED',
        outcome: 'APPROVED',
        mayDecide: false,
        approvals: [
          { principalId: 'p-ada', name: 'Ada Admin', approvedAt: '2026-12-08T10:00:00Z' },
          { principalId: 'p-oto', name: 'Oto Owner', approvedAt: '2026-12-08T10:05:00Z' },
        ],
      });
      expect(q('decision-approvals')?.textContent?.trim()).toBe(
        'Approved by Ada Admin and Oto Owner.',
      );
    });
  });

  it('shows what a result would write, and sends it back with a note', async () => {
    await render(RESULT);
    expect(q('decision-summary')?.querySelector('strong')?.textContent).toBe('session');
    expect(q('decision-writes')?.querySelectorAll('li')).toHaveLength(2);
    expect(q('decision-writes')?.querySelector('em')?.textContent).toBe('In review');
    const back = q('decide-DENIED') as HTMLButtonElement;
    expect(back.textContent?.trim()).toBe('Send back');
    expect(back.disabled).toBe(true);
    expect(q('decision-needs-note')).not.toBeNull();
    typeInto(el.querySelector('textarea'), 'Name the session timeout.');
    await fixture.whenStable();
    expect(back.disabled).toBe(false);
    back.click();
    await settle();
    const req = http.expectOne({ method: 'POST', url: URL });
    expect(req.request.body).toEqual({ outcome: 'DENIED', note: 'Name the session timeout.' });
    req.flush({ ...RESULT, status: 'DECIDED', outcome: 'DENIED' });
    await settle();
    expect(decided).toHaveLength(1);
  });

  it('approves a result as it is shown', async () => {
    await render(RESULT);
    expect(q('decide-APPROVED')?.textContent?.trim()).toBe('Approve and write it');
    q('decide-APPROVED')!.click();
    await settle();
    const req = http.expectOne({ method: 'POST', url: URL });
    expect(req.request.body).toEqual({ outcome: 'APPROVED' });
    req.flush({ ...RESULT, status: 'DECIDED', outcome: 'APPROVED' });
    await settle();
  });

  it('keeps one Idempotency-Key per submission, and reuses it when the same one is sent again', async () => {
    await render(anApproval());
    q('decide-APPROVED')!.click();
    await settle();
    const first = http.expectOne({ method: 'POST', url: URL });
    const key = first.request.headers.get('Idempotency-Key');
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
    first.flush(null, { status: 503, statusText: 'Unavailable' });
    await settle();
    q('decide-APPROVED')!.click();
    await settle();
    const retry = http.expectOne({ method: 'POST', url: URL });
    expect(retry.request.headers.get('Idempotency-Key')).toBe(key);
    retry.flush(problem(409, 'AGENT_PAUSED'), { status: 409, statusText: 'Conflict' });
    await settle();
    q('decide-APPROVED')!.click();
    await settle();
    const after = http.expectOne({ method: 'POST', url: URL });
    expect(after.request.headers.get('Idempotency-Key')).not.toBe(key);
    after.flush(anApproval({ status: 'DECIDED', outcome: 'APPROVED' }));
    await settle();
  });

  it('a different submission gets a new key', async () => {
    await render(anApproval());
    q('decide-APPROVED')!.click();
    await settle();
    const first = http.expectOne({ method: 'POST', url: URL });
    const key = first.request.headers.get('Idempotency-Key');
    first.flush(null, { status: 0, statusText: 'Unknown Error' });
    await settle();
    q('decide-DENIED')!.click();
    await settle();
    const other = http.expectOne({ method: 'POST', url: URL });
    expect(other.request.headers.get('Idempotency-Key')).not.toBe(key);
    other.flush(anApproval({ status: 'DECIDED', outcome: 'DENIED' }));
    await settle();
  });

  it('says when retention removed its texts', async () => {
    await render(
      aDecision({ status: 'DECIDED', outcome: 'ANSWERED', question: null, purgedAt: AT_PURGED }),
    );
    expect(q('decision-purged')).not.toBeNull();
  });

  it('answers a question with an option and a free answer', async () => {
    await render(aDecision());
    const send = q('decide-ANSWERED') as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    Array.from(el.querySelectorAll<HTMLButtonElement>('[data-testid=decision-options] button'))
      .find((b) => b.textContent?.trim() === 'Yes')!
      .click();
    typeInto(el.querySelector('textarea'), 'And the tablet.');
    await fixture.whenStable();
    send.click();
    await settle();
    const req = http.expectOne({ method: 'POST', url: '/api/companies/c1/decisions/d1/decide' });
    expect(req.request.body).toEqual({ option: 'Yes', answer: 'And the tablet.' });
    req.flush(aDecision({ status: 'DECIDED', outcome: 'ANSWERED', option: 'Yes' }));
    await settle();
    expect(decided).toHaveLength(1);
  });

  describe('a question beside the message box of its conversation (ADR-0145)', () => {
    const option = (name: string) =>
      Array.from(
        el.querySelectorAll<HTMLButtonElement>('[data-testid=decision-options] button'),
      ).find((b) => b.textContent?.trim() === name)!;

    async function renderBeside(decision: Decision): Promise<void> {
      await render(decision);
      box.available.set(true);
      await fixture.whenStable();
    }

    it('leads with the question, and shows a box and Send only once an option is picked', async () => {
      await renderBeside(aDecision());
      expect(words(q('decision'))).toMatch(/^Question · asked /);
      expect(el.querySelector('textarea')).toBeNull();
      expect(q('decide-ANSWERED')).toBeNull();

      option('Yes').click();
      await fixture.whenStable();
      expect(option('Yes').getAttribute('aria-pressed')).toBe('true');
      expect(el.querySelector('textarea')).not.toBeNull();
      q('decide-ANSWERED')!.click();
      await settle();
      const req = http.expectOne({ method: 'POST', url: '/api/companies/c1/decisions/d1/decide' });
      expect(req.request.body).toEqual({ option: 'Yes' });
      req.flush(aDecision({ status: 'DECIDED', outcome: 'ANSWERED', option: 'Yes' }));
      await settle();
    });

    it('hands “My own answer” to the message box, which answers the question', async () => {
      await renderBeside(aDecision());
      option('Yes').click();
      await fixture.whenStable();
      q('own-answer')!.click();
      await fixture.whenStable();
      // One answer at a time: the pick is gone, and nothing is sent yet.
      expect(option('Yes').getAttribute('aria-pressed')).toBe('false');
      expect(q('own-answer')?.getAttribute('aria-pressed')).toBe('true');
      expect(box.to()).toMatchObject({
        decisionId: 'd1',
        question: 'Should the brief cover the mobile app too?',
      });

      const sent = box.to()!.send('The web shop and the tablet.');
      await settle();
      const req = http.expectOne({ method: 'POST', url: '/api/companies/c1/decisions/d1/decide' });
      expect(req.request.body).toEqual({ answer: 'The web shop and the tablet.' });
      const answered = aDecision({ status: 'DECIDED', outcome: 'ANSWERED' });
      req.flush(answered);
      expect(await sent).toBe(true);
      expect(decided).toEqual([answered]);
      fixture.componentRef.setInput('decision', answered);
      await fixture.whenStable();
      expect(box.to()).toBeNull();
    });

    it('gives the box back when an option is picked, pressed again, or the card goes', async () => {
      await renderBeside(aDecision());
      for (const leave of [() => option('Yes').click(), () => q('own-answer')!.click()]) {
        q('own-answer')!.click();
        await fixture.whenStable();
        expect(box.to()).not.toBeNull();
        leave();
        expect(box.to()).toBeNull();
      }
      q('own-answer')!.click();
      expect(box.to()).not.toBeNull();
      fixture.destroy();
      expect(box.to()).toBeNull();
    });

    it('refuses an answer that is longer than an answer may be, instead of cutting it', async () => {
      await renderBeside(aDecision());
      q('own-answer')!.click();
      expect(await box.to()!.send('a'.repeat(20_001))).toBe(false);
      expect(notify.warning).toHaveBeenCalled();
      http.expectNone('/api/companies/c1/decisions/d1/decide');
    });

    it('says when the answer did not go, for the box to keep its text', async () => {
      await renderBeside(aDecision({ options: [] }));
      expect(q('own-answer')?.textContent?.trim()).toBe('Write the answer');
      q('own-answer')!.click();
      const sent = box.to()!.send('Yes');
      await settle();
      http
        .expectOne({ method: 'POST', url: '/api/companies/c1/decisions/d1/decide' })
        .flush(null, { status: 503, statusText: 'Unavailable' });
      expect(await sent).toBe(false);
      expect(notify.error).toHaveBeenCalled();
      expect(box.to()).not.toBeNull();
    });
  });

  it('approves a tool call that runs as the conversation’s account, its arguments folded', async () => {
    await render(anApproval(), { bindingText: 'Jira: your own account' });
    expect(q('decision-account')?.textContent?.trim()).toBe('Jira: your own account');
    expect(el.querySelector('details')?.open).toBe(false);
    expect(q('decision-arguments')?.textContent).toContain('"issue": "SHOP-241"');
    q('decide-APPROVED')!.click();
    await settle();
    const req = http.expectOne({ method: 'POST', url: URL });
    expect(req.request.body).toEqual({ outcome: 'APPROVED' });
    req.flush(anApproval({ status: 'DECIDED', outcome: 'APPROVED', result: 'Commented.' }));
    await settle();
    expect(decided[0].result).toBe('Commented.');
  });

  it('allows a repository for good with the access picked', async () => {
    await render(REPOSITORY, { agentEditable: true });
    expect(el.querySelector('app-segmented')?.getAttribute('data-value')).toBe('WRITE');
    el.querySelector<HTMLInputElement>('#decision-access-d2-READ')!.click();
    await fixture.whenStable();
    q('decide-APPROVED-AGENT')!.click();
    await settle();
    const req = http.expectOne({ method: 'POST', url: URL });
    expect(req.request.body).toEqual({ outcome: 'APPROVED', scope: 'AGENT', access: 'READ' });
    req.flush({ ...REPOSITORY, status: 'DECIDED', outcome: 'APPROVED', scope: 'AGENT' });
    await settle();
  });

  it('denies a host with a note', async () => {
    await render(HOST);
    typeInto(el.querySelector('textarea'), 'Use the mirror.');
    await fixture.whenStable();
    q('decide-DENIED')!.click();
    await settle();
    const req = http.expectOne({ method: 'POST', url: URL });
    expect(req.request.body).toEqual({ outcome: 'DENIED', note: 'Use the mirror.' });
    req.flush({ ...HOST, status: 'DECIDED', outcome: 'DENIED' });
    await settle();
  });

  it('says when someone decided first', async () => {
    await render(anApproval());
    let outdated = 0;
    fixture.componentInstance.outdated.subscribe(() => outdated++);
    q('decide-APPROVED')!.click();
    await settle();
    http
      .expectOne({ method: 'POST', url: URL })
      .flush(problem(409, 'DECISION_DECIDED'), { status: 409, statusText: 'Conflict' });
    await settle();
    expect(notify.error).toHaveBeenCalled();
    expect(outdated).toBe(1);
  });

  describe('inline, for a host that draws the head alone (the inbox, ADR-0146)', () => {
    it('warns of a call that Tinfirm held, in its own words and never the agent’s', async () => {
      await render(
        anApproval({ warning: 'An AI model found it suspicious: It posts the customer list.' }),
        { appearance: 'inline' },
      );
      expect(words(q('decision-warning'))).toBe(
        'Tinfirm held this call. An AI model found it suspicious: It posts the customer list.',
      );
      expect(q('decision-reason')).toBeNull();
      expect(q('decide-APPROVED')).not.toBeNull();
    });

    it('asks in a line, says the tool, the system and why, and keeps the whole call folded', async () => {
      await render(anApproval({ reason: 'The brief is ready to share.' }), {
        appearance: 'inline',
      });
      expect(q('decision')?.getAttribute('data-appearance')).toBe('inline');
      expect(el.querySelector('.border-human')).toBeNull();
      expect(words(q('decision-what'))).toBe('Comment on SHOP-241?');
      const facts = Object.fromEntries(
        Array.from(el.querySelectorAll('dl > div')).map((f) => [
          words(f.querySelector('dt')),
          words(f.querySelector('dd')),
        ]),
      );
      expect(facts).toEqual({
        Tool: 'jira_add_comment',
        System: 'Jira, as the account this conversation uses there',
        Why: '“The brief is ready to share.”',
      });
      expect(q('decision-arguments')).toBeNull();
      const toggle = q('decision-arguments-toggle')!;
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      toggle.click();
      await fixture.whenStable();
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(words(toggle)).toMatch(/^Hide the /);
      expect(q('decision-arguments')?.textContent).toContain('"issue": "SHOP-241"');
    });

    it('shows the text a call would write as it is sent, never as markup', async () => {
      const decision = anApproval();
      decision.subject = {
        ...decision.subject!,
        arguments: { issue: 'SHOP-241', body: '**Done** <img src=x>\n\nSee the brief.' },
      };
      await render(decision, { appearance: 'inline' });
      expect(q('decision-written')?.textContent).toBe('**Done** <img src=x>\n\nSee the brief.');
      expect(q('decision-written')?.querySelector('strong, img')).toBeNull();
      expect(words(q('decision-arguments-toggle'))).toBe('Show the whole call');
    });

    it('finds the text a call writes among its arguments', () => {
      expect(writtenText({ issue: 'SHOP-241', comment: 'Done.' })).toBe('Done.');
      expect(writtenText({ body: '  ', text: 'Hello' })).toBe('Hello');
      expect(writtenText({ body: { type: 'doc' } })).toBeNull();
      expect(writtenText({ issue: 'SHOP-241' })).toBeNull();
      expect(writtenText(null)).toBeNull();
    });

    it('names the account a tool call runs as, when the conversation says it', async () => {
      await render(anApproval(), { appearance: 'inline', bindingText: 'your own account' });
      expect(words(q('decision-account'))).toBe('your own account');
    });

    it('keeps Send answer enabled and says what it lacks', async () => {
      await render(aDecision(), { appearance: 'inline' });
      expect(el.querySelector('app-markdown')?.textContent).toContain('mobile app');
      const send = q('decide-ANSWERED') as HTMLButtonElement;
      expect(send.disabled).toBe(false);
      send.click();
      await fixture.whenStable();
      expect(words(q('decision-missing'))).toBe('Pick an option or write an answer.');
      expect(q('decision-missing')?.getAttribute('role')).toBe('alert');
      Array.from(el.querySelectorAll<HTMLButtonElement>('[data-testid=decision-options] button'))
        .find((b) => b.textContent?.trim() === 'Yes')!
        .click();
      await fixture.whenStable();
      expect(q('decision-missing')).toBeNull();
    });

    it('takes the reader’s own words in place of an option', async () => {
      await render(aDecision(), { appearance: 'inline' });
      expect(el.querySelector('textarea')).toBeNull();
      button('Yes')!.click();
      await fixture.whenStable();
      q('own-answer')!.click();
      await fixture.whenStable();
      expect(q('own-answer')?.getAttribute('aria-pressed')).toBe('true');
      expect(button('Yes')?.getAttribute('aria-pressed')).toBe('false');
      const box = el.querySelector('textarea');
      expect(document.activeElement).toBe(box);
      q('decide-ANSWERED')!.click();
      await fixture.whenStable();
      expect(q('decision-missing')).not.toBeNull();
      expect(box?.getAttribute('aria-describedby')).toBe('decision-missing-d1');
      typeInto(box, 'Only the web shop.');
      q('decide-ANSWERED')!.click();
      await settle();
      const req = http.expectOne({ method: 'POST', url: URL.replace('d2', 'd1') });
      expect(req.request.body).toEqual({ answer: 'Only the web shop.' });
      req.flush(
        aDecision({ status: 'DECIDED', outcome: 'ANSWERED', answer: 'Only the web shop.' }),
      );
      await settle();
      expect(decided).toHaveLength(1);
    });

    it('says a result goes back only with a note, once Send back is pressed without one', async () => {
      await render(RESULT, { appearance: 'inline' });
      const back = q('decide-DENIED') as HTMLButtonElement;
      expect(back.disabled).toBe(false);
      back.click();
      await fixture.whenStable();
      expect(words(q('decision-missing'))).toBe(
        'Sending it back needs a note: what should change.',
      );
      // The box it needs is open, with the focus in it.
      expect(document.activeElement).toBe(el.querySelector('textarea'));
      typeInto(el.querySelector('textarea'), 'Name the session timeout.');
      await fixture.whenStable();
      back.click();
      await settle();
      const req = http.expectOne({ method: 'POST', url: URL });
      expect(req.request.body).toEqual({ outcome: 'DENIED', note: 'Name the session timeout.' });
      req.flush({ ...RESULT, status: 'DECIDED', outcome: 'DENIED' });
      await settle();
      expect(decided).toHaveLength(1);
    });
  });

  it('shows a decided approval without orange, with the call’s result', async () => {
    await render(
      anApproval({
        status: 'DECIDED',
        outcome: 'APPROVED',
        decidedByName: 'Alice Novak',
        note: 'Go ahead.',
        result: 'Commented on **SHOP-241**.',
      }),
      { showConversation: true },
    );
    expect(q('decision')?.classList).not.toContain('border-human');
    expect(el.querySelector('.text-human')).toBeNull();
    expect(q('decision-status')?.textContent?.trim()).toBe('Approved');
    expect(q('decision-answer')?.textContent).toContain('Go ahead.');
    expect(q('decision-result')?.querySelector('strong')?.textContent).toBe('SHOP-241');
    expect(q('decision-conversation')?.getAttribute('href')).toBe(
      `/c/c1/conversations/${IDS.conversation}`,
    );
    // A live conversation's decision carries no shadow mark.
    expect(q('shadow-badge')).toBeNull();
  });

  it("marks a shadow conversation's decision beside its conversation", async () => {
    await render(anApproval({ conversationShadow: true }), { showConversation: true });
    expect(q('decision-conversation')).not.toBeNull();
    expect(q('shadow-badge')?.textContent?.trim()).toBe('Shadow');
  });
});
