import type { TestRequest } from '@angular/common/http/testing';
import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { MockInstance } from 'vitest';
import type { Draft, Trigger, TriggerPreview } from '../../../api/generated/models';
import {
  aGroupSummary,
  aJiraSystem,
  anAgent,
  anAgentSettings,
  anAgentSummary,
  anOpenToAnyone,
  aModelAccess,
  aPersonalMcpServer,
  aSystem,
  aTrigger,
  aTriggerDraft,
  aTriggerPreview,
  IDS,
  someTriggerChoices,
} from '../../../testing/fixtures';
import { browserTimeZone } from '../../../shared/cron';
import { EDITOR_MODE_STORAGE_KEY } from '../../../shared/markdown-editor';
import { type Answer, Refuse, serve } from '../../../testing/serve';
import {
  fakeCurrentCompany,
  fakeNotify,
  fakeScreen,
  provideTestHttp,
  settle,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { TRIGGER_PREVIEW_DEBOUNCE, TriggerEditor } from './trigger-editor';

const API = '/api/companies/c1';
const TRIGGER = `${API}/triggers/t-prepare`;

/** What the editor reads, answered as the server would for Alice. */
function routes(overrides: Record<string, Answer> = {}): Record<string, Answer> {
  return {
    [`GET ${API}/agents`]: {
      items: [anAgentSummary(), anAgentSummary({ id: 'agent2', name: 'Support' })],
    },
    [`GET ${API}/agents/agent2`]: anAgent({ id: 'agent2', name: 'Support' }),
    [`GET ${API}/agents/${IDS.agent}`]: anAgent(),
    [`GET ${API}/systems`]: { items: [aJiraSystem(), aSystem(), aPersonalMcpServer()] },
    [`GET ${API}/systems/${IDS.crm}/tools`]: { items: [] },
    [`GET ${API}/groups`]: { items: [aGroupSummary()] },
    [`GET ${API}/settings`]: {
      triggerFiringsPerHour: { default: 30, max: 300 },
      triggerSubscriptions: true,
      version: 1,
    },
    [`GET ${API}/model-settings/models`]: {
      models: ['claude-sonnet'],
      hosting: [],
      withoutPrice: [],
      withoutPriceAllowed: [],
      decisionModels: [],
    },
    [`GET ${API}/me/model-access`]: aModelAccess(),
    [`GET ${API}/triggers`]: { items: [] },
    [`GET ${API}/triggers/choices`]: someTriggerChoices(),
    [`POST ${API}/triggers/preview`]: aTriggerPreview(),
    ...overrides,
  };
}

describe('TriggerEditor', () => {
  let fixture: ComponentFixture<TriggerEditor>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let served: TestRequest[];
  /** The routes `open` was given: later answers keep them unless they say otherwise. */
  let given: Record<string, Answer> = {};
  let navigate: MockInstance<Router['navigate']>;

  async function open(
    options: {
      triggerId?: string;
      draftId?: string;
      source?: string | null;
      routes?: Record<string, Answer>;
    } = {},
  ): Promise<void> {
    TestBed.configureTestingModule({
      imports: [TriggerEditor],
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        { provide: TRIGGER_PREVIEW_DEBOUNCE, useValue: 0 },
        fakeCurrentCompany('MEMBER').provider,
        fakeNotify().provider,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(TriggerEditor);
    if (options.triggerId) fixture.componentRef.setInput('triggerId', options.triggerId);
    else if (!options.draftId) {
      fixture.componentRef.setInput('agentId', IDS.agent);
      if (options.source !== null) {
        fixture.componentRef.setInput('source', options.source ?? 'TRACKER');
      }
    }
    // The address is the page's inputs: what it writes there comes back, as the router binds it.
    navigate = vi
      .spyOn(TestBed.inject(Router), 'navigate')
      .mockImplementation(async (commands, extras) => {
        if (commands.length === 0) {
          for (const [name, value] of Object.entries(extras?.queryParams ?? {})) {
            fixture.componentRef.setInput(name, value ?? undefined);
          }
        }
        return true;
      });
    if (options.draftId) fixture.componentRef.setInput('draftId', options.draftId);
    el = fixture.nativeElement;
    given = options.routes ?? {};
    served = await serve(http, routes(given));
  }

  async function answer(overrides: Record<string, Answer> = {}): Promise<TestRequest[]> {
    const more = await serve(http, routes({ ...given, ...overrides }));
    served.push(...more);
    return more;
  }

  // The instruction's editor shows its Markdown source, which a test can type into.
  beforeEach(() => localStorage.setItem(EDITOR_MODE_STORAGE_KEY, 'markdown'));
  afterEach(() => {
    localStorage.removeItem(EDITOR_MODE_STORAGE_KEY);
    http.verify();
  });

  const $ = <T extends Element = HTMLElement>(selector: string) => el.querySelector<T>(selector);
  const save = () => $<HTMLButtonElement>('[data-testid=save-trigger]')!;
  /** What opens over the page is not inside it. */
  const over = <T extends Element = HTMLElement>(selector: string) =>
    document.querySelector<T>(selector)!;
  const item = (id: string) => $<HTMLElement>(`[data-section=${id}]`)!;
  /** What the index says a section holds. */
  const summary = (id: string) => words(item(id).querySelector('span > span:last-child'));
  const summaries = () =>
    ['when', 'agent', 'accounts', 'results', 'settings'].map((id) => summary(id));
  /** The section the page shows. */
  const openSection = () => $('#section-pane')?.getAttribute('data-testid')?.replace('editor-', '');
  const status = () => words($('[data-testid=save-status]'));

  async function go(id: string): Promise<void> {
    item(id).click();
    await answer();
  }

  async function choose(selector: string, value: string, root: ParentNode = el): Promise<void> {
    const select = root.querySelector<HTMLSelectElement>(selector)!;
    select.value = value;
    select.dispatchEvent(new Event('change'));
    await answer();
  }

  async function fillTheRule(): Promise<void> {
    typeInto($('#trigger-name'), 'Prepare assigned issues');
    await go('when');
    await choose('#trigger-system', IDS.jira);
    await go('agent');
    typeInto($('#trigger-instruction'), 'Prepare it.');
    await answer();
    await go('accounts');
  }

  it('fills the account table from the one choice, service accounts first', async () => {
    await open();
    await fillTheRule();
    const choices = served.filter((r) => r.request.url.endsWith('/triggers/choices'));
    expect(choices.at(-1)?.request.params.get('systemId')).toBe(IDS.jira);
    expect(choices.at(-1)?.request.params.get('agentId')).toBe(IDS.agent);

    // The first choice fills the table: svc-reader's Jira and GitHub accounts, its budget.
    expect($<HTMLInputElement>(`#trigger-choice-${IDS.svcReader}`)!.checked).toBe(true);
    expect($<HTMLSelectElement>(`#trigger-row-${IDS.jira}`)!.value).toBe(
      `${IDS.svcReader}:acc-svc-reader-jira`,
    );
    expect($<HTMLSelectElement>(`#trigger-row-${IDS.github}`)!.value).toBe(
      `${IDS.svcReader}:${IDS.readerGithubAccount}`,
    );
    expect($<HTMLSelectElement>('#trigger-payer')!.value).toBe(IDS.svcReader);
    // The source's row is required: it offers no "not available".
    const jiraOptions = [...$<HTMLSelectElement>(`#trigger-row-${IDS.jira}`)!.options].map(
      (o) => o.value,
    );
    expect(jiraOptions).not.toContain('');

    // Picking "You" fills it again with Alice's own accounts and budget.
    $<HTMLInputElement>(`#trigger-choice-${IDS.alice}`)!.click();
    await answer();
    expect($<HTMLSelectElement>(`#trigger-row-${IDS.jira}`)!.value).toBe(
      `${IDS.alice}:acc-alice-jira`,
    );
    expect($<HTMLSelectElement>('#trigger-payer')!.value).toBe(IDS.alice);
    const preview = served.filter((r) => r.request.url.endsWith('/triggers/preview')).at(-1)!;
    expect(preview.request.body.draft).toMatchObject({
      accounts: [
        { systemId: IDS.jira, accountId: 'acc-alice-jira' },
        { systemId: IDS.github, accountId: 'acc-alice-github' },
      ],
      payerPrincipalId: IDS.alice,
    });

    // "Before you save": the sentence, and who acts and pays.
    expect(words($('[data-testid=preview-sentence]'))).toContain(
      'When an issue in SHOP is assigned to svc-reader',
    );
    expect(words($('[data-testid=who-acts-who-pays]'))).toContain(
      'Jira: svc-reader with reader-bot',
    );
    expect(status()).toBe('It fires from now on; nothing before counts.');
  });

  it('first asks what starts a new trigger, or takes it in words for the Setup assistant', async () => {
    const assistant = { enabled: true, state: 'READY', agentId: 'setup1', dailyCapUsd: 2 };
    await open({ source: null, routes: { [`GET ${API}/assistant`]: assistant } });
    expect($('[data-testid=trigger-editor]')).toBeNull();
    expect(words($('h1'))).toBe('New trigger');
    expect([...el.querySelectorAll('[data-source]')].map((o) => words(o))).toEqual([
      'Something happens on an issue In Jira, Linear, GitHub, GitLab or Bitbucket',
      'Someone mentions it in a channel In Slack or Teams',
      'A webhook is delivered Any other software calls Tinfirm',
      'A feed has a new item An RSS, Atom or JSON feed, such as CVEs',
      'On a schedule Every day, week or month',
    ]);

    typeInto($('#describe-it-text'), 'Sort new bugs');
    await settle();
    $('[data-testid=draft-it]')!.click();
    expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'conversations', 'new'], {
      queryParams: { agentId: 'setup1', prompt: 'Draft a trigger for me: Sort new bugs' },
    });

    $('[data-source=SCHEDULE]')!.click();
    await answer();
    expect($('[data-testid=trigger-editor]')).not.toBeNull();
    expect(words($('#trigger-source'))).toBe('On a schedule');
    expect($('#trigger-system')).toBeNull();
    expect(summary('when')).toBe('Every Monday at 09:00, ' + browserTimeZone());
  });

  it('shows one section at a time beside an index that says what each holds', async () => {
    await open();
    expect(openSection()).toBe('when');
    expect(item('when').getAttribute('aria-current')).toBe('true');
    expect(summaries()).toEqual([
      'Pick where it happens',
      'Business analyst: say what it should do',
      'Pick who it acts as and who pays',
      'Only you, comments on the issue',
      'Pick the model',
    ]);

    await fillTheRule();
    expect(summaries().slice(0, 3)).toEqual([
      'An issue is assigned to the trigger’s account',
      'Business analyst',
      'svc-reader',
    ]);
    // What was typed stays when another section opens.
    await go('results');
    expect(openSection()).toBe('results');
    await go('agent');
    expect($<HTMLTextAreaElement>('#trigger-instruction')!.value).toBe('Prepare it.');
  });

  it('answers Save with what is missing, where it is set', async () => {
    await open();
    await go('results');
    save().click();
    await answer();
    expect(words($('app-field [role=alert]'))).toBe('Name the trigger.');
    expect(document.activeElement?.id).toBe('trigger-name');
    expect(summary('when')).toBe('Pick the system the trigger watches.');

    typeInto($('#trigger-name'), 'Prepare assigned issues');
    await answer();
    save().click();
    await answer();
    expect(openSection()).toBe('when');
    expect(words($('[data-error=when]'))).toBe('Pick the system the trigger watches.');
    expect(
      served.some((r) => r.request.url === `${API}/triggers` && r.request.method === 'POST'),
    ).toBe(false);
  });

  it('picks another start and the agent in a panel each', async () => {
    await open();
    $('#trigger-source')!.click();
    await settle();
    over('[data-testid=source-panel] [data-source=FEED]').click();
    await answer();
    expect(words($('#trigger-source'))).toBe('A feed has a new item');
    expect(words($('label[for=trigger-system]'))).toBe('Feed');

    await go('agent');
    $('#trigger-agent')!.click();
    await settle();
    const other = over<HTMLInputElement>(`[data-testid=agent-panel] [data-agent=agent2] input`);
    other.click();
    await answer();
    expect(words($('#trigger-agent'))).toContain('Support');
    expect(summary('agent')).toBe('Support: say what it should do');
  });

  it('makes every write ask once the model is picked: the preview refuses a budget without one', async () => {
    const open$ = aTriggerPreview({ openToAnyone: anOpenToAnyone() });
    const preview = (req: TestRequest) =>
      (req.request.body as { draft: { settings?: { model?: string | null } } }).draft.settings
        ?.model
        ? open$
        : new Refuse(400, 'MODEL_REQUIRED');
    await open({ routes: { [`POST ${API}/triggers/preview`]: preview } });
    await fillTheRule();
    await go('settings');
    expect($('[data-testid=ask-prefilled]')).toBeNull();
    expect(words($('[data-part=model]'))).toContain('Pick the model');

    $('[data-part=model]')!.click();
    await settle();
    await choose(
      '[data-field=model] select',
      'claude-sonnet',
      over('[data-testid=settings-panel]'),
    );
    over('[data-testid=settings-done]').click();
    await answer();

    expect($('[data-testid=ask-prefilled]')).not.toBeNull();
    expect(words($('[data-part=model]'))).toBe('Model and effort claude-sonnet');
    expect(words($('[data-part=systems]'))).toBe(
      'Systems and tools GitHub asks before every write, Jira asks before every write',
    );
    expect(summary('settings')).toBe('2 changes');
  });

  it('holds Save until “I understand” while anyone may drive it with the author’s own account (V14)', async () => {
    const open$ = aTriggerPreview({
      openToAnyone: anOpenToAnyone(),
      warnings: ['Anyone drives this trigger: acknowledge it (acknowledgeOpenEvents)'],
    });
    await open({ routes: { [`POST ${API}/triggers/preview`]: open$ } });
    await fillTheRule();
    await answer({ [`POST ${API}/triggers/preview`]: open$ });

    // Said once, in the editor's own words: the server's are for an API client.
    expect($('[data-testid=preview-warnings]')).toBeNull();
    const notice = () => $('[data-testid=open-notice]')!;
    expect(words(notice())).toContain(
      'Anyone who may comment on issues in SHOP can start it, and it writes as you.',
    );
    expect(notice().getAttribute('data-tone')).toBe('human');
    // The section whose choice causes it says so too.
    expect(summary('accounts')).toBe('svc-reader. Confirm who can start it');
    expect(words($('#trigger-open'))).toBe(
      'Anyone who may comment on issues in SHOP It writes as you. Confirm this',
    );
    expect(status()).toBe('Confirm that anyone can drive this agent.');

    // Save asks for it, rather than saving.
    save().click();
    expect(await answer()).toEqual([]);
    const box = over('[data-testid=open-to-anyone]');
    expect(words(box)).toContain('comment on Jira as you');
    over<HTMLInputElement>('#trigger-acknowledge').click();
    await answer();
    over('[data-testid=open-done]').click();
    await settle();
    // Acknowledged, nothing waits on the reader: no orange.
    expect(notice().getAttribute('data-tone')).toBe('warn');
    expect(summary('accounts')).toBe('svc-reader');

    save().click();
    const posted = await answer({ [`POST ${API}/triggers`]: aTrigger() });
    const create = posted.find(
      (r) => r.request.method === 'POST' && r.request.url === `${API}/triggers`,
    )!;
    expect(create.request.body).toMatchObject({
      name: 'Prepare assigned issues',
      source: 'TRACKER',
      systemId: IDS.jira,
      agentId: IDS.agent,
      agentVersion: 4,
      acknowledgeOpenEvents: true,
    });
    // The prefill: the agent's write asks.
    expect(create.request.body.settings.toolModes).toContainEqual({
      systemId: IDS.github,
      tool: 'create_pull_request',
      mode: 'ASK',
    });
    expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'triggers', 't-prepare']);
  });

  it('offers asking before every write as the way out, never a service account instead (D2)', async () => {
    const open$ = aTriggerPreview({ openToAnyone: anOpenToAnyone() });
    await open({ routes: { [`POST ${API}/triggers/preview`]: open$ } });
    await fillTheRule();
    $<HTMLInputElement>(`#trigger-choice-${IDS.alice}`)!.click();
    await answer();

    $('#trigger-open')!.click();
    await settle();
    const warning = over('[data-testid=open-to-anyone]');
    expect(warning.querySelector('[data-testid=use-service-identity]')).toBeNull();
    expect(warning.querySelector('[data-testid=ask-every-write]')).not.toBeNull();
    expect(words(warning.querySelector('[data-testid=acknowledge]'))).toContain(
      'They drive the agent, and it writes with my own account without asking.',
    );
    over('[data-testid=ask-every-write]').click();
    await answer();
    await go('settings');
    expect(words($('[data-part=systems]'))).toContain('GitHub asks before every write');
  });

  it('asks the author to acknowledge an open write with a lent credential too, its lender told (D2)', async () => {
    const lent = aTriggerPreview({
      openToAnyone: anOpenToAnyone({
        writes: anOpenToAnyone().writes.map((w) => ({
          ...w,
          own: false,
          holderName: 'svc-reader',
        })),
      }),
    });
    await open({ routes: { [`POST ${API}/triggers/preview`]: lent } });
    await fillTheRule();
    $<HTMLInputElement>(`#trigger-choice-${IDS.alice}`)!.click();
    await answer();

    $('[data-testid=see-open]')!.click();
    await settle();
    expect(words(over('[data-testid=open-to-anyone] [data-testid=acknowledge]'))).toContain(
      'with a credential lent to a service account, whose lender is told',
    );
  });

  it.each<[string, Refuse, string, string, string, string]>([
    [
      'ACCOUNT_NOT_ENTITLED marks its row',
      new Refuse(400, 'ACCOUNT_NOT_ENTITLED', { details: { systemId: IDS.jira } }),
      `[data-row-error="${IDS.jira}"]`,
      'may not use this account',
      'accounts',
      `trigger-row-${IDS.jira}`,
    ],
    [
      'MODEL_ACCESS_NOT_ENTITLED marks who pays',
      new Refuse(400, 'MODEL_ACCESS_NOT_ENTITLED'),
      '[data-error=payer]',
      'may not use this budget',
      'accounts',
      'trigger-payer',
    ],
    [
      'INVALID_TRIGGER marks the rule',
      new Refuse(400, 'INVALID_TRIGGER', { detail: 'CLOSED never fires on ONCE' }),
      '[data-error=when]',
      'CLOSED never fires on ONCE',
      'when',
      '',
    ],
    [
      'DUPLICATE_TRIGGER_NAME marks the name',
      new Refuse(409, 'DUPLICATE_TRIGGER_NAME'),
      'app-field [role=alert]',
      'A trigger with this name already exists.',
      'results',
      'trigger-name',
    ],
    [
      'TRIGGER_LIMIT_TOO_HIGH marks the limit',
      new Refuse(400, 'TRIGGER_LIMIT_TOO_HIGH'),
      '[data-error=results]',
      'more firings per hour than the company allows',
      'results',
      'trigger-firings',
    ],
    [
      'TOO_MANY_TRIGGERS is the form’s',
      new Refuse(409, 'TOO_MANY_TRIGGERS'),
      '[data-testid=editor-error]',
      'as many triggers as it can hold',
      'results',
      '',
    ],
    [
      'OPEN_EVENTS_NOT_ACKNOWLEDGED is the warning’s',
      new Refuse(400, 'OPEN_EVENTS_NOT_ACKNOWLEDGED'),
      '[data-error=acknowledge]',
      'let every write ask first',
      'results',
      '',
    ],
  ])('places a refused save: %s', async (name, refusal, where, says, section, focused) => {
    const code = name.split(' ')[0];
    const preview = aTriggerPreview({
      openToAnyone: anOpenToAnyone({ acknowledgementMissing: false }),
    });
    await open({ routes: { [`POST ${API}/triggers/preview`]: preview } });
    await fillTheRule();
    // The author is elsewhere when the save is refused: the section it names opens.
    await go('results');
    save().click();
    const missing = aTriggerPreview({ openToAnyone: anOpenToAnyone() });
    const late = code === 'OPEN_EVENTS_NOT_ACKNOWLEDGED';
    await answer({
      [`POST ${API}/triggers`]: refusal,
      ...(late ? { [`POST ${API}/triggers/preview`]: missing } : {}),
    });
    expect(words(late ? over('[data-testid=open-to-anyone]') : $(where))).toContain(
      late ? 'Anyone who may comment' : says,
    );
    expect(openSection()).toBe(section);
    if (focused) expect(document.activeElement?.id).toBe(focused);
    if (section !== 'results') expect(summary(section)).toContain(says);
  });

  it('says why the preview refuses, and saves nothing', async () => {
    await open({
      routes: {
        [`POST ${API}/triggers/preview`]: new Refuse(409, 'CANNOT_RUN_ANYWHERE', {
          details: { reason: 'NO_HOST_FOR_CREDENTIALS' },
        }),
      },
    });
    await fillTheRule();
    await answer({
      [`POST ${API}/triggers/preview`]: new Refuse(409, 'CANNOT_RUN_ANYWHERE', {
        details: { reason: 'NO_HOST_FOR_CREDENTIALS' },
      }),
    });
    expect(words($('[data-testid=preview-error]'))).toContain('No runner host may run this');
    expect(words($('[data-testid=preview-error]'))).toContain(
      'may not hold the credentials a service account borrows',
    );
    save().click();
    expect(await answer()).toEqual([]);
  });

  describe('on a phone', () => {
    beforeEach(() => fakeScreen(24));
    afterEach(() => vi.unstubAllGlobals());

    it('lists the sections first, opens each on its own, and checks before it saves', async () => {
      const open$ = aTriggerPreview({ openToAnyone: anOpenToAnyone() });
      await open({ routes: { [`POST ${API}/triggers/preview`]: open$ } });
      expect(openSection()).toBeUndefined();
      expect(words($('h1'))).toBe('New trigger');
      typeInto($('#trigger-name'), 'Prepare assigned issues');
      await go('when');

      // The section is the screen: its name is the title, and the way back leads to the others.
      expect(openSection()).toBe('when');
      expect($('[data-testid=section-index]')).toBeNull();
      expect(words($('h1'))).toBe('When');
      expect($('[data-testid=page-back]')?.getAttribute('aria-label')).toBe('Back to the sections');
      await choose('#trigger-system', IDS.jira);
      fixture.componentRef.setInput('section', 'agent');
      await answer();
      typeInto($('#trigger-instruction'), 'Prepare it.');
      fixture.componentRef.setInput('section', undefined);
      await answer();

      // "Before you save" is a panel, not a column.
      expect($('[data-testid=trigger-preview]')).toBeNull();
      $('[data-testid=check]')!.click();
      await settle();
      const panel = over('[data-testid=check-panel]');
      expect(words(panel)).toContain('Jira: svc-reader with reader-bot');
      over('[data-testid=save-checked]').click();
      await answer();
      expect(over('[data-testid=check-panel]')).toBeNull();
      expect(over('[data-testid=open-to-anyone]')).not.toBeNull();
    });
  });

  describe('a change', () => {
    const settings = anAgentSettings({ agentId: IDS.agent, stored: true });

    async function openChange(
      trigger: Trigger = aTrigger(),
      preview: TriggerPreview = aTriggerPreview(),
    ) {
      await open({
        triggerId: 't-prepare',
        routes: {
          [`GET ${TRIGGER}`]: trigger,
          [`GET ${TRIGGER}/settings`]: settings,
          [`POST ${API}/triggers/preview`]: preview,
        },
      });
    }

    it('keeps the source and the agent fixed, and sends only what changed', async () => {
      await openChange(aTrigger(), aTriggerPreview({ openConversationsKeepingAccounts: 3 }));
      expect(words($('[data-testid=fixed-system]'))).toContain('Jira');
      expect($<HTMLButtonElement>('#trigger-source')!.disabled).toBe(true);
      await go('agent');
      expect(words($('#trigger-agent'))).toContain('Business analyst');
      expect($<HTMLButtonElement>('#trigger-agent')!.disabled).toBe(true);
      expect(words(save())).toBe('Save');
      expect(save().disabled).toBe(true);
      expect(status()).toBe('No changes');
      expect(words($('[data-testid=who-acts-who-pays]'))).toContain(
        '3 open conversations keep the accounts they started with.',
      );
      expect(summary('results')).toBe('Analysts, comments on the issue');

      typeInto($('#trigger-name'), 'Prepare issues');
      await answer({
        [`GET ${TRIGGER}`]: aTrigger(),
        [`GET ${TRIGGER}/settings`]: settings,
      });
      expect(words($('[data-testid=save-status]'))).toBe(
        'Its open conversations keep the accounts they started with.',
      );
      save().click();
      const sent = await answer({ [`PATCH ${TRIGGER}`]: aTrigger({ name: 'Prepare issues' }) });
      const writes = sent.filter((r) => r.request.method !== 'GET' && r.request.method !== 'POST');
      expect(writes.map((r) => `${r.request.method} ${r.request.url}`)).toEqual([
        `PATCH ${TRIGGER}`,
      ]);
      expect(writes[0].request.body).toMatchObject({ name: 'Prepare issues', scope: 'SHOP' });
    });

    it('replaces the table and the payer, and the settings, each when changed', async () => {
      await openChange();
      await go('accounts');
      await choose('#trigger-payer', IDS.alice);
      await go('settings');
      $('[data-part=systems]')!.click();
      await settle();
      await choose(
        `[data-system="${IDS.github}"] [data-tool="create_pull_request"] select`,
        'OFF',
        over('[data-testid=settings-panel]'),
      );
      save().click();
      const sent = await answer({
        [`PUT ${TRIGGER}/accounts`]: aTrigger(),
        [`PUT ${TRIGGER}/settings`]: settings,
      });
      const writes = sent.filter((r) => r.request.method === 'PUT');
      expect(writes.map((r) => r.request.url)).toEqual([
        `${TRIGGER}/accounts`,
        `${TRIGGER}/settings`,
      ]);
      expect(writes[0].request.body).toEqual({
        accounts: [
          {
            systemId: IDS.jira,
            accountId: 'acc-svc-reader-jira',
            holderPrincipalId: IDS.svcReader,
          },
        ],
        payerPrincipalId: IDS.alice,
        acknowledgeOpenEvents: false,
      });
      expect(writes[1].request.body.toolModes).toContainEqual({
        systemId: IDS.github,
        tool: 'create_pull_request',
        mode: 'OFF',
      });
    });

    it('saves again what a failed save left different from the trigger, a step written before too', async () => {
      await openChange();
      typeInto($('#trigger-name'), 'Prepare issues');
      await answer();
      await go('accounts');
      await choose('#trigger-payer', IDS.alice);
      const writes = (sent: TestRequest[]) =>
        sent
          .filter((r) => r.request.method === 'PATCH' || r.request.method === 'PUT')
          .map((r) => `${r.request.method} ${r.request.url} ${r.request.body.name ?? ''}`.trim());
      const refused = new Refuse(400, 'MODEL_ACCESS_NOT_ENTITLED');

      // The rule is written, the table refused.
      save().click();
      let sent = await answer({
        [`PATCH ${TRIGGER}`]: aTrigger({ name: 'Prepare issues' }),
        [`PUT ${TRIGGER}/accounts`]: refused,
      });
      expect(writes(sent)).toEqual([`PATCH ${TRIGGER} Prepare issues`, `PUT ${TRIGGER}/accounts`]);

      // Saved again as it is, only the table goes: the rule is the trigger's already.
      save().click();
      sent = await answer({ [`PUT ${TRIGGER}/accounts`]: refused });
      expect(writes(sent)).toEqual([`PUT ${TRIGGER}/accounts`]);

      // The name set back to the one the page loaded is a change of the trigger now.
      typeInto($('#trigger-name'), 'Prepare assigned issues');
      await answer();
      save().click();
      sent = await answer({
        [`PATCH ${TRIGGER}`]: aTrigger(),
        [`PUT ${TRIGGER}/accounts`]: aTrigger(),
      });
      expect(writes(sent)).toEqual([
        `PATCH ${TRIGGER} Prepare assigned issues`,
        `PUT ${TRIGGER}/accounts`,
      ]);
    });

    it('reads the trigger again after a save whose answer was lost, and saves the draft against it', async () => {
      await openChange(aTrigger({ instruction: 'Before.' }));
      await go('agent');
      typeInto($('#trigger-instruction'), 'After.');
      await answer();
      const writes = (sent: TestRequest[]) =>
        sent
          .filter((r) => r.request.method === 'PATCH' || r.request.method === 'PUT')
          .map((r) => `${r.request.method} ${r.request.url}`);
      const reads = (sent: TestRequest[]) =>
        sent.filter((r) => r.request.method === 'GET' && r.request.url === TRIGGER).length;

      // The trigger took the new instruction, but its answer was lost on the way.
      save().click();
      let sent = await answer({
        [`PATCH ${TRIGGER}`]: new Refuse(503, 'UNAVAILABLE'),
        [`GET ${TRIGGER}`]: aTrigger({ instruction: 'After.' }),
      });
      expect(writes(sent)).toEqual([`PATCH ${TRIGGER}`]);
      expect(reads(sent)).toBe(1);

      // The instruction set back to the one the page loaded, and another payer: both are changes
      // of the trigger as it is now.
      typeInto($('#trigger-instruction'), 'Before.');
      await answer({ [`GET ${TRIGGER}`]: aTrigger({ instruction: 'After.' }) });
      await go('accounts');
      await choose('#trigger-payer', IDS.alice);
      save().click();
      sent = await answer({
        [`PATCH ${TRIGGER}`]: aTrigger({ instruction: 'Before.' }),
        [`PUT ${TRIGGER}/accounts`]: aTrigger(),
      });
      expect(writes(sent)).toEqual([`PATCH ${TRIGGER}`, `PUT ${TRIGGER}/accounts`]);
      expect(sent.find((r) => r.request.method === 'PATCH')!.request.body.instruction).toBe(
        'Before.',
      );
      expect(navigate).toHaveBeenCalled();
    });

    it('keeps Save open after a lost answer it could not check, and reads the trigger before it saves', async () => {
      await openChange(aTrigger({ instruction: 'Before.' }));
      await go('agent');
      typeInto($('#trigger-instruction'), 'After.');
      await answer();
      const unavailable = new Refuse(503, 'UNAVAILABLE');

      // The answer is lost, and the trigger cannot be read just then.
      save().click();
      await answer({ [`PATCH ${TRIGGER}`]: unavailable, [`GET ${TRIGGER}`]: unavailable });
      expect(save().disabled).toBe(false);
      expect(words($('[data-testid=save-status]'))).not.toBe('No changes');

      // Saved again: the trigger holds the instruction already, so nothing is written.
      save().click();
      const sent = await answer({ [`GET ${TRIGGER}`]: aTrigger({ instruction: 'After.' }) });
      expect(
        sent.filter((r) => r.request.method === 'PATCH' || r.request.method === 'PUT'),
      ).toEqual([]);
      expect(navigate).toHaveBeenCalled();
    });

    it('needs no new “I understand” for a trigger its author acknowledged before', async () => {
      await openChange(
        aTrigger({ openEventsAcknowledgedAt: '2026-10-05T08:00:00Z' }),
        aTriggerPreview({ openToAnyone: anOpenToAnyone({ acknowledgementMissing: false }) }),
      );
      typeInto($('#trigger-name'), 'Answer mentions');
      await answer();
      $('[data-testid=see-open]')!.click();
      await settle();
      expect(over('[data-testid=acknowledged-before]')).not.toBeNull();
      expect(over('#trigger-acknowledge')).toBeNull();
      expect(save().disabled).toBe(false);
    });

    it('is not editable by its team (TRIGGER_NOT_EDITABLE)', async () => {
      await openChange(
        aTrigger({
          rights: {
            edits: false,
            runs: true,
            pauses: true,
            resumes: false,
            deletes: false,
            reassigns: false,
          },
        }),
      );
      expect(words($('[data-testid=not-editable]'))).toContain(
        'Only the trigger’s author and the company’s admins change it.',
      );
      expect($('[data-testid=trigger-editor]')).toBeNull();
    });

    it('says an admin edits on the author’s behalf, with the author’s choices', async () => {
      await openChange(aTrigger({ authorPrincipalId: IDS.bob, authorName: 'Bob Svoboda' }));
      const choices = served.filter((r) => r.request.url.endsWith('/triggers/choices')).at(-1)!;
      expect(choices.request.params.get('forPrincipalId')).toBe(IDS.bob);
      expect(words($('[data-testid=on-behalf]'))).toContain(
        'You change Bob Svoboda’s trigger on their behalf',
      );
    });
  });

  describe('opened from a draft (ADR-0132)', () => {
    const DRAFTS = `GET ${API}/drafts`;
    const applied = (draft: Draft) => ({
      [DRAFTS]: { items: [draft] },
      [`POST ${API}/drafts/${draft.id}/applied`]: { ...draft, state: 'APPLIED' },
      [`GET ${API}/inbox`]: { items: [], counts: {} },
    });
    const TRIAGE = aTriggerDraft({
      source: 'CLIENT',
      clientName: 'Claude Code',
      dependsOn: [],
      body: {
        name: 'Triage new bugs',
        source: 'TRACKER',
        systemId: IDS.jira,
        events: [{ event: 'CREATED' }],
        scope: 'SHOP',
        agentId: IDS.agent,
        agentVersion: 3,
        instruction: 'Read the new bug.',
        settings: { model: 'claude-sonnet' },
        payerPrincipalId: IDS.alice,
      },
    });

    it('fills a new trigger, whose save applies the draft as the person left it', async () => {
      await open({
        draftId: 'd2',
        routes: { ...applied(TRIAGE), [`POST ${API}/triggers`]: aTrigger() },
      });
      expect(words($('[data-testid=edited-draft]'))).toBe(
        'You adjust what Claude Code drafted. Nothing is saved until you press Create, which applies the draft as you leave it here. Back to the draft',
      );
      expect($<HTMLInputElement>('#trigger-name')!.value).toBe('Triage new bugs');
      expect(summary('when')).toContain('SHOP');
      // As picking her in Acts as and pays would fill it.
      expect(summary('accounts')).toBe('You');

      typeInto($('#trigger-name'), 'Triage bugs');
      await answer();
      save().click();
      const sent = await answer();
      const created = sent.find(
        (r) => r.request.method === 'POST' && r.request.url === `${API}/triggers`,
      )!.request.body;
      expect(created).toMatchObject({
        name: 'Triage bugs',
        scope: 'SHOP',
        // The version the editor showed, not the one the client saw.
        agentVersion: anAgent().version,
        settings: { model: 'claude-sonnet' },
        payerPrincipalId: IDS.alice,
      });
      expect(sent.find((r) => r.request.url === `${API}/drafts/d2/applied`)!.request.body).toEqual({
        objectId: aTrigger().id,
      });
      expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'drafts', 'd2']);
    });

    it('puts a change over the trigger as it is, and says what it changes', async () => {
      const change = aTriggerDraft({
        kind: 'TRIGGER_CHANGE',
        operation: 'updateTrigger',
        dependsOn: [],
        body: { scope: 'SHOP-2' },
        targetId: aTrigger().id,
      });
      await open({
        triggerId: aTrigger().id,
        draftId: 'd2',
        routes: {
          ...applied(change),
          [`GET ${TRIGGER}`]: aTrigger(),
          [`GET ${TRIGGER}/settings`]: anAgentSettings(),
        },
      });
      expect(words($('[data-testid=edited-draft]'))).toContain('until you press Save');
      expect(summary('when')).toContain('SHOP-2');
      expect(save().disabled).toBe(false);
    });

    it('starts without a draft that was decided, or whose agent is not made yet', async () => {
      await open({ draftId: 'd2', routes: applied({ ...TRIAGE, state: 'DISCARDED' }) });
      expect(words($('[data-testid=edited-draft-problem]'))).toBe(
        'The draft “A monthly report” was discarded already. The form below starts without it.',
      );
      expect($<HTMLInputElement>('#trigger-name')!.value).toBe('');
    });
  });
});
