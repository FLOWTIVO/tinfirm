import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type {
  Agent,
  AgentReadiness,
  AgentSummary,
  ConversationSummary,
} from '../../../api/generated/models';
import {
  aConversation,
  aConversationSummary,
  aJiraSystem,
  aModelAccess,
  aMyAccount,
  anAgent,
  anAgentSummary,
  aReadiness,
  aSystem,
  aWidening,
  IDS,
} from '../../../testing/fixtures';
import {
  fakeCurrentCompany,
  fakeNotify,
  problem,
  provideTestHttp,
  settle,
} from '../../../testing/test-helpers';
import { NewConversation } from './new-conversation';

const API = '/api/companies/c1';
const UUID = /^[0-9a-f-]{36}$/;

describe('NewConversation', () => {
  let fixture: ComponentFixture<NewConversation>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let navigate: ReturnType<typeof vi.spyOn>;

  async function open(
    options: {
      agents?: AgentSummary[];
      agent?: Agent;
      readiness?: AgentReadiness;
      query?: Record<string, string>;
      /** The readiness is left unanswered: the test answers it. */
      holdReadiness?: boolean;
      /** The reader's latest conversations. */
      last?: ConversationSummary[];
    } = {},
  ): Promise<void> {
    TestBed.configureTestingModule({
      imports: [NewConversation],
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany('MEMBER').provider,
        fakeNotify().provider,
      ],
    });
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(NewConversation);
    for (const [name, value] of Object.entries(options.query ?? { agentId: IDS.agent })) {
      fixture.componentRef.setInput(name, value);
    }
    el = fixture.nativeElement;
    await settle();
    const list = http.expectOne((r) => r.url === `${API}/agents`);
    expect(list.request.params.get('usable')).toBe('true');
    list.flush({ items: options.agents ?? [anAgentSummary()] });
    await settle();
    answer(options);
    await settle();
  }

  function answer(
    options: {
      agent?: Agent;
      readiness?: AgentReadiness;
      holdReadiness?: boolean;
      last?: ConversationSummary[];
    } = {},
  ): void {
    for (const req of http.match(`${API}/agents/${IDS.agent}`))
      req.flush(options.agent ?? anAgent());
    if (!options.holdReadiness) {
      for (const req of http.match(`${API}/agents/${IDS.agent}/readiness`)) {
        req.flush(options.readiness ?? aReadiness());
      }
    }
    for (const req of http.match(`${API}/me/accounts`)) {
      req.flush({
        items: [
          aMyAccount(),
          aMyAccount({
            system: { ...aMyAccount().system, id: IDS.jira, name: 'Jira', kind: 'JIRA_CLOUD' },
            oauthAvailable: false,
            account: null,
            binding: 'CONNECT',
          }),
        ],
      });
    }
    for (const req of http.match(`${API}/me/model-access`)) req.flush(aModelAccess());
    for (const req of http.match((r) => r.url === `${API}/systems`)) {
      req.flush({ items: [aSystem(), aJiraSystem()] });
    }
    for (const req of http.match((r) => r.url === `${API}/conversations` && r.method === 'GET')) {
      req.flush({ items: options.last ?? [] });
    }
  }

  afterEach(() => {
    try {
      answer();
      http.verify();
    } finally {
      TestBed.resetTestingModule();
    }
  });

  const text = (selector: string) =>
    el.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? null;

  /** What is open over the page stands beside it in the document. */
  const over = (selector: string) => document.querySelector<HTMLElement>(selector);
  const allOver = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];

  async function press(selector: string): Promise<void> {
    document.querySelector<HTMLElement>(selector)!.click();
    await settle();
  }

  const boxes = () => allOver('[data-repository] input') as HTMLInputElement[];

  function type(selector: string, value: string): void {
    const input = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }

  it('says that no agent is shared with the reader yet', async () => {
    await open({ agents: [], query: {} });
    expect(text('[data-testid=no-agents]')).toContain('No agent is shared with you yet');
    expect(el.querySelector('[data-testid=no-agents] a')?.getAttribute('href')).toBe(
      '/c/c1/agents/new',
    );
    expect(el.querySelector('[data-testid=no-agents-assistant]')).toBeNull();
  });

  it('lets the Setup assistant make the first agent', async () => {
    const assistant = anAgentSummary({ id: 'a-as', name: 'Setup assistant', builtIn: true });
    await open({ agents: [assistant], query: {} });
    expect(text('[data-testid=no-agents]')).toContain('The Setup assistant can make your first');
    await press('[data-testid=no-agents-assistant]');
    expect(navigate).toHaveBeenCalledWith(
      [],
      expect.objectContaining({ queryParams: { agentId: 'a-as' } }),
    );
    expect(text('[data-testid=agent-select]')).toContain('Setup assistant');
    http.match(`${API}/agents/a-as`).forEach((r) => r.flush(anAgent({ id: 'a-as' })));
    http.match(`${API}/agents/a-as/readiness`).forEach((r) => r.flush(aReadiness()));
  });

  it('goes to the agent the reader talked to last, and offers the others', async () => {
    const agents = [
      anAgentSummary({ id: 'a-as', name: 'Setup assistant', builtIn: true }),
      anAgentSummary({ id: 'a-cr', name: 'Code reviewer', status: 'PAUSED' }),
      anAgentSummary(),
    ];
    await open({ agents, query: {}, last: [aConversationSummary()] });
    await settle();
    answer();
    await settle();
    expect(el.querySelector('[data-testid=agent-select]')!.getAttribute('data-agent')).toBe(
      IDS.agent,
    );

    await press('[data-testid=agent-select]');
    const groups = allOver('[data-group]').map((g) => [
      g.dataset['group'],
      [...g.querySelectorAll<HTMLElement>('[data-agent]')].map((a) => a.dataset['agent']),
    ]);
    expect(groups).toEqual([
      ['assistant', ['a-as']],
      ['recent', [IDS.agent]],
      ['all', ['a-cr']],
    ]);
    expect(over('[data-agent=a-cr]')!.textContent).toContain('Paused');
    // Three are read at a glance: no search.
    expect(over('[data-testid=agent-find]')).toBeNull();

    await press('[data-testid=agent-option][data-agent=a-cr]');
    expect(navigate).toHaveBeenCalledWith(
      [],
      expect.objectContaining({ queryParams: { agentId: 'a-cr' } }),
    );
    expect(text('[data-testid=agent-select]')).toContain('Code reviewer');
    http.match(`${API}/agents/a-cr`).forEach((r) => r.flush(anAgent({ id: 'a-cr' })));
    http.match(`${API}/agents/a-cr/readiness`).forEach((r) => r.flush(aReadiness()));
  });

  it('finds an agent by its name or what it does', async () => {
    const agents = Array.from({ length: 9 }, (_, i) =>
      anAgentSummary({ id: `a${i}`, name: `Agent ${i}`, description: i === 4 ? 'Briefs' : '' }),
    );
    await open({ agents: [anAgentSummary(), ...agents] });
    await press('[data-testid=agent-select]');
    type('[data-testid=agent-find]', 'brief');
    await settle();
    expect(allOver('[data-testid=agent-option]').map((a) => a.dataset['agent'])).toContain('a4');
    type('[data-testid=agent-find]', 'nobody');
    await settle();
    expect(allOver('[data-testid=agent-option]')).toEqual([]);
    expect(over('[data-testid=agent-picker]')!.textContent).toContain('No agent of that name');
  });

  it('says who acts and who pays before the first message, in a line and in whole', async () => {
    await open();
    expect(text('[data-testid=who-open]')).toContain('Acts as you, from your budget. $38.20 left.');
    await press('[data-testid=who-open]');
    const panel = over('[data-testid=readiness] [data-testid=who-acts-who-pays]')!;
    expect(
      [...panel.querySelectorAll('[data-part=acts] li')].map((li) => li.textContent?.trim()),
    ).toEqual(['GitHub: your own account', 'Jira: connect when first needed']);
    expect(panel.querySelector('[data-part=pays]')?.textContent).toContain(
      'Your budget: $38.20 of $50.00 left',
    );
  });

  it('offers to connect a missing account now, which need not be', async () => {
    await open();
    expect(text('[data-testid=readiness-state]')).toBe('Needs your Jira account');
    const connect = el.querySelector('[data-testid=connect-box]')!;
    expect(connect.textContent).toContain('Connect it now, or when the agent first needs it');
    expect(
      connect.querySelector(`[data-system="${IDS.jira}"] [data-testid=connect-sign-in]`),
    ).toBeNull();
    type('[data-testid=first-message]', 'Prepare SHOP-241, please.');
    await settle();
    expect(el.querySelector<HTMLButtonElement>('[data-testid=start-conversation]')!.disabled).toBe(
      false,
    );
  });

  it('presets the subject from the query', async () => {
    await open({
      query: { agentId: IDS.agent, subjectSystemId: IDS.jira, subjectKey: 'SHOP-241' },
    });
    expect(text('[data-testid=subject-open]')).toBe('SHOP-241');
    expect(over('[data-testid=subject]')).toBeNull();
    await press('[data-testid=subject-open]');
    expect((over('[data-testid=subject-key]') as HTMLInputElement).value).toBe('SHOP-241');
    expect((over('#new-subject-system') as HTMLSelectElement).value).toBe(IDS.jira);
  });

  it('asks for the other half of a query that names only the key', async () => {
    await open({ query: { agentId: IDS.agent, subjectKey: 'SHOP-241' } });
    expect((over('[data-testid=subject-key]') as HTMLInputElement).value).toBe('SHOP-241');
    await press('[data-testid=subject-done]');
    expect(over('[data-testid=subject-error]')!.textContent).toContain('Pick the system it is in');
  });

  it('starts with the first message from the query, which the person may change', async () => {
    await open({ query: { agentId: IDS.agent, prompt: 'Review the run run1.' } });
    const box = el.querySelector<HTMLTextAreaElement>('[data-testid=first-message]')!;
    expect(box.value).toBe('Review the run run1.');
    expect(el.querySelector<HTMLButtonElement>('[data-testid=start-conversation]')!.disabled).toBe(
      false,
    );
  });

  it('takes what it is about from a pasted link, and removes it again', async () => {
    await open();
    await press('[data-testid=subject-open]');
    type('[data-testid=subject-key]', 'https://github.com/acme/shop/pull/57');
    await settle();
    expect((over('#new-subject-system') as HTMLSelectElement).value).toBe(IDS.github);
    await press('[data-testid=subject-done]');
    expect(over('[data-testid=subject]')).toBeNull();
    expect(text('[data-testid=subject-open]')).toBe('acme/shop#57');

    type('[data-testid=first-message]', 'Review it.');
    await settle();
    await press('[data-testid=start-conversation]');
    const req = http.expectOne((r) => r.method === 'POST' && r.url === `${API}/conversations`);
    expect(req.request.body.subject).toEqual({
      systemId: IDS.github,
      key: 'acme/shop#57',
      url: 'https://github.com/acme/shop/pull/57',
    });
    req.flush(problem(500), { status: 500, statusText: 'Server Error' });
    await settle();

    await press('[data-testid=subject-open]');
    await press('[data-testid=subject-remove]');
    expect(text('[data-testid=subject-open]')).toBe('Issue');
  });

  it('says the title as the first message is typed', async () => {
    await open();
    expect(el.querySelector('[data-testid=title-preview]')).toBeNull();
    type('[data-testid=first-message]', '\n## Prepare SHOP-241\n\nWith its acceptance criteria.');
    await settle();
    expect(text('[data-testid=title-preview]')).toBe('Prepare SHOP-241');
  });

  it('starts with Ctrl+Enter in the message', async () => {
    await open();
    type('[data-testid=first-message]', 'Prepare SHOP-241, please.');
    await settle();
    el.querySelector('[data-testid=first-message]')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, cancelable: true }),
    );
    await settle();
    const req = http.expectOne(`${API}/conversations`);
    expect(req.request.body.message).toBe('Prepare SHOP-241, please.');
    req.flush(aConversation(), { status: 201, statusText: 'Created' });
    await settle();
  });

  it('starts the conversation with a key, and opens it', async () => {
    await open({
      readiness: aReadiness({
        settings: { ...aReadiness().settings, defaultRepositoryIds: [IDS.docsRepo] },
      }),
    });
    expect(text('[data-testid=repositories-open]')).toBe('acme/docs');
    type('[data-testid=first-message]', 'Prepare SHOP-241, please.');
    await settle();
    const start = el.querySelector<HTMLButtonElement>('[data-testid=start-conversation]')!;
    expect(start.disabled).toBe(false);
    start.click();
    await settle();
    const req = http.expectOne(`${API}/conversations`);
    expect(req.request.method).toBe('POST');
    expect(req.request.headers.get('Idempotency-Key')).toMatch(UUID);
    expect(req.request.body).toEqual({
      agentId: IDS.agent,
      message: 'Prepare SHOP-241, please.',
      repositoryIds: [IDS.docsRepo],
    });
    req.flush(aConversation(), { status: 201, statusText: 'Created' });
    await settle();
    expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'conversations', IDS.conversation]);
  });

  it('starts without a repository when none is ticked', async () => {
    await open();
    // The workspace: every repository of the agent, without defaults in the settings.
    expect(text('[data-testid=repositories-open]')).toBe('2 repositories');
    await press('[data-testid=repositories-open]');
    expect(boxes().map((r) => r.checked)).toEqual([true, true]);
    for (const box of boxes()) box.click();
    await settle();
    expect(over('[data-testid=no-repository]')!.textContent!.trim()).toBe(
      'No repository: the agent asks you if it needs one.',
    );
    await press('[data-testid=repositories-done]');
    expect(text('[data-testid=repositories-open]')).toBe('No repository');
    type('[data-testid=first-message]', 'Explain the checkout.');
    await settle();
    const start = el.querySelector<HTMLButtonElement>('[data-testid=start-conversation]')!;
    expect(start.disabled).toBe(false);
    start.click();
    await settle();
    const req = http.expectOne(`${API}/conversations`);
    expect(req.request.body).toEqual({
      agentId: IDS.agent,
      message: 'Explain the checkout.',
      repositoryIds: [],
    });
    req.flush(aConversation(), { status: 201, statusText: 'Created' });
    await settle();
  });

  it('waits for the settings before a repository is chosen or Start pressed, and keeps a choice', async () => {
    const withDefault = aReadiness({
      settings: { ...aReadiness().settings, defaultRepositoryIds: [IDS.docsRepo] },
    });
    await open({ holdReadiness: true });
    type('[data-testid=first-message]', 'Prepare SHOP-241, please.');
    await settle();
    const start = el.querySelector<HTMLButtonElement>('[data-testid=start-conversation]')!;
    // Until the settings are read, no repository can be ticked, and nothing can be sent.
    const chip = el.querySelector<HTMLButtonElement>('[data-testid=repositories-open]')!;
    expect(chip.disabled).toBe(true);
    expect(start.disabled).toBe(true);

    http.expectOne(`${API}/agents/${IDS.agent}/readiness`).flush(withDefault);
    await settle();
    await press('[data-testid=repositories-open]');
    expect(boxes().map((b) => b.checked)).toEqual([false, true]);
    expect(start.disabled).toBe(false);

    // The reader's own choice stays when the readiness is read again.
    for (const box of boxes()) box.click();
    await settle();
    (fixture.componentInstance as unknown as { onAccepted(): void }).onAccepted();
    await settle();
    answer({ holdReadiness: true });
    http.expectOne(`${API}/agents/${IDS.agent}/readiness`).flush(withDefault);
    await settle();
    expect(boxes().map((b) => b.checked)).toEqual([true, false]);
    start.click();
    await settle();
    const req = http.expectOne(`${API}/conversations`);
    expect(req.request.body.repositoryIds).toEqual([IDS.shopRepo]);
    req.flush(aConversation(), { status: 201, statusText: 'Created' });
    await settle();
  });

  it('leaves the repositories to the server when the settings cannot be read', async () => {
    await open({ holdReadiness: true });
    http
      .expectOne(`${API}/agents/${IDS.agent}/readiness`)
      .flush(problem(500), { status: 500, statusText: 'Server Error' });
    type('[data-testid=first-message]', 'Prepare SHOP-241, please.');
    await settle();
    expect(text('[data-testid=repositories-open]')).toBe('Your default repositories');
    await press('[data-testid=repositories-open]');
    expect(boxes().map((b) => [b.disabled, b.checked])).toEqual([
      [false, false],
      [false, false],
    ]);
    expect(over('[data-testid=repositories-from-settings]')?.textContent).toContain(
      'default repositories',
    );
    // Nothing ticked is no choice here: the start takes the defaults, not "no repository".
    expect(over('[data-testid=no-repository]')).toBeNull();
    const start = el.querySelector<HTMLButtonElement>('[data-testid=start-conversation]')!;
    expect(start.disabled).toBe(false);
    start.click();
    await settle();
    const req = http.expectOne(`${API}/conversations`);
    expect(req.request.body).toEqual({ agentId: IDS.agent, message: 'Prepare SHOP-241, please.' });
    req.flush(aConversation(), { status: 201, statusText: 'Created' });
    await settle();
  });

  it('says “No repository” without the settings only once the reader leaves every box unticked', async () => {
    await open({ holdReadiness: true });
    http
      .expectOne(`${API}/agents/${IDS.agent}/readiness`)
      .flush(problem(500), { status: 500, statusText: 'Server Error' });
    type('[data-testid=first-message]', 'Prepare SHOP-241, please.');
    await settle();
    await press('[data-testid=repositories-open]');
    const box = boxes()[0];
    box.click();
    await settle();
    box.click();
    await settle();
    expect(over('[data-testid=repositories-from-settings]')).toBeNull();
    expect(over('[data-testid=no-repository]')?.textContent).toContain('No repository');
    el.querySelector<HTMLButtonElement>('[data-testid=start-conversation]')!.click();
    await settle();
    const req = http.expectOne(`${API}/conversations`);
    expect(req.request.body).toEqual({
      agentId: IDS.agent,
      message: 'Prepare SHOP-241, please.',
      repositoryIds: [],
    });
    req.flush(aConversation(), { status: 201, statusText: 'Created' });
    await settle();
  });

  it('offers no repository of a system the settings switch off, and starts without one', async () => {
    await open({
      readiness: aReadiness({
        settings: { ...aReadiness().settings, systemsOff: [IDS.github] },
      }),
    });
    expect(el.querySelector('[data-testid=repositories-open]')).toBeNull();
    type('[data-testid=first-message]', 'Prepare SHOP-241, please.');
    await settle();
    const start = el.querySelector<HTMLButtonElement>('[data-testid=start-conversation]')!;
    expect(start.disabled).toBe(false);
    start.click();
    await settle();
    const req = http.expectOne(`${API}/conversations`);
    expect(req.request.body).toEqual({ agentId: IDS.agent, message: 'Prepare SHOP-241, please.' });
    req.flush(aConversation(), { status: 201, statusText: 'Created' });
    await settle();
  });

  it('offers the repositories as the accepted version has them', async () => {
    await open({
      agent: anAgent({
        version: 6,
        acceptedVersion: 4,
        wideningPending: true,
        widening: aWidening({
          repositories: [
            { repositoryId: IDS.shopRepo, access: 'READ', was: null },
            { repositoryId: IDS.docsRepo, access: 'WRITE', was: 'READ' },
          ],
        }),
      }),
    });
    await press('[data-testid=repositories-open]');
    const chips = allOver('[data-repository]');
    expect(chips.map((c) => c.getAttribute('data-repository'))).toEqual([IDS.docsRepo]);
    expect(chips[0].textContent).toContain('It may only read');
    type('[data-testid=first-message]', 'Prepare SHOP-241, please.');
    await settle();
    el.querySelector<HTMLButtonElement>('[data-testid=start-conversation]')!.click();
    await settle();
    const req = http.expectOne(`${API}/conversations`);
    expect(req.request.body.repositoryIds).toEqual([IDS.docsRepo]);
    req.flush(aConversation(), { status: 201, statusText: 'Created' });
    await settle();
  });

  it('sends the same key again after a network error, and says why a start is refused', async () => {
    await open();
    type('[data-testid=first-message]', 'Prepare SHOP-241, please.');
    await settle();
    const start = el.querySelector<HTMLButtonElement>('[data-testid=start-conversation]')!;
    start.click();
    await settle();
    const first = http.expectOne(`${API}/conversations`);
    first.error(new ProgressEvent('error'), { status: 0 });
    await settle();
    expect(text('[data-testid=start-error]')).toContain(
      'Start again: the conversation is started once.',
    );

    start.click();
    await settle();
    const again = http.expectOne(`${API}/conversations`);
    expect(again.request.headers.get('Idempotency-Key')).toBe(
      first.request.headers.get('Idempotency-Key'),
    );
    again.flush(
      { ...problem(409, 'NO_HOST_FOR_CONVERSATION'), details: { reason: 'NO_RUNNER_HOST' } },
      { status: 409, statusText: 'Conflict' },
    );
    await settle();
    expect(text('[data-testid=start-error]')).toBe(
      'No runner host of the company runs this agent’s runtime.',
    );
  });

  it('turns Start off while nobody can pay', async () => {
    await open({
      readiness: aReadiness({
        payer: {
          state: 'REFUSED',
          modelAccess: 'BUDGET',
          models: [],
          reason: 'GATEWAY_NOT_CONFIGURED',
          until: null,
        },
      }),
    });
    type('[data-testid=first-message]', 'Prepare SHOP-241, please.');
    await settle();
    expect(text('[data-testid=readiness-refused]')).toContain(
      'An admin must set up model access first',
    );
    expect(text('[data-testid=readiness-state]')).toBe('Can’t start yet');
    expect(el.querySelector<HTMLButtonElement>('[data-testid=start-conversation]')!.disabled).toBe(
      true,
    );
  });

  it('shows the widening card of a new version to accept', async () => {
    await open({
      agent: anAgent({
        version: 6,
        acceptedVersion: 4,
        wideningPending: true,
        widening: aWidening(),
      }),
    });
    expect(el.querySelector('[data-testid=widening-card]')).not.toBeNull();
  });

  it('connects an account now with a token, and reads the readiness again', async () => {
    await open();
    const row = el.querySelector(`[data-testid=connect-now][data-system="${IDS.jira}"]`)!;
    row.querySelector<HTMLButtonElement>('[data-testid=connect-paste-token]')!.click();
    await settle();
    const input = row.querySelector<HTMLInputElement>('[data-testid=connect-token]')!;
    input.value = 'ann@acme.test:token';
    input.dispatchEvent(new Event('input'));
    await settle();
    row.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    const store = http.expectOne(`${API}/me/accounts/${IDS.jira}/token`);
    expect(store.request.body).toEqual({ token: 'ann@acme.test:token' });
    store.flush({});
    await settle();
    // The agent, its readiness and the accounts are read again.
    expect(http.match(`${API}/agents/${IDS.agent}/readiness`)).toHaveLength(1);
  });
});
