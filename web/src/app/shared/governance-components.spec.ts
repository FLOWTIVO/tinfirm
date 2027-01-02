import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type {
  Conversation,
  ConversationReader,
  KillSwitch,
  RunsStop,
} from '../api/generated/models';
import { aRunsStop, aSuspendedMember, noSwitches } from '../testing/fixtures';
import { fakeCurrentCompany, problem, provideTestHttp, settle } from '../testing/test-helpers';
import { words } from '../testing/words';
import { ClientBadge } from './client-badge';
import { ConversationReads, readKindsPhrase } from './conversation-reads';
import { KillSwitchBanner } from './kill-switch-banner';
import { ended, pulledSentence, pulledWhen } from './kill-switch-words';

describe('ClientBadge', () => {
  it.each<[Conversation['origin'] | null, boolean]>([
    ['CLIENT', true],
    ['APP', false],
    ['TRIGGER', false],
    ['DIRECT_MESSAGE', false],
    [null, false],
  ])('marks a conversation of origin %s', async (origin, shown) => {
    const fixture = TestBed.createComponent(ClientBadge);
    fixture.componentRef.setInput('origin', origin);
    await fixture.whenStable();
    const badge = fixture.nativeElement.querySelector('[data-testid=client-badge]');
    expect(!!badge).toBe(shown);
    if (shown) expect(badge.textContent.trim()).toBe('AI client');
  });
});

describe('the words of a pulled switch', () => {
  const now = new Date(2026, 9, 15, 14, 20);

  it.each<[Date, string]>([
    [new Date(2026, 9, 15, 14, 19, 45), 'just now'],
    [new Date(2026, 9, 15, 14, 8), '12 min ago'],
    [new Date(2026, 9, 14, 9, 0), 'yesterday'],
    [new Date(2026, 9, 12, 9, 0), 'on Monday'],
    [new Date(2026, 9, 1, 9, 0), 'on 1 Oct'],
  ])('says when: %s', (since, text) => {
    expect(pulledWhen(since.toISOString(), now)).toBe(text);
  });

  it('says the hour of something pulled earlier today', () => {
    expect(pulledWhen(new Date(2026, 9, 15, 9, 5).toISOString(), now)).toMatch(/^today at 0?9:05/);
  });

  it.each<[string | null, string | null, string | null, string]>([
    [null, null, null, 'Off for everyone'],
    [null, 'Adam', null, 'Off for everyone by Adam'],
    [null, 'Adam', 'a leak', 'Off for everyone by Adam: “a leak”'],
  ])('leaves out what is not known', (since, by, reason, text) => {
    expect(pulledSentence('Off for everyone', since, by, reason)).toBe(text);
  });

  it.each([
    ['Stopped: “a leak”', 'Stopped: “a leak”.'],
    ['Stopped: “We clean up.”', 'Stopped: “We clean up.”'],
  ])('ends %s as a sentence', (text, sentence) => {
    expect(ended(text)).toBe(sentence);
  });
});

describe('KillSwitchBanner', () => {
  async function render(stop: RunsStop | null, suspension: KillSwitch | null, manages = false) {
    TestBed.configureTestingModule({
      imports: [KillSwitchBanner],
      providers: [...provideTestHttp(), fakeCurrentCompany(manages ? 'ADMIN' : 'MEMBER').provider],
    });
    const fixture = TestBed.createComponent(KillSwitchBanner);
    fixture.componentRef.setInput('stop', stop);
    fixture.componentRef.setInput('suspension', suspension);
    fixture.componentRef.setInput('manages', manages);
    await settle();
    // What else is on, for the question before a lift.
    TestBed.inject(HttpTestingController)
      .match('/api/companies/c1/kill-switches')
      .forEach((req) => req.flush(noSwitches({ runsStop: stop })));
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('shows nothing while nothing is on', async () => {
    const el = await render(null, null);
    expect(el.textContent?.trim()).toBe('');
  });

  it.each<[boolean, string]>([
    [
      false,
      'Every agent is stopped. Adam Admin, on 12 Oct 2026: “A leaked key” You can write, and get an answer once an admin lifts the stop.',
    ],
    [true, 'Every agent is stopped. Adam Admin, on 12 Oct 2026: “A leaked key” Lift'],
  ])('says who stopped every agent and why; who manages lifts it: %s', async (manages, text) => {
    const el = await render(aRunsStop(), null, manages);
    const line = el.querySelector('[data-testid=runs-stopped-banner]');
    expect(line?.getAttribute('role')).toBe('status');
    expect(words(line)).toBe(text);
    expect(!!line?.querySelector('button')).toBe(manages);
  });

  it.each<[string, KillSwitch, string]>([
    ['by an admin', aSuspendedMember(), 'Suspended by Adam Admin on 12 Oct 2026: “Laptop stolen”.'],
    [
      'by the user’s deactivation',
      aSuspendedMember({ cause: 'USER_DEACTIVATED', byName: null, reason: null }),
      'Your Tinfirm account was deactivated; an instance admin reactivates it, which resumes you.',
    ],
    [
      'by the identity provider',
      aSuspendedMember({ cause: 'SCIM', byName: null, reason: null }),
      'The company’s identity provider deactivated you; it reactivates you, which resumes you.',
    ],
  ])('tells a suspended member, suspended %s', async (_, suspension, text) => {
    const el = await render(null, suspension);
    expect(el.querySelector('[data-testid=my-suspension]')?.getAttribute('role')).toBe('status');
    expect(words(el.querySelector('[data-testid=my-suspension]'))).toContain(text);
    expect(words(el.querySelector('[data-testid=my-suspension]'))).toContain(
      'until the suspension is lifted.',
    );
    expect(words(el.querySelector('[data-testid=my-suspension]'))).not.toContain(
      'kill switches until an admin resumes you',
    );
  });
});

describe('what a reader read', () => {
  it.each<[string[], string]>([
    [['conversation'], 'the conversation'],
    [['conversation', 'run-events', 'conversation'], 'the conversation and its transcripts'],
    [
      ['attachment', 'decisions', 'runs'],
      'a file’s content, its questions and approvals and its turns',
    ],
    [['something-new'], 'something new'],
  ])('says what was read: %j', (kinds, text) => {
    expect(readKindsPhrase(kinds)).toBe(text);
  });
});

describe('ConversationReads', () => {
  let http: HttpTestingController;

  async function render(answer: ConversationReader[] | number) {
    TestBed.configureTestingModule({
      imports: [ConversationReads],
      providers: [...provideTestHttp()],
    });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(ConversationReads);
    fixture.componentRef.setInput('companyId', 'c1');
    fixture.componentRef.setInput('conversationId', 'cv1');
    await settle();
    const req = http.expectOne('/api/companies/c1/conversations/cv1/reads');
    if (typeof answer === 'number')
      req.flush(problem(answer), { status: answer, statusText: 'No' });
    else req.flush(answer);
    await settle();
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  afterEach(() => http.verify());

  it('says when nobody else read it', async () => {
    const el = await render([]);
    expect(words(el.querySelector('[data-testid=no-reads]'))).toBe('Nobody but you has read it.');
  });

  it('lists each reader, how often and what', async () => {
    const el = await render([
      {
        userId: 'u-olga',
        name: 'Olga Owner',
        firstReadAt: '2026-10-11T09:00:00Z',
        lastReadAt: '2026-10-12T09:00:00Z',
        reads: 3,
        kinds: ['conversation', 'run-events'],
      },
      {
        userId: 'u-gone',
        firstReadAt: '2026-10-10T09:00:00Z',
        lastReadAt: '2026-10-10T09:00:00Z',
        reads: 1,
        kinds: ['conversation'],
      },
    ]);
    expect(words(el.querySelector('[data-reader="Olga Owner"]'))).toContain(
      'Olga Owner read the conversation and its transcripts, 3 times.',
    );
    expect(words(el.querySelector('[data-reader=u-gone]'))).toContain(
      'Someone read the conversation, once.',
    );
  });

  it('says only its person sees the list', async () => {
    const el = await render(404);
    expect(words(el)).toContain('Only its person sees who read it.');
  });
});
