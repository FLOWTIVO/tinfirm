import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { AccessReview } from '../../../api/generated/models';
import { anAccessReview, anAgent, IDS } from '../../../testing/fixtures';
import { fakeNotify, problem, provideTestHttp, settle } from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { AccessReviewPanel, accessReviewRows } from './access-review-panel';

const REVIEW = `/api/companies/c1/agents/${IDS.agent}/access-review`;

describe('accessReviewRows', () => {
  it('names each item from the agent and puts what was never or not lately used first', () => {
    const rows = accessReviewRows(anAgent(), anAccessReview());
    expect(rows.map((r) => [r.name, r.detail, r.item.usage, r.count])).toEqual([
      ['Comment on an issue', 'Jira · Allowed', 'NEVER_USED', '0 calls'],
      ['Open a pull request', 'GitHub · Needs your approval', 'NOT_IN_90_DAYS', '0 calls'],
      ['acme/shop', 'GitHub · read-only', 'NOT_RECORDED', null],
      ['registry.npmjs.org', 'Network host', 'NOT_RECORDED', null],
      ['acme/docs', 'GitHub · read and write', 'USED', '3 pushes'],
      ['Read a file', 'GitHub · Allowed', 'USED', '42 calls'],
    ]);
    expect(rows.filter((r) => r.flagged).map((r) => r.name)).toEqual([
      'Comment on an issue',
      'Open a pull request',
    ]);
    expect(rows[0].removal).toEqual({ kind: 'TOOL', systemId: IDS.jira, tool: 'add_comment' });
    expect(rows[2].removal).toEqual({ kind: 'REPOSITORY', repositoryId: IDS.shopRepo });
    expect(rows[3].removal).toEqual({ kind: 'HOST', host: 'registry.npmjs.org' });
  });
});

describe('AccessReviewPanel (ADR-0122)', () => {
  let fixture: ComponentFixture<AccessReviewPanel>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let notify: ReturnType<typeof fakeNotify>['notify'];
  let changed: number;

  async function open(review: AccessReview = anAccessReview()) {
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      imports: [AccessReviewPanel],
      providers: [provideRouter([]), ...provideTestHttp(), notifier.provider],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AccessReviewPanel);
    fixture.componentRef.setInput('companyId', 'c1');
    fixture.componentRef.setInput('agent', anAgent({ editableByMe: true }));
    changed = 0;
    fixture.componentInstance.changed.subscribe(() => changed++);
    el = fixture.nativeElement;
    await settle();
    http.expectOne({ method: 'GET', url: REVIEW }).flush(review);
    await stable();
  }

  async function stable() {
    await settle();
    await fixture.whenStable();
  }

  const overlay = () => document.querySelector('.cdk-overlay-container') as HTMLElement;
  const row = (key: string) => el.querySelector<HTMLElement>(`[data-item="${key}"]`)!;
  const state = () => words(el.querySelector('[data-testid=access-review-state]'));

  afterEach(() => {
    http.verify();
    overlay()?.replaceChildren();
  });

  it('shows each item’s usage, the unused ones first and marked', async () => {
    await open();
    expect(words(el.querySelector('[data-testid=access-review-summary]'))).toBe(
      '2 of 6 unused in the last 90 days, or ever.',
    );
    const usages = Array.from(el.querySelectorAll('[data-item]')).map((li) =>
      li.getAttribute('data-usage'),
    );
    expect(usages).toEqual([
      'NEVER_USED',
      'NOT_IN_90_DAYS',
      'NOT_RECORDED',
      'NOT_RECORDED',
      'USED',
      'USED',
    ]);
    expect(words(row(`TOOL:${IDS.jira}:add_comment`))).toContain('Never used');
    expect(words(row(`TOOL:${IDS.github}:create_pull_request`))).toContain('Not used in 90 days');
    expect(words(row(`TOOL:${IDS.github}:create_pull_request`))).toContain('Last used');
    expect(words(row(`TOOL:${IDS.github}:get_file_contents`))).toContain('42 calls');
    expect(words(row(`REPOSITORY:${IDS.shopRepo}`))).toContain('Only pushes are recorded');
    expect(words(row('HOST:registry.npmjs.org'))).toContain('Usage not recorded');
    expect(state()).toContain('Never reviewed.');
    expect(state()).toContain('Reviews are due every 90 days.');
  });

  it('asks before a removal, names the triggers that use the agent, and removes', async () => {
    await open();
    row(`TOOL:${IDS.jira}:add_comment`).querySelector('button')!.click();
    await stable();
    const dialog = words(overlay());
    expect(dialog).toContain('Remove Comment on an issue from Business analyst?');
    expect(dialog).toContain('3 triggers use this agent.');
    expect(dialog).toContain('Triage new bugs');
    expect(dialog).toContain('and 2 more of other people, which you do not see.');
    expect(changed).toBe(0);

    overlay().querySelector<HTMLButtonElement>('[data-testid=confirm-removal]')!.click();
    await settle();
    const req = http.expectOne({ method: 'POST', url: `${REVIEW}/removals` });
    expect(req.request.body).toEqual({ kind: 'TOOL', systemId: IDS.jira, tool: 'add_comment' });
    const after = anAccessReview({ version: 5 });
    req.flush({ ...after, items: after.items.filter((i) => i.tool !== 'add_comment') });
    await stable();
    expect(el.querySelectorAll('[data-item]')).toHaveLength(5);
    expect(changed).toBe(1);
    expect(notify.success).toHaveBeenCalledWith(
      'Comment on an issue removed',
      'It is gone for everyone from their next turn.',
    );
  });

  it('keeps the question open and says why when the removal is refused', async () => {
    await open(anAccessReview({ triggers: [], hiddenTriggers: 0 }));
    row('HOST:registry.npmjs.org').querySelector('button')!.click();
    await stable();
    expect(words(overlay())).toContain('No trigger uses this agent.');
    overlay().querySelector<HTMLButtonElement>('[data-testid=confirm-removal]')!.click();
    await settle();
    http
      .expectOne({ method: 'POST', url: `${REVIEW}/removals` })
      .flush(problem(403, 'AGENT_NOT_EDITABLE'), { status: 403, statusText: 'Forbidden' });
    await stable();
    expect(words(overlay().querySelector('[data-testid=removal-error]'))).toBe(
      'Only the agent’s owner and the company’s admins can do this.',
    );
    expect(changed).toBe(0);
  });

  it('says a review is due, and marks it as reviewed', async () => {
    await open(anAccessReview({ due: true, dueAt: '2026-10-01T08:00:00Z' }));
    expect(state()).toContain('A review is due since');
    el.querySelector<HTMLButtonElement>('[data-testid=mark-reviewed]')!.click();
    await settle();
    http.expectOne({ method: 'POST', url: REVIEW }).flush(
      anAccessReview({
        lastReviewedAt: '2026-12-08T09:00:00Z',
        lastReviewedByName: 'Bob Svoboda',
      }),
    );
    await stable();
    expect(state()).toContain('Next review due');
    expect(state()).toContain('by Bob Svoboda.');
    expect(notify.success).toHaveBeenCalledWith(
      'Marked as reviewed',
      'The next review is due in 90 days.',
    );
  });
});
