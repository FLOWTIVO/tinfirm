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
  it('names each item from the agent, says what is known, and puts the unused first', () => {
    const rows = accessReviewRows(anAgent(), anAccessReview());
    expect(rows.map((r) => [r.name, r.detail, r.headline, r.note])).toEqual([
      ['Comment on an issue', 'Jira · Allowed', 'Never used', 'No use on record'],
      ['Jira', 'Whole system · 1 tool', 'Never used', 'No call of its tools on record'],
      ['Open a pull request', 'GitHub · Needs your approval', 'Not used in 90 days', ''],
      ['acme/docs', 'GitHub · read and write', 'Never pushed to', 'Reads are not recorded'],
      ['acme/shop', 'GitHub · read-only', 'Usage not recorded', 'Reads are not recorded'],
      [
        'registry.npmjs.org',
        'Network host',
        'Usage not recorded',
        'Tinfirm does not see a sandbox’s traffic',
      ],
      ['GitHub', 'Whole system · 2 tools, 2 repositories', '42 calls of its tools', ''],
      ['Read a file', 'GitHub · Allowed', '42 calls', ''],
    ]);
    expect(rows.find((r) => r.name === 'Jira')?.removal).toEqual({
      kind: 'SYSTEM',
      systemId: IDS.jira,
    });
    expect(rows[0].removal).toEqual({ kind: 'TOOL', systemId: IDS.jira, tool: 'add_comment' });
    expect(rows[4].removal).toEqual({ kind: 'REPOSITORY', repositoryId: IDS.shopRepo });
    expect(rows[5].removal).toEqual({ kind: 'HOST', host: 'registry.npmjs.org' });
  });

  it('counts only tools as unused: a repository without a push may be read every night', () => {
    const rows = accessReviewRows(anAgent(), anAccessReview());
    expect(rows.filter((r) => r.flagged).map((r) => r.name)).toEqual([
      'Comment on an issue',
      'Open a pull request',
    ]);
    const docs = rows.find((r) => r.name === 'acme/docs')!;
    expect([docs.flagged, docs.warns]).toEqual([false, false]);
    const pushedLongAgo = accessReviewRows(
      anAgent(),
      anAccessReview({
        items: [
          {
            kind: 'REPOSITORY',
            systemId: IDS.github,
            repositoryId: IDS.docsRepo,
            access: 'WRITE',
            usage: 'NOT_RECORDED',
            recentUses: 0,
            lastUsedAt: '2025-12-01T08:00:00Z',
          },
        ],
      }),
    )[0];
    expect([pushedLongAgo.headline, pushedLongAgo.lastLabel, pushedLongAgo.flagged]).toEqual([
      'No push in 90 days',
      'Last push',
      false,
    ]);
  });

  it('says which tools need two approvers (ADR-0124)', () => {
    const agent = anAgent();
    const rows = accessReviewRows(
      {
        ...agent,
        systems: agent.systems.map((s) => ({
          ...s,
          tools: s.tools.map((t) => ({ ...t, twoApprovers: t.name === 'create_pull_request' })),
        })),
      },
      anAccessReview(),
    );
    expect(rows.find((r) => r.name === 'Open a pull request')?.detail).toBe(
      'GitHub · Needs two approvers',
    );
    expect(rows.find((r) => r.name === 'Read a file')?.detail).toBe('GitHub · Allowed');
  });

  it('says of a system without tools what it still gives the agent', () => {
    const agent = anAgent();
    const empty = { kind: 'SYSTEM' as const, usage: 'NOT_RECORDED' as const };
    const rows = accessReviewRows(
      { ...agent, systems: agent.systems.map((s) => ({ ...s, tools: [] })) },
      anAccessReview({
        items: [
          { ...empty, systemId: IDS.github },
          { ...empty, systemId: IDS.jira },
        ],
      }),
    );
    expect(rows.map((r) => [r.name, r.detail, r.note])).toEqual([
      ['GitHub', 'Whole system · 2 repositories', 'No tools: it serves its repositories only'],
      ['Jira', 'Whole system · no tools or repositories', 'It gives the agent nothing'],
    ]);
  });
});

describe('AccessReviewPanel (ADR-0128)', () => {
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
      '2 of 3 tools unused in the last 90 days, or ever. Every tool call is recorded. A repository’s reads and a sandbox’s traffic are not, so those rows say what is known.',
    );
    const usages = Array.from(el.querySelectorAll('[data-item]')).map((li) =>
      li.getAttribute('data-usage'),
    );
    expect(usages).toEqual([
      'NEVER_USED',
      'NEVER_USED',
      'NOT_IN_90_DAYS',
      'NOT_RECORDED',
      'NOT_RECORDED',
      'NOT_RECORDED',
      'USED',
      'USED',
    ]);
    expect(words(row(`TOOL:${IDS.jira}:add_comment`))).toContain('Never used');
    expect(words(row(`TOOL:${IDS.github}:create_pull_request`))).toContain('Not used in 90 days');
    expect(words(row(`TOOL:${IDS.github}:create_pull_request`))).toContain('Last used');
    expect(words(row(`TOOL:${IDS.github}:get_file_contents`))).toContain('42 calls');
    expect(words(row(`REPOSITORY:${IDS.shopRepo}`))).toContain('Reads are not recorded');
    expect(words(row(`REPOSITORY:${IDS.docsRepo}`))).toContain('Never pushed to');
    expect(words(row(`SYSTEM:${IDS.github}`))).toContain('42 calls of its tools');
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
    expect(el.querySelectorAll('[data-item]')).toHaveLength(7);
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
    const mark = http.expectOne({ method: 'POST', url: REVIEW });
    // The version the rows show.
    expect(mark.request.body).toEqual({ version: 4 });
    mark.flush(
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

  it('removes a system whole', async () => {
    await open();
    row(`SYSTEM:${IDS.jira}`).querySelector('button')!.click();
    await stable();
    expect(words(overlay())).toContain('Remove Jira from Business analyst?');
    overlay().querySelector<HTMLButtonElement>('[data-testid=confirm-removal]')!.click();
    await settle();
    const req = http.expectOne({ method: 'POST', url: `${REVIEW}/removals` });
    expect(req.request.body).toEqual({ kind: 'SYSTEM', systemId: IDS.jira });
    req.flush(anAccessReview({ version: 5, items: [] }));
    await stable();
    expect(changed).toBe(1);
  });

  it('reads the review again when the agent changed since it was opened, and records nothing', async () => {
    await open(anAccessReview({ due: true, dueAt: '2026-10-01T08:00:00Z' }));
    el.querySelector<HTMLButtonElement>('[data-testid=mark-reviewed]')!.click();
    await settle();
    http
      .expectOne({ method: 'POST', url: REVIEW })
      .flush(problem(409, 'AGENT_VERSION_CHANGED'), { status: 409, statusText: 'Conflict' });
    await settle();
    // The rows as they are now, with what was added meanwhile; the page reads the agent too.
    http.expectOne({ method: 'GET', url: REVIEW }).flush(
      anAccessReview({
        version: 5,
        due: true,
        dueAt: '2026-10-01T08:00:00Z',
        items: [{ kind: 'HOST', host: 'added-meanwhile.example.com', usage: 'NOT_RECORDED' }],
      }),
    );
    await stable();
    expect(changed).toBe(1);
    expect(words(row('HOST:added-meanwhile.example.com'))).toContain('Usage not recorded');
    expect(state()).toContain('A review is due since');
    expect(notify.error).toHaveBeenCalled();
    expect(notify.success).not.toHaveBeenCalled();
  });
});
