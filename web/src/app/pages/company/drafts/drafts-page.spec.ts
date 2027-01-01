import type { TestRequest } from '@angular/common/http/testing';
import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { Draft, Role } from '../../../api/generated/models';
import {
  aChangeDraft,
  aDraft,
  aGroupSummary,
  aJiraSystem,
  aModelAccess,
  anAccountDraft,
  anAgent,
  anAgentSettings,
  anOpenToAnyone,
  aSystem,
  aSystemRepository,
  aSystemTool,
  aTrigger,
  aTriggerDraft,
  aTriggerPreview,
  IDS,
  someTriggerChoices,
} from '../../../testing/fixtures';
import { type Answer, Refuse, serve } from '../../../testing/serve';
import {
  fakeCurrentCompany,
  fakeNotify,
  fakeScreen,
  provideTestHttp,
  settle,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { madeObjects } from './drafts';
import { DraftsPage } from './drafts-page';

const API = '/api/companies/c1';
const EDITABLE = anAgent({ editableByMe: true });
const APPLIED: Partial<Draft> = { state: 'APPLIED', decidedAt: '2026-12-17T10:00:00Z' };

/** The two drafts of an AI client that only the person applies (ADR-0132). */
const byClient = (draft: Draft): Draft => ({
  ...draft,
  source: 'CLIENT',
  clientName: 'Claude Code',
  conversationId: null,
  conversationTitle: null,
});

describe('DraftsPage', () => {
  let fixture: ComponentFixture<DraftsPage>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let notify: ReturnType<typeof fakeNotify>['notify'];
  let navigate: ReturnType<typeof vi.spyOn>;
  /** The server's drafts: an answer that decides one changes it here. */
  let drafts: Draft[];
  let given: Record<string, Answer>;

  /** What the page reads, answered from {@link drafts}, and the writes on a draft. */
  function routes(): Record<string, Answer> {
    const decided = (id: string, change: Partial<Draft>) => () => {
      drafts = drafts.map((d) => (d.id === id ? { ...d, ...change } : d));
      return drafts.find((d) => d.id === id);
    };
    const all: Record<string, Answer> = {
      [`GET ${API}/drafts`]: () => ({ items: drafts }),
      [`GET ${API}/inbox`]: { items: [], counts: {} },
      [`GET ${API}/me/model-access`]: aModelAccess({ principalId: IDS.alice }),
      [`GET ${API}/systems`]: { items: [aSystem(), aJiraSystem()] },
      [`GET ${API}/systems/${IDS.github}/tools`]: {
        items: [
          aSystemTool({ name: 'get_file_contents', title: 'Read a file', effect: 'READ' }),
          aSystemTool({
            name: 'create_pull_request',
            title: 'Open a pull request',
            effect: 'WRITE',
          }),
        ],
      },
      [`GET ${API}/systems/${IDS.github}/repositories`]: { items: [aSystemRepository()] },
      [`GET ${API}/groups`]: { items: [aGroupSummary()] },
      [`GET ${API}/triggers/choices`]: someTriggerChoices(),
      [`POST ${API}/triggers/preview`]: aTriggerPreview(),
      [`GET ${API}/agents/${IDS.agent}`]: EDITABLE,
      [`GET ${API}/agents/a9`]: anAgent({ id: 'a9', name: 'Notes' }),
      [`POST ${API}/agents`]: { id: 'a9' },
      [`POST ${API}/triggers`]: { id: 't9' },
    };
    for (const { id } of drafts) {
      all[`POST ${API}/drafts/${id}/applied`] = (req: TestRequest) =>
        decided(id, { ...APPLIED, objectId: req.request.body.objectId })();
      all[`POST ${API}/drafts/${id}/discard`] = decided(id, {
        state: 'DISCARDED',
        decidedAt: '2026-12-17T10:00:00Z',
      });
      all[`POST ${API}/drafts/${id}/restore`] = decided(id, { state: 'PROPOSED', decidedAt: null });
    }
    return { ...all, ...given };
  }

  async function open(
    items: Draft[],
    options: { draftId?: string; routes?: Record<string, Answer>; role?: Role } = {},
  ): Promise<TestRequest[]> {
    drafts = items;
    given = options.routes ?? {};
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      imports: [DraftsPage],
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany(options.role ?? 'MEMBER').provider,
        notifier.provider,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    return mount(options.draftId);
  }

  async function mount(draftId?: string): Promise<TestRequest[]> {
    fixture = TestBed.createComponent(DraftsPage);
    if (draftId) fixture.componentRef.setInput('draftId', draftId);
    el = fixture.nativeElement;
    document.body.append(el);
    return serve(http, routes());
  }

  /** Opens another draft, as its link in the list does. */
  async function show(draftId: string): Promise<TestRequest[]> {
    fixture.componentRef.setInput('draftId', draftId);
    return serve(http, routes());
  }

  const $ = <T extends Element = HTMLElement>(selector: string) => el.querySelector<T>(selector);
  const say = (testid: string) => words($(`[data-testid=${testid}]`));
  const button = (testid: string) => $<HTMLButtonElement>(`[data-testid=${testid}]`)!;
  const click = async (testid: string): Promise<TestRequest[]> => {
    button(testid).click();
    return serve(http, routes());
  };
  /** "Apply 2" in the question of Apply all, which stands over the page. */
  const confirm = (): Promise<TestRequest[]> => {
    document.querySelector<HTMLElement>('[data-testid=apply-drafts-apply]')!.click();
    return serve(http, routes());
  };
  const sent = (served: TestRequest[], method = 'POST') =>
    served
      .filter((r) => r.request.method === method && !r.request.url.endsWith('/preview'))
      .map((r) => r.request.url.replace(`${API}/`, ''));
  const body = (served: TestRequest[], path: string) =>
    served.find((r) => r.request.url === `${API}/${path}` && r.request.method !== 'GET')?.request
      .body;

  beforeEach(() => {
    localStorage.clear();
    for (const id of ['d1', 'd2', 'd3', 'd4', 'd6', 'd7']) madeObjects().delete(id);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    el.remove();
    http.verify();
  });

  it('says what a draft is when there is none, and where one comes from', async () => {
    await open([]);
    expect(say('drafts-empty')).toContain('No drafts');
    expect(say('drafts-empty')).toContain('Ask the Setup assistant');
  });

  it('lists them by who drafted them and opens the first beside the list', async () => {
    await open([
      byClient(aDraft()),
      byClient(aTriggerDraft()),
      { ...aDraft({ id: 'd7', title: 'An old one' }), ...APPLIED, objectId: 'a7' },
    ]);
    const groups = [...el.querySelectorAll<HTMLElement>('[data-group]')];
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual(['From Claude Code']);
    expect(words(groups[0]!.querySelector('[data-draft=d2]'))).toBe(
      'A monthly report New trigger, after “A release notes writer”',
    );
    expect(say('drafts-done')).toContain('Decided 1');
    expect($<HTMLDetailsElement>('[data-testid=drafts-done] details')?.open).toBe(false);
    expect($('[data-testid=draft-review]')?.getAttribute('data-draft')).toBe('d1');
    expect($('[data-draft=d1]')?.getAttribute('aria-current')).toBe('page');
    expect(say('draft-note')).toBe(
      'Why, in Claude Code’s words Writes the notes from the merged pull requests.',
    );
  });

  it('shows what an agent could do, a write that would not ask first of all', async () => {
    await open([
      aDraft({
        body: {
          ...aDraft().body,
          systems: [
            {
              systemId: IDS.github,
              tools: [
                { name: 'get_file_contents', mode: 'ALLOW' },
                { name: 'create_pull_request', mode: 'ALLOW' },
              ],
            },
          ],
          repositories: [{ repositoryId: IDS.shopRepo, access: 'WRITE' }],
          shareGroupIds: [IDS.analysts, 'g-hidden'],
        },
      }),
    ]);
    expect(say('draft-reach')).toContain('Reads freely: Read a file');
    expect(words($('[data-tone=warn]'))).toBe('Writes without asking: Open a pull request');
    expect(words($('[data-field=runtimes]'))).toBe('Claude Code');
    expect(words($('[data-field=shares]'))).toContain('Analysts');
    expect(say('draft-instructions')).toBe('Write the release notes.');
    expect(button('draft-edit').getAttribute('href')).toBe('/c/c1/agents/new?draftId=d1');
  });

  it('applies a draft as the person, records it, and goes on with the next', async () => {
    await open([byClient(aDraft()), byClient(aTriggerDraft())]);
    button('draft-apply').focus();
    const served = await click('draft-apply');
    expect(sent(served)).toEqual(['agents', 'drafts/d1/applied']);
    expect(body(served, 'agents')).toEqual(aDraft().body);
    expect(body(served, 'drafts/d1/applied')).toEqual({ objectId: 'a9' });
    // The review stays on it and says what came of it, where the reader is now.
    expect(say('draft-outcome')).toBe('The agent is ready Only you see it until you share it.');
    expect(document.activeElement).toBe($('[data-testid=draft-outcome]'));
    expect($('[data-testid=draft-open]')?.getAttribute('href')).toBe('/c/c1/agents/a9');
    expect($('[data-testid=draft-apply]')).toBeNull();

    expect(say('draft-next')).toBe('Next draft');
    button('draft-next').click();
    expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'drafts', 'd2']);
  });

  it('holds a trigger until its agent is applied, then fills its accounts from the payer', async () => {
    const trigger = aTriggerDraft();
    await open([aDraft(), trigger], { draftId: 'd2' });
    expect(say('draft-waits')).toBe('It needs “A release notes writer” first. Review it');
    expect(button('draft-apply').disabled).toBe(true);
    expect($('[data-testid=draft-edit]')).toBeNull();
    button('draft-first').click();
    expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'drafts', 'd1']);

    await show('d1');
    await click('draft-apply');
    const previewed = await show('d2');
    const preview = previewed.find((r) => r.request.url.endsWith('/triggers/preview'))!;
    // Alice pays, so its runs act with her accounts.
    expect(preview.request.body.draft).toMatchObject({
      agentId: 'a9',
      agentVersion: 1,
      payerPrincipalId: IDS.alice,
      accounts: [
        { systemId: IDS.jira, holderPrincipalId: IDS.alice },
        { systemId: IDS.github, holderPrincipalId: IDS.alice },
      ],
    });
    expect(words($('[data-field=agentId]'))).toBe('A release notes writer');
    const served = await click('draft-apply');
    expect(sent(served)).toEqual(['triggers', 'drafts/d2/applied']);
    expect(body(served, 'triggers')).toEqual(preview.request.body.draft);
  });

  it('asks before a trigger that anyone can drive, and sends the consent', async () => {
    await open([{ ...aDraft(), ...APPLIED, objectId: 'a9' }, aTriggerDraft()], {
      draftId: 'd2',
      routes: {
        [`POST ${API}/triggers/preview`]: aTriggerPreview({ openToAnyone: anOpenToAnyone() }),
      },
    });
    expect(button('draft-apply').disabled).toBe(true);
    expect(say('draft-open-events')).toBe(
      'Anyone can drive it: tick “I understand” above, or have every write ask first.',
    );
    const tick = $<HTMLElement>(
      'app-trigger-open-events [type=checkbox], app-trigger-open-events [role=checkbox]',
    )!;
    tick.click();
    await settle();
    expect(button('draft-apply').disabled).toBe(false);
    const served = await click('draft-apply');
    expect(body(served, 'triggers').acknowledgeOpenEvents).toBe(true);
  });

  it('says why Tinfirm would refuse a trigger before the person applies it', async () => {
    const refused = new Refuse(400, 'MODEL_REQUIRED');
    await open([{ ...aDraft(), ...APPLIED, objectId: 'a9' }, aTriggerDraft()], {
      draftId: 'd2',
      routes: { [`POST ${API}/triggers/preview`]: refused },
    });
    expect(say('draft-refused')).toContain('Tinfirm would refuse it as it stands');
    expect(button('draft-apply').disabled).toBe(true);
    // The editor is where to fix it.
    expect(button('draft-edit').getAttribute('href')).toBe('/c/c1/triggers/new?draftId=d2');

    // A server that could not answer refuses nothing.
    given = { [`POST ${API}/triggers/preview`]: new Refuse(503, 'UNAVAILABLE') };
    await show('d1');
    await show('d2');
    expect($('[data-testid=draft-refused]')).toBeNull();
    expect(button('draft-apply').disabled).toBe(false);
  });

  it('applies all that makes something new, in order, and says what stays', async () => {
    const server = aDraft({
      id: 'd4',
      kind: 'PERSONAL_SERVER',
      operation: 'createSystem',
      title: 'Your Jira tools',
      body: { name: 'Jira tools', baseUrl: 'https://jira.example.com/mcp' },
      dependsOn: ['d3'],
    });
    await open([aDraft(), aTriggerDraft(), anAccountDraft(), server, aChangeDraft()]);
    expect(say('apply-all')).toBe('Apply 2 new');
    // It asks first: what it applies, in which order, and what starts at once.
    expect(sent(await click('apply-all'))).toEqual([]);
    expect(words(document.querySelector('[data-testid=apply-drafts] ol'))).toBe(
      'A release notes writer New agent A monthly report New trigger, starts at once',
    );
    const served = await confirm();
    expect(sent(served)).toEqual(['agents', 'drafts/d1/applied', 'triggers', 'drafts/d2/applied']);
    expect(body(served, 'triggers')).toMatchObject({ agentId: 'a9', agentVersion: 1 });
    expect(notify.success).toHaveBeenCalledWith('Applied 2 drafts', undefined);
    expect(el.querySelectorAll('[data-testid=drafts-done] [data-testid=draft-link]')).toHaveLength(
      2,
    );
  });

  it('stops Apply all at the first refusal, and opens it with why', async () => {
    await open([aDraft(), aTriggerDraft()], {
      routes: { [`POST ${API}/agents`]: new Refuse(409, 'DUPLICATE_AGENT_NAME') },
    });
    await click('apply-all');
    expect(sent(await confirm())).toEqual(['agents']);
    expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'drafts', 'd1']);
    expect(say('draft-error')).toBe('An agent with this name already exists.');
    expect(words($('[data-draft=d1]'))).toContain('Refused');
    expect(notify.success).not.toHaveBeenCalled();
  });

  it('discards with Undo, and restores what was discarded', async () => {
    await open([aDraft()]);
    expect(sent(await click('draft-discard'))).toEqual(['drafts/d1/discard']);
    expect(say('draft-outcome')).toBe('Discarded Nothing changed.');
    const [title, detail, action] = notify.success.mock.calls[0]!;
    expect([title, detail, action.label]).toEqual(['Discarded', 'A release notes writer', 'Undo']);
    action.run();
    expect(sent(await serve(http, routes()))).toEqual(['drafts/d1/restore']);
    expect(button('draft-apply')).not.toBeNull();

    await click('draft-discard');
    given = { [`POST ${API}/drafts/d1/restore`]: new Refuse(409, 'DRAFT_NOT_OPEN') };
    await click('draft-restore');
    expect(say('draft-error')).toBe(
      'Setup assistant withdrew it, so only a new draft brings it back.',
    );
  });

  it('holds a draft whose prerequisite was discarded', async () => {
    await open([aDraft({ state: 'DISCARDED' }), aTriggerDraft()], { draftId: 'd2' });
    expect(say('draft-lost')).toBe(
      'It needs “A release notes writer”, which was discarded, so it cannot be applied. Restore that one, or ask the assistant for a new draft.',
    );
    expect(button('draft-apply').disabled).toBe(true);
    expect($('[data-testid=apply-all]')).toBeNull();
  });

  it('sends the person to Accounts for an account, and records it once connected', async () => {
    const mine = (account: object | null) => ({
      items: [
        {
          system: { id: IDS.jira, name: 'Jira' },
          binding: account ? 'OWN' : 'CONNECT',
          grants: [],
          oauthAvailable: true,
          account,
        },
      ],
    });
    await open([anAccountDraft()], { routes: { [`GET ${API}/me/accounts`]: mine(null) } });
    expect(button('draft-connect').getAttribute('href')).toBe(`/c/c1/accounts#system-${IDS.jira}`);
    expect(sent(await click('draft-connected'))).toEqual([]);
    expect(say('draft-error')).toContain('Your account on Jira is not connected yet.');

    given = { [`GET ${API}/me/accounts`]: mine({ id: 'acc1', status: 'OK' }) };
    const served = await click('draft-connected');
    expect(body(served, 'drafts/d3/applied')).toEqual({ objectId: 'acc1' });
    expect(say('draft-outcome')).toBe('Your account is connected');
  });

  it('records an account only once every draft it needs is applied', async () => {
    await open([aDraft(), anAccountDraft({ dependsOn: ['d1'] })], { draftId: 'd3' });
    expect(button('draft-connected').disabled).toBe(true);
    // Even pressed, it asks for nothing: the agent it needs comes first.
    button('draft-connected').disabled = false;
    expect(sent(await click('draft-connected'))).toEqual([]);
    expect(say('draft-error')).toBe('Apply “A release notes writer” first.');
  });

  it('records what it made without making it twice when the record failed', async () => {
    await open([aDraft()], {
      routes: { [`POST ${API}/drafts/d1/applied`]: new Refuse(503, 'UNAVAILABLE') },
    });
    await click('draft-apply');
    expect(say('draft-error')).toContain('It was made, but the draft could not be marked applied');
    // Kept beyond this page: a reload or another tab only records it too.
    expect(madeObjects().get('d1')).toBe('a9');
    fixture.destroy();
    given = {};
    await mount();
    expect(button('draft-apply').textContent?.trim()).toBe('Mark as applied');
    expect($('[data-testid=draft-edit]')).toBeNull();
    const served = await click('draft-apply');
    expect(sent(served)).toEqual(['drafts/d1/applied']);
    expect(body(served, 'drafts/d1/applied')).toEqual({ objectId: 'a9' });
    expect(madeObjects().get('d1')).toBeUndefined();
  });

  it('records a change that was saved without sending it again when the record failed', async () => {
    // Once it is saved the agent is this way already: that must not hold what is left to do.
    let agent = EDITABLE;
    await open([aChangeDraft()], {
      routes: {
        [`GET ${API}/agents/${IDS.agent}`]: () => agent,
        [`PATCH ${API}/agents/${IDS.agent}`]: () =>
          (agent = { ...EDITABLE, ...aChangeDraft().body, version: 5 }),
        [`POST ${API}/drafts/d6/applied`]: new Refuse(503, 'UNAVAILABLE'),
      },
    });
    await click('draft-apply');
    expect(say('draft-error')).toContain(
      'It was changed, but the draft could not be marked applied',
    );
    expect($('[data-testid=change-blocked]')).toBeNull();
    expect(button('draft-apply').textContent?.trim()).toBe('Mark as applied');
    fixture.destroy();
    given = { [`GET ${API}/agents/${IDS.agent}`]: () => agent };
    await mount();
    expect(say('draft-applies')).toBe(
      'The change was saved already. Only its draft is not marked as applied yet.',
    );
    const served = await click('draft-apply');
    expect(sent(served)).toEqual(['drafts/d6/applied']);
    expect(sent(served, 'PATCH')).toEqual([]);
    expect(body(served, 'drafts/d6/applied')).toEqual({ objectId: IDS.agent });
    expect(say('draft-outcome')).toContain('The agent is changed');
  });

  it('shows a change against the agent as it is now, and applies it while it is so', async () => {
    await open([aChangeDraft()], {
      routes: { [`PATCH ${API}/agents/${IDS.agent}`]: { ...EDITABLE, version: 5 } },
    });
    expect(say('change-target')).toBe('What changes on Business analyst');
    const added = el.querySelectorAll('[data-testid=instructions-diff] [data-type=add]');
    expect([...added].map((row) => words(row))).toEqual(['+ added: Run the tests first.']);
    // It can act (a network host, a write allowed): new instructions widen it, and the review says so.
    expect(say('change-widens')).toContain('Its instructions, changed');
    expect(button('draft-edit').getAttribute('href')).toBe(
      `/c/c1/agents/${IDS.agent}/edit?draftId=d6`,
    );
    const served = await click('draft-apply');
    expect(sent(served, 'PATCH')).toEqual([`agents/${IDS.agent}`]);
    expect(body(served, `agents/${IDS.agent}`)).toEqual(aChangeDraft().body);
    expect(body(served, 'drafts/d6/applied')).toEqual({ objectId: IDS.agent });
    expect(say('draft-outcome')).toContain('The agent is changed');
  });

  it('refuses a change whose agent changed while the review showed it, and shows it anew', async () => {
    let version = 4;
    await open([aChangeDraft()], {
      routes: { [`GET ${API}/agents/${IDS.agent}`]: () => ({ ...EDITABLE, version }) },
    });
    version = 5;
    expect(sent(await click('draft-apply'), 'PATCH')).toEqual([]);
    expect(say('draft-error')).toBe(
      'It changed while you read this, which now shows it as it is. Read the change again, then apply it.',
    );
    expect(say('change-moved')).toBe(
      'Business analyst changed after this was drafted (version 4, now 5). This compares the change with it as it is now.',
    );
  });

  it('holds a change the person may not make, or of what is gone', async () => {
    await open([aChangeDraft()], {
      routes: { [`GET ${API}/agents/${IDS.agent}`]: anAgent() },
    });
    expect(say('change-blocked')).toBe(
      'You may not edit Business analyst. Ask its owner, Bob Svoboda, to make this change.',
    );
    expect(button('draft-apply').disabled).toBe(true);
    expect($('[data-testid=draft-edit]')).toBeNull();
    fixture.destroy();
    given = { [`GET ${API}/agents/${IDS.agent}`]: new Refuse(404, 'NOT_FOUND') };
    await mount();
    expect(say('change-blocked')).toBe(
      'The agent it changes is gone, or you may no longer see it.',
    );
  });

  it('changes a trigger once the person consents to open events', async () => {
    const trigger = aTrigger();
    const change = aChangeDraft({
      id: 'd7',
      kind: 'TRIGGER_CHANGE',
      operation: 'updateTrigger',
      title: 'Narrow it to SHOP-2',
      body: { scope: 'SHOP-2', maxFiringsPerHour: 10 },
      targetId: trigger.id,
      targetVersion: null,
    });
    const path = `${API}/triggers/${trigger.id}`;
    await open([change], {
      routes: {
        [`GET ${path}`]: trigger,
        [`GET ${path}/settings`]: anAgentSettings(),
        [`PATCH ${path}`]: trigger,
        [`POST ${API}/triggers/preview`]: aTriggerPreview({ openToAnyone: anOpenToAnyone() }),
      },
    });
    expect(words($('[data-change=scope]'))).toContain('SHOP-2');
    expect(button('draft-apply').disabled).toBe(true);
    $<HTMLElement>(
      'app-trigger-open-events [type=checkbox], app-trigger-open-events [role=checkbox]',
    )!.click();
    await settle();
    const served = await click('draft-apply');
    expect(body(served, `triggers/${trigger.id}`)).toEqual({
      ...change.body,
      acknowledgeOpenEvents: true,
    });
    expect($('[data-testid=draft-open]')?.getAttribute('href')).toBe(
      `/c/c1/triggers/${trigger.id}`,
    );
  });

  it('says so when the draft in the address is gone', async () => {
    await open([aDraft()], { draftId: 'nope' });
    expect(say('draft-gone')).toContain('Drafts are kept for 30 days');
  });

  it('gives the list and a review a screen each on a phone', async () => {
    fakeScreen(24);
    await open([aDraft(), aTriggerDraft()]);
    expect($('[data-testid=drafts-list]')).not.toBeNull();
    expect($('[data-testid=draft-review]')).toBeNull();
    expect(say('drafts-wait')).toBe('2 wait for you');
    await show('d1');
    expect($('[data-testid=drafts-list]')).toBeNull();
    expect($('[data-testid=draft-review]')).not.toBeNull();
    expect(say('draft-what')).toBe('New agent, drafted by Setup assistant');
  });

  it('leads from an applied agent to the accounts it still needs, then to a conversation', async () => {
    const applied: Draft = { ...aDraft(), ...APPLIED, objectId: 'a9' };
    const row = (id: string, name: string, binding: string) => ({
      system: { id, name },
      binding,
      grants: [],
      oauthAvailable: true,
      account: null,
    });
    await open(
      [
        {
          ...applied,
          body: {
            ...applied.body,
            systems: [{ systemId: IDS.jira }, { systemId: IDS.github }],
          },
        },
      ],
      {
        draftId: 'd1',
        routes: {
          [`GET ${API}/me/accounts`]: {
            items: [
              row(IDS.jira, 'Jira', 'CONNECT'),
              row(IDS.github, 'GitHub', 'OWN'),
              // Not one the agent uses.
              row(IDS.slack, 'Slack', 'CONNECT'),
            ],
          },
        },
      },
    );
    const steps = [...el.querySelectorAll('[data-testid=draft-next-connect]')];
    expect(steps.map((step) => words(step))).toEqual([
      'Connect your Jira account It cannot use Jira for you without it',
    ]);
    expect(steps[0]?.getAttribute('href')).toBe(`/c/c1/accounts#system-${IDS.jira}`);
    expect($('[data-testid=draft-try]')?.getAttribute('href')).toBe(
      '/c/c1/conversations/new?agentId=a9',
    );
  });

  it('folds long instructions until the person asks for all of them', async () => {
    const lines = Array.from({ length: 20 }, (_, i) => `Line ${i + 1}.`);
    await open([aDraft({ body: { ...aDraft().body, instructions: lines.join('\n') } })]);
    const more = button('long-text-more');
    expect(words(more)).toBe('All 20 lines');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    more.click();
    await settle();
    expect(words(button('long-text-more'))).toBe('Show less');
  });

  describe('an agent’s file the person imported (ADR-0139)', () => {
    const anImport = (overrides: Partial<Draft> = {}): Draft =>
      aDraft({
        id: 'i1',
        source: 'IMPORT',
        conversationId: null,
        conversationTitle: null,
        fileName: 'analyst.agent.md',
        kind: 'AGENT_DEFINITION',
        operation: 'replaceAgentDefinition',
        targetId: IDS.agent,
        targetVersion: 4,
        note: 'GitHub does not serve fly: it is left out.\nThe file says: Tell the team.',
        body: { description: 'Prepares tickets.' },
        ...overrides,
      });

    it('says which file it is and what of it was left out, then changes the agent as one', async () => {
      await open([anImport()], {
        draftId: 'i1',
        routes: { [`PUT ${API}/agents/${IDS.agent}/definition`]: EDITABLE },
      });
      expect(say('draft-from')).toContain('Your import · analyst.agent.md');
      expect(say('draft-note')).toBe(
        'What to know first GitHub does not serve fly: it is left out. The file says: Tell the team.',
      );
      expect(el.querySelectorAll('[data-testid=draft-note] li')).toHaveLength(2);
      const served = await click('draft-apply');
      expect(sent(served, 'PUT')).toEqual([`agents/${IDS.agent}/definition`]);
      expect(body(served, `agents/${IDS.agent}/definition`)).toEqual({
        description: 'Prepares tickets.',
      });
      expect(say('draft-outcome')).toContain('The agent is changed');
    });
  });
});
