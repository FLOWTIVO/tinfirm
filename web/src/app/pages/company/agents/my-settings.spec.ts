import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { Agent, AgentSettings } from '../../../api/generated/models';
import { settingsDraftOf } from '../../../shared/agent-settings-model';
import {
  aMyAccount,
  anAgent,
  anAgentSettings,
  anAgentSkill,
  aModelAccess,
  aReadiness,
  aWidening,
  IDS,
  someMemoryNotes,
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
import { AgentPage } from './agent-page';
import { changedParts, settingsIndex } from './my-settings-view';

const API = '/api/companies/c1';
const AGENT = `${API}/agents/${IDS.agent}`;
const SETTINGS = `${AGENT}/settings/me`;
const MODELS = {
  models: ['claude-sonnet', 'claude-opus'],
  hosting: [],
  withoutPrice: [],
  withoutPriceAllowed: [],
  decisionModels: [],
};

describe('settingsIndex', () => {
  const agent = anAgent({ skills: [anAgentSkill(), anAgentSkill({ skillId: 'sk-2' })] });
  const indexOf = (settings: Partial<AgentSettings> = {}, of: Agent = agent) =>
    Object.fromEntries(
      settingsIndex(of, settingsDraftOf(anAgentSettings(settings)), new Set(), {
        subscriptions: [],
        notes: 3,
        ownServers: new Map([[IDS.crm, 'My CRM']]),
      }).map((item) => [item.id, item.value]),
    );

  it('says how the defaults stand', () => {
    expect(indexOf()).toEqual({
      model: 'The runtime’s default, its default effort',
      payer: 'Your budget, Claude Code',
      instructions: 'None',
      systems: 'As the agent says',
      skills: 'All 2 on',
      start: 'Starts with every repository',
      servers: 'None added',
      memory: 'Off, 3 notes',
    });
  });

  it('says what the reader narrowed and added', () => {
    const changed = indexOf({
      model: 'claude-opus',
      effort: 'HIGH',
      instructions: 'Answer in German.\nKeep it short.',
      systemsOff: [IDS.jira],
      toolModes: [{ systemId: IDS.github, tool: 'get_file_contents', mode: 'ASK' }],
      skillsOff: [IDS.skill],
      defaultRepositoryIds: [IDS.shopRepo],
      defaultProjects: [{ systemId: IDS.jira, key: 'SHOP' }],
      ownServers: [{ systemId: IDS.crm, name: 'My CRM', tools: [] }],
      memory: true,
    });
    expect(changed).toEqual({
      model: 'claude-opus, high effort',
      payer: 'Your budget, Claude Code',
      instructions: '“Answer in German.”',
      systems: 'Jira is off, “Read a file” asks first',
      skills: '1 of 2 on',
      start: 'Starts with acme/shop and SHOP',
      servers: 'My CRM',
      memory: 'On, 3 notes',
    });
  });

  it('leaves out the skills and the start of an agent without any', () => {
    expect(
      Object.keys(indexOf({}, anAgent({ skills: [], repositories: [], systems: [] }))),
    ).toEqual(['model', 'payer', 'instructions', 'systems', 'servers', 'memory']);
  });
});

describe('changedParts', () => {
  it('names the part of each change, whatever the order of what was picked', () => {
    const a = settingsDraftOf(
      anAgentSettings({ defaultRepositoryIds: [IDS.shopRepo, IDS.docsRepo] }),
    );
    expect(changedParts(a, { ...a, defaultRepositoryIds: [IDS.docsRepo, IDS.shopRepo] })).toEqual(
      [],
    );
    expect(
      changedParts(a, {
        ...a,
        effort: 'HIGH',
        runtime: 'CODEX',
        systemsOff: [IDS.jira],
        autoRetry: true,
      }),
    ).toEqual(['model', 'payer', 'systems', 'retries']);
  });
});

describe('My settings of an agent', () => {
  let fixture: ComponentFixture<AgentPage>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let notify: ReturnType<typeof fakeNotify>['notify'];

  interface At {
    readonly setting?: string;
    readonly settings?: AgentSettings;
    readonly agent?: Agent;
    /** The screen's width: a computer without one. */
    readonly rem?: number;
    readonly routes?: Record<string, Answer>;
  }

  async function open({
    setting,
    settings = anAgentSettings(),
    agent = anAgent(),
    rem = 64,
    routes = {},
  }: At = {}): Promise<void> {
    fakeScreen(rem);
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      imports: [AgentPage],
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany('MEMBER').provider,
        notifier.provider,
      ],
    });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AgentPage);
    fixture.componentRef.setInput('agentId', IDS.agent);
    fixture.componentRef.setInput('part', 'settings');
    fixture.componentRef.setInput('setting', setting);
    el = fixture.nativeElement;
    await answer({ [`GET ${AGENT}`]: agent, [`GET ${SETTINGS}`]: settings, ...routes });
  }

  const answer = (routes: Record<string, Answer> = {}) =>
    serve(http, {
      [`GET ${SETTINGS}/memory`]: someMemoryNotes(),
      [`GET ${AGENT}/readiness`]: aReadiness(),
      [`GET ${API}/model-settings/models`]: MODELS,
      [`GET ${API}/systems`]: { items: [] },
      [`GET ${API}/me/accounts`]: { items: [aMyAccount()] },
      [`GET ${API}/me/model-access`]: aModelAccess(),
      ...routes,
    });

  afterEach(() => {
    http.verify();
    vi.unstubAllGlobals();
    document.querySelector('.cdk-overlay-container')?.replaceChildren();
  });

  const $ = <T extends Element = HTMLElement>(selector: string) =>
    document.body.querySelector<T>(selector);
  const q = <T extends Element = HTMLElement>(id: string) => $<T>(`[data-testid=${id}]`);
  const save = () => q<HTMLButtonElement>('save-settings')!;
  const value = (id: string) => words($(`[data-section=${id}]`));
  const navigate = () => TestBed.inject(Router).navigate;
  async function go(setting: string | undefined): Promise<void> {
    fixture.componentRef.setInput('setting', setting);
    await answer();
  }
  async function pick(select: string, option: string): Promise<void> {
    const field = $<HTMLSelectElement>(select)!;
    field.value = option;
    field.dispatchEvent(new Event('change'));
    await settle();
  }
  const pullRequestsOff = () => pick('[data-system] [data-tool=create_pull_request] select', 'OFF');

  it('starts from the defaults, says so, and shows the model beside the index', async () => {
    await open();
    expect(words(q('defaults-note'))).toBe('Nothing is saved yet: these are the defaults.');
    expect(words(q('setting-title'))).toBe('Model');
    expect($('[data-section=model]')?.getAttribute('aria-current')).toBe('true');
    expect($('[data-field=model]')).not.toBeNull();
    // Nothing to save, and nothing saved to go back from.
    expect(save().disabled).toBe(true);
    expect(q<HTMLButtonElement>('reset-settings')?.disabled).toBe(true);
    $<HTMLButtonElement>('[data-section=skills], [data-section=systems]')!.click();
    await settle();
    expect(navigate()).toHaveBeenCalledWith(
      ['/c', 'c1', 'agents', IDS.agent, 'settings', 'systems'],
      { queryParamsHandling: 'preserve', replaceUrl: true },
    );
  });

  it('marks a part that is not saved, keeps it while another shows, and discards it', async () => {
    await open({ setting: 'systems' });
    await pullRequestsOff();
    expect(value('systems')).toBe('Systems and tools Changed, not saved');
    expect(words(save())).toBe('Save');
    await go('model');
    expect(value('systems')).toBe('Systems and tools Changed, not saved');
    expect(words(save())).toBe('Save all changes');
    q<HTMLButtonElement>('cancel-settings')!.click();
    await settle();
    expect(value('systems')).toBe('Systems and tools As the agent says');
  });

  it('saves the settings as a whole, in the form its Save names', async () => {
    await open({ setting: 'systems' });
    await pullRequestsOff();
    expect(save().getAttribute('form')).toBe(q('my-setting')?.id);
    save().click();
    const [put] = await answer({
      [`PUT ${SETTINGS}`]: anAgentSettings({
        stored: true,
        toolModes: [{ systemId: IDS.github, tool: 'create_pull_request', mode: 'OFF' }],
      }),
    });
    expect(put.request.body).toMatchObject({
      runtime: null,
      modelAccess: 'BUDGET',
      toolModes: [{ systemId: IDS.github, tool: 'create_pull_request', mode: 'OFF' }],
    });
    expect(value('systems')).toBe('Systems and tools “Open a pull request” is off');
    expect(q('defaults-note')).toBeNull();
    expect(save().disabled).toBe(true);
    expect(q<HTMLButtonElement>('reset-settings')?.disabled).toBe(false);
  });

  it('opens a setting over the page on a phone, and closes it once saved', async () => {
    await open({ rem: 24 });
    expect(q('setting-title')).toBeNull();
    expect(q('page-foot')).toBeNull();
    $<HTMLButtonElement>('[data-section=instructions]')!.click();
    expect(navigate()).toHaveBeenCalledWith(
      ['/c', 'c1', 'agents', IDS.agent, 'settings', 'instructions'],
      { queryParamsHandling: 'preserve', replaceUrl: false },
    );
    await go('instructions');
    const panel = q('setting-panel')!;
    expect(words(panel)).toContain('Added instructions');
    const text = panel.querySelector('textarea')!;
    text.value = 'Answer in German.';
    text.dispatchEvent(new Event('input'));
    await settle();
    save().click();
    const [put] = await answer({
      [`PUT ${SETTINGS}`]: anAgentSettings({ stored: true, instructions: 'Answer in German.' }),
    });
    expect(put.request.body).toMatchObject({ instructions: 'Answer in German.' });
    expect(navigate()).toHaveBeenLastCalledWith(['/c', 'c1', 'agents', IDS.agent, 'settings'], {
      queryParamsHandling: 'preserve',
      replaceUrl: true,
    });
    expect(value('instructions')).toBe('Added instructions “Answer in German.”');
  });

  it('makes a screen of the systems on a phone, with its Save at the foot', async () => {
    await open({ rem: 24, setting: 'systems' });
    expect(words(q('page-title'))).toBe('Systems and tools');
    expect(el.querySelectorAll('[role=tab]')).toHaveLength(0);
    expect(q('page-back')?.getAttribute('href')).toBe(`/c/c1/agents/${IDS.agent}/settings`);
    await pullRequestsOff();
    save().click();
    await answer({ [`PUT ${SETTINGS}`]: anAgentSettings({ stored: true }) });
    expect(navigate()).toHaveBeenLastCalledWith(['/c', 'c1', 'agents', IDS.agent, 'settings'], {
      queryParamsHandling: 'preserve',
      replaceUrl: true,
    });
  });

  it('saves a switch at once, and leaves what else was changed as it is', async () => {
    await open({ setting: 'model' });
    await pick('[data-field=effort] select', 'HIGH');
    await go('memory');
    expect(words(q('memory-notes'))).toContain('Written by Business analyst in your conversations');
    expect(q('save-settings')).toBeNull();
    $<HTMLElement>('[data-testid=memory-switch] [role=switch]')!.click();
    const [put] = await answer({
      [`PUT ${SETTINGS}`]: anAgentSettings({ stored: true, memory: true }),
    });
    expect(put.request.body).toMatchObject({ memory: true, effort: 'DEFAULT' });
    expect(value('memory')).toBe('Memory On, 3 notes');
    expect(value('model')).toBe('Model Changed, not saved');
    expect(notify.success).toHaveBeenCalledWith('Memory on');
  });

  it('switches the retries in their row on a phone', async () => {
    await open({ rem: 24 });
    $<HTMLElement>('[data-testid=auto-retry-switch] [role=switch]')!.click();
    const [put] = await answer({
      [`PUT ${SETTINGS}`]: anAgentSettings({ stored: true, autoRetry: true }),
    });
    expect(put.request.body).toMatchObject({ autoRetry: true });
    expect(notify.success).toHaveBeenCalledWith('Automatic retries on');
  });

  it('goes back to the defaults once confirmed', async () => {
    await open({ settings: anAgentSettings({ stored: true, effort: 'HIGH' }) });
    q<HTMLButtonElement>('reset-settings')!.click();
    await settle();
    expect(words(q('reset-dialog'))).toContain('Back to the defaults?');
    expect(words(q('reset-dialog'))).toContain('The version you accepted stays.');
    q<HTMLButtonElement>('confirm-reset')!.click();
    await answer({ [`DELETE ${SETTINGS}`]: anAgentSettings() });
    expect(q('defaults-note')).not.toBeNull();
    expect(value('model')).toBe('Model The runtime’s default, its default effort');
  });

  it.each([
    ['MODEL_NOT_ALLOWED', 'model', 'model', 'Your model access does not allow this model.'],
    [
      'MODEL_REQUIRED',
      'model',
      'model',
      'Choose a model: a budget pays only for a model the company’s gateway serves.',
    ],
    ['RUNTIME_NOT_LISTED', 'payer', 'runtime', 'The agent does not list this runtime.'],
    ['SUBSCRIPTION_NOT_SERVING', 'payer', 'payer', 'This subscription does not serve the runtime'],
  ])('puts %s on its field where it shows, else above', async (code, part, field, text) => {
    await open({ setting: 'model' });
    await pick('[data-field=effort] select', 'HIGH');
    await go(part);
    save().click();
    await answer({ [`PUT ${SETTINGS}`]: new Refuse(400, code) });
    expect($(`[data-error=${field}]`)?.textContent).toContain(text);
    expect(q('settings-error')).toBeNull();

    await go('instructions');
    save().click();
    await answer({ [`PUT ${SETTINGS}`]: new Refuse(400, code) });
    expect(q('settings-error')?.textContent).toContain(text);
  });

  it('says a refused tool on its system, by the names in details', async () => {
    await open({ setting: 'systems' });
    await pullRequestsOff();
    save().click();
    await answer({
      [`PUT ${SETTINGS}`]: new Refuse(400, 'UNKNOWN_TOOL', {
        details: { systemId: IDS.github, tool: 'create_pull_request' },
      }),
    });
    expect($(`[data-system="${IDS.github}"] [data-error-at]`)?.textContent).toContain(
      'Business analyst no longer lists “Open a pull request” on GitHub',
    );
    expect(q('settings-error')).toBeNull();
  });

  it('says why no model can be picked, and why the budget cannot pay, without a gateway', async () => {
    await open({
      routes: {
        [`GET ${API}/model-settings/models`]: new Refuse(409, 'GATEWAY_NOT_CONFIGURED'),
      },
    });
    expect($<HTMLSelectElement>('[data-field=model] select')?.disabled).toBe(true);
    expect(q('models-unavailable')?.textContent).toContain('not set up yet');
    await go('payer');
    const budget = $('[data-payer=BUDGET]');
    expect(budget?.textContent).toContain('Needs the company’s model gateway');
    expect(budget?.querySelector<HTMLInputElement>('input')?.disabled).toBe(true);
  });

  it('shows what a version not accepted yet adds, as not the reader’s yet', async () => {
    await open({
      setting: 'systems',
      settings: anAgentSettings({ currentVersion: 6, widening: aWidening() }),
    });
    expect($(`[data-system="${IDS.jira}"] [data-summary]`)?.textContent).toContain(
      'Yours after you accept version 6',
    );
  });

  it('switches a skill of the agent off, and says one that left the agent (ADR-0064)', async () => {
    await open({ setting: 'skills', agent: anAgent({ skills: [anAgentSkill()] }) });
    const skill = $(`[data-skill="${IDS.skill}"]`)!;
    expect(words(skill)).toContain('write-jira-ticket v2');
    skill.querySelector<HTMLElement>('[role=switch]')!.click();
    await settle();
    expect(words(skill.querySelector('[data-summary]'))).toBe('Off for your conversations');
    save().click();
    const [put] = await answer({
      [`PUT ${SETTINGS}`]: new Refuse(400, 'SKILL_NOT_ON_AGENT'),
    });
    expect(put.request.body).toMatchObject({ skillsOff: [IDS.skill], toolModes: [] });
    expect($('[data-error=skills]')?.textContent).toContain(
      'The agent no longer has a skill your settings switch off.',
    );
  });
});
