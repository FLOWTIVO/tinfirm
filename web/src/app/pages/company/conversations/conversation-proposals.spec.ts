import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type {
  ConversationObservation,
  ConversationProposal,
  ConversationProposals as Listed,
} from '../../../api/generated/models';
import { AT, IDS } from '../../../testing/fixtures';
import { problem, provideTestHttp, settle } from '../../../testing/test-helpers';
import {
  ConversationProposals,
  observationTitle,
  proposalContent,
  proposalTitle,
} from './conversation-proposals';

const URL = `/api/companies/c1/conversations/${IDS.conversation}/proposals`;

function aProposal(overrides: Partial<ConversationProposal> = {}): ConversationProposal {
  return {
    id: 'p-comment',
    runId: IDS.run,
    origin: 'TOOL',
    systemId: IDS.jira,
    systemName: 'Jira',
    tool: 'comment',
    target: null,
    summary: 'Comment on SHOP-241',
    arguments: { key: 'SHOP-241', body: 'The fix is in checkout.js.' },
    accountName: 'svc-reader (svc-reader)',
    accountId: 'acc-svc-reader-jira',
    mark: null,
    markedByName: null,
    markedAt: null,
    createdAt: AT.started,
    ...overrides,
  };
}

const WRITE_BACK = aProposal({
  id: 'p-result',
  origin: 'WRITE_BACK',
  tool: 'COMMENT',
  target: 'SHOP-241',
  summary: 'Write the result’s comment to SHOP-241',
  arguments: { body: 'Ready for review.' },
});

const SEEN: ConversationObservation[] = [
  { event: 'COMMENTED', value: 'Fixed it myself.', actor: 'Bob Stone', at: AT.started },
  { event: 'STATUS_ENTERED', value: 'Done', actor: null, at: AT.started },
];

describe('proposal words', () => {
  it('names a tool call by its tool and system, a write-back by its kind and target', () => {
    expect(proposalTitle(aProposal())).toBe('comment on Jira');
    expect(proposalTitle(aProposal({ systemName: null }))).toBe('comment on a removed system');
    expect(proposalTitle(WRITE_BACK)).toBe('Comment on SHOP-241');
    expect(
      proposalTitle(
        aProposal({
          origin: 'PUSH',
          tool: 'push',
          summary: 'Push 2 commits to `agent/x` in `shop`',
        }),
      ),
    ).toBe('Push 2 commits to `agent/x` in `shop`');
  });

  it('shows what would have been sent: JSON for a tool, the text for a write-back, the record for a push', () => {
    expect(proposalContent(aProposal())).toBe(
      JSON.stringify({ key: 'SHOP-241', body: 'The fix is in checkout.js.' }, null, 2),
    );
    expect(proposalContent(WRITE_BACK)).toBe('Ready for review.');
    expect(
      proposalContent(
        aProposal({
          origin: 'PUSH',
          tool: 'push',
          arguments: { branch: 'agent/x', commits: 2, headSha: '0123456789abcdef0123' },
        }),
      ),
    ).toBe('Branch agent/x · 2 commits · head 0123456789ab · The commits were not kept.');
    expect(proposalContent(aProposal({ arguments: {} }))).toBe('');
  });

  it('names what was seen on the subject', () => {
    expect(observationTitle(SEEN[0])).toBe('Commented');
    expect(observationTitle(SEEN[1])).toBe('Status entered: Done');
    expect(observationTitle({ event: 'CLOSED', value: null, actor: null, at: AT.started })).toBe(
      'Closed',
    );
  });
});

describe('ConversationProposals', () => {
  let fixture: ComponentFixture<ConversationProposals>;
  let el: HTMLElement;
  let http: HttpTestingController;

  async function open(listed: Listed | null): Promise<void> {
    TestBed.configureTestingModule({
      imports: [ConversationProposals],
      providers: [...provideTestHttp()],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(ConversationProposals);
    fixture.componentRef.setInput('companyId', 'c1');
    fixture.componentRef.setInput('conversationId', IDS.conversation);
    fixture.componentRef.setInput('subjectKey', 'SHOP-241');
    fixture.componentRef.setInput('tracked', true);
    el = fixture.nativeElement;
    await settle();
    const request = http.expectOne(URL);
    if (listed) request.flush(listed);
    else request.flush(problem(500), { status: 500, statusText: 'Server Error' });
    await settle();
  }

  afterEach(() => http.verify());

  it('lists a test’s writes alone: nobody did it beside, and it is judged as a whole', async () => {
    await open({ marks: false, proposals: [aProposal()], observations: [] });
    fixture.componentRef.setInput('test', true);
    await settle();
    expect(el.querySelector('#proposals-title')?.textContent?.trim()).toBe(
      'What this test would have written',
    );
    expect(el.querySelector('[data-testid=proposal-title]')?.textContent).toBe('comment on Jira');
    expect(el.querySelector('[data-testid=proposal-mark]')).toBeNull();
    expect(el.textContent).not.toContain('people did');
    expect(el.textContent).not.toContain('trigger');
  });

  const all = (testId: string) => [...el.querySelectorAll<HTMLElement>(`[data-testid=${testId}]`)];
  const text = (node: Element | null | undefined) => node?.textContent?.replace(/\s+/g, ' ').trim();

  it('lists the proposals beside what people did, in the order given', async () => {
    await open({ proposals: [aProposal(), WRITE_BACK], observations: SEEN, marks: true });

    expect(all('proposal-title').map(text)).toEqual(['comment on Jira', 'Comment on SHOP-241']);
    expect(text(all('proposal-content')[1])).toBe('Ready for review.');
    expect(text(all('proposal-account')[0])).toBe(
      'Would have run as svc-reader (svc-reader). Not carried out.',
    );
    expect(all('observation').map((o) => o.dataset['event'])).toEqual([
      'COMMENTED',
      'STATUS_ENTERED',
    ]);
    expect(text(all('observation')[0])).toContain('Fixed it myself.');
    expect(text(el)).toContain('What people did on SHOP-241 (2)');
  });

  it('marks a proposal, and takes the mark back with the same press', async () => {
    await open({ proposals: [aProposal()], observations: [], marks: true });
    const matches = () => el.querySelector<HTMLButtonElement>('[data-testid=mark-matches]')!;
    expect(matches().getAttribute('aria-pressed')).toBe('false');

    matches().click();
    await settle();
    const marked = http.expectOne(`${URL}/p-comment/mark`);
    expect(marked.request.method).toBe('PUT');
    expect(marked.request.body).toEqual({ mark: 'MATCHES' });
    marked.flush(aProposal({ mark: 'MATCHES', markedByName: 'Alice Novak', markedAt: AT.started }));
    await settle();
    expect(matches().getAttribute('aria-pressed')).toBe('true');
    expect(text(all('proposal')[0])).toContain('by Alice Novak');

    matches().click();
    await settle();
    const cleared = http.expectOne(`${URL}/p-comment/mark`);
    expect(cleared.request.body).toEqual({ mark: null });
    cleared.flush(aProposal());
    await settle();
    expect(matches().getAttribute('aria-pressed')).toBe('false');
  });

  it('shows the marks, without the buttons, to whoever does not act in the conversation', async () => {
    await open({
      proposals: [aProposal({ mark: 'DIFFERS', markedByName: 'Bob Stone' }), WRITE_BACK],
      observations: [],
      marks: false,
    });
    expect(el.querySelector('[data-testid=mark-matches]')).toBeNull();
    expect(all('proposal-mark').map(text)).toEqual([
      'Does not match , marked by Bob Stone',
      'Not marked yet. The trigger’s author and team mark proposals.',
    ]);
    expect(text(el.querySelector('[data-testid=no-observations]'))).toContain('Nothing seen yet');
  });

  it('says so when there is nothing, and when the list cannot be read', async () => {
    await open({ proposals: [], observations: [], marks: true });
    expect(text(el.querySelector('[data-testid=no-proposals]'))).toContain('No write so far');
    TestBed.resetTestingModule();

    await open(null);
    expect(text(el.querySelector('[data-testid=proposals-error]'))).toContain(
      "Couldn't load the proposals",
    );
  });

  it('keeps the buttons and says why a mark was refused', async () => {
    await open({ proposals: [aProposal()], observations: [], marks: true });
    el.querySelector<HTMLButtonElement>('[data-testid=mark-differs]')!.click();
    await settle();
    http
      .expectOne(`${URL}/p-comment/mark`)
      .flush(problem(409, 'CONVERSATION_BOUND'), { status: 409, statusText: 'Conflict' });
    await settle();
    expect(el.querySelector('[role=alert]')?.textContent).toBeTruthy();
    expect(all('proposal')[0].dataset['mark']).toBe('');
  });
});
