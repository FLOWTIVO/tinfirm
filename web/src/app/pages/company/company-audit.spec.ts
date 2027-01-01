import { HttpTestingController, type TestRequest } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { AuditEvent, Licence } from '../../api/generated/models';
import { aCommunityLicence, aMember, aServiceIdentity, IDS } from '../../testing/fixtures';
import {
  fakeCurrentCompany,
  fakeLicence,
  provideTestHttp,
  settle,
  submitForm,
  typeInto,
} from '../../testing/test-helpers';
import { words } from '../../testing/words';
import { CompanyAudit } from './company-audit';

const EVENTS = '/api/companies/c1/audit-events';
const ALICE = '0192f0c4-7d1e-7c3a-9b4e-2f1a3c5d7e9f';
const ALICE_PRINCIPAL = '5b1e0c4a-7d1e-7c3a-9b4e-2f1a3c5d7e9f';
const CONVERSATION = '9ca950af-0000-7c3a-9b4e-2f1a3c5d7e9f';

function anEvent(overrides: Partial<AuditEvent> = {}): AuditEvent {
  return {
    id: 'e1',
    seq: 42,
    occurredAt: '2026-10-12T08:00:00Z',
    actor: { type: 'USER', id: ALICE, display: 'Alice Analyst' },
    action: 'runner_host.updated',
    targetType: 'runner_host',
    targetId: 'h-1',
    targetName: 'build-01',
    details: { conversationId: CONVERSATION },
    hash: 'a'.repeat(64),
    prevHash: 'b'.repeat(64),
    ...overrides,
  };
}

describe('CompanyAudit', () => {
  let fixture: ComponentFixture<CompanyAudit>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let navigate: ReturnType<typeof vi.spyOn>;

  /**
   * Opens the page with the URL's filters; answers the pickers' members and service accounts,
   * the checks and the events. The server names the targets: no list of agents or systems is read.
   */
  async function open(
    query: Record<string, string> = {},
    events: AuditEvent[] = [anEvent()],
    licence: Licence | null = null,
  ) {
    TestBed.configureTestingModule({
      imports: [CompanyAudit],
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany('ADMIN').provider,
        fakeLicence(licence).provider,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    fixture = TestBed.createComponent(CompanyAudit);
    for (const [key, value] of Object.entries(query)) fixture.componentRef.setInput(key, value);
    el = fixture.nativeElement;
    await settle();
    http
      .expectOne((r) => r.url === '/api/companies/c1/members')
      .flush({
        items: [
          aMember({ userId: ALICE, displayName: 'Alice Analyst', principalId: ALICE_PRINCIPAL }),
        ],
      });
    http
      .expectOne((r) => r.url === '/api/companies/c1/service-identities')
      .flush({ items: [aServiceIdentity()] });
    http.expectNone((r) => r.url === '/api/companies/c1/agents');
    http.expectNone((r) => r.url === '/api/companies/c1/systems');
    // The daily checks are Pro's: Community reads none.
    for (const checks of http.match((r) => r.url === `${EVENTS}/checks`)) {
      checks.flush({ items: [] });
    }
    const req = http.expectOne((r) => r.url === EVENTS);
    req.flush({ items: events });
    await settle();
    await fixture.whenStable();
    return req;
  }

  // The panels stand outside the page.
  const q = (testId: string) => document.querySelector<HTMLElement>(`[data-testid=${testId}]`);
  const all = (testId: string) =>
    Array.from(document.querySelectorAll<HTMLElement>(`[data-testid=${testId}]`));
  const field = (id: string) => document.querySelector<HTMLInputElement>(`#${id}`)!;
  const lastQuery = () => navigate.mock.calls.at(-1)?.[1]?.queryParams as Record<string, unknown>;
  const overlay = () => document.querySelector('.cdk-overlay-container') as HTMLElement;
  const changed = async () => {
    await settle();
    await fixture.whenStable();
  };
  const select = async (id: string, value: string) => {
    const element = document.querySelector<HTMLSelectElement>(`#${id}`)!;
    element.value = value;
    element.dispatchEvent(new Event('change'));
    await settle();
  };
  const openFilters = async () => {
    q('open-filters')!.click();
    await changed();
  };
  const show = async () => {
    submitForm(document.querySelector('#audit-filters-form'));
    await changed();
  };
  const lookFor = async (text: string) => {
    typeInto(field('audit-search'), text);
    field('audit-search').dispatchEvent(new Event('focus'));
    await settle();
  };
  const key = async (name: string) => {
    field('audit-search').dispatchEvent(new KeyboardEvent('keydown', { key: name }));
    await settle();
  };

  afterEach(() => {
    http.verify();
    overlay()?.replaceChildren();
  });

  it('under Community shows the log without filters, verification, checks or export (ADR-0077)', async () => {
    await open({}, [anEvent()], aCommunityLicence());

    expect(q('audit-checks')).toBeNull();
    expect(q('open-export')).toBeNull();
    expect(q('audit-search')).toBeNull();
    expect(q('open-filters')).toBeNull();
    const note = q('audit-community')!;
    expect(words(note.querySelector('[data-testid=edition-badge-AUDIT_TOOLS] [aria-hidden]'))).toBe(
      'Pro',
    );
    expect(words(note)).toContain(
      'Everything is still recorded. Community shows the last 90 days. Filters, the check that nothing was altered and the daily checks need a Pro licence.',
    );
    expect(all('audit-event')).toHaveLength(1);
  });

  it('under Community reads the log without the filters of a saved link', async () => {
    const req = await open(
      { action: 'tool.', actorType: 'USER', actorId: ALICE },
      [anEvent()],
      aCommunityLicence(),
    );
    expect(req.request.params.has('action')).toBe(false);
    expect(req.request.params.has('actorId')).toBe(false);
  });

  it('keeps the export while the licence’s grace for it lasts', async () => {
    await open(
      {},
      [anEvent()],
      aCommunityLicence({ state: 'EXPIRED', auditExportUntil: '2099-01-01' }),
    );

    expect(q('audit-checks')).toBeNull();
    expect(q('open-export')).not.toBeNull();
  });

  it.each<[string, Record<string, string>, Record<string, string>, unknown[]]>([
    ['no filter', {}, {}, []],
    ['an action prefix', { action: 'tool.' }, { action: 'tool.' }, ['Tool calls']],
    [
      'a person and two days',
      { actorType: 'USER', actorId: ALICE, from: '2026-10-01', to: '2026-10-02' },
      {
        actorType: 'USER',
        actorId: ALICE,
        from: new Date(2026, 9, 1).toISOString(),
        to: new Date(2026, 9, 3).toISOString(),
      },
      // Who stands in the row above, on a computer.
      [expect.stringMatching(/^1 Oct( 2026)? to 2 Oct( 2026)?$/)],
    ],
    [
      'a conversation and whom they are about',
      { conversationId: CONVERSATION, principalId: ALICE_PRINCIPAL },
      { conversationId: CONVERSATION, principalId: ALICE_PRINCIPAL },
      ['In conversation 9ca950af', 'About Alice Analyst'],
    ],
    [
      'a conversation by its key',
      { conversationKey: 'Shop-1-dev-2' },
      { conversationKey: 'shop-1-dev-2' },
      ['In conversation shop-1-dev-2'],
    ],
    [
      'a target the events name',
      { targetType: 'runner_host', targetId: 'h-1' },
      { targetType: 'runner_host', targetId: 'h-1' },
      ['On runner host build-01'],
    ],
    ['a filter that is no filter (an edited link)', { conversationId: 'SHOP-1' }, {}, []],
    ['a key that is none (an edited link)', { conversationKey: 'shop 1' }, {}, []],
  ])('asks the API with the URL’s filters: %s', async (_, query, params, chips) => {
    const req: TestRequest = await open(query);
    const sent: Record<string, string> = {};
    for (const key of req.request.params.keys()) {
      if (key !== 'limit') sent[key] = req.request.params.get(key)!;
    }
    expect(sent).toEqual(params);
    expect(all('filter-chip').map((c) => words(c))).toEqual(chips);
  });

  it('finds what happened by its words, and filters by it', async () => {
    await open({ actorType: 'USER', actorId: ALICE });
    expect(field('audit-search').getAttribute('aria-expanded')).toBe('false');
    await lookFor('tool denied');
    expect(field('audit-search').getAttribute('aria-expanded')).toBe('true');
    expect(all('audit-happening').map((h) => words(h))).toEqual([
      'Tool calls that were denied tool.denied',
    ]);
    await key('Enter');
    expect(lastQuery()).toEqual({
      action: 'tool.denied',
      actorType: 'USER',
      actorId: ALICE,
      targetType: null,
      targetId: null,
      when: null,
      from: null,
      to: null,
      conversationId: null,
      conversationKey: null,
      principalId: null,
    });
    // It is a filter now, and leaves the field.
    expect(field('audit-search').value).toBe('');
  });

  it('moves in what it found with the keys, and takes a code of one’s own', async () => {
    await open();
    await lookFor('member');
    const first = words(all('audit-happening')[0]);
    await key('ArrowDown');
    expect(all('audit-happening')[1].getAttribute('aria-selected')).toBe('true');
    expect(field('audit-search').getAttribute('aria-activedescendant')).toBe('audit-happening-1');
    await key('ArrowUp');
    await key('Enter');
    expect(first).toBe('Members member.');
    expect(lastQuery()).toMatchObject({ action: 'member.' });

    await lookFor('skill.shares_changed');
    all('audit-happening')[0].click();
    await settle();
    expect(lastQuery()).toMatchObject({ action: 'skill.shares_changed' });

    await lookFor('weather');
    expect(words(el.querySelector('app-audit-search'))).toContain(
      'Nothing is recorded under these words.',
    );
    navigate.mockClear();
    await key('Enter');
    await key('Escape');
    expect(navigate).not.toHaveBeenCalled();
    expect(field('audit-search').getAttribute('aria-expanded')).toBe('false');
  });

  it('filters by who acted, at once', async () => {
    await open({ action: 'tool.' });
    await select('audit-who', `USER:${ALICE}`);
    expect(lastQuery()).toMatchObject({ action: 'tool.', actorType: 'USER', actorId: ALICE });
    await select('audit-who', 'SYSTEM');
    expect(lastQuery()).toMatchObject({ actorType: 'SYSTEM', actorId: null });
  });

  it('filters by a time relative to now, in place of days', async () => {
    await open({ from: '2026-10-01' });
    expect(q('audit-when')?.dataset['value']).toBe('days');
    field('audit-time-week').click();
    await settle();
    expect(lastQuery()).toMatchObject({ when: 'week', from: null, to: null });

    // A saved link's last hour still holds, as a chip.
    TestBed.resetTestingModule();
    await open({ when: 'hour' });
    expect(all('filter-chip').map((c) => words(c))).toEqual(['Last hour']);
    field('audit-time-none').click();
    await settle();
    expect(lastQuery()).toMatchObject({ when: null });
  });

  it('filters by days picked on the calendar, both included', async () => {
    // The calendar opens on today's month, up to today: on the 1st it offers one day only. Mid
    // October, before the page reads the day, it offers the 1st to the 15th.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 15, 9));
    try {
      await open({ when: 'today' });
      await openFilters();
      expect(q('audit-days')).toBeNull();
      field('audit-when-days').click();
      await settle();
      expect(navigate).not.toHaveBeenCalled();
      const calendar = q('audit-days')!;
      const days = calendar.querySelectorAll<HTMLButtonElement>('[data-day]');
      expect(days[0].getAttribute('data-day')).toBe('2026-10-01');
      expect(days[days.length - 1].getAttribute('data-day')).toBe('2026-10-15');
      days[days.length - 1].click();
      await settle();
      expect(words(calendar.querySelector('[role=status]'))).toBe(
        'From 15 Oct. Pick the last day.',
      );
      expect(navigate).not.toHaveBeenCalled();
      days[0].click();
      await settle();
      expect(words(calendar.querySelector('[role=status]'))).toBe(
        '1 Oct to 15 Oct, both days included.',
      );
      expect(lastQuery()).toMatchObject({ when: null, from: '2026-10-01', to: '2026-10-15' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('has every other filter in a panel: what, on what, about whom', async () => {
    await open();
    await openFilters();
    // On a computer "Who" stands in the page.
    expect(all('audit-filters')[0].querySelector('app-audit-who')).toBeNull();
    await select('audit-what', 'decision.decided');
    expect(lastQuery()).toMatchObject({ action: 'decision.decided' });
    await select('audit-target-type', 'runner_host');
    expect(lastQuery()).toMatchObject({ targetType: 'runner_host' });
    await select('audit-principal', IDS.svcReader);
    expect(lastQuery()).toMatchObject({ principalId: IDS.svcReader });
    expect(q('audit-more')!.querySelector('details')!.open).toBe(false);
    await show();
    expect(q('audit-filters')).toBeNull();
  });

  it('refuses a conversation’s key that is none', async () => {
    await open({ targetId: 'h-1' });
    await openFilters();
    expect(q('audit-more')!.querySelector('details')!.open).toBe(true);
    typeInto(field('audit-conversation'), 'analyst 4');
    await show();
    expect(navigate).not.toHaveBeenCalled();
    expect(words(document.querySelector('#audit-conversation-error'))).toBe(
      'Type a conversation’s key, such as shop-123-dev-1.',
    );
    expect(field('audit-conversation').getAttribute('aria-invalid')).toBe('true');
    expect(q('audit-filters')).not.toBeNull();
  });

  it('filters by a conversation’s key as typed, or by an id pasted from its address', async () => {
    await open({ conversationId: CONVERSATION });
    await openFilters();
    expect(field('audit-conversation').value).toBe(CONVERSATION);
    typeInto(field('audit-conversation'), ' Shop-1-dev-2 ');
    await show();
    expect(lastQuery()).toMatchObject({ conversationKey: 'shop-1-dev-2', conversationId: null });

    TestBed.resetTestingModule();
    const req = await open({ conversationKey: 'shop-1-dev-2' });
    expect(req.request.params.get('conversationKey')).toBe('shop-1-dev-2');
    await openFilters();
    expect(field('audit-conversation').value).toBe('shop-1-dev-2');
    typeInto(field('audit-conversation'), CONVERSATION);
    await show();
    expect(lastQuery()).toMatchObject({ conversationId: CONVERSATION, conversationKey: null });
  });

  it('says when no entry is about a key nobody knows', async () => {
    await open({ conversationKey: 'nobody-1' }, []);
    expect(words(q('audit-empty'))).toContain('No entry matches');
    expect(all('filter-chip').map((c) => words(c))).toEqual(['In conversation nobody-1']);
  });

  it('removes one filter with its chip, or every one with Clear', async () => {
    await open({ action: 'tool.', targetType: 'run' });
    expect(all('filter-chip').map((c) => words(c))).toEqual(['Tool calls', 'On any run']);
    all('filter-chip')[1].click();
    await settle();
    expect(lastQuery()).toMatchObject({ action: 'tool.', targetType: null });
    q('clear-filters')!.click();
    await settle();
    expect(Object.values(lastQuery()).every((v) => v === null)).toBe(true);
    await openFilters();
    q('filters-clear')!.click();
    await settle();
    expect(Object.values(lastQuery()).every((v) => v === null)).toBe(true);
  });

  it.each<[string, Record<string, string>, AuditEvent]>([
    ['By Alice Analyst', { actorType: 'USER', actorId: ALICE }, anEvent()],
    ['On this runner host', { targetType: 'runner_host', targetId: 'h-1' }, anEvent()],
    ['In this conversation', { conversationId: CONVERSATION }, anEvent()],
    [
      'About Alice Analyst (left)',
      { principalId: ALICE_PRINCIPAL },
      anEvent({
        action: 'principal.left',
        targetType: 'principal',
        targetId: ALICE_PRINCIPAL,
        targetName: 'Alice Analyst (left)',
        details: {},
      }),
    ],
  ])('narrows to an entry’s “%s”', async (label, filter, event) => {
    await open({ action: 'runner_host.' }, [event]);
    all('audit-event')[0].querySelector('button')!.click();
    await changed();
    all('quick-filter')
      .find((b) => words(b) === label)!
      .click();
    await changed();
    expect(q('audit-entry')).toBeNull();
    expect(lastQuery()).toMatchObject({ action: 'runner_host.', ...filter });
  });

  it('says who did what, by day', async () => {
    const today = new Date();
    today.setHours(9, 2, 31, 0);
    await open({}, [
      anEvent({
        id: 'e3',
        seq: 1216,
        occurredAt: today.toISOString(),
        actor: { type: 'SYSTEM', id: null, display: 'system' },
        action: 'model_key.created',
        targetType: 'principal_model_key',
        targetId: ALICE_PRINCIPAL,
        targetName: 'Alice Analyst',
        details: { principalId: ALICE_PRINCIPAL },
      }),
      anEvent({ id: 'e2', seq: 1215, occurredAt: today.toISOString() }),
      anEvent({
        seq: 1188,
        actor: { type: 'AGENT', id: IDS.agent, display: 'Business analyst' },
        action: 'system.paused',
        targetType: 'system',
        targetId: IDS.github,
        targetName: 'GitHub',
        details: {},
      }),
      anEvent({
        id: 'e0',
        seq: 1101,
        actor: { type: 'USER', id: ALICE, display: 'erased person' },
        action: 'principal.left',
        targetType: 'principal',
        targetId: '7c2d0e4a-7d1e-7c3a-9b4e-2f1a3c5d7e9f',
        targetName: null,
        details: {},
      }),
    ]);
    const headings = Array.from(el.querySelectorAll('app-audit-log h2')).map((h) => words(h));
    expect(headings[0]).toBe('Today');
    expect(headings[1]).toMatch(/^Monday 12 Oct( 2026)?$/);
    expect(headings).toHaveLength(2);
    const rows = all('audit-event').map((r) => words(r.querySelector('button')));
    expect(rows[0]).toBe('Tinfirm 1216 09:02:31 Created the model key of Alice Analyst');
    expect(rows[1]).toBe('Alice Analyst 1215 09:02:31 Changed the runner host build-01');
    expect(rows[2]).toMatch(/^Business analyst 1188 \d\d:\d\d:\d\d Paused the system GitHub$/);
    // An erased person: no name as the actor, nor as the target.
    expect(rows[3]).toMatch(/^Erased person 1101 \d\d:\d\d:\d\d Saw the principal leave$/);
    expect(words(q('audit-end'))).toBe('4 entries. Nothing was recorded before.');
    expect(el.textContent).not.toContain('SYSTEM');
  });

  it('opens an entry in a panel: its ids, what is stored and its hashes', async () => {
    await open({}, [anEvent({ seq: 1, prevHash: '0'.repeat(64) })]);
    all('audit-event')[0].querySelector('button')!.click();
    await changed();
    const entry = q('audit-entry')!;
    expect(words(entry.querySelector('h2'))).toBe('Changed the runner host build-01');
    expect(words(entry)).toContain('Who Alice Analyst, member ' + ALICE);
    expect(words(entry)).toContain('What runner_host.updated');
    expect(words(entry)).toContain('On Runner host build-01 h-1');
    expect(q('entry-allowed')).toBeNull();
    expect(q('entry-run')).toBeNull();
    expect(words(entry)).toContain('This is the first entry: none comes before it.');
    expect(q('entry-hash')?.textContent).toBe('a'.repeat(64));
    expect(q('entry-previous-hash')?.textContent).toBe('0'.repeat(64));
    // The name of what it is on is read now: it is not in what is stored.
    expect(JSON.parse(q('entry-stored')!.textContent!)).toEqual({
      id: 'e1',
      seq: 1,
      occurredAt: '2026-10-12T08:00:00Z',
      actor: { type: 'USER', id: ALICE, display: 'Alice Analyst' },
      action: 'runner_host.updated',
      targetType: 'runner_host',
      targetId: 'h-1',
      details: { conversationId: CONVERSATION },
    });
  });

  it('says whether a tool call was allowed, and leads to everything in its run', async () => {
    await open({ action: 'tool.' }, [
      anEvent({
        actor: { type: 'AGENT', id: IDS.agent, display: 'Business analyst' },
        action: 'tool.called',
        targetType: 'run',
        targetId: 'r-1',
        targetName: null,
        details: { tool: 'get_issue', mode: 'ASK', ok: true },
      }),
    ]);
    all('audit-event')[0].querySelector('button')!.click();
    await changed();
    expect(words(q('entry-allowed'))).toBe('Allowed Yes, a person approved it');
    q('entry-run')!.click();
    await changed();
    expect(lastQuery()).toMatchObject({ action: 'tool.', targetType: 'run', targetId: 'r-1' });
  });

  it('says when no entry matches the filters, and clears them', async () => {
    await open({ action: 'tool.' }, []);
    expect(words(q('audit-empty'))).toContain(
      'No entry matches Change the filters, or clear them to see every entry.',
    );
    q('audit-empty')!.querySelector('button')!.click();
    await settle();
    expect(Object.values(lastQuery()).every((v) => v === null)).toBe(true);
  });

  it('reads the log again once it was exported, which it records', async () => {
    const created = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    await open();
    q('open-export')!.click();
    await settle();
    http.expectOne((r) => r.url === EVENTS).flush({ items: [{ seq: 1216 }] });
    await changed();
    submitForm(document.querySelector('#audit-export-form'));
    await settle();
    http.expectOne((r) => r.url === `${EVENTS}/export`).flush(new Blob(['{}']));
    await settle();
    http.expectOne((r) => r.url === EVENTS).flush({ items: [anEvent({ id: 'e9', seq: 1217 })] });
    await settle();
    expect(all('audit-event')).not.toHaveLength(0);
    created.mockRestore();
    click.mockRestore();
  });
});
