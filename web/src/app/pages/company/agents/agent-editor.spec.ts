import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { MockInstance } from 'vitest';
import type { Agent, Draft, ModelSubscription } from '../../../api/generated/models';
import { EDITOR_MODE_STORAGE_KEY } from '../../../shared/markdown-editor';
import {
  aChangeDraft,
  aDraft,
  aGroupSummary,
  aJiraSystem,
  aMember,
  aModelAccess,
  anAgent,
  anAgentSkill,
  anAgentTest,
  aSkillSummary,
  aSubscription,
  aSystem,
  aSystemRepository,
  aSystemTool,
  aTestCase,
  IDS,
} from '../../../testing/fixtures';
import { type Answer, Refuse, serve } from '../../../testing/serve';
import {
  fakeCurrentCompany,
  fakeNotify,
  fakeScreen,
  problem,
  provideTestHttp,
  settle,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { madeObjects } from '../drafts/drafts';
import { AgentEditor } from './agent-editor';

const API = '/api/companies/c1';

const CONFLUENCE = aSystem({
  id: 'sys-confluence',
  name: 'Confluence',
  handle: 'confluence',
  kind: 'MCP',
  oauthAvailable: false,
  app: null,
});

const TOOLS: Record<string, ReturnType<typeof aSystemTool>[]> = {
  [IDS.github]: [
    aSystemTool({ name: 'get_file_contents', title: 'Read a file', effect: 'READ' }),
    aSystemTool({ name: 'create_pull_request', title: 'Open a pull request', effect: 'WRITE' }),
  ],
  [IDS.jira]: [
    aSystemTool({ name: 'add_comment', title: 'Comment on an issue', effect: 'WRITE' }),
    aSystemTool({ name: 'transition', title: 'Move an issue', effect: 'WRITE' }),
  ],
  [CONFLUENCE.id]: [
    aSystemTool({ name: 'read_page', title: 'Read a page', effect: 'READ', fixed: false }),
    aSystemTool({ name: 'write_page', title: 'Write a page', effect: 'UNKNOWN', fixed: false }),
  ],
};

/** Alice; Bob, who owns the agent; Carol, in no group; and a member without a principal. */
const MEMBERS = [
  aMember({ principalId: IDS.alice }),
  aMember({
    userId: IDS.bobUser,
    principalId: IDS.bob,
    displayName: 'Bob Svoboda',
    email: 'bob@acme.test',
  }),
  aMember({
    userId: IDS.carolUser,
    principalId: IDS.carol,
    displayName: 'Carol Dvořák',
    email: 'carol@acme.test',
  }),
  aMember({
    userId: 'u-instance',
    principalId: null,
    displayName: 'Ivan',
    email: 'ivan@acme.test',
  }),
];

const REPOSITORIES = [
  aSystemRepository(),
  aSystemRepository({ id: IDS.docsRepo, name: 'acme/docs', url: 'https://github.com/acme/docs' }),
  aSystemRepository({ id: 'repo-web', name: 'acme/web', url: 'https://github.com/acme/web' }),
];

describe('AgentEditor', () => {
  let fixture: ComponentFixture<AgentEditor>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let navigate: MockInstance<Router['navigate']>;
  let notify: ReturnType<typeof fakeNotify>['notify'];
  /** In rem: the index, the section and what changes beside each other, or a phone's 24. */
  let screen = 90;

  /**
   * Opens the editor of `agent`, or a new one, and answers what it reads. A new one also reads
   * the gateway's models (null: no gateway, 409) and the reader's subscriptions.
   */
  async function open(
    agent: Agent | null,
    tab?: string,
    systems = [aSystem(), aJiraSystem(), CONFLUENCE],
    access: { models: string[] | null; subscriptions: ModelSubscription[] } = {
      models: null,
      subscriptions: [],
    },
    draftId?: string,
  ): Promise<void> {
    fakeScreen(screen);
    localStorage.setItem(EDITOR_MODE_STORAGE_KEY, 'markdown');
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      imports: [AgentEditor],
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany('MEMBER').provider,
        notifier.provider,
      ],
    });
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AgentEditor);
    if (agent) fixture.componentRef.setInput('agentId', agent.id);
    if (tab) fixture.componentRef.setInput('tab', tab);
    if (draftId) fixture.componentRef.setInput('draftId', draftId);
    el = fixture.nativeElement;
    await settle();
    if (agent) {
      http.expectOne(`${API}/agents/${agent.id}`).flush(agent);
    } else {
      const models = http.expectOne(`${API}/model-settings/models`);
      if (access.models)
        models.flush({
          models: access.models,
          hosting: [],
          withoutPrice: [],
          withoutPriceAllowed: [],
          decisionModels: [],
        });
      else models.flush(problem(409, 'GATEWAY_NOT_CONFIGURED'), { status: 409, statusText: 'No' });
      http
        .expectOne(`${API}/me/model-access`)
        .flush(aModelAccess({ subscriptions: access.subscriptions }));
    }
    http.expectOne((r) => r.url === `${API}/systems`).flush({ items: systems });
    http
      .expectOne((r) => r.url === `${API}/groups`)
      .flush({
        items: [
          aGroupSummary(),
          aGroupSummary({ id: 'g-everyone', name: 'Everyone', memberCount: 6 }),
        ],
      });
    http.expectOne((r) => r.url === `${API}/members`).flush({ items: MEMBERS });
    await settle();
    answerCatalogues();
    await settle();
  }

  /** The tools and repositories the editor reads for each system on the draft. */
  function answerCatalogues(): void {
    for (const req of http.match((r) => /\/systems\/[^/]+\/tools$/.test(r.url))) {
      const systemId = req.request.url.split('/')[5];
      req.flush({ items: TOOLS[systemId] ?? [] });
    }
    for (const req of http.match((r) => /\/systems\/[^/]+\/repositories$/.test(r.url))) {
      req.flush({ items: REPOSITORIES });
    }
  }

  afterEach(() => {
    http.verify();
    vi.unstubAllGlobals();
    screen = 90;
    localStorage.removeItem(EDITOR_MODE_STORAGE_KEY);
  });

  const editable = () => anAgent({ editableByMe: true });
  /** What is wrong with a field, as it says it. */
  const problemOf = (field: string) =>
    words(el.querySelector(`[data-error=${field}], [data-field=${field}] [role=alert]`));
  const click = (selector: string) => el.querySelector<HTMLElement>(selector)!.click();
  /** A menu or a panel is drawn over the page, outside of it. */
  const over = (selector: string) => document.querySelector<HTMLElement>(selector);
  const status = () => words(el.querySelector('[data-testid=save-status]'));
  /** A section's row of the index, and how it says the section stands. */
  const row = (id: string) => el.querySelector<HTMLElement>(`[data-section=${id}]`)!;
  const stands = (id: string) => words(row(id))!;
  async function go(id: string): Promise<void> {
    row(id).click();
    await settle();
  }
  /** The section the page shows. */
  const openSection = () =>
    el
      .querySelector('[data-testid=agent-editor] section[aria-labelledby$="-title"]')
      ?.getAttribute('data-testid')
      ?.replace('editor-', '');
  /** In "What it may use": the systems whose tools and repositories show. */
  const openSystems = () =>
    [...el.querySelectorAll('[id^="system-body-"]')].map((e) => e.id.replace('system-body-', ''));
  const changes = (root: ParentNode = el) =>
    [...root.querySelectorAll('[data-change]')].map((li) => words(li));
  /** Picks what the agent may do with a tool, in the menu of its row. */
  async function choose(systemId: string, tool: string, choice: string): Promise<void> {
    click(`[data-system="${systemId}"] [data-tool=${tool}] [data-testid=tool-choice]`);
    await settle();
    over(`[data-testid=${choice}]`)!.click();
    await settle();
  }
  /** Save, and in the panel that says what it changes, Save again. */
  async function save(): Promise<void> {
    click('[data-testid=save-agent]');
    await settle();
    over('[data-testid=confirm-save]')!.click();
    await settle();
  }
  function pick(select: string, value: string): void {
    const element = el.querySelector<HTMLSelectElement>(select)!;
    element.value = value;
    element.dispatchEvent(new Event('change'));
  }
  async function create(): Promise<void> {
    click('[data-testid=save-agent]');
    await settle();
  }
  const picker = () => over('[data-testid=system-picker]');
  async function openPicker(): Promise<void> {
    click('[data-testid=add-system]');
    await settle();
  }
  const pickerNames = () =>
    [...(picker()?.querySelectorAll('[data-add-system]') ?? [])].map((b) => words(b));
  async function addSystem(id: string): Promise<void> {
    await openPicker();
    over(`[data-add-system="${id}"]`)!.click();
    // Its tools, then a code host's repositories, which the editor reads once it is on the draft.
    await settle();
    answerCatalogues();
    await settle();
    answerCatalogues();
    await settle();
  }

  /**
   * Each widening case of the plan (§4.3, §8), made through the page as a person would: beside the
   * open section and in the Save panel it stands as what lets the agent do more.
   */
  const WIDENING: [string, string, () => Promise<void>, string][] = [
    [
      'a new system',
      'reach',
      () => addSystem(CONFLUENCE.id),
      'Confluence, new: 2 tools, one asks first',
    ],
    [
      'a new tool',
      'reach',
      async () => {
        click(`#system-toggle-${IDS.jira}`);
        await settle();
        click(`[data-system="${IDS.jira}"] [data-testid=show-more-tools]`);
        await settle();
        click(`[data-system="${IDS.jira}"] [data-add-tool=transition]`);
      },
      'Jira · Move an issue: Asks first, new',
    ],
    [
      'a tool from "Asks first" to "Allowed"',
      'reach',
      () => choose(IDS.github, 'create_pull_request', 'choose-ALLOW'),
      'GitHub · Open a pull request: Allowed, it asked before',
    ],
    [
      'a new repository',
      'reach',
      async () => click('[data-repository=repo-web] input[type=checkbox]'),
      'acme/web: read-only, new',
    ],
    [
      'a repository from read-only to read and write',
      'reach',
      async () => pick(`#access-${IDS.shopRepo}`, 'WRITE'),
      'acme/shop: read and write, it was read-only',
    ],
    [
      'a new network host',
      'reach',
      async () => {
        click('[data-testid=add-host]');
        await settle();
        typeInto(over('#new-host'), 'PyPI.org');
        over('[data-testid=save-host]')!.click();
      },
      'pypi.org, new',
    ],
    [
      'the instructions, where it can act (ADR-0103)',
      'instructions',
      async () => typeInto(el.querySelector('#agent-instructions'), 'Answer in German.'),
      'Instructions, 1 line',
    ],
  ];

  it.each(WIDENING)('names %s before the Save', async (_, section, act, change) => {
    await open(editable());
    expect(changes()).toEqual([]);
    await go(section);
    await act();
    await settle();
    expect(status()).toBe('1 change, not saved');
    expect(changes()).toEqual([`Does more: ${change}`]);
    expect(words(el.querySelector('[data-testid=widening-sentence]'))).toBe(
      'People keep version 4 until they accept what lets it do more.',
    );
    click('[data-testid=save-agent]');
    await settle();
    const panel = over('[data-testid=save-panel]')!;
    expect(words(panel.querySelector('h2'))).toBe('Save version 5?');
    expect(words(panel.querySelector('[data-testid=widening-notice]'))).toBe(
      'It may do more than before. People keep version 4 until they accept this one. What you take away is gone from their next turn.',
    );
    expect(changes(panel)).toEqual([`Does more: ${change}`]);
  });

  const NOT_WIDENING: [string, string, () => Promise<void>, string[], string][] = [
    [
      'the name and description',
      'who',
      async () => {
        typeInto(el.querySelector('#agent-name'), 'Analyst');
        typeInto(el.querySelector('#agent-description'), 'Writes briefs.');
      },
      ['Name: Analyst', 'Description'],
      'Save version 5',
    ],
    [
      'the sharing',
      'sharing',
      async () => click('[data-group=g-everyone] input'),
      ['Shared with Everyone'],
      // It makes no version.
      'Save',
    ],
    [
      'a tool from "Allowed" to "Asks first"',
      'reach',
      () => choose(IDS.github, 'get_file_contents', 'choose-ASK'),
      ['GitHub · Read a file: Asks first, it was allowed'],
      'Save version 5',
    ],
    [
      'a removed tool',
      'reach',
      () => choose(IDS.github, 'get_file_contents', 'remove-tool'),
      ['GitHub · Read a file removed'],
      'Save version 5',
    ],
    [
      'a removed host',
      'reach',
      async () => click('[data-host="registry.npmjs.org"] button'),
      ['registry.npmjs.org removed'],
      'Save version 5',
    ],
  ];

  it.each(NOT_WIDENING)('says nothing of widening for %s', async (_, section, act, items, save) => {
    await open(editable());
    await go(section);
    await act();
    await settle();
    expect(changes()).toEqual(items);
    expect(el.querySelector('[data-more]')).toBeNull();
    expect(words(el.querySelector('[data-testid=save-agent]'))).toBe(save);
    click('[data-testid=save-agent]');
    await settle();
    expect(over('[data-testid=widening-notice]')).toBeNull();
  });

  it('says nothing of widening for the instructions of an agent that cannot act', async () => {
    await open(anAgent({ editableByMe: true, systems: [], repositories: [], hosts: [] }));
    await go('instructions');
    typeInto(el.querySelector('#agent-instructions'), 'Answer in German.');
    await settle();
    expect(changes()).toEqual(['Instructions, 1 line']);
    expect(words(el.querySelector('[data-testid=widening-sentence]'))).toBe(
      'It applies from everyone’s next turn.',
    );
  });

  it('sends only the changed sections, in order, and opens the agent', async () => {
    await open(editable());
    await go('instructions');
    typeInto(el.querySelector('#agent-instructions'), 'Answer in German.');
    await go('reach');
    click('[data-repository=repo-web] input[type=checkbox]');
    await go('sharing');
    click('[data-group=g-everyone] input');
    await settle();
    // Two parts of its definition change, so two versions are made; the sharing makes none.
    expect(words(el.querySelector('[data-testid=save-agent]'))).toBe('Save version 6');
    await save();

    const about = http.expectOne({ method: 'PATCH', url: `${API}/agents/${IDS.agent}` });
    expect(about.request.body).toEqual({ instructions: 'Answer in German.' });
    about.flush(anAgent({ editableByMe: true, version: 5, instructions: 'Answer in German.' }));
    await settle();
    const repos = http.expectOne({ method: 'PUT', url: `${API}/agents/${IDS.agent}/repositories` });
    expect(
      repos.request.body.repositories.map((r: { repositoryId: string }) => r.repositoryId),
    ).toEqual([IDS.shopRepo, IDS.docsRepo, 'repo-web']);
    repos.flush(anAgent({ editableByMe: true, version: 6 }));
    await settle();
    const shares = http.expectOne({ method: 'PUT', url: `${API}/agents/${IDS.agent}/shares` });
    expect(shares.request.body).toEqual({
      groupIds: [IDS.analysts, 'g-everyone'],
      principalIds: [],
    });
    shares.flush(anAgent({ editableByMe: true, version: 6 }));
    await settle();

    expect(notify.success).toHaveBeenCalledWith('Business analyst saved', 'Version 6.');
    expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'agents', IDS.agent]);
  });

  it('tries the change on test cases before it is saved, once its fields hold (ADR-0138)', async () => {
    await open(editable());
    await go('instructions');
    typeInto(el.querySelector('#agent-instructions'), 'Answer in German.');
    await go('who');
    typeInto(el.querySelector('#agent-name'), '');
    await go('instructions');
    click('[data-testid=try-on-tests]');
    await settle();
    // A name Save would refuse is refused here too: its section opens, and no test.
    expect(openSection()).toBe('who');
    expect(problemOf('name')).toBe('Enter a name.');
    http.expectNone(`${API}/agents/${IDS.agent}/test-cases`);

    typeInto(el.querySelector('#agent-name'), 'Business analyst');
    await settle();
    click('[data-testid=try-on-tests]');
    await settle();
    http
      .expectOne(`${API}/agents/${IDS.agent}/test-cases`)
      .flush({ items: [aTestCase()], limit: 50 });
    await settle();
    expect(navigate).toHaveBeenLastCalledWith([], {
      queryParams: { tab: 'tests', system: null },
      queryParamsHandling: 'merge',
      replaceUrl: false,
    });
    expect(document.activeElement?.id).toBe('test-cases-title');
    expect(el.querySelector('[data-testid=test-runs-on]')?.textContent).toContain(
      'Runs your unsaved change of the instructions. Nothing is saved',
    );
    click('#pick-case-1');
    await settle();
    click('[data-testid=run-tests]');
    await settle();
    const start = http.expectOne({ method: 'POST', url: `${API}/agents/${IDS.agent}/tests` });
    expect(start.request.body).toEqual({
      caseIds: ['case-1'],
      change: { instructions: 'Answer in German.' },
    });
    start.flush({ id: 'batch-1', tests: [anAgentTest({ state: 'RUNNING' })] });
    await settle();
    // Its back arrow leads to the editor, where the change waits for its Save still.
    expect(el.querySelector('a[aria-label="Back to the editor"]')?.getAttribute('href')).toBe(
      `/c/c1/agents/${IDS.agent}/edit`,
    );
  });

  it('shares it with a person in no group, listing neither its owner nor a non-member', async () => {
    await open(editable(), 'sharing');
    const people = () =>
      [...el.querySelectorAll<HTMLElement>('[data-testid=sharing-people] [data-person]')].map(
        (li) => li.dataset['person'],
      );
    expect(people()).toEqual([IDS.alice, IDS.carol]);
    typeInto(el.querySelector('#sharing-find'), 'CAROL@');
    await settle();
    expect(people()).toEqual([IDS.carol]);
    click(`[data-person="${IDS.carol}"] input`);
    await settle();
    expect(changes()).toEqual(['Shared with Carol Dvořák']);
    await save();

    const shares = http.expectOne({ method: 'PUT', url: `${API}/agents/${IDS.agent}/shares` });
    expect(shares.request.body).toEqual({ groupIds: [IDS.analysts], principalIds: [IDS.carol] });
    shares.flush(
      anAgent({
        editableByMe: true,
        memberShares: [{ principalId: IDS.carol, userId: IDS.carolUser, name: 'Carol Dvořák' }],
      }),
    );
    await settle();
    expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'agents', IDS.agent]);
  });

  it('puts a refused person on the sharing', async () => {
    await open(editable(), 'sharing');
    click(`[data-person="${IDS.carol}"] input`);
    await settle();
    await save();
    http
      .expectOne({ method: 'PUT', url: `${API}/agents/${IDS.agent}/shares` })
      .flush(
        problem(400, 'VALIDATION_FAILED', 'The principal p-carol is not a member of this company'),
        {
          status: 400,
          statusText: 'Refused',
        },
      );
    await settle();
    expect(problemOf('shares')).toContain('not a member');
  });

  it('sends chosenForEffect only for a mode the owner picked', async () => {
    await open(editable(), 'reach');
    await choose(IDS.github, 'create_pull_request', 'choose-ALLOW');
    await save();
    const req = http.expectOne({ method: 'PUT', url: `${API}/agents/${IDS.agent}/systems` });
    expect(req.request.body).toEqual({
      systems: [
        {
          systemId: IDS.github,
          tools: [
            { name: 'get_file_contents', mode: 'ALLOW' },
            { name: 'create_pull_request', mode: 'ALLOW', chosenForEffect: 'WRITE' },
          ],
        },
        { systemId: IDS.jira, tools: [{ name: 'add_comment', mode: 'ALLOW' }] },
      ],
    });
    req.flush(anAgent({ editableByMe: true, version: 5 }));
    await settle();
  });

  it('confirms "Allowed" for a tool that now writes in one save, naming the widening', async () => {
    const agent = anAgent({ editableByMe: true });
    agent.systems[0].tools[0] = {
      ...agent.systems[0].tools[0],
      effect: 'WRITE',
      chosenForEffect: 'READ',
    };
    await open(agent, 'reach');
    const tool = () =>
      el.querySelector<HTMLElement>(`[data-system="${IDS.github}"] [data-tool=get_file_contents]`)!;
    expect(words(tool().querySelector('[data-testid=asks-since-it-writes]'))).toBe(
      'It was allowed while it only read. It writes now, so it asks until you allow it again.',
    );
    expect(tool().querySelector('[data-mode=ASK]')).not.toBeNull();
    expect(changes()).toEqual([]);

    await choose(IDS.github, 'get_file_contents', 'choose-ALLOW');
    expect(tool().querySelector('[data-testid=asks-since-it-writes]')).toBeNull();
    expect(changes()).toEqual(['Does more: GitHub · Read a file: Allowed, it asked before']);
    await save();
    const req = http.expectOne({ method: 'PUT', url: `${API}/agents/${IDS.agent}/systems` });
    expect(req.request.body.systems[0].tools[0]).toEqual({
      name: 'get_file_contents',
      mode: 'ALLOW',
      chosenForEffect: 'WRITE',
    });
    req.flush(anAgent({ editableByMe: true, version: 5 }));
    await settle();
  });

  it('puts a refused section’s problem on its field, and says what was saved', async () => {
    await open(editable());
    typeInto(el.querySelector('#agent-name'), 'Analyst');
    await go('reach');
    await choose(IDS.github, 'create_pull_request', 'choose-ALLOW');
    await save();
    http
      .expectOne({ method: 'PATCH', url: `${API}/agents/${IDS.agent}` })
      .flush(anAgent({ editableByMe: true, name: 'Analyst', version: 5 }));
    await settle();
    http
      .expectOne({ method: 'PUT', url: `${API}/agents/${IDS.agent}/systems` })
      .flush(problem(400, 'UNKNOWN_TOOL', 'The system GitHub does not serve the tool x'), {
        status: 400,
        statusText: 'Bad Request',
      });
    await settle();
    expect(problemOf('systems')).toContain(
      'This tool is not offered here. The system GitHub does not serve the tool x.',
    );
    expect(el.querySelector('[data-testid=editor-error]')?.textContent).toContain(
      'Saved: name, instructions and how it runs. Not saved yet: systems and tools',
    );
    // The name is saved now; only the tool remains to save.
    expect(changes()).toEqual([
      'Does more: GitHub · Open a pull request: Allowed, it asked before',
    ]);
    expect(stands('reach')).toContain('Has a problem');
    expect(over('[data-testid=save-panel]')).toBeNull();
    expect(navigate).not.toHaveBeenCalledWith(['/c', 'c1', 'agents', IDS.agent]);
  });

  it('says a refused tool where it stands, by the names in details', async () => {
    await open(editable(), 'reach');
    await choose(IDS.github, 'create_pull_request', 'choose-ALLOW');
    await save();
    http.expectOne({ method: 'PUT', url: `${API}/agents/${IDS.agent}/systems` }).flush(
      {
        ...problem(400, 'UNKNOWN_TOOL', 'The system sys-github does not serve the tool x'),
        details: { systemId: IDS.github, tool: 'create_pull_request' },
      },
      { status: 400, statusText: 'Bad Request' },
    );
    await settle();
    expect(openSection()).toBe('reach');
    expect(openSystems()).toContain(IDS.github);
    const card = el.querySelector(`[data-system="${IDS.github}"]`)!;
    expect(card.querySelector('[data-error-at]')?.textContent?.trim()).toBe(
      'GitHub no longer offers “Open a pull request”, or it is switched off: remove it, then save again.',
    );
    expect(card.querySelector('[data-error-tool]')?.getAttribute('data-tool')).toBe(
      'create_pull_request',
    );
    expect(el.querySelectorAll('[data-error=systems]')).toHaveLength(1);
    // Removing the tool clears what pointed at it.
    await choose(IDS.github, 'create_pull_request', 'remove-tool');
    expect(el.querySelector('[data-error-at]')).toBeNull();
  });

  it('says a refused repository under its row', async () => {
    await open(editable(), 'reach');
    click('[data-repository=repo-web] input[type=checkbox]');
    await settle();
    await save();
    http
      .expectOne({ method: 'PUT', url: `${API}/agents/${IDS.agent}/repositories` })
      .flush(
        { ...problem(400, 'SYSTEM_NOT_ON_AGENT'), details: { repositoryId: 'repo-web' } },
        { status: 400, statusText: 'Bad Request' },
      );
    await settle();
    expect(
      el.querySelector('[data-repository=repo-web] + [data-error-at]')?.textContent?.trim(),
    ).toBe(
      'acme/web is not on a code host the agent lists: add its system under What it may use first.',
    );
    expect(el.querySelectorAll('[data-error=repositories]')).toHaveLength(1);
    // The page opens "What it may use", on the repository's system.
    expect(openSection()).toBe('reach');
    expect(openSystems()).toContain(IDS.github);
  });

  it('creates a new agent in one call, as version 1', async () => {
    await open(null);
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('New agent');
    expect(status()).toBe('Private to you until you share it');
    typeInto(el.querySelector('#agent-name'), 'Release notes');
    await go('reach');
    expect(el.querySelector('[data-testid=no-systems]')).not.toBeNull();
    await addSystem(IDS.jira);
    // The picker closes on the system it added, whose tools show.
    expect(picker()).toBeNull();
    expect(openSystems()).toEqual([IDS.jira]);
    expect(el.querySelector('[data-testid=no-systems]')).toBeNull();
    await openPicker();
    expect(over(`[data-add-system="${IDS.jira}"]`)).toBeNull();
    await go('sharing');
    click('[data-group=g-analysts] input');
    await settle();
    expect(status()).toBe('');
    // Nobody has a version of it yet: it is made at once.
    await create();
    expect(over('[data-testid=save-panel]')).toBeNull();

    const req = http.expectOne({ method: 'POST', url: `${API}/agents` });
    expect(req.request.body).toEqual({
      name: 'Release notes',
      handle: null,
      description: null,
      instructions: null,
      runtimes: ['CLAUDE_CODE'],
      memoryAllowed: true,
      systems: [
        {
          systemId: IDS.jira,
          tools: [
            { name: 'add_comment', mode: 'ASK' },
            { name: 'transition', mode: 'ASK' },
          ],
        },
      ],
      repositories: [],
      hosts: [],
      shareGroupIds: [IDS.analysts],
      sharePrincipalIds: [],
    });
    req.flush(anAgent({ id: 'a-new', name: 'Release notes', version: 1 }));
    await settle();
    expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'agents', 'a-new']);
  });

  it('keeps the runtimes in place as one is checked or made the default', async () => {
    await open(null, 'runs');
    const order = () =>
      [...el.querySelectorAll<HTMLElement>('[data-runtime]')].map((li) => li.dataset['runtime']);
    const runtime = (id: string) => el.querySelector<HTMLElement>(`[data-runtime=${id}]`)!;
    const before = order();
    expect(before).toEqual(['CLAUDE_CODE', 'CODEX', 'OPENCODE', 'PI']);
    expect(runtime('CLAUDE_CODE').textContent).toContain('Default');

    click('[data-runtime=PI] input');
    await settle();
    expect(order()).toEqual(before);
    runtime('PI').querySelector('button')!.click();
    await settle();
    expect(order()).toEqual(before);
    expect(runtime('PI').textContent).toContain('Default');
    expect(runtime('CLAUDE_CODE').querySelector('button')?.textContent).toContain('Make default');

    await go('who');
    typeInto(el.querySelector('#agent-name'), 'Analyst');
    await settle();
    await create();
    const req = http.expectOne({ method: 'POST', url: `${API}/agents` });
    expect(req.request.body.runtimes).toEqual(['PI', 'CLAUDE_CODE']);
    req.flush(anAgent({ id: 'a-new', name: 'Analyst', version: 1 }));
    await settle();
  });

  it.each([
    ['DUPLICATE_AGENT_NAME', 409, 'name', 'An agent with this name already exists.'],
    ['DUPLICATE_AGENT_HANDLE', 409, 'handle', 'Another agent already has this handle.'],
    ['PERSONAL_SYSTEM', 400, 'systems', 'A personal MCP server serves only its owner'],
    ['SYSTEM_NOT_ON_AGENT', 400, 'repositories', 'The agent does not use this system.'],
  ] as const)('puts %s on its field', async (code, status, field, text) => {
    await open(null);
    typeInto(el.querySelector('#agent-name'), 'Analyst');
    await settle();
    click('[data-testid=save-agent]');
    await settle();
    http
      .expectOne({ method: 'POST', url: `${API}/agents` })
      .flush(problem(status, code), { status, statusText: 'Refused' });
    await settle();
    expect(problemOf(field)).toContain(text);
    expect(el.querySelector('[data-testid=editor-error]')).toBeNull();
  });

  it("starts a new agent on the runtime the company's models suit, until the person picks", async () => {
    await open(null, 'runs', undefined, {
      models: ['gemini-2.5-pro', 'mistral-large'],
      subscriptions: [aSubscription()],
    });
    expect(el.querySelector('[data-runtime=PI]')?.textContent).toContain('Default');
    expect(el.querySelector<HTMLInputElement>('[data-runtime=CLAUDE_CODE] input')!.checked).toBe(
      false,
    );
    expect(el.querySelector('[data-testid=runtime-reason]')?.textContent?.trim()).toBe(
      "pi is the default: your company's gateway serves other providers' models, which pi works with.",
    );

    click('[data-runtime=CLAUDE_CODE] input');
    await settle();
    expect(el.querySelector('[data-testid=runtime-reason]')).toBeNull();
    await go('who');
    typeInto(el.querySelector('#agent-name'), 'Analyst');
    await settle();
    click('[data-testid=save-agent]');
    await settle();
    const req = http.expectOne({ method: 'POST', url: `${API}/agents` });
    expect(req.request.body.runtimes).toEqual(['PI', 'CLAUDE_CODE']);
    req.flush(anAgent({ id: 'a-new', name: 'Analyst', version: 1 }));
    await settle();
  });

  it('sets the time limit of a turn, checks it, and says the default', async () => {
    await open(editable(), 'runs');
    const input = el.querySelector<HTMLInputElement>('#agent-turn-time-limit')!;
    expect(input.value).toBe('');
    expect(input.placeholder).toBe('Default: 60');
    typeInto(input, '3');
    await settle();
    click('[data-testid=save-agent]');
    await settle();
    expect(problemOf('turnTimeLimitMinutes')).toContain('Enter 5 to 1440 minutes');
    expect(over('[data-testid=save-panel]')).toBeNull();

    typeInto(input, '240');
    await settle();
    expect(changes()).toEqual(['Time limit of a turn: 240 minutes']);
    await save();
    const about = http.expectOne({ method: 'PATCH', url: `${API}/agents/${IDS.agent}` });
    expect(about.request.body).toEqual({ turnTimeLimitMinutes: 240 });
    about.flush(anAgent({ editableByMe: true, version: 5, turnTimeLimitMinutes: 240 }));
    await settle();
    expect(notify.success).toHaveBeenCalledWith('Business analyst saved', 'Version 5.');
  });

  it('lets the agent notify people, off until its editor allows it (ADR-0133)', async () => {
    await open(editable(), 'runs');
    const toggle = el.querySelector<HTMLInputElement>('#agent-notifications-allowed')!;
    expect(toggle.checked).toBe(false);
    toggle.click();
    await settle();
    // It is no widening, which its people would accept first.
    expect(changes()).toEqual(['Notifications: allowed']);
    await save();
    const about = http.expectOne({ method: 'PATCH', url: `${API}/agents/${IDS.agent}` });
    expect(about.request.body).toEqual({ notificationsAllowed: true });
    about.flush(anAgent({ editableByMe: true, version: 5, notificationsAllowed: true }));
    await settle();
    expect(notify.success).toHaveBeenCalledWith('Business analyst saved', 'Version 5.');
  });

  it('chooses a level of isolation the hosts report, saying what it costs first (ADR-0113)', async () => {
    const isolation = {
      setting: 'AUTOMATIC' as const,
      level: 'MACHINE' as const,
      offered: ['MACHINE' as const, 'CONTAINER' as const],
      chosenUnavailable: false,
      outsideStarts: false,
      containerWarning: false,
    };
    await open(anAgent({ editableByMe: true, isolation }), 'runs');
    const select = el.querySelector<HTMLSelectElement>('#agent-isolation-select')!;
    expect([...select.options].map((o) => o.textContent?.trim())).toEqual([
      'Automatic: the strongest level your company’s hosts report (now: machine)',
      'Only hosts that report machine',
      'Only hosts that report container',
    ]);
    expect(el.querySelector('[data-testid=agent-isolation-warning]')).toBeNull();
    select.value = 'CONTAINER';
    select.dispatchEvent(new Event('change'));
    await settle();
    expect(words(el.querySelector('[data-testid=agent-isolation-warning]'))).toContain(
      'start a new session of the runtime on their next turn',
    );
    await save();
    const about = http.expectOne({ method: 'PATCH', url: `${API}/agents/${IDS.agent}` });
    expect(about.request.body).toEqual({ isolation: 'CONTAINER' });
    about.flush(
      anAgent({
        editableByMe: true,
        version: 5,
        isolation: { ...isolation, setting: 'CONTAINER' },
      }),
    );
    await settle();
  });

  it('offers no choice of isolation where the hosts report one level', async () => {
    await open(
      anAgent({
        editableByMe: true,
        isolation: {
          setting: 'AUTOMATIC',
          level: 'CONTAINER',
          offered: ['CONTAINER'],
          chosenUnavailable: false,
          outsideStarts: false,
          containerWarning: false,
        },
      }),
      'runs',
    );
    expect(el.querySelector('[data-testid=agent-isolation]')).toBeNull();
  });

  it('checks the name and handle before it sends anything', async () => {
    await open(null);
    typeInto(el.querySelector('#agent-handle'), '-bad-');
    await settle();
    click('[data-testid=save-agent]');
    await settle();
    expect(problemOf('name')).toContain('Enter a name.');
    expect(problemOf('handle')).toContain('lower-case letters');
  });

  it('finds a system to add by its name or kind', async () => {
    await open(null, 'reach');
    await openPicker();
    // By name, as people know them.
    expect(pickerNames()).toEqual(['Confluence MCP server', 'GitHub GitHub', 'Jira Jira Cloud']);
    typeInto(over('#system-find'), 'jira');
    await settle();
    expect(pickerNames()).toEqual(['Jira Jira Cloud']);
    typeInto(over('#system-find'), 'mcp');
    await settle();
    expect(pickerNames()).toEqual(['Confluence MCP server']);
    typeInto(over('#system-find'), 'nothing like it');
    await settle();
    expect(words(over('[data-testid=no-system-matches]'))).toBe(
      'No system you can add matches “nothing like it”.',
    );
  });

  it('says when no system is left to add', async () => {
    await open(editable(), 'reach', [aSystem(), aJiraSystem()]);
    await openPicker();
    expect(words(over('[data-testid=no-system-matches]'))).toBe(
      'It uses every system of the company.',
    );
    expect(over('#system-find')).toBeNull();
  });

  it('refuses a host the server would refuse, before adding it', async () => {
    await open(editable(), 'reach');
    click('[data-testid=add-host]');
    await settle();
    typeInto(over('#new-host'), 'https://pypi.org/simple');
    over('[data-testid=save-host]')!.click();
    await settle();
    expect(over('[data-field=new-host] [role=alert]')?.textContent).toContain('without a scheme');
    expect(changes()).toEqual([]);
  });

  it('shows one section beside the index, which says what each holds', async () => {
    await open(editable());
    expect(openSection()).toBe('who');
    expect(row('who').getAttribute('aria-current')).toBe('true');
    expect(
      [...el.querySelectorAll<HTMLElement>('[data-testid=section-index] [data-section]')].map((r) =>
        words(r),
      ),
    ).toEqual([
      'Name and description @ba',
      'Instructions 10 words',
      'Skills None',
      'What it may use GitHub, Jira, one host',
      'Whom you share it with Analysts',
      'How it runs Claude Code or Codex, 60 minutes, memory',
    ]);

    await go('reach');
    expect(openSection()).toBe('reach');
    expect(row('reach').getAttribute('aria-current')).toBe('true');
    // The index stays where it is, so the address only names another section.
    expect(navigate).toHaveBeenLastCalledWith([], {
      queryParams: { tab: 'reach', system: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
    // Its first system shows its tools; each row opens and closes on its own.
    expect(openSystems()).toEqual([IDS.github]);
    const toggle = (id: string) => el.querySelector<HTMLElement>(`#system-toggle-${id}`)!;
    expect(toggle(IDS.github).getAttribute('aria-expanded')).toBe('true');
    expect(toggle(IDS.jira).getAttribute('aria-expanded')).toBe('false');
    toggle(IDS.jira).click();
    await settle();
    expect(openSystems()).toEqual([IDS.github, IDS.jira]);
    toggle(IDS.github).click();
    await settle();
    expect(openSystems()).toEqual([IDS.jira]);
    // Each says what it holds.
    expect(words(toggle(IDS.github))).toBe('GitHub 2 tools, one asks first · 2 repositories');
    expect(words(toggle(IDS.jira))).toBe('Jira 1 tool');
    expect(el.querySelector('[data-host="registry.npmjs.org"]')).not.toBeNull();
  });

  it('marks in the index what changed, and shows what the instructions say now', async () => {
    await open(editable(), 'instructions');
    expect(el.querySelector('#instructions-view')).toBeNull();
    typeInto(el.querySelector('#agent-instructions'), 'Answer in German.');
    await settle();
    expect(stands('instructions')).toBe('Instructions Changed · 3 words');
    click('#instructions-view-changes');
    await settle();
    expect(words(el.querySelector('app-instructions-diff'))).toContain('Answer in German.');
    expect(el.querySelector('#agent-instructions')).toBeNull();
  });

  it('asks before it discards a change, and leaves at once without one', async () => {
    await open(editable());
    expect(el.querySelector('[data-testid=cancel-edit]')?.getAttribute('href')).toBe(
      `/c/c1/agents/${IDS.agent}`,
    );
    expect(el.querySelector<HTMLButtonElement>('[data-testid=save-agent]')!.disabled).toBe(true);
    typeInto(el.querySelector('#agent-name'), 'Analyst');
    await settle();
    click('[data-testid=discard]');
    await settle();
    expect(words(over('[data-testid=discard-dialog]'))).toContain(
      'Business analyst stays as it is. 1 change is lost.',
    );
    over('[data-testid=confirm-discard]')!.click();
    await settle();
    expect(navigate).toHaveBeenLastCalledWith(['/c', 'c1', 'agents', IDS.agent]);
  });

  it('says what a new agent still needs, and opens the section of a problem', async () => {
    await open(null);
    expect(stands('who')).toBe('Name and description Needs a name');
    expect(stands('instructions')).toBe('Instructions None yet');
    expect(stands('reach')).toBe('What it may use Only its workspace');
    expect(stands('sharing')).toBe('Whom you share it with Private to you');

    await go('sharing');
    click('[data-group=g-analysts] input');
    await settle();
    expect(stands('sharing')).toBe('Whom you share it with Analysts');
    await go('reach');
    await addSystem(IDS.github);
    expect(stands('reach')).toBe('What it may use No repository yet · GitHub');

    // Created without a name: its section opens, says so, and the name takes the focus.
    await create();
    await settle();
    expect(openSection()).toBe('who');
    expect(stands('who')).toContain('Has a problem');
    expect(document.activeElement?.id).toBe('agent-name');
  });

  describe('on a phone', () => {
    beforeEach(() => (screen = 24));

    it('shows the index first, then a section or a system on a screen of its own', async () => {
      await open(editable());
      expect(el.querySelector('h1')?.textContent?.trim()).toBe('Edit Business analyst');
      expect(status()).toBe('No changes');
      expect(openSection()).toBeUndefined();

      await go('reach');
      expect(el.querySelector('[data-testid=section-index]')).toBeNull();
      expect(el.querySelector('h1')?.textContent?.trim()).toBe('What it may use');
      expect(document.activeElement?.id).toBe('reach-title');
      expect(el.querySelector('a[aria-label="Back to all sections"]')).not.toBeNull();
      // So that the phone's way back leads to the index.
      expect(navigate).toHaveBeenLastCalledWith([], {
        queryParams: { tab: 'reach', system: null },
        queryParamsHandling: 'merge',
        replaceUrl: false,
      });

      click(`[data-system="${IDS.github}"] button`);
      await settle();
      expect(el.querySelector('h1')?.textContent?.trim()).toBe('GitHub');
      expect(
        [...el.querySelectorAll('app-editor-system app-row-group')].map((g) =>
          words(g.querySelector('h2')),
        ),
      ).toEqual(['Writes 1', 'Reads 1', 'Repositories it works in 2']);

      // What a tool may do is picked on a sheet.
      click('[data-tool=create_pull_request] [data-testid=tool-choice]');
      await settle();
      over('[data-testid=choose-TWO]')!.click();
      await settle();
      expect(words(el.querySelector('[data-tool=create_pull_request] [data-effect]'))).toBe(
        'It asked before',
      );
      expect(status()).toBe('Business analyst · 1 change, not saved');
      click('[data-testid=remove-system]');
      await settle();
      expect(el.querySelector('h1')?.textContent?.trim()).toBe('What it may use');
      expect(el.querySelector(`[data-system="${IDS.github}"]`)).toBeNull();
    });

    it('opens a system it adds', async () => {
      await open(editable(), 'reach');
      await addSystem(CONFLUENCE.id);
      expect(el.querySelector('h1')?.textContent?.trim()).toBe('Confluence');
    });

    it('opens the system of a tool a save was refused for', async () => {
      await open(editable(), 'reach');
      click(`[data-system="${IDS.github}"] button`);
      await settle();
      click('[data-tool=create_pull_request] [data-testid=tool-choice]');
      await settle();
      over('[data-testid=choose-ALLOW]')!.click();
      await settle();
      await save();
      http.expectOne({ method: 'PUT', url: `${API}/agents/${IDS.agent}/systems` }).flush(
        {
          ...problem(400, 'UNKNOWN_TOOL', 'The system sys-github does not serve the tool x'),
          details: { systemId: IDS.github, tool: 'create_pull_request' },
        },
        { status: 400, statusText: 'Bad Request' },
      );
      await settle();
      expect(el.querySelector('h1')?.textContent?.trim()).toBe('GitHub');
      expect(words(el.querySelector('[data-error-at]'))).toContain(
        'GitHub no longer offers “Open a pull request”',
      );
    });
  });

  it('says who may edit an agent the reader may not', async () => {
    await open(anAgent({ editableByMe: false }));
    expect(el.querySelector('[data-testid=not-editable]')?.textContent).toContain(
      'Only its owner and the company’s admins can change it.',
    );
    expect(el.querySelector('[data-testid=agent-editor]')).toBeNull();
  });

  describe('its skills (ADR-0064)', () => {
    const WIKI = 'sk-ask-the-wiki';
    /** Pins write-jira-ticket at 2 of 3, and keeps ask-the-wiki, deleted from the library. */
    const withSkills = () =>
      anAgent({
        editableByMe: true,
        skills: [
          anAgentSkill({
            skillId: WIKI,
            name: 'ask-the-wiki',
            description: 'Finds the answer in the wiki.',
            version: 1,
            latestVersion: 1,
            deleted: true,
          }),
          anAgentSkill(),
        ],
      });
    const LIBRARY = [
      aSkillSummary(),
      aSkillSummary({
        id: IDS.otherSkill,
        name: 'release-notes',
        description: 'Writes the release notes of a version.',
        latestVersion: 1,
      }),
    ];
    /** The library, which the editor reads once the Skills section opens. */
    const answerLibrary = () =>
      http.expectOne((r) => r.url === `${API}/skills`).flush({ items: LIBRARY });
    const skillRow = (id: string) => el.querySelector<HTMLElement>(`[data-skill="${id}"]`)!;

    it('reads the library only once the section opens, and says what it holds', async () => {
      await open(withSkills());
      http.expectNone((r) => r.url === `${API}/skills`);
      expect(stands('skills')).toBe('Skills 2, one has an update');
      await go('skills');
      answerLibrary();
      await settle();
      expect(openSection()).toBe('skills');
      // What the agent has already is not offered again.
      expect(
        [...el.querySelectorAll<HTMLElement>('[data-add-skill]')].map((b) => b.dataset['addSkill']),
      ).toEqual([IDS.otherSkill]);
      // A deleted skill stays as it is pinned, and cannot move.
      expect(words(skillRow(WIKI).querySelector('[data-testid=skill-deleted]'))).toBe(
        'Deleted from the library: it keeps version 1. Once removed, it cannot come back.',
      );
      expect(skillRow(WIKI).querySelector('select')).toBeNull();
      expect(
        [...skillRow(IDS.skill).querySelectorAll('option')].map((o) => o.textContent?.trim()),
      ).toEqual(['v3', 'v2', 'v1']);
    });

    it('updates a pin, adds a skill and saves the whole list, a widening where it can act', async () => {
      await open(withSkills(), 'skills');
      answerLibrary();
      await settle();
      expect(openSection()).toBe('skills');

      skillRow(IDS.skill).querySelector<HTMLElement>('[data-testid=update-skill]')!.click();
      click(`[data-add-skill="${IDS.otherSkill}"]`);
      await settle();
      expect(words(skillRow(IDS.skill).querySelector('[data-testid=skill-moved]'))).toContain('v2');
      expect(words(skillRow(IDS.otherSkill).querySelector('[data-testid=skill-new]'))).toContain(
        'New',
      );
      // The agent can act: a moved pin and a new skill wait for acceptance (ADR-0103).
      expect(changes().sort()).toEqual([
        'Does more: release-notes v1, new',
        'Does more: write-jira-ticket v3, it was v2',
      ]);

      await save();
      const put = http.expectOne({ method: 'PUT', url: `${API}/agents/${IDS.agent}/skills` });
      // By name; the pins that stay go without a version, and a deleted one never names one.
      expect(put.request.body).toEqual({
        skills: [
          { skillId: WIKI },
          { skillId: IDS.otherSkill, version: 1 },
          { skillId: IDS.skill, version: 3 },
        ],
      });
      put.flush(anAgent({ editableByMe: true, version: 5 }));
      await settle();
      expect(notify.success).toHaveBeenCalledWith('Business analyst saved', 'Version 5.');
      expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'agents', IDS.agent]);
    });

    it('moves a pin down, removes a skill, and puts a refusal on the section', async () => {
      await open(withSkills(), 'skills');
      answerLibrary();
      await settle();
      const select = skillRow(IDS.skill).querySelector<HTMLSelectElement>('select')!;
      select.value = '1';
      select.dispatchEvent(new Event('change'));
      skillRow(WIKI).querySelector<HTMLElement>('[data-testid=remove-skill]')!.click();
      await settle();
      expect(skillRow(WIKI)).toBeNull();

      await save();
      const put = http.expectOne({ method: 'PUT', url: `${API}/agents/${IDS.agent}/skills` });
      expect(put.request.body).toEqual({ skills: [{ skillId: IDS.skill, version: 1 }] });
      put.flush(problem(400, 'SKILL_DELETED'), { status: 400, statusText: 'Bad Request' });
      await settle();
      expect(openSection()).toBe('skills');
      expect(problemOf('skills')).toContain('This skill was deleted from the library');
      expect(stands('skills')).toContain('Has a problem');
    });

    it('makes a new agent with its skills, in one call', async () => {
      await open(null);
      typeInto(el.querySelector('#agent-name'), 'Release notes');
      await go('skills');
      answerLibrary();
      await settle();
      click(`[data-add-skill="${IDS.skill}"]`);
      await settle();
      await create();

      const post = http.expectOne({ method: 'POST', url: `${API}/agents` });
      expect(post.request.body).toMatchObject({ skills: [{ skillId: IDS.skill, version: 3 }] });
      post.flush(anAgent({ id: 'a-new', name: 'Release notes', version: 1 }));
      await settle();
      expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'agents', 'a-new']);
    });
  });

  describe('a new agent that starts from another or a template (ADR-0139)', () => {
    const LIBRARY_AND_SYSTEMS = {
      [`GET ${API}/systems`]: { items: [aSystem(), aJiraSystem()] },
      [`GET ${API}/skills`]: { items: [aSkillSummary()] },
      [`GET ${API}/systems/${IDS.github}/tools`]: { items: TOOLS[IDS.github] },
      [`GET ${API}/systems/${IDS.jira}/tools`]: { items: [] },
      [`GET ${API}/systems/${IDS.github}/repositories`]: { items: REPOSITORIES },
      [`GET ${API}/groups`]: { items: [aGroupSummary()] },
      [`GET ${API}/members`]: { items: MEMBERS },
      [`GET ${API}/me/model-access`]: aModelAccess(),
      [`GET ${API}/model-settings/models`]: { models: ['gpt-5.5'], hosting: [], withoutPrice: [] },
    };

    async function start(
      input: 'from' | 'template',
      value: string,
      routes: Record<string, Answer>,
    ): Promise<void> {
      fakeScreen(screen);
      const notifier = fakeNotify();
      TestBed.configureTestingModule({
        imports: [AgentEditor],
        providers: [
          provideRouter([]),
          ...provideTestHttp(),
          fakeCurrentCompany('MEMBER').provider,
          notifier.provider,
        ],
      });
      http = TestBed.inject(HttpTestingController);
      fixture = TestBed.createComponent(AgentEditor);
      fixture.componentRef.setInput(input, value);
      el = fixture.nativeElement;
      await serve(http, { ...LIBRARY_AND_SYSTEMS, ...routes });
    }
    const notes = () =>
      [...el.querySelectorAll('[data-testid=start-notes] li')].map((li) => li.textContent?.trim());

    it('leaves the form alone when its address names no agent any more once that is read', async () => {
      await start('from', IDS.agent, {
        [`GET ${API}/agents/${IDS.agent}`]: () => {
          fixture.componentRef.setInput('from', undefined);
          return anAgent();
        },
      });
      expect(el.querySelector<HTMLInputElement>('#agent-name')!.value).toBe('');
    });

    it('copies what the person sees of an agent into a new one of their own', async () => {
      const agent = anAgent({
        skills: [anAgentSkill(), anAgentSkill({ skillId: 'sk-gone', name: 'old', deleted: true })],
      });
      const hidden = { ...agent.systems[1]!, systemId: 'sys-hidden', name: 'Payroll' };
      await start('from', IDS.agent, {
        [`GET ${API}/agents/${IDS.agent}`]: { ...agent, systems: [agent.systems[0]!, hidden] },
      });
      expect(el.querySelector('h1')?.textContent?.trim()).toBe('New agent');
      expect(el.querySelector<HTMLInputElement>('#agent-name')!.value).toBe(
        'Copy of Business analyst',
      );
      expect(status()).toBe('A copy of Business analyst');
      expect(words(el.querySelector('[data-testid=agent-start] h2'))).toBe('Left out of the copy');
      expect(notes()).toEqual([
        'You do not see Payroll, so the copy goes without it.',
        'old is a skill deleted or not shared with you: left out.',
      ]);
      click('[data-testid=save-agent]');
      await settle();
      const sent = http.expectOne({ method: 'POST', url: `${API}/agents` }).request.body;
      expect(sent).toMatchObject({
        name: 'Copy of Business analyst',
        handle: null,
        instructions: agent.instructions,
        runtimes: agent.runtimes,
        repositories: [
          { repositoryId: IDS.shopRepo, access: 'READ' },
          { repositoryId: IDS.docsRepo, access: 'WRITE' },
        ],
        skills: [{ skillId: IDS.skill, version: 2 }],
        shareGroupIds: [],
        sharePrincipalIds: [],
      });
      expect(sent.systems.map((s: { systemId: string }) => s.systemId)).toEqual([IDS.github]);
    });

    it('fills the form from a template, on the runtime this company can pay for', async () => {
      await start('template', 'issue-triager', {
        [`GET ${API}/agent-templates/issue-triager`]: {
          key: 'issue-triager',
          agent: {
            name: 'Issue triager',
            instructions: 'You triage issues.',
            runtimes: ['CLAUDE_CODE', 'CODEX'],
            systems: [
              { systemId: IDS.github, tools: [{ name: 'get_file_contents', mode: 'ALLOW' }] },
            ],
          },
          notes: ['Add a trigger that starts it when an issue is created.'],
        },
      });
      expect(el.querySelector<HTMLInputElement>('#agent-name')!.value).toBe('Issue triager');
      expect(status()).toBe('From the template Issue triager');
      expect(words(el.querySelector('[data-testid=agent-start] h2'))).toBe('One thing to do');
      expect(notes()).toEqual(['Add a trigger that starts it when an issue is created.']);
      click('[data-testid=save-agent]');
      await settle();
      const sent = http.expectOne({ method: 'POST', url: `${API}/agents` }).request.body;
      expect(sent.runtimes).toEqual(['CODEX', 'CLAUDE_CODE']);
      expect(sent.systems).toEqual([
        { systemId: IDS.github, tools: [{ name: 'get_file_contents', mode: 'ALLOW' }] },
      ]);
    });

    it('starts empty, and says why, when there is nothing to copy', async () => {
      await start('from', 'a-gone', {
        [`GET ${API}/agents/a-gone`]: new Refuse(404, 'NOT_FOUND'),
      });
      expect(el.querySelector('[data-testid=agent-start-problem]')?.textContent).toContain(
        'The agent to copy is gone, or not shared with you. The form starts empty.',
      );
      expect(el.querySelector<HTMLInputElement>('#agent-name')!.value).toBe('');
    });
  });

  describe('opened from a draft (ADR-0132)', () => {
    /** Answers the drafts the editor asked for, then the names and tools they need. */
    async function fill(draft: Draft): Promise<void> {
      http.expectOne(`${API}/drafts`).flush({ items: [draft] });
      await settle();
      for (const req of http.match((r) => r.url === `${API}/systems`)) {
        req.flush({ items: [aSystem(), aJiraSystem(), CONFLUENCE] });
      }
      for (const req of http.match((r) => r.url === `${API}/groups`)) {
        req.flush({ items: [aGroupSummary()] });
      }
      await settle();
      answerCatalogues();
      await settle();
      answerCatalogues();
      await settle();
    }

    /** Answers the record of the draft, after the save, and the badge's read. */
    async function record(draft: Draft, objectId: string): Promise<void> {
      const mark = http.expectOne({ method: 'POST', url: `${API}/drafts/${draft.id}/applied` });
      expect(mark.request.body).toEqual({ objectId });
      mark.flush({ ...draft, state: 'APPLIED', objectId });
      await settle();
      for (const req of http.match(`${API}/inbox`)) req.flush({ items: [], counts: {} });
      expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'drafts', draft.id]);
    }

    it('fills a new agent, whose save applies the draft as the person left it', async () => {
      const draft = aDraft({
        source: 'CLIENT',
        clientName: 'Claude Code',
        body: {
          ...aDraft().body,
          systems: [
            { systemId: IDS.github, tools: [{ name: 'create_pull_request', mode: 'ALLOW' }] },
          ],
          shareGroupIds: [IDS.analysts],
        },
      });
      await open(null, undefined, undefined, undefined, draft.id);
      await fill(draft);
      expect(words(el.querySelector('[data-testid=edited-draft]'))).toBe(
        'You adjust what Claude Code drafted. Nothing is saved until you press Create, which applies the draft as you leave it here. Back to the draft',
      );
      expect(el.querySelector<HTMLInputElement>('#agent-name')!.value).toBe('Notes');
      expect(stands('reach')).toContain('GitHub');
      // The draft's write that would run without asking, made to ask first.
      await go('reach');
      await choose(IDS.github, 'create_pull_request', 'choose-ASK');
      click('[data-testid=save-agent]');
      await settle();
      const create = http.expectOne({ method: 'POST', url: `${API}/agents` });
      expect(create.request.body).toMatchObject({
        name: 'Notes',
        instructions: 'Write the release notes.',
        runtimes: ['CLAUDE_CODE'],
        systems: [{ systemId: IDS.github, tools: [{ name: 'create_pull_request', mode: 'ASK' }] }],
        shareGroupIds: [IDS.analysts],
      });
      create.flush(anAgent({ id: 'a-new', name: 'Notes', version: 1 }));
      await settle();
      await record(draft, 'a-new');
    });

    it('puts a change over the agent as it is, opens where it shows, and saves only that', async () => {
      const draft = aChangeDraft({
        kind: 'AGENT_HOSTS',
        operation: 'replaceAgentHosts',
        body: { hosts: [{ host: 'registry.npmjs.org' }, { host: 'api.example.com' }] },
      });
      await open(editable(), undefined, undefined, undefined, draft.id);
      await fill(draft);
      expect(openSection()).toBe('reach');
      expect(changes()).toContain('Does more: api.example.com, new');
      await save();
      const put = http.expectOne({ method: 'PUT', url: `${API}/agents/${IDS.agent}/hosts` });
      expect(put.request.body.hosts.map((h: { host: string }) => h.host)).toEqual([
        'registry.npmjs.org',
        'api.example.com',
      ]);
      put.flush(anAgent({ editableByMe: true, version: 5 }));
      await settle();
      await record(draft, IDS.agent);
    });

    it('keeps that a change was saved when its draft could not be marked applied', async () => {
      const draft = aChangeDraft({
        kind: 'AGENT_HOSTS',
        operation: 'replaceAgentHosts',
        body: { hosts: [{ host: 'api.example.com' }] },
      });
      await open(editable(), undefined, undefined, undefined, draft.id);
      await fill(draft);
      await save();
      http
        .expectOne({ method: 'PUT', url: `${API}/agents/${IDS.agent}/hosts` })
        .flush(anAgent({ editableByMe: true, version: 5 }));
      await settle();
      http
        .expectOne({ method: 'POST', url: `${API}/drafts/${draft.id}/applied` })
        .flush({ code: 'UNAVAILABLE' }, { status: 503, statusText: 'Unavailable' });
      await settle();
      // So the draft's page only marks it: it never sends the change over what was saved here.
      expect(madeObjects().get(draft.id)).toBe(IDS.agent);
      madeObjects().delete(draft.id);
    });

    it('stays as it is for a draft that was decided, and says so', async () => {
      const draft = aChangeDraft({ state: 'APPLIED' });
      await open(editable(), undefined, undefined, undefined, draft.id);
      await fill(draft);
      expect(words(el.querySelector('[data-testid=edited-draft-problem]'))).toBe(
        'The draft “Tell it to run the tests first” was applied already. The form below starts without it.',
      );
      expect(status()).toBe('No changes');
    });
  });
});
