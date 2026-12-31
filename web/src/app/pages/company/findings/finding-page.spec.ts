import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { AuditEvent, Licence, RunFinding } from '../../../api/generated/models';
import { InboxCounts } from '../../../core/inbox-counts';
import { aCommunityLicence, aRunFinding, aRunReviewRule } from '../../../testing/fixtures';
import {
  fakeCurrentCompany,
  fakeLicence,
  fakeNotify,
  problem,
  provideTestHttp,
  settle,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { FindingPage } from './finding-page';

const ID = '7a0c1f5e-0000-7c3a-9b4e-2f1a3c5d7e9f';
const RUN = '4d2f8a10-0000-7c3a-9b4e-2f1a3c5d7e9f';
const CONVERSATION = '9ca950af-0000-7c3a-9b4e-2f1a3c5d7e9f';
const FINDING = `/api/companies/c1/run-findings/${ID}`;
const RULES = '/api/companies/c1/run-review/rules';

function anEvent(overrides: Partial<AuditEvent> = {}): AuditEvent {
  return {
    id: 'e1',
    seq: 42,
    occurredAt: '2026-12-01T09:29:00Z',
    actor: { type: 'AGENT', id: 'a1', display: 'Analyst' },
    action: 'tool.denied',
    targetType: 'run',
    targetId: RUN,
    details: { tool: 'jira.delete_issue', step: 'AGENT' },
    hash: 'a'.repeat(64),
    prevHash: 'b'.repeat(64),
    ...overrides,
  };
}

describe('FindingPage', () => {
  let fixture: ComponentFixture<FindingPage>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let notify: ReturnType<typeof fakeNotify>['notify'];
  let inbox: { refresh: ReturnType<typeof vi.fn> };

  async function open(finding: RunFinding | null, licence: Licence | null = null) {
    const notifier = fakeNotify();
    notify = notifier.notify;
    inbox = { refresh: vi.fn() };
    TestBed.configureTestingModule({
      imports: [FindingPage],
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany('ADMIN').provider,
        fakeLicence(licence ?? undefined).provider,
        notifier.provider,
        { provide: InboxCounts, useValue: inbox },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(FindingPage);
    fixture.componentRef.setInput('findingId', ID);
    el = fixture.nativeElement;
    await settle();
    for (const req of http.match(FINDING)) {
      if (finding) req.flush(finding);
      else req.flush(problem(404), { status: 404, statusText: 'Not Found' });
    }
    for (const req of http.match(RULES)) req.flush([aRunReviewRule()]);
    await settle();
    await fixture.whenStable();
  }

  const q = (id: string) => el.querySelector<HTMLElement>(`[data-testid=${id}]`);

  afterEach(() => http.verify());

  it('shows the rule, the run, the facts and the audit entries', async () => {
    await open(aRunFinding({ evidenceEvents: [anEvent()] }));
    expect(words(el.querySelector('h1'))).toBe('Many denied tools in one run');
    expect(words(q('finding-severity'))).toBe('Medium severity');
    expect(words(q('finding-status'))).toBe('Open');
    expect(words(q('finding-rule'))).toBe('Rule denied-tools · version 1');
    expect(words(q('finding-rule-description'))).toBe(
      'A run was denied at least 5 different tools.',
    );
    expect(q('finding-run')?.querySelector('a')?.getAttribute('href')).toBe(`/c/c1/runs/${RUN}`);
    expect(words(q('finding-agent'))).toBe('Analyst');
    expect(words(q('finding-trigger'))).toContain('None');
    expect(words(el.querySelector('[data-fact=deniedTools]'))).toBe('6');
    expect([...el.querySelectorAll('[data-fact=tools] li')].map((li) => words(li))).toEqual([
      'jira.delete_issue',
      'github.merge',
    ]);
    const event = q('evidence-event')!;
    expect(words(event)).toContain('tool.denied');
    expect(words(event)).toContain('Analyst · jira.delete_issue');
    expect(words(event)).toContain('#42');
    expect(q('finding-audit-link')?.getAttribute('href')).toBe(
      `/c/c1/audit?targetType=run&targetId=${RUN}`,
    );
    expect(words(q('status-set'))).toBe('Open: nobody has looked at it yet.');
  });

  it('links to the conversation when the server names its key', async () => {
    await open(aRunFinding());
    const link = q('finding-conversation')?.querySelector('a');
    expect(words(link)).toBe('shop-123-dev-1');
    expect(link?.getAttribute('href')).toBe(`/c/c1/conversations/${CONVERSATION}`);
  });

  it('shows the conversation as an id, without a link, when the reader may not open it', async () => {
    await open(aRunFinding({ conversationKey: null }));
    const cell = q('finding-conversation')!;
    expect(cell.querySelector('a')).toBeNull();
    expect(words(cell)).toContain(CONVERSATION);
    // The run is the conversation's turn: no link to it either.
    expect(q('finding-run')?.querySelector('a')).toBeNull();
    expect(words(q('finding-run'))).toContain(RUN);
    expect(words(cell)).toContain('You cannot open this conversation');
  });

  it('names the trigger of a trigger’s conversation', async () => {
    await open(aRunFinding({ triggerId: 't-1', triggerName: 'Bug triage' }));
    const link = q('finding-trigger')?.querySelector('a');
    expect(words(link)).toBe('Bug triage');
    expect(link?.getAttribute('href')).toBe('/c/c1/triggers/t-1');
  });

  it('says when the entries named cannot be shown', async () => {
    await open(aRunFinding({ evidenceEvents: [] }));
    expect(words(q('no-evidence'))).toContain('1 entry is named');
  });

  it('sets the status with a note, and keeps the entries already read', async () => {
    await open(aRunFinding({ evidenceEvents: [anEvent()] }));
    const save = q('save-status')!;
    expect(save.hasAttribute('disabled')).toBe(true);
    const select = el.querySelector<HTMLSelectElement>('#finding-status-select')!;
    select.value = 'FALSE_POSITIVE';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    typeInto(el.querySelector('#finding-note'), ' A known migration. ');
    await settle();
    expect(save.hasAttribute('disabled')).toBe(false);
    save.click();
    await settle();
    const req = http.expectOne({ method: 'PUT', url: `${FINDING}/status` });
    expect(req.request.body).toEqual({ status: 'FALSE_POSITIVE', note: 'A known migration.' });
    req.flush(
      aRunFinding({
        status: 'FALSE_POSITIVE',
        note: 'A known migration.',
        statusBy: 'u-admin',
        statusByName: 'Adam Admin',
        statusAt: '2026-12-02T08:00:00Z',
      }),
    );
    await settle();
    expect(notify.success).toHaveBeenCalledWith('The finding is false positive');
    expect(inbox.refresh).not.toHaveBeenCalled();
    expect(words(q('finding-status'))).toBe('False positive');
    expect(words(q('status-set'))).toContain('False positive, set by Adam Admin on');
    expect(q('evidence-event')).not.toBeNull();
    expect(q('save-status')!.hasAttribute('disabled')).toBe(true);
  });

  it('has the inbox counted again once a serious finding has a status', async () => {
    await open(aRunFinding({ severity: 'HIGH' }));
    const select = el.querySelector<HTMLSelectElement>('#finding-status-select')!;
    select.value = 'CONFIRMED';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    q('save-status')!.click();
    await settle();
    http
      .expectOne({ method: 'PUT', url: `${FINDING}/status` })
      .flush(aRunFinding({ severity: 'HIGH', status: 'CONFIRMED' }));
    await settle();
    expect(inbox.refresh).toHaveBeenCalledOnce();
  });

  it('words a status the server refused', async () => {
    await open(aRunFinding());
    const select = el.querySelector<HTMLSelectElement>('#finding-status-select')!;
    select.value = 'CONFIRMED';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    q('save-status')!.click();
    await settle();
    http
      .expectOne({ method: 'PUT', url: `${FINDING}/status` })
      .flush(problem(403), { status: 403, statusText: 'Forbidden' });
    await settle();
    expect(words(q('status-error'))).toContain('Only owners and admins');
    expect(words(q('finding-status'))).toBe('Open');
  });

  it('says so when there is no such finding', async () => {
    await open(null);
    expect(words(el)).toContain('There is no such finding in this company.');
  });

  it('shows what Community lacks, and asks the server nothing', async () => {
    await open(aRunFinding(), aCommunityLicence());
    expect(words(q('findings-edition'))).toContain('need a Pro licence');
    expect(q('status-form')).toBeNull();
  });
});
