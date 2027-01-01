import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { InboxItem, Role, TriggerSummary } from '../../../api/generated/models';
import {
  anInboxItem,
  anInboxTrigger,
  aTriggerFiring,
  aTriggerSummary,
} from '../../../testing/fixtures';
import { InboxCounts } from '../../../core/inbox-counts';
import { ListChanges } from '../../../core/list-changes';
import {
  fakeCurrentCompany,
  provideTestHttp,
  settle,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { Triggers } from './triggers';

const URL = '/api/companies/c1/triggers';

describe('Triggers', () => {
  let fixture: ComponentFixture<Triggers>;
  let http: HttpTestingController;
  let el: HTMLElement;

  async function open(
    items: TriggerSummary[],
    options: { role?: Role | null; status?: string; inbox?: InboxItem[] } = {},
  ): Promise<string> {
    TestBed.configureTestingModule({
      imports: [Triggers],
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany(options.role === undefined ? 'MEMBER' : options.role).provider,
        {
          provide: InboxCounts,
          useValue: { items: () => options.inbox ?? [], refresh: () => undefined },
        },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(Triggers);
    if (options.status) fixture.componentRef.setInput('status', options.status);
    el = fixture.nativeElement;
    await settle();
    const req = http.expectOne((r) => r.url === URL);
    req.flush({ items });
    await settle();
    return req.request.urlWithParams;
  }

  afterEach(() => http.verify());

  const row = (id: string) => el.querySelector<HTMLElement>(`[data-testid="trigger-${id}"]`)!;

  const text = (root: Element | null, testId: string) =>
    words(root?.querySelector(`[data-testid="${testId}"]`));
  const headings = () => [...el.querySelectorAll('app-row-group h2')].map((h) => words(h));

  it('lists each trigger with what starts it, its rule, whose it is and its last firing', async () => {
    await open([aTriggerSummary()]);
    const r = row('t-prepare');
    expect(r.querySelector('[data-testid=trigger-link]')?.getAttribute('href')).toBe(
      '/c/c1/triggers/t-prepare',
    );
    expect(text(r, 'trigger-sentence')).toBe(
      'When an issue in SHOP is assigned to svc-reader, Business analyst prepares it.',
    );
    expect(text(r, 'trigger-meta')).toContain('Jira · Business analyst');
    expect(text(r, 'trigger-note')).toBe('SHOP-241 started a conversation');
    expect(words(r)).toContain('Alice Novak');
    // An active trigger that waits on nothing has no state of its own.
    expect(r.querySelector('app-state')).toBeNull();
  });

  it.each([
    ['AUTHOR_LEFT', 'Its author left the company'],
    ['SYSTEM_PAUSED', 'An admin paused its system'],
    ['ACCOUNT_BROKEN', 'An account it acts with needs signing in again'],
    ['NOT_ENTITLED', 'Its author may no longer use an account, the agent or the payer'],
    ['USER', 'by hand'],
  ] as const)('says why a trigger is paused: %s', async (reason, says) => {
    await open([aTriggerSummary({ status: 'PAUSED', pausedReason: reason, lastFiring: null })]);
    expect(headings()).toEqual(['Paused 1']);
    expect(text(row('t-prepare'), 'trigger-paused')).toBe('Paused');
    expect(text(row('t-prepare'), 'trigger-note')).toBe(says);
    // Neutral: whoever reads the list is not asked to act here.
    expect(
      row('t-prepare').querySelector('[data-testid=trigger-paused]')?.getAttribute('data-tone'),
    ).toBe('muted');
  });

  it.each([
    ['COMPANY_STOPPED', 'An admin stopped the company’s runs'],
    ['GATEWAY_NOT_CONFIGURED', 'for an admin to set up model access'],
    ['SCOPE_UNREADABLE', 'Its account cannot read the scope'],
    ['SYSTEM_UNREACHABLE', 'Its system does not answer'],
  ] as const)('says why a trigger waits: %s', async (reason, says) => {
    await open([aTriggerSummary({ waitingReason: reason })]);
    expect(text(row('t-prepare'), 'trigger-waiting')).toBe('Waits');
    expect(text(row('t-prepare'), 'trigger-note')).toBe(says);
  });

  it('puts what the inbox asks about first, in orange', async () => {
    const ask = anInboxItem({
      kind: 'TRIGGER',
      decision: null,
      trigger: anInboxTrigger({ reason: 'PAUSED', detail: 'ACCOUNT_BROKEN' }),
    });
    await open(
      [
        aTriggerSummary({ id: 't-other', name: 'Other' }),
        aTriggerSummary({ status: 'PAUSED', pausedReason: 'ACCOUNT_BROKEN' }),
      ],
      { inbox: [ask] },
    );
    expect(headings()).toEqual(['Needs you 1', 'Active 1']);
    expect(
      row('t-prepare').querySelector('[data-testid=trigger-asks]')?.getAttribute('data-tone'),
    ).toBe('human');
  });

  it('names a schedule, and a firing that was skipped', async () => {
    await open([
      aTriggerSummary({
        source: 'SCHEDULE',
        systemId: null,
        systemName: null,
        lastFiring: aTriggerFiring({
          subjectKey: null,
          event: 'SCHEDULE',
          outcome: 'SKIPPED_OPEN',
        }),
      }),
    ]);
    expect(text(row('t-prepare'), 'trigger-meta')).toContain('Schedule · Business analyst');
    expect(text(row('t-prepare'), 'trigger-note')).toBe('Skipped: the last one is still busy');
  });

  it('filters by what the address says, and finds by words', async () => {
    await open(
      [
        aTriggerSummary(),
        aTriggerSummary({ id: 't-off', name: 'Monthly report', status: 'PAUSED' }),
      ],
      { status: 'PAUSED' },
    );
    expect(headings()).toEqual(['Paused 1']);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    el.querySelector<HTMLInputElement>('#triggers-shown-none')!.click();
    expect(navigate).toHaveBeenCalledWith([], {
      queryParams: { status: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
    fixture.componentRef.setInput('status', undefined);
    typeInto(el.querySelector('[data-testid=find]'), 'report month');
    await settle();
    expect(headings()).toEqual(['Paused 1']);
    typeInto(el.querySelector('[data-testid=find]'), 'nothing like it');
    await settle();
    expect(text(el, 'triggers-none')).toBe('No trigger matches your search.');
  });

  it('reads the list again when its page changed a trigger', async () => {
    await open([aTriggerSummary()]);
    TestBed.inject(ListChanges).changed('triggers');
    await settle();
    http
      .expectOne((r) => r.url === URL)
      .flush({ items: [aTriggerSummary({ status: 'PAUSED', pausedReason: 'USER' })] });
    await settle();
    expect(headings()).toEqual(['Paused 1']);
  });

  it('offers a member to create one, and an instance admin who is no member nothing', async () => {
    await open([]);
    expect(words(el.querySelector('[data-testid=triggers-empty]'))).toContain('Set it up yourself');
    expect(el.querySelector('[data-testid=new-trigger]')).not.toBeNull();
    TestBed.resetTestingModule();
    await open([aTriggerSummary()], { role: null });
    expect(el.querySelector('[data-testid=new-trigger]')).toBeNull();
    expect(el.querySelector('[data-testid=viewer-notice]')).toBeNull();
  });

  it('tells a viewer why they author no trigger (ADR-0077)', async () => {
    await open([], { role: 'VIEWER' });
    expect(el.querySelector('[data-testid=new-trigger]')).toBeNull();
    expect(words(el.querySelector('[data-testid=triggers-empty]'))).not.toContain(
      'Set it up yourself',
    );
    expect(words(el.querySelector('[data-testid=viewer-notice]'))).toBe(
      'You are a Viewer in this company. Viewers read the triggers, but don’t create or edit them. An Owner or Admin can make you a Member.',
    );
  });
});
