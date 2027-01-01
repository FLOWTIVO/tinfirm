import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { AccessReview } from '../../../api/generated/models';
import { anAccessReview, anAgent, IDS } from '../../../testing/fixtures';
import { type Answer, Refuse, serve } from '../../../testing/serve';
import { fakeNotify, fakeScreen, provideTestHttp, settle } from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { AgentAccess } from './agent-access';
import { accessGroups, reviewHeadline } from './agent-access-view';

const REVIEW = `/api/companies/c1/agents/${IDS.agent}/access-review`;

describe('accessGroups', () => {
  const rowsOf = (groups: ReturnType<typeof accessGroups>) =>
    groups.flatMap((g) => g.rows).map((r) => [r.name, r.kind, r.mode, r.usage?.text ?? null]);

  it('groups what the agent may use by system, with what is known of its use, the unused first', () => {
    const groups = accessGroups(anAgent(), anAccessReview());
    expect(groups.map((g) => [g.name, g.value, g.warning])).toEqual([
      ['GitHub', '2 tools, 1 asks first, 2 repositories', 'one unused'],
      ['Jira', 'Jira Cloud · 1 tool', 'one never used'],
      ['Network hosts', 'registry.npmjs.org', ''],
    ]);
    expect(rowsOf(groups)).toEqual([
      ['Open a pull request', 'Writes', 'Asks you', 'not used in 90 days'],
      ['Read a file', 'Reads', 'Allowed', '42 times'],
      ['acme/shop', 'Repository, read-only', null, 'its reads are not recorded'],
      [
        'acme/docs',
        'Repository, read and write',
        null,
        'never pushed to, its reads are not recorded',
      ],
      ['Comment on an issue', 'Writes', 'Allowed', 'never used'],
      ['registry.npmjs.org', 'Network host', null, 'its use is not recorded'],
    ]);
    expect(groups.map((g) => g.removal)).toEqual([
      { kind: 'SYSTEM', systemId: IDS.github },
      { kind: 'SYSTEM', systemId: IDS.jira },
      null,
    ]);
    expect(groups[1].rows[0].removal).toEqual({
      kind: 'TOOL',
      systemId: IDS.jira,
      tool: 'add_comment',
    });
    expect(groups[0].rows[2].removal).toEqual({
      kind: 'REPOSITORY',
      repositoryId: IDS.shopRepo,
    });
    expect(groups[2].rows[0].removal).toEqual({ kind: 'HOST', host: 'registry.npmjs.org' });
  });

  it('counts only tools as unused: a repository without a push may be read every night', () => {
    const groups = accessGroups(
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
    );
    const docs = groups[0].rows.find((r) => r.name === 'acme/docs')!;
    expect(docs.usage).toEqual({
      text: 'no push in 90 days, its reads are not recorded',
      unused: false,
      lastUsedAt: null,
    });
    expect(groups[0].warning).toBe('');
  });

  it('says nothing of the use, and removes nothing, without a review', () => {
    const groups = accessGroups(anAgent(), null);
    expect(groups.flatMap((g) => g.rows).every((r) => !r.usage && !r.removal)).toBe(true);
    expect(groups.every((g) => !g.removal && !g.warning)).toBe(true);
  });

  it('says which tools need two approvers (ADR-0124), and what a system without tools gives', () => {
    const agent = anAgent();
    const two = accessGroups(
      {
        ...agent,
        systems: agent.systems.map((s) => ({
          ...s,
          tools: s.tools.map((t) => ({ ...t, twoApprovers: t.name === 'create_pull_request' })),
        })),
      },
      null,
    );
    expect(two[0].rows.map((r) => r.mode)).toEqual(['Allowed', 'Two approvers', null, null]);
    const empty = accessGroups(
      { ...agent, systems: agent.systems.map((s) => ({ ...s, tools: [] })) },
      null,
    );
    expect(empty.map((g) => g.value)).toEqual([
      '2 repositories',
      'Jira Cloud · Nothing the agent may use',
      'registry.npmjs.org',
    ]);
  });

  it('sums the review up in a line', () => {
    expect(reviewHeadline(accessGroups(anAgent(), anAccessReview()))).toBe(
      '2 of 3 tools not used in 90 days',
    );
    const used = anAccessReview();
    const all = used.items.map((i) => ({ ...i, usage: 'USED' as const, recentUses: 3 }));
    expect(reviewHeadline(accessGroups(anAgent(), { ...used, items: all }))).toBe(
      'Every tool was used in the last 90 days',
    );
    expect(reviewHeadline([])).toBe('It reaches nothing');
  });
});

describe('AgentAccess (ADR-0128)', () => {
  let fixture: ComponentFixture<AgentAccess>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let notify: ReturnType<typeof fakeNotify>['notify'];
  let changed: number;

  async function open(review: AccessReview | null = anAccessReview()) {
    fakeScreen(64);
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      imports: [AgentAccess],
      providers: [provideRouter([]), ...provideTestHttp(), notifier.provider],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AgentAccess);
    fixture.componentRef.setInput('companyId', 'c1');
    fixture.componentRef.setInput('agent', anAgent({ editableByMe: !!review }));
    changed = 0;
    fixture.componentInstance.changed.subscribe(() => changed++);
    el = fixture.nativeElement;
    await answer(review ? { [`GET ${REVIEW}`]: review } : {});
  }
  const answer = (routes: Record<string, Answer>) => serve(http, routes);

  const overlay = () => document.querySelector('.cdk-overlay-container') as HTMLElement;
  const row = (key: string) => el.querySelector<HTMLElement>(`[data-item="${key}"]`)!;
  const state = () => words(el.querySelector('[data-testid=access-review-state]'));
  async function press(button: HTMLElement | null): Promise<void> {
    button!.click();
    await settle();
  }
  const confirm = () =>
    press(overlay().querySelector<HTMLButtonElement>('[data-testid=confirm-removal]'));

  afterEach(() => {
    http.verify();
    vi.unstubAllGlobals();
    overlay()?.replaceChildren();
  });

  it('shows what the agent may use to who may not edit it, and nothing of its use', async () => {
    await open(null);
    expect(el.querySelector('[data-testid=access-review-summary]')).toBeNull();
    expect(words(row(`TOOL:${IDS.github}:create_pull_request`))).toBe(
      'Open a pull request Writes Asks you',
    );
    expect(el.querySelector('[data-remove]')).toBeNull();
    expect(row(`TOOL:${IDS.github}:create_pull_request`).querySelector('button')).toBeNull();
  });

  it('shows each item’s usage, marks the unused, and says when the review is due', async () => {
    await open();
    expect(words(el.querySelector('[data-testid=access-review-summary]'))).toBe(
      '2 of 3 tools not used in 90 days',
    );
    const pr = row(`TOOL:${IDS.github}:create_pull_request`);
    expect(words(pr)).toContain('Writes · Asks you · not used in 90 days, last used');
    expect(pr.querySelector('[data-usage]')?.classList).toContain('text-warning');
    expect(words(pr.querySelector('button'))).toBe('Remove');
    const read = row(`TOOL:${IDS.github}:get_file_contents`);
    expect(words(read)).toContain('Reads · 42 times, last used');
    expect(read.querySelector('button')?.getAttribute('aria-label')).toBe('Remove Read a file');
    expect(state()).toBe('Remove what it does not need. Review due Jan 3, 2027. Never reviewed.');
  });

  it('asks before a removal, names the triggers that use the agent, and removes', async () => {
    await open();
    await press(row(`TOOL:${IDS.jira}:add_comment`).querySelector('button'));
    const dialog = words(overlay());
    expect(dialog).toContain('Remove “Comment on an issue”?');
    expect(dialog).toContain('Everyone who uses Business analyst loses it from their next turn');
    expect(dialog).toContain('Triggers that use this agent 3');
    expect(dialog).toContain('Triage new bugs');
    expect(dialog).toContain('and 2 you don’t see');
    expect(changed).toBe(0);

    await confirm();
    const after = anAccessReview({ version: 5 });
    const [req] = await answer({
      [`POST ${REVIEW}/removals`]: {
        ...after,
        items: after.items.filter((i) => i.tool !== 'add_comment'),
      },
    });
    expect(req.request.body).toEqual({ kind: 'TOOL', systemId: IDS.jira, tool: 'add_comment' });
    expect(changed).toBe(1);
    expect(notify.success).toHaveBeenCalledWith(
      'Comment on an issue removed',
      'It is gone for everyone from their next turn.',
    );
  });

  it('keeps the question open and says why when the removal is refused', async () => {
    await open(anAccessReview({ triggers: [], hiddenTriggers: 0 }));
    await press(row('HOST:registry.npmjs.org').querySelector('button'));
    expect(words(overlay())).toContain('No trigger uses this agent.');
    await confirm();
    await answer({ [`POST ${REVIEW}/removals`]: new Refuse(403, 'AGENT_NOT_EDITABLE') });
    expect(words(overlay().querySelector('[data-testid=removal-error]'))).toBe(
      'Only the agent’s owner and the company’s admins can do this.',
    );
    expect(changed).toBe(0);
  });

  it('removes a system whole', async () => {
    await open();
    await press(el.querySelector(`[data-remove="SYSTEM:${IDS.jira}"]`));
    expect(words(overlay())).toContain('Remove “Jira”?');
    await confirm();
    const [req] = await answer({
      [`POST ${REVIEW}/removals`]: anAccessReview({ version: 5, items: [] }),
    });
    expect(req.request.body).toEqual({ kind: 'SYSTEM', systemId: IDS.jira });
    expect(changed).toBe(1);
  });

  it('says a review is due, and marks it as reviewed', async () => {
    await open(anAccessReview({ due: true, dueAt: '2026-10-01T08:00:00Z' }));
    expect(state()).toContain('Review due since Oct 1, 2026.');
    await press(el.querySelector('[data-testid=mark-reviewed]'));
    const [mark] = await answer({
      [`POST ${REVIEW}`]: anAccessReview({
        lastReviewedAt: '2026-12-08T09:00:00Z',
        lastReviewedByName: 'Bob Svoboda',
      }),
    });
    // The version the rows show.
    expect(mark.request.body).toEqual({ version: 4 });
    expect(state()).toContain('Review due Jan 3, 2027. Last reviewed Dec 8, 2026 by Bob Svoboda.');
    expect(notify.success).toHaveBeenCalledWith(
      'Marked as reviewed',
      'The next review is due in 90 days.',
    );
  });

  it('reads the review again when the agent changed since it was opened, and records nothing', async () => {
    await open(anAccessReview({ due: true, dueAt: '2026-10-01T08:00:00Z' }));
    await press(el.querySelector('[data-testid=mark-reviewed]'));
    await answer({
      [`POST ${REVIEW}`]: new Refuse(409, 'AGENT_VERSION_CHANGED'),
      // As it is now; the page reads the agent too.
      [`GET ${REVIEW}`]: anAccessReview({ version: 5, due: true, dueAt: '2026-10-02T08:00:00Z' }),
    });
    expect(changed).toBe(1);
    expect(state()).toContain('Review due since Oct 2, 2026.');
    expect(notify.error).toHaveBeenCalled();
    expect(notify.success).not.toHaveBeenCalled();
  });
});
