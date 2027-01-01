import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { AgentSummary, Role } from '../../../api/generated/models';
import { CallerPrincipal } from '../../../core/caller-principal';
import { ListChanges } from '../../../core/list-changes';
import { anAgentSummary } from '../../../testing/fixtures';
import { serve } from '../../../testing/serve';
import {
  fakeCurrentCompany,
  fakeNotify,
  fakeScreen,
  provideTestHttp,
  settle,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { Agents } from './agents';

const URL = '/api/companies/c1/agents';

describe('Agents', () => {
  let fixture: ComponentFixture<Agents>;
  let http: HttpTestingController;
  let el: HTMLElement;

  async function open(
    items: AgentSummary[],
    options: { role?: Role | null; show?: string; rem?: number; nextCursor?: string } = {},
  ): Promise<string> {
    fakeScreen(options.rem ?? 64);
    TestBed.configureTestingModule({
      imports: [Agents],
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany(options.role === undefined ? 'MEMBER' : options.role).provider,
        fakeNotify().provider,
        { provide: CallerPrincipal, useValue: { id: () => 'p-me' } },
      ],
    });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(Agents);
    if (options.show) fixture.componentRef.setInput('show', options.show);
    el = fixture.nativeElement;
    await settle();
    const req = http.expectOne((r) => r.url === URL);
    req.flush({ items, nextCursor: options.nextCursor });
    await settle();
    return req.request.urlWithParams;
  }

  afterEach(() => {
    http.verify();
    vi.unstubAllGlobals();
    document.querySelector('.cdk-overlay-container')?.replaceChildren();
  });

  const row = (id: string) => el.querySelector<HTMLElement>(`[data-testid="agent-${id}"]`)!;
  const q = <T extends Element = HTMLElement>(id: string) =>
    document.body.querySelector<T>(`[data-testid=${id}]`);
  const navigate = () => TestBed.inject(Router).navigate;
  async function search(text: string): Promise<void> {
    const field = el.querySelector<HTMLInputElement>('input[type=search]')!;
    field.value = text;
    field.dispatchEvent(new Event('input'));
    await settle();
  }

  it('lists the agents the reader may use, those with a version to accept first', async () => {
    const url = await open([
      anAgentSummary({
        id: 'a2',
        name: 'Release notes',
        handle: 'rn',
        status: 'PAUSED',
        ownerPrincipalId: 'p-me',
      }),
      anAgentSummary({ wideningPending: true }),
    ]);
    expect(url).toContain('usable=true');
    expect(
      [...el.querySelectorAll('[data-group]')].map((g) => [
        g.getAttribute('data-group'),
        [...g.querySelectorAll('li')].map((li) => li.getAttribute('data-testid')),
      ]),
    ).toEqual([
      ['needs', ['agent-a-ba']],
      ['rest', ['agent-a2']],
    ]);

    const ba = row('a-ba');
    expect(words(ba.querySelector('[data-testid=agent-widening]'))).toBe('New version to accept');
    expect(ba.querySelector('[data-testid=talk-to]')?.getAttribute('href')).toBe(
      '/c/c1/conversations/new?agentId=a-ba',
    );
    expect(ba.querySelector('[data-testid=agent-link]')?.getAttribute('href')).toBe(
      '/c/c1/agents/a-ba',
    );
    expect(words(ba.querySelector('[data-testid=agent-meta]'))).toBe(
      'Claude Code, then Codex Bob Svoboda',
    );

    const rn = row('a2');
    expect(words(rn.querySelector('[data-testid=agent-paused]'))).toBe('Paused');
    expect(words(rn.querySelector('[data-testid=agent-note]'))).toBe(
      '· Its turns wait until it is resumed',
    );
    expect(words(rn.querySelector('[data-testid=agent-meta]'))).toContain('You');
  });

  it('shows one group without a heading when nothing waits', async () => {
    await open([anAgentSummary()]);
    expect(el.querySelectorAll('[data-group]')).toHaveLength(1);
    expect(el.textContent).not.toContain('Everything else');
  });

  it('tells an agent’s editors how many of its skills have an update', async () => {
    await open([
      anAgentSummary({ editableByMe: true, skillUpdates: 2 }),
      anAgentSummary({ id: 'a2', name: 'Release notes', handle: 'rn', skillUpdates: 0 }),
      anAgentSummary({ id: 'a3', name: 'Reader', handle: 'reader', skillUpdates: 1 }),
    ]);
    const updates = (id: string) =>
      words(row(id).querySelector('[data-testid=agent-skill-updates]'));
    expect(updates('a-ba')).toBe('2 skill updates');
    expect(row('a2').querySelector('[data-testid=agent-skill-updates]')).toBeNull();
    // The server says 0 to whoever does not edit it; the list never shows it to them.
    expect(row('a3').querySelector('[data-testid=agent-skill-updates]')).toBeNull();
  });

  it('shows all the reader sees, and which they may not use', async () => {
    const url = await open([anAgentSummary({ usableByMe: false, editableByMe: true })], {
      role: 'ADMIN',
      show: 'all',
    });
    expect(url).toContain('usable=false');
    const ba = row('a-ba');
    expect(words(ba.querySelector('[data-testid=agent-not-usable]'))).toBe('Not shared with you');
    expect(ba.querySelector('[data-testid=talk-to]')).toBeNull();
  });

  it('switches between "I can use" and "All I see" in the address', async () => {
    await open([anAgentSummary()]);
    el.querySelector<HTMLInputElement>('#agents-shown-all')!.click();
    expect(navigate()).toHaveBeenCalledWith([], {
      queryParams: { show: 'all' },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  });

  it('finds an agent by its name, handle, job or owner, on every page of the list', async () => {
    await open([anAgentSummary()], { nextCursor: 'next' });
    await search('release');
    const [more] = await serve(http, {
      [`GET ${URL}`]: {
        items: [anAgentSummary({ id: 'a2', name: 'Release notes', handle: 'rn' })],
      },
    });
    expect(more.request.params.get('cursor')).toBe('next');
    expect(row('a-ba')).toBeNull();
    expect(row('a2')).not.toBeNull();
    await search('svoboda');
    expect(el.querySelectorAll('[data-testid=agent-link]')).toHaveLength(2);
    await search('no such thing');
    expect(words(q('no-match'))).toBe('No agent matches “no such thing”.');
  });

  it('reads itself again when a page beside it changed an agent', async () => {
    await open([anAgentSummary()]);
    TestBed.inject(ListChanges).changed('agents');
    await serve(http, { [`GET ${URL}`]: { items: [anAgentSummary({ status: 'PAUSED' })] } });
    expect(row('a-ba').querySelector('[data-testid=agent-paused]')).not.toBeNull();
  });

  it.each([
    [undefined, 'No agent is shared with you yet', true],
    ['all', 'No agents yet', false],
  ])('says what to do when nothing is listed (%s)', async (show, title, offersAll) => {
    await open([], { show });
    expect(q('agents-empty')?.textContent).toContain(title);
    expect(q('first-agent')).not.toBeNull();
    expect(q('show-all') !== null).toBe(offersAll);
  });

  it.each([64, 24])('starts a new agent with the Setup assistant first (%s rem)', async (rem) => {
    await open([anAgentSummary()], { rem });
    const choose = async (id: string) => {
      q<HTMLButtonElement>('new-agent')!.click();
      await settle();
      const ids = [...q('new-agent-menu')!.querySelectorAll('button[data-testid]')]
        .map((b) => b.getAttribute('data-testid')!)
        .filter((testId) => /agent/.test(testId));
      q<HTMLButtonElement>(id)!.click();
      await new Promise((resolve) => setTimeout(resolve));
      await settle();
      return ids;
    };
    expect(await choose('describe-agent')).toEqual([
      'describe-agent',
      'agent-templates',
      'import-agent',
      'empty-agent',
    ]);
    expect(navigate()).toHaveBeenLastCalledWith(['/c', 'c1', 'assistant']);
    await choose('agent-templates');
    expect(navigate()).toHaveBeenLastCalledWith(['/c', 'c1', 'agents', 'templates']);
    await choose('empty-agent');
    expect(navigate()).toHaveBeenLastCalledWith(['/c', 'c1', 'agents', 'new']);
    await choose('import-agent');
    expect(q('agent-import-dialog')).not.toBeNull();
  });

  it('tells a viewer why they create and talk to no agent (ADR-0077)', async () => {
    await open([anAgentSummary()], { role: 'VIEWER' });
    expect(q('new-agent')).toBeNull();
    expect(row('a-ba').querySelector('[data-testid=talk-to]')).toBeNull();
    expect(q('viewer-notice')?.textContent).toContain(
      'Viewers read the agents, but don’t talk to them, create or edit them.',
    );
  });

  it('offers no new agent to an instance admin who is not a member', async () => {
    await open([anAgentSummary({ usableByMe: false })], { role: null, show: 'all' });
    expect(q('new-agent')).toBeNull();
    expect(row('a-ba').querySelector('[data-testid=talk-to]')).toBeNull();
  });
});
