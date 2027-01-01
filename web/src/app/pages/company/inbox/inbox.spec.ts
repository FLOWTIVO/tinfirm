import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { Inbox as InboxModel, InboxItemKind, MyAccount } from '../../../api/generated/models';
import { BrowserNavigation } from '../../../core/browser-navigation';
import { InboxCounts } from '../../../core/inbox-counts';
import {
  aBinding,
  aConversation,
  aDecision,
  aFullInbox,
  aGrantChoice,
  aModelAccess,
  aMyAccount,
  anAgent,
  anApproval,
  anInbox,
  anInboxItem,
  aTrigger,
  INBOX_ITEMS,
  IDS,
} from '../../../testing/fixtures';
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
import { Inbox } from './inbox';

const INBOX = '/api/companies/c1/inbox';
const ACCOUNTS = '/api/companies/c1/me/accounts';
const DECIDE_D1 = '/api/companies/c1/decisions/d1/decide';
const DECIDE_D2 = '/api/companies/c1/decisions/d2/decide';
const NO_COUNTS = { decisions: 0, bindings: 0, failed: 0, waiting: 0, accounts: 0 };

/** Where each kind shows: a row of what needs the reader, of a stopped turn, or of a notice. */
const SHOWN_AS: Record<InboxItemKind, string> = {
  DECISION: '[data-testid=inbox-need][data-kind=DECISION]',
  APPROVAL_GIVEN: '[data-testid=inbox-given] [data-testid=inbox-need][data-kind=APPROVAL_GIVEN]',
  BINDING: '[data-testid=inbox-need][data-kind=BINDING]',
  ACCOUNT: '[data-testid=inbox-need][data-kind=ACCOUNT]',
  AUDIT_CHECK: '[data-testid=inbox-need][data-kind=AUDIT_CHECK]',
  DRAFTS: '[data-testid=inbox-need][data-kind=DRAFTS]',
  FAILED: '[data-testid=inbox-row][data-kind=FAILED]',
  WAITING: '[data-testid=inbox-row][data-kind=WAITING]',
  RETENTION_OPEN: '[data-testid=inbox-notice][data-kind=RETENTION_OPEN]',
  BUDGET: '[data-testid=inbox-notice][data-kind=BUDGET]',
  COMPANY_SPEND: '[data-testid=inbox-notice][data-kind=COMPANY_SPEND]',
  SPEND_SYNC: '[data-testid=inbox-notice][data-kind=SPEND_SYNC]',
  TRIGGER: '[data-testid=inbox-notice][data-kind=TRIGGER]',
  DEPARTURE: '[data-testid=inbox-notice][data-kind=DEPARTURE]',
  CHAT_LINKED: '[data-testid=inbox-notice][data-kind=CHAT_LINKED]',
  CHAT_SUBSCRIPTION_SILENT: '[data-testid=inbox-notice][data-kind=CHAT_SUBSCRIPTION_SILENT]',
  SEAT_FALLBACK: '[data-testid=inbox-notice][data-kind=SEAT_FALLBACK]',
  LICENCE: '[data-testid=inbox-notice][data-kind=LICENCE]',
  SCIM_LAST_OWNER: '[data-testid=inbox-notice][data-kind=SCIM_LAST_OWNER]',
  ACCESS_REVIEW: '[data-testid=inbox-notice][data-kind=ACCESS_REVIEW]',
  SECURITY_FINDINGS: '[data-testid=inbox-need][data-kind=SECURITY_FINDINGS]',
  NOTIFICATION: '[data-testid=inbox-notice][data-kind=NOTIFICATION]',
  TOOLS_CHANGED: '[data-testid=inbox-notice][data-kind=TOOLS_CHANGED]',
};

describe('Inbox (plan §5)', () => {
  let fixture: ComponentFixture<Inbox>;
  let el: HTMLElement;
  let http: HttpTestingController;
  let badge: { refresh: ReturnType<typeof vi.fn> };
  let assign: ReturnType<typeof vi.fn>;

  interface RenderOptions {
    readonly url?: string;
    readonly role?: 'OWNER' | 'MEMBER' | 'VIEWER';
    /** The reader's accounts, for the Connect cards. */
    readonly accounts?: MyAccount[];
    /** `Agent.editableByMe` of the agents asking for a repository or a host. */
    readonly editable?: boolean;
    /** The reader's principal; a trigger's author is Alice. */
    readonly principalId?: string;
    /** In rem. Wide by default: what opens stands beside the list, what waits longest first. */
    readonly screen?: number;
  }

  const JIRA_TO_CONNECT = aMyAccount({
    system: { id: IDS.jira, name: 'Jira', handle: 'jira', kind: 'JIRA_DC', personal: false },
    account: null,
    binding: 'CONNECT',
    oauthAvailable: false,
  });

  async function render(inbox: InboxModel | null, options: RenderOptions = {}) {
    const notifier = fakeNotify();
    badge = { refresh: vi.fn() };
    assign = vi.fn();
    fakeScreen(options.screen ?? 90);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'c/:companyId/inbox', component: Inbox }]),
        ...provideTestHttp(),
        notifier.provider,
        fakeCurrentCompany(options.role ?? 'OWNER').provider,
        { provide: InboxCounts, useValue: badge },
        { provide: BrowserNavigation, useValue: { assign } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    await TestBed.inject(Router).navigateByUrl(options.url ?? '/c/c1/inbox');
    fixture = TestBed.createComponent(Inbox);
    el = fixture.nativeElement;
    await settle();
    if (inbox) {
      http.expectOne(INBOX).flush(inbox);
      await answerReads(options);
    }
  }

  /** Answers what the page and its rows read beside the inbox: accounts, agents, triggers. */
  async function answerReads(options: RenderOptions = {}) {
    await settle();
    for (const req of http.match(ACCOUNTS))
      req.flush({ items: options.accounts ?? [JIRA_TO_CONNECT] });
    for (const req of http.match((r) => r.url.startsWith('/api/companies/c1/agents/'))) {
      req.flush(anAgent({ editableByMe: options.editable ?? false }));
    }
    for (const req of http.match((r) => r.url.startsWith('/api/companies/c1/triggers/'))) {
      req.flush(
        aTrigger({ id: 't-triage', acceptedVersion: 5, currentVersion: 6, wideningPending: true }),
      );
    }
    for (const req of http.match('/api/companies/c1/me/model-access')) {
      req.flush(aModelAccess({ principalId: options.principalId ?? IDS.alice }));
    }
    await settle();
    await fixture.whenStable();
  }

  /** The inbox read again after an action, answered with what it holds then. */
  async function reread(inbox: InboxModel) {
    await settle();
    for (const req of http.match(INBOX)) req.flush(inbox);
    await answerReads();
  }

  const q = (sel: string) => el.querySelector<HTMLElement>(sel);
  const all = (sel: string) => Array.from(el.querySelectorAll<HTMLElement>(sel));
  const text = (sel: string) => q(sel)?.textContent?.replace(/\s+/g, ' ').trim();
  const button = (name: string, within: ParentNode = el) =>
    Array.from(within.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.replace(/\s+/g, ' ').trim() === name,
    );
  const pill = (group: string) =>
    q(`[data-testid=inbox-filters] label[data-value=${group}]`) as HTMLLabelElement | null;
  const pillCount = (group: string) =>
    pill(group)?.querySelector('.font-mono')?.textContent?.trim();
  /** The row of an item, by its kind. */
  const row = (kind: InboxItemKind) => q(`app-inbox-row[data-kind=${kind}]`);
  /** Opens an item from its row. */
  async function open(kind: InboxItemKind) {
    row(kind)!.querySelector<HTMLElement>('[data-testid=inbox-row-open]')!.click();
    await settle();
    // A trigger's new version reads the trigger first: `answerReads` answers it.
    if (kind !== 'TRIGGER') await fixture.whenStable();
  }

  afterEach(() => {
    try {
      http.verify();
    } finally {
      TestBed.resetTestingModule();
      vi.unstubAllGlobals();
    }
  });

  it('says when nothing needs the reader, and leads to a new conversation', async () => {
    await render({ items: [], counts: NO_COUNTS });
    expect(text('[data-testid=inbox-empty] h2')).toBe('Nothing needs you');
    expect(q('[data-testid=inbox-empty-start]')?.getAttribute('href')).toBe(
      '/c/c1/conversations/new',
    );
    expect(q('[data-testid=inbox-filters]')).toBeNull();
    expect(q('[data-testid=inbox-item]')).toBeNull();
  });

  it('leads to the drafts and to where agents may reach the reader', async () => {
    await render({ items: [], counts: NO_COUNTS });
    expect(q('[data-testid=inbox-drafts]')?.getAttribute('href')).toBe('/c/c1/drafts');
    expect(q('[data-testid=inbox-notifications]')?.getAttribute('href')).toBe(
      '/c/c1/notifications',
    );
  });

  it('tells a viewer that they see what waits but answer nothing (ADR-0077)', async () => {
    await render({ items: [], counts: NO_COUNTS }, { role: 'VIEWER' });
    expect(text('[data-testid=viewer-notice]')).toContain(
      'Viewers see what waits here, but don’t answer questions or decide approvals.',
    );
    // A Viewer starts nothing and has no drafts.
    expect(q('[data-testid=inbox-empty-start]')).toBeNull();
    expect(q('[data-testid=inbox-drafts]')).toBeNull();
  });

  it('says when the inbox cannot be read', async () => {
    await render(null);
    http.expectOne(INBOX).flush(problem(500), { status: 500, statusText: 'Error' });
    await settle();
    expect(el.textContent).toContain("Couldn't load the inbox");
  });

  it.each(Object.entries(SHOWN_AS) as [InboxItemKind, string][])(
    'shows a %s item',
    async (kind, selector) => {
      await render({ items: [INBOX_ITEMS[kind]()], counts: aFullInbox().counts });
      expect(q(selector)).not.toBeNull();
      expect(q('[data-testid=inbox-empty]')).toBeNull();
    },
  );

  it('groups every kind: needs you, stopped, approved by the reader, notices; with their counts on the pills', async () => {
    await render(aFullInbox());
    const group = (name: string) => q(`[data-testid=inbox-${name}]`);
    const headings = all('app-row-group h2').map((h) => h.firstChild?.textContent?.trim());
    expect(headings).toEqual(['Needs you', 'Stopped', 'You approved', 'Notices']);
    expect(group('needs')?.querySelectorAll('app-inbox-row')).toHaveLength(6);
    expect(group('turns')?.querySelectorAll('app-inbox-row')).toHaveLength(2);
    expect(group('notices')?.querySelectorAll('app-inbox-row')).toHaveLength(14);
    expect(pillCount('needs')).toBe('6');
    expect(pillCount('turns')).toBe('2');
    // An approval the reader gave is in a group of its own: not what needs them, and no notice.
    expect(group('given')?.querySelectorAll('app-inbox-row')).toHaveLength(1);
    expect(pillCount('given')).toBe('1');
    expect(pillCount('notices')).toBe('14');
    expect(q('[data-testid=inbox-truncated]')).toBeNull();
  });

  it('shows one group alone from its pill, kept in the URL', async () => {
    await render(aFullInbox());
    pill('turns')!.querySelector('input')!.click();
    await fixture.whenStable();
    expect(all('app-row-group')).toHaveLength(1);
    expect(q('[data-testid=inbox-turns]')).not.toBeNull();
    expect(TestBed.inject(Router).url).toBe('/c/c1/inbox?show=stopped');
    pill('all')!.querySelector('input')!.click();
    await answerReads();
    expect(all('app-row-group')).toHaveLength(4);
  });

  it('leads straight to the page that deals with an item, and opens here what is answered or read here', async () => {
    await render(aFullInbox());
    const leads = Object.fromEntries(
      all('app-inbox-row').map((el) => [
        el.dataset['kind'],
        el.querySelector('[data-testid=inbox-row-link]')?.getAttribute('href') ?? null,
      ]),
    );
    expect(leads).toEqual({
      DECISION: null,
      BINDING: null,
      ACCOUNT: null,
      DRAFTS: '/c/c1/drafts/d1',
      AUDIT_CHECK: '/c/c1/audit',
      SECURITY_FINDINGS: '/c/c1/findings/f-write',
      FAILED: `/c/c1/conversations/${IDS.conversation}`,
      WAITING: `/c/c1/conversations/${IDS.conversation}`,
      APPROVAL_GIVEN: null,
      RETENTION_OPEN: null,
      BUDGET: '/c/c1/accounts?tab=budget',
      COMPANY_SPEND: '/c/c1/model-access',
      SPEND_SYNC: null,
      // A new version is accepted here.
      TRIGGER: null,
      DEPARTURE: '/c/c1/members',
      CHAT_LINKED: null,
      CHAT_SUBSCRIPTION_SILENT: null,
      SEAT_FALLBACK: null,
      LICENCE: null,
      SCIM_LAST_OWNER: null,
      ACCESS_REVIEW: `/c/c1/agents/${IDS.agent}#access-review`,
      NOTIFICATION: null,
      TOOLS_CHANGED: '/c/c1/systems/sys-notes?tab=tools',
    });
  });

  it('says a group is empty while its pill shows it alone', async () => {
    await render(anInbox({ items: [INBOX_ITEMS.FAILED()] }));
    pill('needs')!.querySelector('input')!.click();
    await fixture.whenStable();
    expect(text('[data-testid=inbox-needs] li')).toBe('Nothing needs you now.');
  });

  it('has what waits longest open beside the list, and approves it', async () => {
    await render(
      anInbox({ items: [INBOX_ITEMS.DECISION()], counts: { ...NO_COUNTS, decisions: 1 } }),
    );
    expect(text('app-inbox-row [data-testid=inbox-row-open]')).toContain(
      'Wants to comment on SHOP-241',
    );
    expect(text('app-inbox-row [data-testid=inbox-row-conversation]')).toBe('SHOP-241-1');
    expect(q('[data-testid=shadow-badge]')).toBeNull();
    expect(text('[data-testid=inbox-head]')).toBe('Checkout fails for guest users');
    expect(text('[data-testid=inbox-item] header p')).toMatch(
      /^Approval · Business analyst · SHOP-241-1 · waiting/,
    );
    expect(q('[data-testid=inbox-open-conversation]')?.getAttribute('href')).toBe(
      `/c/c1/conversations/${IDS.conversation}`,
    );
    // Nothing else waits: there is no later one.
    expect(q('[data-testid=inbox-later]')).toBeNull();
    q('[data-testid=decide-APPROVED]')!.click();
    await settle();
    const req = http.expectOne({ method: 'POST', url: DECIDE_D2 });
    expect(req.request.headers.has('Idempotency-Key')).toBe(true);
    expect(req.request.body).toEqual({ outcome: 'APPROVED' });
    req.flush(anApproval({ status: 'DECIDED', outcome: 'APPROVED' }));
    await settle();
    expect(badge.refresh).toHaveBeenCalled();
    expect(text('[data-testid=inbox-done]')).toContain(
      'Approved: Comment on SHOP-241. Business analyst goes on with it.',
    );
    expect(text('[data-testid=inbox-settled]')).toContain('Approved: Comment on SHOP-241');
    expect(q('app-inbox-row')).toBeNull();
    expect(pillCount('needs')).toBe('0');
    await reread(anInbox({ items: [], counts: NO_COUNTS }));
    // Settled here, it keeps its line; the page does not turn empty under the reader.
    expect(q('[data-testid=inbox-done]')).not.toBeNull();
    expect(q('[data-testid=inbox-empty]')).toBeNull();
  });

  it('opens the next item only when the reader asks for it', async () => {
    const approval = INBOX_ITEMS.DECISION();
    await render(anInbox({ items: [anInboxItem(), approval] }));
    expect(q('[data-testid=inbox-open]')?.dataset['decisionId']).toBe('d1');
    all('[data-testid=decision-options] button')[0].click();
    await fixture.whenStable();
    q('[data-testid=decide-ANSWERED]')!.click();
    await settle();
    const req = http.expectOne({ method: 'POST', url: DECIDE_D1 });
    expect(req.request.body).toEqual({ option: 'Yes' });
    req.flush(aDecision({ status: 'DECIDED', outcome: 'ANSWERED', option: 'Yes' }));
    await settle();
    await reread(anInbox({ items: [approval] }));
    // A second click where Send was decides nothing.
    expect(q('[data-testid=inbox-open]')).toBeNull();
    expect(text('[data-testid=inbox-settled]')).toContain('Answered: Yes');
    expect(document.activeElement).toBe(q('[data-testid=inbox-head]'));
    q('[data-testid=inbox-next]')!.click();
    await fixture.whenStable();
    expect(q('[data-testid=inbox-open]')?.dataset['decisionId']).toBe('d2');
  });

  it('keeps what the reader writes while the inbox is read again, and sends it with that item alone', async () => {
    const items = [anInboxItem(), INBOX_ITEMS.DECISION()];
    await render(anInbox({ items }));
    q('[data-testid=own-answer]')!.click();
    await fixture.whenStable();
    expect(document.activeElement).toBe(el.querySelector('textarea'));
    typeInto(el.querySelector('textarea'), 'The app follows next quarter.');
    fixture.componentInstance['refresh']();
    await reread(
      anInbox({ items: [{ ...INBOX_ITEMS.BINDING(), since: '2020-01-01T00:00:00Z' }, ...items] }),
    );
    expect(q('[data-testid=inbox-open]')?.dataset['decisionId']).toBe('d1');
    expect(el.querySelector('textarea')?.value).toBe('The app follows next quarter.');
    q('[data-testid=inbox-later]')!.click();
    await fixture.whenStable();
    expect(q('[data-testid=inbox-open]')?.dataset['decisionId']).toBe('d2');
    expect(el.querySelector('textarea')).toBeNull();
  });

  it('says what an answer lacks, and sends an option with the words added to it', async () => {
    await render(anInbox({ items: [anInboxItem()] }));
    q('[data-testid=decide-ANSWERED]')!.click();
    await fixture.whenStable();
    expect(text('[data-testid=decision-missing]')).toBe('Pick an option or write an answer.');
    expect(q('[data-testid=decision-add-text]')).toBeNull();
    button('No, the web shop only')!.click();
    await fixture.whenStable();
    q('[data-testid=decision-add-text]')!.click();
    await fixture.whenStable();
    typeInto(el.querySelector('textarea'), 'The app follows next quarter.');
    q('[data-testid=decide-ANSWERED]')!.click();
    await settle();
    const req = http.expectOne({ method: 'POST', url: DECIDE_D1 });
    expect(req.request.body).toEqual({
      option: 'No, the web shop only',
      answer: 'The app follows next quarter.',
    });
    req.flush(
      aDecision({
        status: 'DECIDED',
        outcome: 'ANSWERED',
        option: 'No, the web shop only',
        answer: 'The app follows next quarter.',
      }),
    );
    await settle();
    expect(text('[data-testid=inbox-done]')).toContain(
      'No, the web shop only, “The app follows next quarter.”',
    );
    await reread(anInbox({ items: [], counts: NO_COUNTS }));
  });

  it('opens an item over the list on a smaller screen, and closes it once settled', async () => {
    await render(anInbox({ items: [INBOX_ITEMS.DECISION()] }), { screen: 24 });
    const panel = () => document.querySelector<HTMLElement>('[data-testid=inbox-item]');
    // Nothing opens by itself over the list.
    expect(panel()).toBeNull();
    await open('DECISION');
    expect(words(panel()!.querySelector('h2'))).toBe('Approval');
    expect(panel()!.textContent).toContain('Business analyst');
    expect(
      panel()!.querySelector('[data-testid=inbox-open-conversation]')?.getAttribute('href'),
    ).toBe(`/c/c1/conversations/${IDS.conversation}`);
    panel()!.querySelector<HTMLElement>('[data-testid=decide-DENIED]')!.click();
    await settle();
    http
      .expectOne({ method: 'POST', url: DECIDE_D2 })
      .flush(anApproval({ status: 'DECIDED', outcome: 'DENIED' }));
    await settle(5);
    expect(panel()).toBeNull();
    expect(text('[data-testid=inbox-done]')).toContain('Denied: Comment on SHOP-241');
    await reread(anInbox({ items: [], counts: NO_COUNTS }));
  });

  it('reads the inbox again when someone decided it first', async () => {
    await render(anInbox({ items: [INBOX_ITEMS.DECISION()] }));
    q('[data-testid=decide-DENIED]')!.click();
    await settle();
    http
      .expectOne({ method: 'POST', url: DECIDE_D2 })
      .flush(problem(409, 'DECISION_DECIDED', 'Someone decided it first.'), {
        status: 409,
        statusText: 'Conflict',
      });
    await settle();
    await reread(anInbox({ items: [], counts: NO_COUNTS }));
    expect(q('[data-testid=inbox-empty]')).not.toBeNull();
  });

  it('keeps a call the reader approved out of what needs them, and takes the approval back here', async () => {
    await render(anInbox({ items: [INBOX_ITEMS.APPROVAL_GIVEN()], counts: NO_COUNTS }));
    expect(pillCount('needs')).toBe('0');
    expect(pillCount('notices')).toBe('0');
    expect(pillCount('given')).toBe('1');
    const given = row('APPROVAL_GIVEN')!;
    expect(given.textContent).toContain('1 of 2');
    expect(given.textContent).toContain(
      'Wants to comment on SHOP-241: it waits for a second approver',
    );
    expect(given.querySelector('.text-human')).toBeNull();
    // It does not need the reader: it does not open by itself.
    expect(q('[data-testid=inbox-item]')).toBeNull();
    await open('APPROVAL_GIVEN');
    // Since the reader's approval, not since the agent asked.
    expect(text('[data-testid=inbox-item] header p')).toMatch(/approved .* ago$/);
    expect(q('[data-testid=decide-APPROVED]')).toBeNull();
    expect(text('[data-testid=decision-own-approval]')).toContain('You approved this call');
    q('[data-testid=take-back-open]')!.click();
    await fixture.whenStable();
    typeInto(el.querySelector('textarea'), 'Wrong issue.');
    q('[data-testid=decide-TAKE_BACK]')!.click();
    await settle();
    const req = http.expectOne({
      method: 'POST',
      url: '/api/companies/c1/decisions/d-given/decide',
    });
    expect(req.request.body).toEqual({ outcome: 'DENIED', note: 'Wrong issue.' });
    // As the server answers: denied, the approval that released nothing still named.
    req.flush({
      ...INBOX_ITEMS.APPROVAL_GIVEN().decision!,
      status: 'DECIDED',
      outcome: 'DENIED',
      mayTakeBack: false,
    });
    await settle();
    expect(text('[data-testid=inbox-done]')).toContain('Approval taken back');
    expect(text('[data-testid=inbox-done]')).toContain('The call is denied and does not run');
    await reread(anInbox({ items: [], counts: NO_COUNTS }));
  });

  /** A call of a conversation the reader may not read, as the inbox keeps it back (ADR-0124). */
  const withheld = () => {
    const call = anApproval({ id: 'd-pay', twoApprovers: true, approvals: [], reason: null });
    return anInboxItem({
      conversation: null,
      decision: {
        ...call,
        conversationTitle: null,
        contentWithheld: true,
        subject: { ...call.subject!, what: null, arguments: null },
      },
    });
  };

  it('shows a call it keeps back only when asked, says that the read is recorded, then lets approve', async () => {
    await render(anInbox({ items: [withheld()], counts: { ...NO_COUNTS, decisions: 1 } }));
    expect(text('[data-testid=inbox-open] h2')).toContain('Wants to call add_comment on Jira');
    expect(text('[data-testid=inbox-unread-hint]')).toContain('Showing it is recorded');
    // Nobody approves what they have not seen, and opening the inbox reads nothing.
    expect(q('[data-testid=decide-APPROVED]')).toBeNull();
    http.expectNone('/api/companies/c1/decisions/d-pay');

    q('[data-testid=inbox-show-call]')!.click();
    await settle();
    http
      .expectOne({ method: 'GET', url: '/api/companies/c1/decisions/d-pay' })
      .flush(anApproval({ id: 'd-pay', twoApprovers: true, approvals: [], reason: 'It asked.' }));
    await settle();
    await fixture.whenStable();
    expect(text('[data-testid=decision-what]')).toBe('Comment on SHOP-241?');
    expect(text('[data-testid=decision-reason]')).toBe('“It asked.”');
    expect(q('[data-testid=decide-APPROVED]')).not.toBeNull();
  });

  it('says why a call it keeps back cannot be shown, and reads the inbox again when it is gone', async () => {
    await render(anInbox({ items: [withheld()], counts: { ...NO_COUNTS, decisions: 1 } }));
    q('[data-testid=inbox-show-call]')!.click();
    await settle();
    http
      .expectOne({ method: 'GET', url: '/api/companies/c1/decisions/d-pay' })
      .flush(problem(404, 'NOT_FOUND'), { status: 404, statusText: 'Not Found' });
    await settle();
    expect(text('[data-testid=inbox-open-error]')).toContain(
      'You are no longer asked to approve this call.',
    );
    await reread(anInbox({ items: [], counts: NO_COUNTS }));
    expect(q('[data-testid=inbox-open]')).toBeNull();
  });

  it('has no pill for the reader’s own approvals while there is none', async () => {
    await render(anInbox({ items: [INBOX_ITEMS.DECISION()] }));
    expect(pill('given')).toBeNull();
    expect(pill('notices')).not.toBeNull();
  });

  it('approves and then takes the approval back on one visit, and says only what is true', async () => {
    const asked = anInboxItem({
      decision: anApproval({ id: 'd-given', twoApprovers: true, approvals: [] }),
    });
    await render(anInbox({ items: [asked], counts: { ...NO_COUNTS, decisions: 1 } }));
    q('[data-testid=decide-APPROVED]')!.click();
    await settle();
    const given = INBOX_ITEMS.APPROVAL_GIVEN();
    http
      .expectOne({ method: 'POST', url: '/api/companies/c1/decisions/d-given/decide' })
      .flush(given.decision!);
    await settle();
    expect(text('[data-testid=inbox-done]')).toContain('Approved, 1 of 2');
    // Read again, the same call is back as the approval the reader gave.
    await reread(anInbox({ items: [given], counts: NO_COUNTS }));
    expect(all('[data-testid=inbox-done]')).toHaveLength(1);
    await open('APPROVAL_GIVEN');
    q('[data-testid=take-back-open]')!.click();
    await fixture.whenStable();
    q('[data-testid=decide-TAKE_BACK]')!.click();
    await settle();
    http
      .expectOne({ method: 'POST', url: '/api/companies/c1/decisions/d-given/decide' })
      .flush({ ...given.decision!, status: 'DECIDED', outcome: 'DENIED', mayTakeBack: false });
    await settle();
    // One line is left, and it is the take-back: "runs once a second person approves it" is gone.
    const lines = all('[data-testid=inbox-done]').map((l) => l.textContent ?? '');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('Approval taken back');
    expect(el.textContent).not.toContain('Approved, 1 of 2');
    expect(el.textContent).not.toContain('It runs once a second person approves it');
    await reread(anInbox({ items: [], counts: NO_COUNTS }));
  });

  it('reads the inbox again when a take-back is refused because the reader is no longer an approver', async () => {
    await render(anInbox({ items: [INBOX_ITEMS.APPROVAL_GIVEN()], counts: NO_COUNTS }));
    await open('APPROVAL_GIVEN');
    q('[data-testid=take-back-open]')!.click();
    await fixture.whenStable();
    q('[data-testid=decide-TAKE_BACK]')!.click();
    await settle();
    http
      .expectOne({ method: 'POST', url: '/api/companies/c1/decisions/d-given/decide' })
      .flush(problem(409, 'CONVERSATION_BOUND', 'You are not one of its approvers.'), {
        status: 409,
        statusText: 'Conflict',
      });
    await settle();
    // The server no longer lists it: the row and its action go.
    await reread(anInbox({ items: [], counts: NO_COUNTS }));
    expect(row('APPROVAL_GIVEN')).toBeNull();
    expect(q('[data-testid=inbox-done]')).toBeNull();
  });

  it('offers “for good” on a repository only when the server says the reader may edit the agent', async () => {
    const item = INBOX_ITEMS.DECISION();
    item.decision = anApproval({ subject: { type: 'REPOSITORY', repositoryName: 'acme/docs' } });
    await render(anInbox({ items: [item] }), { editable: true });
    expect(text('[data-testid=decide-APPROVED-CONVERSATION]')).toBe('Allow for this conversation');
    expect(q('[data-testid=decide-APPROVED-AGENT]')).not.toBeNull();
    fixture.destroy();
    TestBed.resetTestingModule();
    await render(anInbox({ items: [item] }), { editable: false });
    expect(q('[data-testid=decide-APPROVED-CONVERSATION]')).not.toBeNull();
    expect(q('[data-testid=decide-APPROVED-AGENT]')).toBeNull();
  });

  it("marks a row of a shadow conversation, by its conversation or by its decision's", async () => {
    const waits = INBOX_ITEMS.BINDING();
    await render(
      anInbox({ items: [{ ...waits, conversation: { ...waits.conversation!, shadow: true } }] }),
    );
    expect(text('app-inbox-row [data-testid=shadow-badge]')).toBe('Shadow');
    fixture.destroy();
    TestBed.resetTestingModule();
    const asked = INBOX_ITEMS.DECISION();
    await render(
      anInbox({
        items: [
          {
            ...asked,
            conversation: null,
            decision: { ...asked.decision!, conversationShadow: true },
          },
        ],
      }),
    );
    expect(text('app-inbox-row [data-testid=shadow-badge]')).toBe('Shadow');
  });

  it('connects an account here: the token the system takes', async () => {
    await render(anInbox({ items: [INBOX_ITEMS.BINDING()] }));
    expect(text('app-inbox-row app-state')).toBe('Connect Jira');
    expect(text('[data-testid=inbox-row-conversation]')).toBe('SHOP-241-1');
    // Jira's app offers no sign-in here: a token only.
    expect(q('[data-testid=binding-sign-in]')).toBeNull();
    const token = q('[data-testid=binding-token]') as HTMLInputElement;
    expect(q('[data-testid=binding-card]')?.getAttribute('data-appearance')).toBe('inline');
    typeInto(token, 'jira-pat');
    await fixture.whenStable();
    token.form!.requestSubmit();
    await settle();
    const store = http.expectOne({ method: 'PUT', url: `${ACCOUNTS}/${IDS.jira}/token` });
    store.flush(aMyAccount());
    await settle();
    http
      .expectOne({
        method: 'POST',
        url: `/api/companies/c1/conversations/${IDS.conversation}/bindings/${IDS.jira}/continue`,
      })
      .flush(aBinding({ systemId: IDS.jira, systemName: 'Jira', text: 'Jira: your own account' }));
    await settle();
    expect(text('[data-testid=inbox-done]')).toContain(
      'Connected: Jira: your own account. Business analyst goes on.',
    );
    await reread(anInbox({ items: [], counts: NO_COUNTS }));
  });

  it('signs in with the system of a Connect card, coming back to the inbox', async () => {
    await render(anInbox({ items: [INBOX_ITEMS.BINDING()] }), {
      accounts: [{ ...JIRA_TO_CONNECT, oauthAvailable: true }],
    });
    q('[data-testid=binding-sign-in]')!.click();
    await settle();
    const req = http.expectOne({ method: 'POST', url: `${ACCOUNTS}/${IDS.jira}/oauth` });
    expect(req.request.body).toEqual({ returnTo: '/c/c1/inbox' });
    req.flush({ authorizationUrl: 'https://jira.test/authorize' });
    await settle();
    expect(assign).toHaveBeenCalledWith('https://jira.test/authorize');
  });

  it('picks a grant from a Connect card, its choices from the reader’s accounts', async () => {
    const item = INBOX_ITEMS.BINDING();
    item.binding = {
      ...item.binding!,
      systemId: IDS.github,
      systemName: 'GitHub',
      reason: 'PICK_GRANT',
      choices: [IDS.analystsGrant],
    };
    await render(anInbox({ items: [item] }), {
      accounts: [aMyAccount({ account: null, binding: 'CHOOSE', grants: [aGrantChoice()] })],
    });
    const choice = all('[data-testid=binding-grant]').find((b) =>
      b.textContent?.includes('Analysts'),
    );
    expect(choice?.textContent).toContain('svc-reader');
    choice!.click();
    await settle();
    const req = http.expectOne({
      method: 'POST',
      url: `/api/companies/c1/conversations/${IDS.conversation}/bindings/${IDS.github}/choose`,
    });
    expect(req.request.body).toEqual({ grantId: IDS.analystsGrant });
    req.flush({ ...aConversation().bindings[0] });
    await settle();
    expect(badge.refresh).toHaveBeenCalled();
    expect(text('[data-testid=inbox-done]')).toContain('Connected');
    await reread(anInbox({ items: [] }));
  });

  it('retries a failed turn with an Idempotency-Key, then collapses its row', async () => {
    await render(anInbox({ items: [INBOX_ITEMS.FAILED()] }));
    expect(row('FAILED')?.textContent).toContain('The budget of Alice Novak is spent until 1 Nov.');
    expect(text('app-inbox-row app-state')).toBe('Usage limit reached');
    expect(q('[data-testid=inbox-row-note]')?.textContent).toBe('Checkout fails for guest users');
    expect(row('FAILED')?.querySelector('.text-human')).toBeNull();
    q('[data-testid=inbox-retry]')!.click();
    await settle();
    const req = http.expectOne({
      method: 'POST',
      url: `/api/companies/c1/conversations/${IDS.conversation}/retry`,
    });
    expect(req.request.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
    req.flush(aConversation());
    await settle();
    expect(text('[data-testid=inbox-done]')).toContain(
      'Queued again: Checkout fails for guest users. Business analyst tries again.',
    );
    await reread(anInbox({ items: [] }));
  });

  it('says why a turn waits, with its reset and the link to the fix', async () => {
    await render(anInbox({ items: [INBOX_ITEMS.WAITING()] }));
    expect(row('WAITING')?.textContent).toContain('Your budget is spent.');
    expect(text('[data-testid=inbox-row-note]')).toContain('Resets');
    expect(q('[data-testid=queue-reason-fix]')?.getAttribute('href')).toBe(
      '/c/c1/accounts?tab=budget',
    );
  });

  it('signs a system’s credential in again, coming back to the inbox', async () => {
    await render(anInbox({ items: [INBOX_ITEMS.ACCOUNT()] }));
    // The link lands on the credential itself, on its system's page.
    expect(q('[data-testid=inbox-open-link]')?.getAttribute('href')).toBe(
      `/c/c1/systems/${IDS.github}#credential-${IDS.readerGithubAccount}`,
    );
    q('[data-testid=inbox-sign-in]')!.click();
    await settle();
    const req = http.expectOne({
      method: 'POST',
      url: `/api/companies/c1/systems/${IDS.github}/credentials/${IDS.readerGithubAccount}/oauth`,
    });
    expect(req.request.body).toEqual({ returnTo: '/c/c1/inbox' });
    req.flush({ authorizationUrl: 'https://github.test/authorize' });
    await settle();
    expect(assign).toHaveBeenCalledWith('https://github.test/authorize');
  });

  it('enables a disabled credential, and what waited on it goes on', async () => {
    const item = INBOX_ITEMS.ACCOUNT();
    item.account = {
      ...item.account!,
      credential: { ...item.account!.credential!, enabled: false },
    };
    await render(anInbox({ items: [item] }));
    expect(text('[data-testid=inbox-head]')).toBe(
      'The credential svc-reader of GitHub is disabled',
    );
    expect(q('[data-testid=inbox-sign-in]')).toBeNull();
    q('[data-testid=inbox-enable]')!.click();
    await settle();
    const req = http.expectOne({
      method: 'PATCH',
      url: `/api/companies/c1/systems/${IDS.github}/credentials/${IDS.readerGithubAccount}`,
    });
    expect(req.request.body).toEqual({ enabled: true });
    req.flush({});
    await settle();
    expect(text('[data-testid=inbox-done]')).toContain(
      'Enabled: svc-reader. 3 conversations go on.',
    );
    await reread(anInbox({ items: [], counts: NO_COUNTS }));
  });

  it('sends a refused token to its credential on the system’s page, with nothing to do here', async () => {
    const item = INBOX_ITEMS.ACCOUNT();
    item.account = {
      ...item.account!,
      credential: { ...item.account!.credential!, kind: 'TOKEN' },
    };
    await render(anInbox({ items: [item] }));
    expect(q('[data-testid=inbox-sign-in]')).toBeNull();
    expect(q('[data-testid=inbox-enable]')).toBeNull();
    const link = q('[data-testid=inbox-open-link]')!;
    expect(text('[data-testid=inbox-open-link]')).toBe('Store a new token');
    expect(link.getAttribute('href')).toBe(
      `/c/c1/systems/${IDS.github}#credential-${IDS.readerGithubAccount}`,
    );
  });

  it('unlinks a chat account that was not the reader’s', async () => {
    await render(anInbox({ items: [INBOX_ITEMS.CHAT_LINKED()] }));
    await open('CHAT_LINKED');
    expect(text('[data-testid=inbox-head]')).toBe('A Slack account was linked to you');
    expect(text('[data-testid=inbox-open-text]')).toBe(
      'The Slack user @anovak was linked to your account.',
    );
    const unlink = q('[data-testid=inbox-chat-unlink]')!;
    expect(unlink.getAttribute('aria-label')).toBe('Unlink the Slack account');
    unlink.click();
    await settle();
    http
      .expectOne({ method: 'DELETE', url: '/api/companies/c1/me/accounts/sys-slack' })
      .flush(null);
    await settle();
    expect(text('[data-testid=inbox-open] [role=status]')).toBe('Unlinked');
    await reread(anInbox({ items: [] }));
  });

  it('shows what an agent told the reader whole, in its own lines and never as markup', async () => {
    const message = ['Three tickets need you:', '- SHOP-1', '- <b>SHOP-3</b>'].join('\n');
    const item = INBOX_ITEMS.NOTIFICATION();
    await render(
      anInbox({
        items: [{ ...item, notification: { id: '2', title: null, message } }],
        counts: NO_COUNTS,
      }),
    );
    expect(row('NOTIFICATION')?.textContent).toContain('Business analyst wrote to you');
    expect(row('NOTIFICATION')?.textContent).toContain('Three tickets need you:');
    await open('NOTIFICATION');
    expect(text('[data-testid=inbox-head]')).toBe('Three tickets need you:');
    const body = q('[data-testid=inbox-open-text]')!;
    expect(body.textContent?.trim()).toBe(message);
    expect(body.className).toContain('whitespace-pre-line');
  });

  it('accepts a trigger’s new version, naming the version', async () => {
    await render(anInbox({ items: [INBOX_ITEMS.TRIGGER()] }));
    await open('TRIGGER');
    await answerReads();
    expect(text('[data-testid=inbox-open-text]')).toBe(
      'Runs version 5 of Business analyst; version 6 may do more.',
    );
    expect(q('[data-testid=inbox-open-link]')?.getAttribute('href')).toBe(
      '/c/c1/triggers/t-triage',
    );
    q('[data-testid=inbox-trigger-accept]')!.click();
    await settle();
    const req = http.expectOne({
      method: 'POST',
      url: '/api/companies/c1/triggers/t-triage/accept',
    });
    expect(req.request.body).toEqual({ version: 6 });
    req.flush(aTrigger({ id: 't-triage', acceptedVersion: 6, currentVersion: 6 }));
    await settle();
    expect(text('[data-testid=inbox-trigger] [role=status]')).toBe('Runs version 6');
    await reread(anInbox({ items: [] }));
  });

  it('offers a new version’s acceptance to the trigger’s author alone (H2)', async () => {
    await render(anInbox({ items: [INBOX_ITEMS.TRIGGER()] }));
    await open('TRIGGER');
    await answerReads({ principalId: 'p-someone-else' });
    expect(text('[data-testid=inbox-open-text]')).toBe(
      'Runs version 5 of Business analyst; version 6 may do more.',
    );
    expect(q('[data-testid=inbox-trigger-accept]')).toBeNull();
  });

  describe('dismissing a notice', () => {
    const SPEND = '/api/companies/c1/inbox/dismissals/COMPANY_SPEND%3A2026-10';
    const spendInbox = () => anInbox({ items: [INBOX_ITEMS.COMPANY_SPEND()], counts: NO_COUNTS });
    const dismissButton = () => q('[data-testid=inbox-notice-dismiss]');

    it('offers Dismiss only on a notice that only informs the reader', async () => {
      await render(aFullInbox());
      const dismissible = all('[data-testid=inbox-notice]')
        .filter((row) => row.querySelector('[data-testid=inbox-notice-dismiss]'))
        .map((row) => row.dataset['kind']);
      expect(dismissible).toEqual([
        'BUDGET',
        'COMPANY_SPEND',
        'SPEND_SYNC',
        'CHAT_LINKED',
        'SEAT_FALLBACK',
        'LICENCE',
        'NOTIFICATION',
        'SCIM_LAST_OWNER',
      ]);
      // Named for a screen reader by what it dismisses; 44px on a phone.
      const button = q('[data-kind=COMPANY_SPEND] [data-testid=inbox-notice-dismiss]')!;
      expect(button.getAttribute('aria-label')).toBe(
        'Dismiss the notice: The company’s spend crossed its alert amount',
      );
      expect(button.className).toContain('max-md:size-11');
    });

    it('offers it on a trigger’s notice the server says only informs', async () => {
      await render(
        anInbox({
          items: [
            anInboxItem({
              kind: 'TRIGGER',
              decision: null,
              conversation: null,
              noticeKey: 'TRIGGER:t-triage:PAUSED:USER:1792051200000',
              dismissible: true,
              trigger: {
                triggerId: 't-triage',
                name: 'Triage new bugs',
                reason: 'PAUSED',
                detail: 'USER',
              },
            }),
          ],
          counts: NO_COUNTS,
        }),
      );
      q('[data-kind=TRIGGER] [data-testid=inbox-notice-dismiss]')!.click();
      await settle();
      http
        .expectOne({
          method: 'PUT',
          url: '/api/companies/c1/inbox/dismissals/TRIGGER%3At-triage%3APAUSED%3AUSER%3A1792051200000',
        })
        .flush(null);
      await settle();
      expect(text('[data-testid=inbox-dismissed]')).toContain('Triage new bugs');
      await reread(anInbox({ items: [], counts: NO_COUNTS }));
    });

    it('hides it at once for the reader, with Undo in its place, until they undo it', async () => {
      await render(spendInbox());
      expect(pillCount('notices')).toBe('1');
      dismissButton()!.focus();
      dismissButton()!.click();
      await settle();
      // At once, before the server answers: its line, with Undo, and nothing left to count.
      expect(text('[data-testid=inbox-dismissed]')).toBe(
        'Dismissed: The company’s spend crossed its alert amount. It comes back if it changes. Undo',
      );
      expect(q('[data-testid=inbox-notice]')).toBeNull();
      expect(pillCount('notices')).toBe('0');
      const undo = q('[data-testid=inbox-dismissed-undo]')!;
      expect(undo.getAttribute('aria-label')).toBe(
        'Undo dismissing The company’s spend crossed its alert amount',
      );
      expect(document.activeElement).toBe(undo);
      http.expectOne({ method: 'PUT', url: SPEND }).flush(null);
      await settle();
      // The inbox, read again, no longer lists it; its line keeps its place on this visit.
      await reread(anInbox({ items: [], counts: NO_COUNTS }));
      expect(q('[data-testid=inbox-dismissed]')).not.toBeNull();
      expect(q('[data-testid=inbox-empty]')).toBeNull();

      q('[data-testid=inbox-dismissed-undo]')!.click();
      await settle();
      // Undo: the row is back at once, and the inbox is read again once the server shows it.
      expect(q('[data-testid=inbox-dismissed]')).toBeNull();
      expect(q('[data-testid=inbox-notice][data-kind=COMPANY_SPEND]')).not.toBeNull();
      expect(document.activeElement).toBe(dismissButton());
      http.expectOne({ method: 'DELETE', url: SPEND }).flush(null);
      await settle();
      http.expectOne(INBOX).flush(spendInbox());
      await answerReads();
      expect(q('[data-testid=inbox-notice][data-kind=COMPANY_SPEND]')).not.toBeNull();
      expect(q('[data-testid=inbox-dismissed]')).toBeNull();
      expect(pillCount('notices')).toBe('1');
    });

    it('brings the notice back, saying why, when the server refuses it', async () => {
      await render(spendInbox());
      dismissButton()!.click();
      await settle();
      http
        .expectOne({ method: 'PUT', url: SPEND })
        .flush(problem(409, 'NOTICE_NOT_DISMISSIBLE', 'This notice asks you to act.'), {
          status: 409,
          statusText: 'Conflict',
        });
      await settle();
      expect(q('[data-testid=inbox-dismissed]')).toBeNull();
      expect(text('[data-kind=COMPANY_SPEND] [data-testid=inbox-row-error]')).toBe(
        "Couldn't dismiss it: This notice asks you to act, so it stays until that is done.",
      );
      expect(
        q('[data-kind=COMPANY_SPEND] [data-testid=inbox-row-error]')?.getAttribute('role'),
      ).toBe('alert');
      expect(pillCount('notices')).toBe('1');
    });

    it('keeps it dismissed, saying why, when the undo fails', async () => {
      await render(spendInbox());
      dismissButton()!.click();
      await settle();
      http.expectOne({ method: 'PUT', url: SPEND }).flush(null);
      await settle();
      await reread(anInbox({ items: [], counts: NO_COUNTS }));
      q('[data-testid=inbox-dismissed-undo]')!.click();
      await settle();
      http
        .expectOne({ method: 'DELETE', url: SPEND })
        .flush(problem(500, undefined, 'The server failed.'), {
          status: 500,
          statusText: 'Error',
        });
      await settle();
      expect(text('[data-testid=inbox-dismissed]')).toContain('Dismissed');
      expect(text('[data-testid=inbox-dismissed-error]')).toBe(
        "Couldn't undo: Something went wrong on the server. Try again in a moment.",
      );
      expect(q('[data-testid=inbox-notice]')).toBeNull();
    });
  });

  it('back from a sign-in, continues the waiting bindings of that system', async () => {
    await render(null, { url: `/c/c1/inbox?account=connected&system=${IDS.jira}` });
    // The page's read and the continue's own read of the inbox, if it came first.
    for (const req of http.match(INBOX)) req.flush(anInbox({ items: [INBOX_ITEMS.BINDING()] }));
    await settle(5);
    for (const req of http.match(ACCOUNTS)) req.flush({ items: [JIRA_TO_CONNECT] });
    http
      .expectOne({
        method: 'POST',
        url: `/api/companies/c1/conversations/${IDS.conversation}/bindings/${IDS.jira}/continue`,
      })
      .flush(aConversation().bindings[0]);
    await settle();
    for (const req of http.match(INBOX)) req.flush(anInbox({ items: [] }));
    await settle();
    await fixture.whenStable();
    expect(q('[data-testid=inbox-sign-in-result]')?.textContent).toContain(
      'Its conversation goes on.',
    );
  });

  it('says a sign-in that failed', async () => {
    await render(anInbox({ items: [] }), { url: '/c/c1/inbox?account=denied' });
    expect(q('[data-testid=inbox-sign-in-result]')?.textContent).toContain('You declined');
  });

  it('says when a kind holds more than the inbox lists, and counts them', async () => {
    await render(
      anInbox({
        items: [INBOX_ITEMS.FAILED()],
        counts: { ...NO_COUNTS, failed: 140 },
      }),
    );
    expect(q('[data-testid=inbox-truncated]')).not.toBeNull();
    expect(pillCount('turns')).toBe('140');
  });
});
