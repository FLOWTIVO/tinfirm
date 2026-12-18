import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Draft } from '../../../api/generated/models';
import { fakeNotify, problem, provideTestHttp, settle } from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import {
  applicableDrafts,
  bodyToSend,
  fieldText,
  lostDependencies,
  madeObjects,
  SetupDrafts,
} from './setup-drafts';

const BASE = '/api/companies/c1';

/** The systems, repositories and groups the person may see, by which a card names a body's ids. */
const SYSTEMS = {
  items: [
    { id: 's1', name: 'Jira', kind: 'JIRA_CLOUD' },
    { id: 's2', name: 'GitHub', kind: 'GITHUB' },
  ],
};
const REPOSITORIES = { items: [{ id: 'r1', name: 'shop-web', systemId: 's2', url: 'https://x' }] };
const GROUPS = { items: [{ id: 'g1', name: 'Product', members: [] }] };

function aDraft(overrides: Partial<Draft> = {}): Draft {
  return {
    id: 'd1',
    conversationId: 'conv1',
    kind: 'AGENT',
    operation: 'createAgent',
    title: 'A release notes writer',
    note: 'Writes the notes from the merged pull requests.',
    body: { name: 'Notes', runtimes: ['CLAUDE_CODE'], instructions: 'Write the release notes.' },
    dependsOn: [],
    state: 'PROPOSED',
    createdAt: '2026-12-16T10:00:00Z',
    ...overrides,
  };
}

const TRIGGER = aDraft({
  id: 'd2',
  kind: 'TRIGGER',
  operation: 'createTrigger',
  title: 'A monthly report',
  note: null,
  body: {
    name: 'Monthly',
    source: 'SCHEDULE',
    schedule: { cron: '0 9 1 * *', zone: 'Europe/Prague' },
    agentId: 'draft:d1',
    instruction: 'Write the monthly report.',
    accounts: [],
    payerPrincipalId: 'p1',
  },
  dependsOn: ['d1'],
});

const ACCOUNT = aDraft({
  id: 'd3',
  kind: 'CONNECT_ACCOUNT',
  operation: 'connectAccount',
  title: 'Connect your Jira',
  note: null,
  body: { systemId: 's1' },
});

describe('SetupDrafts', () => {
  let fixture: ComponentFixture<SetupDrafts>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let notify: ReturnType<typeof fakeNotify>['notify'];

  async function open(drafts: Draft[]) {
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      providers: [provideRouter([]), ...provideTestHttp(), notifier.provider],
    });
    http = TestBed.inject(HttpTestingController);
    await mount(drafts);
  }

  /** Shows the card anew, as when the person comes back to the conversation. */
  async function mount(drafts: Draft[]) {
    fixture = TestBed.createComponent(SetupDrafts);
    fixture.componentRef.setInput('companyId', 'c1');
    fixture.componentRef.setInput('conversationId', 'conv1');
    el = fixture.nativeElement;
    await settle();
    http.expectOne(`${BASE}/conversations/conv1/drafts`).flush({ items: drafts });
    await settle();
    await names();
    await fixture.whenStable();
  }

  /** Answers the reads of the names the drafts need, if they asked. */
  async function names() {
    for (const [path, body] of [
      ['/systems', SYSTEMS],
      ['/systems/s2/repositories', REPOSITORIES],
      ['/groups', GROUPS],
    ] as const) {
      for (const req of http.match((r) => r.url === `${BASE}${path}`)) req.flush(body);
      await settle();
    }
  }

  const card = (id: string) => el.querySelector<HTMLElement>(`[data-draft="${id}"]`)!;
  const click = async (element: Element | null) => {
    (element as HTMLElement).click();
    await settle();
  };
  const reloaded = async (drafts: Draft[]) => {
    http.expectOne(`${BASE}/conversations/conv1/drafts`).flush({ items: drafts });
    await settle();
    await fixture.whenStable();
  };

  beforeEach(() => {
    localStorage.clear();
    for (const id of ['d1', 'd2', 'd3', 'd4']) madeObjects().delete(id);
  });
  afterEach(() => http.verify());

  it('shows nothing without drafts', async () => {
    await open([]);
    expect(el.querySelector('[data-testid=setup-drafts]')).toBeNull();
  });

  it('shows what a draft makes, and applies it as the person, then records it', async () => {
    await open([aDraft()]);
    expect(words(card('d1'))).toContain('New agent');
    expect(words(card('d1'))).toContain('A release notes writer');
    expect(words(card('d1'))).toContain('Writes the notes from the merged pull requests.');
    expect(words(card('d1').querySelector('[data-field=runtimes]')!)).toBe('Claude Code');

    await click(card('d1').querySelector('[data-testid=draft-apply]'));
    const create = http.expectOne({ method: 'POST', url: `${BASE}/agents` });
    expect(create.request.body).toEqual(aDraft().body);
    create.flush({ id: 'a9' });
    await settle();
    const mark = http.expectOne({ method: 'POST', url: `${BASE}/drafts/d1/applied` });
    expect(mark.request.body).toEqual({ objectId: 'a9' });
    mark.flush(aDraft({ state: 'APPLIED', objectId: 'a9' }));
    await settle();
    await reloaded([aDraft({ state: 'APPLIED', objectId: 'a9' })]);
    expect(notify.success).toHaveBeenCalledWith('Applied', 'A release notes writer');
    expect(card('d1').getAttribute('data-state')).toBe('APPLIED');
    expect(card('d1').querySelector('[data-testid=draft-open]')?.getAttribute('href')).toBe(
      '/c/c1/agents/a9',
    );
  });

  it('keeps a trigger on a drafted agent until that agent is applied, then names it', async () => {
    await open([aDraft(), TRIGGER]);
    expect(words(card('d2').querySelector('[data-testid=draft-waits]')!)).toBe(
      'Apply “A release notes writer” first.',
    );
    expect(card('d2').querySelector<HTMLButtonElement>('[data-testid=draft-apply]')!.disabled).toBe(
      true,
    );
    expect(
      bodyToSend(TRIGGER, [aDraft({ state: 'APPLIED', objectId: 'a9' }), TRIGGER]),
    ).toMatchObject({ agentId: 'a9', agentVersion: 1 });
    const laterVersion = { ...TRIGGER, body: { ...TRIGGER.body, agentVersion: 3 } };
    expect(
      bodyToSend(laterVersion, [aDraft({ state: 'APPLIED', objectId: 'a9' }), laterVersion]),
    ).toMatchObject({ agentId: 'a9', agentVersion: 1 });
    expect(() => bodyToSend(TRIGGER, [aDraft(), TRIGGER])).toThrow(
      'Apply “A release notes writer” first.',
    );
  });

  it('applies all in order: a trigger names the agent its draft made', async () => {
    await open([aDraft(), TRIGGER]);
    await click(el.querySelector('[data-testid=apply-all]'));
    http.expectOne({ method: 'POST', url: `${BASE}/agents` }).flush({ id: 'a9' });
    await settle();
    http
      .expectOne({ method: 'POST', url: `${BASE}/drafts/d1/applied` })
      .flush(aDraft({ state: 'APPLIED', objectId: 'a9' }));
    await settle();
    const trigger = http.expectOne({ method: 'POST', url: `${BASE}/triggers` });
    expect(trigger.request.body).toMatchObject({ agentId: 'a9', agentVersion: 1 });
    trigger.flush({ id: 't1' });
    await settle();
    http.expectOne({ method: 'POST', url: `${BASE}/drafts/d2/applied` }).flush({
      ...TRIGGER,
      state: 'APPLIED',
      objectId: 't1',
    });
    await settle();
    await reloaded([
      aDraft({ state: 'APPLIED', objectId: 'a9' }),
      { ...TRIGGER, state: 'APPLIED', objectId: 't1' },
    ]);
    expect(notify.success).toHaveBeenCalledWith('Applied', '2 drafts');
  });

  it('leaves out of Apply all what waits on an account to connect, and applies the rest', async () => {
    const server = aDraft({
      id: 'd4',
      kind: 'PERSONAL_SERVER',
      operation: 'createSystem',
      title: 'Your Jira tools',
      body: { name: 'Jira tools', baseUrl: 'https://jira.example.com/mcp' },
      dependsOn: ['d3'],
    });
    await open([aDraft(), ACCOUNT, server, TRIGGER]);
    const all = el.querySelector('[data-testid=apply-all]');
    expect(words(all!)).toBe('Apply all (2)');
    await click(all);
    http.expectOne({ method: 'POST', url: `${BASE}/agents` }).flush({ id: 'a9' });
    await settle();
    http
      .expectOne({ method: 'POST', url: `${BASE}/drafts/d1/applied` })
      .flush(aDraft({ state: 'APPLIED', objectId: 'a9' }));
    await settle();
    http.expectOne({ method: 'POST', url: `${BASE}/triggers` }).flush({ id: 't1' });
    await settle();
    http.expectOne({ method: 'POST', url: `${BASE}/drafts/d2/applied` }).flush({
      ...TRIGGER,
      state: 'APPLIED',
      objectId: 't1',
    });
    await settle();
    http.expectNone({ method: 'POST', url: `${BASE}/systems` });
    await reloaded([
      aDraft({ state: 'APPLIED', objectId: 'a9' }),
      ACCOUNT,
      server,
      { ...TRIGGER, state: 'APPLIED', objectId: 't1' },
    ]);
    expect(notify.success).toHaveBeenCalledWith('Applied', '2 drafts');
    // Through a chain too; and once the account is recorded, what waited on it is applied.
    const next = aDraft({ id: 'd5', title: 'After the server', dependsOn: ['d4'] });
    expect(applicableDrafts([ACCOUNT, server, next])).toEqual([]);
    expect(
      applicableDrafts([{ ...ACCOUNT, state: 'APPLIED', objectId: 'acc1' }, server, next]).map(
        (d) => d.id,
      ),
    ).toEqual(['d4', 'd5']);
  });

  it('stops Apply all at the first refusal, which its card shows', async () => {
    await open([aDraft(), TRIGGER]);
    await click(el.querySelector('[data-testid=apply-all]'));
    http
      .expectOne({ method: 'POST', url: `${BASE}/agents` })
      .flush(problem(409, 'DUPLICATE_AGENT_NAME'), { status: 409, statusText: 'Conflict' });
    await settle();
    await reloaded([aDraft(), TRIGGER]);
    expect(words(card('d1').querySelector('[data-testid=draft-error]')!)).toBe(
      'An agent with this name already exists.',
    );
    expect(notify.success).not.toHaveBeenCalled();
  });

  it('asks before a trigger fires on open events, and sends the consent', async () => {
    const applied = aDraft({ state: 'APPLIED', objectId: 'a9' });
    await open([applied, TRIGGER]);
    await click(card('d2').querySelector('[data-testid=draft-apply]'));
    const first = http.expectOne({ method: 'POST', url: `${BASE}/triggers` });
    expect(first.request.body).toMatchObject({ agentId: 'a9', agentVersion: 1 });
    expect(first.request.body.acknowledgeOpenEvents).toBeUndefined();
    first.flush(problem(400, 'OPEN_EVENTS_NOT_ACKNOWLEDGED', '3 issues match now.'), {
      status: 400,
      statusText: 'Bad Request',
    });
    await settle();
    await reloaded([applied, TRIGGER]);
    expect(card('d2').querySelector('[data-testid=draft-open-events]')).not.toBeNull();
    const apply = card('d2').querySelector('[data-testid=draft-apply]')!;
    expect(words(apply)).toBe('Apply, open events included');

    await click(apply);
    const second = http.expectOne({ method: 'POST', url: `${BASE}/triggers` });
    expect(second.request.body.acknowledgeOpenEvents).toBe(true);
    second.flush({ id: 't1' });
    await settle();
    http
      .expectOne({ method: 'POST', url: `${BASE}/drafts/d2/applied` })
      .flush({ ...TRIGGER, state: 'APPLIED', objectId: 't1' });
    await settle();
    await reloaded([applied, { ...TRIGGER, state: 'APPLIED', objectId: 't1' }]);
  });

  it('sends the person to Accounts for an account, and records it once connected', async () => {
    await open([ACCOUNT]);
    expect(card('d3').querySelector('[data-testid=draft-connect]')?.getAttribute('href')).toBe(
      '/c/c1/accounts#system-s1',
    );
    await click(card('d3').querySelector('[data-testid=draft-connected]'));
    http.expectOne(`${BASE}/me/accounts`).flush({
      items: [
        {
          system: { id: 's1', name: 'Jira' },
          binding: 'CONNECT',
          grants: [],
          oauthAvailable: true,
        },
      ],
    });
    await settle();
    await reloaded([ACCOUNT]);
    expect(words(card('d3').querySelector('[data-testid=draft-error]')!)).toContain(
      'Your account on Jira is not connected yet.',
    );

    await click(card('d3').querySelector('[data-testid=draft-connected]'));
    http.expectOne(`${BASE}/me/accounts`).flush({
      items: [
        {
          system: { id: 's1', name: 'Jira' },
          binding: 'OWN',
          grants: [],
          oauthAvailable: true,
          account: { id: 'acc1', systemId: 's1', kind: 'OAUTH', status: 'OK', connectedAt: '' },
        },
      ],
    });
    await settle();
    const mark = http.expectOne({ method: 'POST', url: `${BASE}/drafts/d3/applied` });
    expect(mark.request.body).toEqual({ objectId: 'acc1' });
    mark.flush({ ...ACCOUNT, state: 'APPLIED', objectId: 'acc1' });
    await settle();
    await reloaded([{ ...ACCOUNT, state: 'APPLIED', objectId: 'acc1' }]);
  });

  it('records an account only once every draft it needs is applied', async () => {
    const needsAgent = { ...ACCOUNT, dependsOn: ['d1'] };
    await open([aDraft(), needsAgent]);
    expect(words(card('d3').querySelector('[data-testid=draft-waits]')!)).toBe(
      'Apply “A release notes writer” first.',
    );
    const connected = card('d3').querySelector<HTMLButtonElement>('[data-testid=draft-connected]')!;
    expect(connected.disabled).toBe(true);
    // Even pressed, it asks for nothing: the agent it needs comes first.
    connected.disabled = false;
    await click(connected);
    http.expectNone(`${BASE}/me/accounts`);
    http.expectNone({ method: 'POST', url: `${BASE}/drafts/d3/applied` });
    expect(words(card('d3').querySelector('[data-testid=draft-error]')!)).toBe(
      'Apply “A release notes writer” first.',
    );
  });

  it('discards a draft, and shows a refusal of the request on its card', async () => {
    await open([aDraft()]);
    await click(card('d1').querySelector('[data-testid=draft-apply]'));
    http
      .expectOne({ method: 'POST', url: `${BASE}/agents` })
      .flush(problem(409, 'DUPLICATE_AGENT_NAME', 'An agent of the company has this name'), {
        status: 409,
        statusText: 'Conflict',
      });
    await settle();
    await reloaded([aDraft()]);
    expect(words(card('d1').querySelector('[data-testid=draft-error]')!)).toBe(
      'An agent with this name already exists.',
    );

    await click(card('d1').querySelector('[data-testid=draft-discard]'));
    http
      .expectOne({ method: 'POST', url: `${BASE}/drafts/d1/discard` })
      .flush(aDraft({ state: 'DISCARDED' }));
    await settle();
    await reloaded([aDraft({ state: 'DISCARDED' })]);
    expect(card('d1').getAttribute('data-state')).toBe('DISCARDED');
    expect(card('d1').querySelector('[data-testid=draft-apply]')).toBeNull();
  });

  it('records a made draft again without making it twice when its record failed', async () => {
    await open([aDraft()]);
    await click(card('d1').querySelector('[data-testid=draft-apply]'));
    http.expectOne({ method: 'POST', url: `${BASE}/agents` }).flush({ id: 'a9' });
    await settle();
    http
      .expectOne({ method: 'POST', url: `${BASE}/drafts/d1/applied` })
      .flush(problem(503), { status: 503, statusText: 'Unavailable' });
    await settle();
    await reloaded([aDraft()]);
    expect(words(card('d1').querySelector('[data-testid=draft-error]')!)).toContain(
      'It was made, but the draft could not be marked applied',
    );
    // Kept beyond this page: a reload or another tab only records it too.
    expect(madeObjects().get('d1')).toBe('a9');

    await click(card('d1').querySelector('[data-testid=draft-apply]'));
    http.expectNone({ method: 'POST', url: `${BASE}/agents` });
    const mark = http.expectOne({ method: 'POST', url: `${BASE}/drafts/d1/applied` });
    expect(mark.request.body).toEqual({ objectId: 'a9' });
    mark.flush(aDraft({ state: 'APPLIED', objectId: 'a9' }));
    await settle();
    await reloaded([aDraft({ state: 'APPLIED', objectId: 'a9' })]);
    expect(card('d1').getAttribute('data-state')).toBe('APPLIED');
    expect(madeObjects().get('d1')).toBeUndefined();
  });

  it('only records a draft that an earlier page made before its record failed', async () => {
    localStorage.setItem('tinfirm.setupDraftMade.d1', 'a7');
    await open([aDraft()]);
    await click(card('d1').querySelector('[data-testid=draft-apply]'));
    http.expectNone({ method: 'POST', url: `${BASE}/agents` });
    const mark = http.expectOne({ method: 'POST', url: `${BASE}/drafts/d1/applied` });
    expect(mark.request.body).toEqual({ objectId: 'a7' });
    mark.flush(aDraft({ state: 'APPLIED', objectId: 'a7' }));
    await settle();
    await reloaded([aDraft({ state: 'APPLIED', objectId: 'a7' })]);
    expect(madeObjects().get('d1')).toBeUndefined();
  });

  it('keeps what it made for the page, back in the conversation too, when storage refuses it', async () => {
    const refuse = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError');
    });
    try {
      await open([aDraft()]);
      await click(card('d1').querySelector('[data-testid=draft-apply]'));
      http.expectOne({ method: 'POST', url: `${BASE}/agents` }).flush({ id: 'a9' });
      await settle();
      http
        .expectOne({ method: 'POST', url: `${BASE}/drafts/d1/applied` })
        .flush(problem(503), { status: 503, statusText: 'Unavailable' });
      await settle();
      await reloaded([aDraft()]);
      expect(localStorage.getItem('tinfirm.setupDraftMade.d1')).toBeNull();

      // The person leaves the conversation and comes back: the page still knows what it made.
      fixture.destroy();
      await mount([aDraft()]);
      await click(card('d1').querySelector('[data-testid=draft-apply]'));
      http.expectNone({ method: 'POST', url: `${BASE}/agents` });
      const mark = http.expectOne({ method: 'POST', url: `${BASE}/drafts/d1/applied` });
      expect(mark.request.body).toEqual({ objectId: 'a9' });
      mark.flush(aDraft({ state: 'APPLIED', objectId: 'a9' }));
      await settle();
      await reloaded([aDraft({ state: 'APPLIED', objectId: 'a9' })]);
      expect(card('d1').getAttribute('data-state')).toBe('APPLIED');
    } finally {
      refuse.mockRestore();
    }
  });

  it('holds a draft whose prerequisite was discarded, and leaves it out of Apply all', async () => {
    const discarded = aDraft({ state: 'DISCARDED' });
    const server = aDraft({
      id: 'd4',
      kind: 'PERSONAL_SERVER',
      operation: 'createSystem',
      title: 'Your wiki',
      body: { name: 'Wiki', baseUrl: 'https://wiki.example.com/mcp' },
    });
    await open([discarded, TRIGGER, server]);
    expect(words(card('d2').querySelector('[data-testid=draft-lost]')!)).toBe(
      'It needs “A release notes writer”, which was discarded, so it cannot be applied. Ask the assistant for a new draft.',
    );
    expect(card('d2').querySelector('[data-testid=draft-waits]')).toBeNull();
    expect(card('d2').querySelector<HTMLButtonElement>('[data-testid=draft-apply]')!.disabled).toBe(
      true,
    );
    expect(lostDependencies(TRIGGER, [TRIGGER])).toEqual(['d1']);
    expect(() => bodyToSend(TRIGGER, [discarded, TRIGGER])).toThrow(
      'It needs “A release notes writer”, which was discarded, so it cannot be applied.',
    );
    // An account to connect, which Apply all leaves to the person, holds what needs it too.
    const needsAccount = { ...server, dependsOn: ['d3'] };
    expect(() => bodyToSend(needsAccount, [ACCOUNT, needsAccount])).toThrow(
      'Apply “Connect your Jira” first.',
    );
    // Only the server is left to apply: no Apply all for one.
    expect(el.querySelector('[data-testid=apply-all]')).toBeNull();
  });

  it('names the systems, repositories and groups a draft names by id, as the person sees them', async () => {
    await open([
      aDraft({
        body: {
          name: 'Notes',
          runtimes: ['CLAUDE_CODE', 'CODEX'],
          systems: [{ systemId: 's2', tools: [] }],
          repositories: [{ repositoryId: 'r1', access: 'WRITE' }],
          shareGroupIds: ['g1', 'g-hidden'],
        },
      }),
      TRIGGER,
    ]);
    const field = (id: string, key: string) =>
      words(card(id).querySelector(`[data-field=${key}]`)!);
    expect(field('d1', 'runtimes')).toBe('Claude Code, Codex');
    expect(field('d1', 'systems')).toBe('GitHub');
    expect(field('d1', 'repositories')).toBe('shop-web (write)');
    expect(field('d1', 'shareGroupIds')).toBe('Product, g-hidden');
    expect(field('d2', 'source')).toBe('A schedule');
    expect(field('d2', 'schedule')).toBe('0 9 1 * * (Europe/Prague)');
  });

  it('reads a body’s fields in a few words', () => {
    expect(fieldText(['CLAUDE_CODE', 'CODEX'])).toBe('CLAUDE_CODE, CODEX');
    expect(fieldText([{ systemId: 's1', tools: [] }])).toBe('s1');
    expect(fieldText([{ systemId: 's1', tools: [] }], new Map([['s1', 'Jira']]))).toBe('Jira');
    expect(fieldText('g1', new Map([['g1', 'Product']]))).toBe('Product');
    expect(fieldText({ cron: '0 9 * * 1', zone: 'UTC' })).toBe('0 9 * * 1 (UTC)');
    expect(fieldText([])).toBeNull();
    expect(fieldText('')).toBeNull();
  });
});
