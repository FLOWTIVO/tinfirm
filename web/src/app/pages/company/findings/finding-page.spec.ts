import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { AuditEvent, Licence, RunFinding } from '../../../api/generated/models';
import { InboxCounts } from '../../../core/inbox-counts';
import {
  aCommunityLicence,
  aRunFinding,
  aRunReviewRule,
  aSystem,
  IDS,
} from '../../../testing/fixtures';
import {
  fakeCurrentCompany,
  fakeLicence,
  fakeNotify,
  problem,
  provideTestHttp,
  settle,
  submitForm,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { FindingDecisions } from './finding-decisions';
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
  let navigate: ReturnType<typeof vi.spyOn>;
  let list: FindingDecisions;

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
        FindingDecisions,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    list = TestBed.inject(FindingDecisions);
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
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
    // Asked only for facts that name a system by its id.
    for (const req of http.match((r) => r.url === '/api/companies/c1/systems')) {
      req.flush({ items: [aSystem({ id: IDS.jira, name: 'Jira' })] });
    }
    await fixture.whenStable();
  }

  const q = (id: string) => el.querySelector<HTMLElement>(`[data-testid=${id}]`);
  const inPanel = (selector: string) => document.querySelector<HTMLElement>(selector);
  /** Opens the panel of a decision and presses its button, with a note when one is given. */
  const decide = async (button: string, note?: string) => {
    q(button)!.click();
    await settle();
    await fixture.whenStable();
    if (note !== undefined) typeInto(inPanel('#finding-note'), note);
    submitForm(inPanel('#decide-finding-form'));
    await settle();
    return http.expectOne({ method: 'PUT', url: `${FINDING}/status` });
  };

  afterEach(() => {
    http.verify();
    TestBed.resetTestingModule();
  });

  it('shows what the rule looks for, the run, the facts and the audit entries', async () => {
    await open(aRunFinding({ evidenceEvents: [anEvent()] }));
    expect(words(el.querySelector('h1'))).toBe('Many denied tools in one run');
    expect(words(q('finding-severity'))).toBe(
      'Medium. A run was denied at least 5 different tools.',
    );
    expect(q('finding-decided')).toBeNull();
    expect(words(q('finding-agent'))).toBe('Analyst');
    expect(q('finding-agent-link')?.getAttribute('href')).toMatch(/^\/c\/c1\/agents\//);
    expect(words(q('finding-trigger'))).toContain('Started by a person');
    expect(words(el.querySelector('[data-fact=deniedTools] dd'))).toBe('6');
    expect([...el.querySelectorAll('[data-fact=tools] li')].map((li) => words(li))).toEqual([
      'jira.delete_issue',
      'github.merge',
    ]);
    const event = q('evidence-event')!;
    expect(words(event)).toContain('Was denied jira.delete_issue');
    // An entry opens in a panel here: the finding stays where it is.
    event.querySelector('button')!.click();
    await settle();
    await fixture.whenStable();
    const entry = document.querySelector('[data-testid=audit-entry]');
    expect(words(entry)).toContain('Allowed No, it is not one of the agent’s tools');
    document.querySelector('.cdk-overlay-container')?.replaceChildren();
    expect(q('finding-audit-link')?.getAttribute('href')).toBe(
      `/c/c1/audit?targetType=run&targetId=${RUN}`,
    );
    expect(words(q('finding-rule'))).toContain('About the rule: version 1');
    expect(words(q('finding-rule'))).toContain('Rule denied-tools');
    expect(words(q('finding-rule'))).toContain('Denied tools 5');
  });

  it('names the systems of the facts', async () => {
    const facts = { tools: [{ tool: 'delete_issue', systemId: IDS.jira, step: 'AGENT' }] };
    await open(aRunFinding({ facts }));
    expect(words(q('finding-facts'))).toContain(
      'delete_issue on Jira, not one of the agent’s tools',
    );
  });

  it('links to the run when the server names its conversation', async () => {
    await open(aRunFinding());
    const link = q('finding-run')?.querySelector('a');
    expect(words(link)).toContain('shop-123-dev-1');
    expect(link?.getAttribute('href')).toBe(`/c/c1/conversations/${CONVERSATION}/runs/${RUN}`);
  });

  it('names the conversation by its id, without a link, when the reader may not open it', async () => {
    await open(aRunFinding({ conversationKey: null }));
    const row = q('finding-run')!;
    expect(row.querySelector('a')).toBeNull();
    expect(words(row)).toContain(`Conversation ${CONVERSATION.slice(0, 8)}`);
    expect(words(row)).toContain('You cannot open it or its run.');
  });

  it('names the trigger that started the run', async () => {
    await open(aRunFinding({ triggerId: 't-1', triggerName: 'Bug triage' }));
    const link = q('finding-trigger')?.querySelector('a');
    expect(words(link)).toContain('Bug triage');
    expect(link?.getAttribute('href')).toBe('/c/c1/triggers/t-1');
  });

  it('says when the entries named cannot be shown', async () => {
    await open(aRunFinding({ evidenceEvents: [] }));
    expect(words(q('no-evidence'))).toContain('1 entry is named');
  });

  it('sets a finding aside with a note, keeps the entries read, and goes back to the list', async () => {
    await open(aRunFinding({ evidenceEvents: [anEvent()] }));
    const req = await decide('decide-FALSE_POSITIVE', ' A known migration. ');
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
    expect(notify.success).toHaveBeenCalledWith('Set aside');
    expect(inbox.refresh).not.toHaveBeenCalled();
    expect(list.made()).toBe(1);
    expect(words(q('finding-decided'))).toMatch(
      /^Not a problem, says Adam Admin, .+A known migration\. Change the note$/,
    );
    expect(q('evidence-event')).not.toBeNull();
    expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'findings'], {
      queryParamsHandling: 'preserve',
    });
  });

  it('opens a decided finding again, and changes its note alone', async () => {
    await open(aRunFinding({ status: 'CONFIRMED', note: 'Revoked.', statusByName: 'Adam Admin' }));
    expect(q('decide-CONFIRMED')).toBeNull();
    const note = await decide('change-note', 'Revoked, and the ticket is cleaned.');
    expect(note.request.body).toEqual({
      status: 'CONFIRMED',
      note: 'Revoked, and the ticket is cleaned.',
    });
    note.flush(aRunFinding({ status: 'CONFIRMED', note: 'Revoked, and the ticket is cleaned.' }));
    await settle();
    expect(notify.success).toHaveBeenCalledWith('The note is saved');
    const again = await decide('decide-OPEN');
    expect(again.request.body.status).toBe('OPEN');
    again.flush(aRunFinding());
    await settle();
    expect(notify.success).toHaveBeenLastCalledWith('The finding is open again');
    expect(q('finding-decided')).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('has the inbox counted again once a serious finding is decided', async () => {
    await open(aRunFinding({ severity: 'HIGH' }));
    (await decide('decide-CONFIRMED')).flush(
      aRunFinding({ severity: 'HIGH', status: 'CONFIRMED' }),
    );
    await settle();
    expect(inbox.refresh).toHaveBeenCalledOnce();
  });

  it('words a decision the server refused', async () => {
    await open(aRunFinding());
    (await decide('decide-CONFIRMED')).flush(problem(403), {
      status: 403,
      statusText: 'Forbidden',
    });
    await settle();
    expect(words(inPanel('[data-testid=status-error]'))).toContain('Only owners and admins');
    expect(q('finding-decided')).toBeNull();
  });

  it('says so when there is no such finding', async () => {
    await open(null);
    expect(words(el)).toContain('There is no such finding in this company.');
  });

  it('shows what Community lacks, and asks the server nothing', async () => {
    await open(aRunFinding(), aCommunityLicence());
    expect(words(q('findings-edition'))).toContain('need a Pro licence');
    expect(q('page-foot')).toBeNull();
  });
});
