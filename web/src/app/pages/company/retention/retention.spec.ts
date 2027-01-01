import { TestBed } from '@angular/core/testing';
import type { TestRequest } from '@angular/common/http/testing';
import type { LegalHold, Licence, RetentionSettings, Role } from '../../../api/generated/models';
import { Session } from '../../../core/session';
import {
  aHold,
  aMember,
  aCommunityLicence,
  aLicence,
  anErasure,
  anErasurePreview,
  aRetention,
  aRetentionPreview,
  aSystem,
  IDS,
  noSweep,
} from '../../../testing/fixtures';
import { closePage, type OpenPage, overlay } from '../../../testing/open-page';
import { type Answer, Refuse } from '../../../testing/serve';
import { openSection } from '../../../testing/settings-section';
import { currentUser, submitForm, typeInto } from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import {
  askPhrase,
  confirmLead,
  confirmMatches,
  type EraseTarget,
  goesCounts,
  heldTitle,
  holdOn,
  remainsReview,
  reviewOf,
} from './erasure-view';
import { holdSetPhrase } from './holds-panel';
import { personChoices } from './person-choice';
import { RETENTION_PREVIEW_DEBOUNCE, RetentionPage } from './retention';
import {
  changePhrase,
  duePhrase,
  forecastOf,
  periodErrors,
  periodsForm,
  periodsRequest,
  samePeriods,
  shortenedPeriods,
  shorterQuestion,
  sweepHeadline,
  sweepWords,
} from './retention-view';

const BASE = '/api/companies/c1';
const CONVERSATION = '0192f0c4-0000-7c3a-9b4e-2f1a3c5d7e9f';

describe('the retention periods', () => {
  const form = periodsForm(aRetention());

  it.each<[string, Partial<typeof form>, string[]]>([
    ['the defaults', {}, []],
    ['content kept for good', { contentDays: '', filesDays: '' }, []],
    ['transcripts for under a week', { runEventsDays: '6' }, ['runEventsDays']],
    // Kept for good (ADR-0077): transcripts in any case, chats' words only with all content.
    ['transcripts kept for good', { runEventsDays: '' }, []],
    ['chats kept while content has a period', { chatContentDays: '' }, ['chatContentDays']],
    ['chats and content kept for good', { chatContentDays: '', contentDays: '' }, []],
    ['content for under a month', { contentDays: '29' }, ['contentDays']],
    ['files beyond ten years', { filesDays: '3651' }, ['filesDays']],
    ['chats kept longer than content', { chatContentDays: '400' }, ['chatContentDays']],
    ['chats long, content kept for good', { chatContentDays: '400', contentDays: '' }, []],
    ['a period that is no number', { chatContentDays: 'a month' }, ['chatContentDays']],
    ['memory notes kept for good', { memoryDays: '' }, []],
    ['memory notes for under a month', { memoryDays: '29' }, ['memoryDays']],
  ])('checks %s', (_, change, fields) => {
    expect(Object.keys(periodErrors({ ...form, ...change })).sort()).toEqual(fields);
  });

  it('sends empty periods as kept for good', () => {
    expect(periodsRequest({ ...form, contentDays: ' ', filesDays: '30' })).toEqual({
      runEventsDays: 90,
      chatContentDays: 30,
      contentDays: null,
      filesDays: 30,
      memoryDays: 730,
    });
  });

  it('keeps memory notes for good with 0, and reads 0 back as kept', () => {
    expect(periodsRequest({ ...form, memoryDays: '' }).memoryDays).toBe(0);
    expect(periodsRequest({ ...form, runEventsDays: '' }).runEventsDays).toBeNull();
    expect(periodsForm(aRetention({ memoryDays: 0 })).memoryDays).toBe('');
    expect(periodsForm(aRetention({ memoryDays: 365 })).memoryDays).toBe('365');
  });

  it.each<[Parameters<typeof noSweep>[0], string]>([
    [{}, 'The next daily sweep removes nothing.'],
    [{ conversations: 1 }, 'The next daily sweep removes the content of 1 conversation.'],
    [
      { conversations: 2, messages: 1204, files: 3, runEvents: 5 },
      'The next daily sweep removes 1,204 messages, 3 files, the content of 2 conversations and the transcripts of 5 turns.',
    ],
    // A chat's words alone: no conversation's whole content goes, its messages do.
    [
      { messages: 2, decisions: 1 },
      'The next daily sweep removes 2 messages and 1 question or approval.',
    ],
  ])('says what the next sweep removes, as the preview counts it: %o', (next, text) => {
    expect(duePhrase({ nextSweep: noSweep(next) })).toBe(text);
  });

  it.each<[string, Parameters<typeof noSweep>[0], string | null]>([
    ['nothing', {}, null],
    [
      'messages and conversations, thousands marked',
      { messages: 1204, conversations: 31, decisions: 40, outputs: 12, runs: 31 },
      '1,204 messages, 40 questions and approvals and the content of 31 conversations',
    ],
    [
      'one of each',
      { messages: 1, files: 1, runEvents: 1 },
      '1 message, 1 file and the transcripts of 1 turn',
    ],
    ['outputs alone', { outputs: 2 }, '2 outputs’ titles'],
    ['agents’ memory notes', { files: 2, memoryNotes: 14 }, '2 files and 14 memory notes'],
  ])('says what a sweep deletes: %s', (_, counts, text) => {
    expect(sweepWords(noSweep(counts))).toBe(text);
  });

  it('says what the changed periods delete, beside the saved ones and what the holds keep', () => {
    expect(forecastOf(aRetentionPreview())).toEqual({
      headline: 'the content of 31 conversations',
      proposed:
        'With these periods, the next sweep deletes 1,204 messages, 40 questions and approvals, 9 files and the content of 31 conversations.',
      current: 'With the saved ones, nothing.',
      held: 'Legal holds keep 40 messages and the content of 1 conversation from it.',
    });
    expect(
      forecastOf(
        aRetentionPreview({
          proposed: noSweep(),
          current: noSweep({ runEvents: 3 }),
          held: noSweep(),
        }),
      ),
    ).toEqual({
      headline: 'nothing',
      proposed: 'With these periods, the next sweep deletes nothing.',
      current: 'With the saved ones, the transcripts of 3 turns.',
      held: null,
    });
  });

  it('compares periods by value, kept for good as null', () => {
    const a = periodsRequest(form);
    expect(samePeriods(a, { ...a })).toBe(true);
    expect(samePeriods(a, { ...a, contentDays: 180 })).toBe(false);
    expect(samePeriods(a, { ...a, memoryDays: 60 })).toBe(false);
    expect(samePeriods({ ...a, filesDays: null }, { ...a, filesDays: undefined })).toBe(true);
    expect(samePeriods(a, null)).toBe(false);
  });

  it.each<[string, Parameters<typeof noSweep>[0], string]>([
    [
      'conversations first',
      { conversations: 31, messages: 1204 },
      'the content of 31 conversations',
    ],
    ['else its first kind', { messages: 1204, files: 3, runEvents: 2 }, '1,204 messages'],
    ['nothing', {}, 'nothing'],
  ])('says the most of what a sweep deletes in one line: %s', (_, counts, text) => {
    expect(sweepHeadline(noSweep(counts))).toBe(text);
  });

  it.each<[string, Partial<typeof form>, string[]]>([
    ['nothing changed', {}, []],
    ['a longer period', { runEventsDays: '120', filesDays: '' }, []],
    ['a shorter period', { contentDays: '180' }, ['contentDays']],
    ['shorter by spaces only', { contentDays: ' 365 ' }, []],
  ])('finds the periods made shorter: %s', (_, change, fields) => {
    expect(shortenedPeriods({ ...form, ...change }, form)).toEqual(fields);
  });

  it('counts a number for a period kept for good as shorter, and says so', () => {
    const saved = { ...form, filesDays: '' };
    const typed = { ...saved, filesDays: '30' };
    expect(shortenedPeriods(typed, saved)).toEqual(['filesDays']);
    expect(changePhrase('filesDays', typed, saved)).toBe('Files: 30 days, was for good');
    expect(changePhrase('filesDays', saved, typed)).toBe('Files: for good, was 30 days');
    expect(changePhrase('contentDays', { ...form, contentDays: '180' }, form)).toBe(
      'Conversations: 180 days, was 365',
    );
  });

  it('asks about one shorter period by its name, and about several together', () => {
    const typed = { ...form, contentDays: '180', filesDays: '1' };
    expect(shorterQuestion(['contentDays'], typed)).toEqual({
      heading: 'Keep conversations only 180 days?',
      confirm: 'Keep 180 days',
    });
    expect(shorterQuestion(['filesDays'], typed).confirm).toBe('Keep 1 day');
    expect(shorterQuestion(['contentDays', 'filesDays'], typed)).toEqual({
      heading: 'Keep less from now on?',
      confirm: 'Save the periods',
    });
  });

  it('offers the member who left first, then every member by name', () => {
    expect(
      personChoices(
        [
          aMember({ userId: 'u-b', principalId: 'p-b', displayName: 'Bob' }),
          aMember({ userId: 'u-a', principalId: 'p-a', displayName: 'Alice' }),
          // A member without a principal in the company names nobody to hold or erase.
          aMember({ userId: 'u-x', principalId: null, displayName: 'Xavier' }),
        ],
        { principalId: 'p-dave', name: 'Dave' },
      ),
    ).toEqual([
      { value: 'p-dave', label: 'Dave (left)', name: 'Dave', left: true },
      { value: 'p-a', label: 'Alice', name: 'Alice', left: false },
      { value: 'p-b', label: 'Bob', name: 'Bob', left: false },
    ]);
  });

  it('says who set a hold and since when, or since when alone', () => {
    const names = new Map([[IDS.ownerUser, 'Olga Owner']]);
    expect(holdSetPhrase(aHold({ setByUserId: IDS.ownerUser }), names)).toMatch(
      /^Set by Olga Owner · since \S/,
    );
    expect(holdSetPhrase(aHold({ setByUserId: 'u-gone' }), names)).toMatch(/^Set since \S/);
  });
});

describe('what an erasure says before it is made', () => {
  const left: EraseTarget = { kind: 'person', principalId: 'p-dave', name: 'Dave', left: true };
  const here: EraseTarget = { kind: 'person', principalId: IDS.alice, name: 'Alice', left: false };
  const outside: EraseTarget = {
    kind: 'identity',
    systemId: IDS.slack,
    systemName: 'Slack',
    externalId: 'U123',
  };
  const whats = (items: readonly { what: string }[]) => items.map((i) => i.what);
  const noErasure = {
    conversations: 0,
    messages: 0,
    decisions: 0,
    outputs: 0,
    files: 0,
    runs: 0,
    runEvents: 0,
  };

  it('takes everything of a member who left, and leaves their account to the instance', () => {
    const review = reviewOf(left);
    expect(whats(review.goes)).toEqual([
      'Their personal conversations',
      'What they said in triggers’ conversations',
      'The files they added',
      'Their answers',
    ]);
    expect(whats(review.stays)).toEqual([
      'What each conversation was',
      'Its spend',
      'The audit log',
    ]);
    expect(whats(review.elsewhere)).toContain('Their Tinfirm account');
  });

  it('takes only the ended conversations of a member still here, and keeps their open ones', () => {
    const review = reviewOf(here);
    expect(whats(review.goes)).toEqual(['Their ended personal conversations', 'The files in them']);
    expect(whats(review.stays)[0]).toBe('Their open personal conversations');
    expect(whats(review.elsewhere)).toEqual(['Runner hosts’ sessions']);
  });

  it('takes the words of someone outside Tinfirm, and names the system that keeps them', () => {
    const review = reviewOf(outside);
    expect(whats(review.goes)).toEqual([
      'Their words in every conversation',
      'The transcripts that quoted them',
      'Their name',
    ]);
    expect(review.elsewhere.map((e) => e.detail)).toContain(
      'Their messages stay in Slack: remove them there.',
    );
  });

  it('knows a hold on the person before the dry run answers, never one on a conversation', () => {
    const onAlice = aHold();
    const onConversation = aHold({ id: 'h2', principalId: null, conversationId: CONVERSATION });
    expect(holdOn([onConversation, onAlice], here)).toBe(onAlice);
    expect(holdOn([aHold({ liftedAt: '2026-10-01T00:00:00Z' })], here)).toBeNull();
    expect(holdOn([onAlice, onConversation], outside)).toBeNull();
  });

  it('heads the holds that stop an erasure by what they hold', () => {
    const onAlice = aHold();
    const onConversation = aHold({ id: 'h2', principalId: null, conversationId: CONVERSATION });
    expect(heldTitle(here, [onAlice])).toBe('A legal hold covers Alice’s content');
    expect(heldTitle(here, [onConversation])).toBe('A legal hold covers some of it');
    expect(heldTitle(outside, [onAlice, onConversation])).toBe('2 legal holds cover some of it');
  });

  it.each<[string, (string | undefined)[], string]>([
    [
      'another member who set it',
      ['u-olga'],
      'Ask Olga Owner, who set it, whether it can be lifted.',
    ],
    ['the caller, who set it', ['u-me'], 'You set it: lift it under Legal holds, then erase.'],
    [
      'two members',
      ['u-olga', 'u-bob'],
      'Ask Olga Owner and Bob Svoboda, who set them, whether they can be lifted.',
    ],
    ['a setter no longer here', ['u-gone'], 'Ask whoever asked for it whether it can be lifted.'],
    ['nobody named', [undefined], 'Ask whoever asked for it whether it can be lifted.'],
  ])('says whom to ask when %s', (_, setters, text) => {
    const names = new Map([
      ['u-olga', 'Olga Owner'],
      ['u-bob', 'Bob Svoboda'],
    ]);
    const holds = setters.map((setByUserId, i) => aHold({ id: `h${i}`, setByUserId }));
    expect(askPhrase(holds, names, 'u-me')).toBe(text);
  });

  it('counts what goes, by kind, in the words of the target', () => {
    const counted = goesCounts(left, anErasurePreview().erases);
    expect(counted.map((c) => [c.count, c.what])).toEqual([
      [2, 'Conversations'],
      [14, 'Messages'],
      [1, 'Questions and approvals'],
      [1, 'Files'],
      [3, 'Turns’ summaries'],
      [3, 'Transcripts'],
    ]);
    expect(counted[1]!.detail).toContain('what they said in others’');
    const words = goesCounts(outside, {
      ...anErasurePreview().erases,
      conversations: 0,
      messages: 0,
      decisions: 0,
      files: 0,
      runs: 0,
      runEvents: 2,
      other: { messages: 4, chatUsers: 1, firings: 3, somethingNew: 2 },
    });
    expect(words.map((c) => [c.count, c.what])).toEqual([
      [4, 'Their messages'],
      [1, 'Their chat profile'],
      [3, 'What triggers kept of them'],
      [2, 'Something new'],
      [2, 'Transcripts that quoted them'],
    ]);
  });

  it('says what remains as the dry run names it, in the review’s words and order', () => {
    const remains = remainsReview(left, anErasurePreview().remains);
    expect(remains.stays.map((s) => s.what)).toEqual([
      'What each conversation was',
      'The audit log',
    ]);
    expect(remains.elsewhere.map((s) => s.what)).toEqual([
      'Runner hosts’ sessions',
      'The source system',
      'The agent’s own words · 2',
      'Their Tinfirm account',
    ]);
    const open = remainsReview(here, [
      { what: 'AUDIT', where: 'w', removedBy: 'r' },
      { what: 'OPEN_CONVERSATIONS', where: 'w', removedBy: 'r', count: 1204 },
      { what: 'SOMETHING_NEW', where: 'Somewhere', removedBy: 'Someone' },
    ]);
    expect(open.stays.map((s) => s.what)).toEqual([
      'Their open personal conversations · 1,204',
      'The audit log',
    ]);
    expect(open.elsewhere).toEqual([{ what: 'something new', detail: 'Somewhere. Someone.' }]);
  });

  it('asks for the name or the id, whatever its case, and says what goes', () => {
    expect(confirmMatches(here, ' alice ')).toBe(true);
    expect(confirmMatches(here, 'Alic')).toBe(false);
    expect(confirmMatches(outside, 'u123')).toBe(true);
    expect(confirmLead(here)).toBe(
      'Alice’s content goes now: their ended personal conversations and the files in them.',
    );
    expect(confirmLead(outside)).toBe(
      'The words of U123 on Slack go now: their words in every conversation, the transcripts that quoted them and their name where it was kept.',
    );
    expect(confirmLead(left, anErasurePreview().erases)).toBe(
      'Dave’s content goes now: 2 conversations, 14 messages, 1 decision, 1 file, the texts of 3 turns and the transcripts of 3 turns.',
    );
    expect(confirmLead(here, noErasure)).toBe('Alice’s content goes now: nothing of it is left.');
  });
});

describe('RetentionPage', () => {
  let page: OpenPage<RetentionPage>;

  const OWNERS: Record<string, Answer> = {
    [`GET ${BASE}/retention/open-conversations`]: {
      items: [
        {
          id: 'cv-old',
          key: 'SHOP-9-1',
          place: 'TRACKER_ISSUE',
          createdAt: '2025-01-01T00:00:00Z',
          ageDays: 400,
        },
      ],
    },
    [`GET ${BASE}/members`]: {
      items: [
        aMember({ userId: IDS.aliceUser, principalId: IDS.alice, displayName: 'Alice' }),
        aMember({
          userId: IDS.ownerUser,
          principalId: IDS.owner,
          displayName: 'Olga Owner',
          role: 'OWNER',
        }),
      ],
    },
    [`GET ${BASE}/systems`]: { items: [aSystem({ id: IDS.jira, name: 'Jira' })] },
  };

  const open = async (
    role: Role,
    options: {
      settings?: RetentionSettings;
      holds?: LegalHold[];
      query?: Record<string, string>;
      licence?: Licence;
    } = {},
  ) => {
    page = await openSection(
      RetentionPage,
      'retention',
      {
        [`GET ${BASE}/retention`]: options.settings ?? aRetention(),
        ...(role === 'OWNER'
          ? { ...OWNERS, [`GET ${BASE}/holds`]: { items: options.holds ?? [] } }
          : {}),
      },
      {
        role,
        licence: options.licence,
        inputs: options.query,
        providers: [{ provide: RETENTION_PREVIEW_DEBOUNCE, useValue: 0 }],
      },
    );
  };
  const text = (id: string) => words(page.find(id));
  const tab = (id: string) => page.el.querySelector<HTMLButtonElement>(`#page-tab-${id}`)!;
  const shown = () =>
    ['periods', 'holds', 'erasure'].filter(
      (id) => !page.find(id)?.closest('[hidden]') && page.find(id),
    );
  /** The requests of a method, of those just answered. */
  const sent = (asked: TestRequest[], method: string) =>
    asked.filter((req) => req.request.method === method).map((req) => req.request);

  afterEach(() => closePage(page));

  describe('the periods', () => {
    const PREVIEW = `POST ${BASE}/retention/preview`;
    const PUT = `PUT ${BASE}/retention`;
    const PERIODS = periodsRequest(periodsForm(aRetention()));
    const field = (name: string) => page.el.querySelector<HTMLInputElement>(`#period-${name}`)!;
    /** Types a period; what it deletes is counted once the typing pauses. */
    const type = (name: string, value: string, preview: Answer = aRetentionPreview()) => {
      typeInto(field(name), value);
      return page.answer({ [PREVIEW]: preview });
    };
    const submit = (routes: Record<string, Answer> = {}) => {
      submitForm(page.el.querySelector('#periods-form'));
      return page.answer(routes);
    };

    it('are there to read for an admin, with no tabs, holds or erasure', async () => {
      await open('ADMIN', { settings: aRetention({ contentDays: null }) });
      expect(field('runEventsDays')).toBeNull();
      expect(page.el.querySelector('[role=tab]')).toBeNull();
      expect(text('period-contentDays')).toBe('for good');
      expect(text('period-runEventsDays')).toBe('90 days');
      expect(text('periods')).toContain('Conversations Titles, messages, answers and results');
      expect(text('periods')).toContain('Only an owner changes this.');
      expect(page.find('holds')).toBeNull();
      expect(page.find('erasure')).toBeNull();
    });

    it('are kept for good under Community, whose owner still lifts holds (ADR-0077)', async () => {
      await open('OWNER', {
        settings: aRetention({ mode: 'KEEP_EVERYTHING' }),
        holds: [aHold()],
        licence: aCommunityLicence(),
      });
      expect(field('runEventsDays')).toBeNull();
      expect(text('periods-edition')).toBe(
        'Under Community everything is kept. Periods of your own need Pro.',
      );
      await page.click(tab('holds'));
      expect(page.find('set-hold')).toBeNull();
      expect(text('holds-edition')).toBe(
        'Setting a hold needs Enterprise. Those already set stay in force, and can be lifted.',
      );
      expect(page.button('Lift the hold on Alice')).not.toBeNull();
    });

    it('are the owner’s to change under Pro, which sets no hold', async () => {
      await open('OWNER', { licence: aLicence() });
      expect(field('runEventsDays')).not.toBeNull();
      expect(page.find('periods-edition')).toBeNull();
      await page.click(tab('holds'));
      expect(page.find('set-hold')).toBeNull();
    });

    it('follow the server’s mode over the licence’s features, and keep running once it ran out', async () => {
      await open('OWNER', { settings: aRetention({ mode: 'FROZEN' }) });
      expect(field('runEventsDays')).toBeNull();
      expect(text('periods-edition')).toBe(
        'The licence ran out. These periods keep running, and changing them needs Pro again.',
      );
    });

    it('save without asking when they are longer, and say what the next sweep removes', async () => {
      await open('OWNER');
      const preview = aRetentionPreview({ proposed: noSweep(), held: noSweep() });
      const counted = await type('runEventsDays', '120', preview);
      const body = { ...PERIODS, runEventsDays: 120 };
      expect(sent(counted, 'POST').map((r) => r.body)).toEqual([body]);
      expect(text('unsaved-changes')).toBe('Not saved yet: Transcripts: 120 days, was 90');
      expect(text('due')).toContain('The next sweep would remove nothing');
      expect(text('due')).toContain('With the saved ones, nothing.');

      const saved = await submit({ [PUT]: aRetention({ runEventsDays: 120, defaults: false }) });
      expect(sent(saved, 'PUT').map((r) => r.body)).toEqual([body]);
      expect(page.notify.success).toHaveBeenCalledWith(
        'Retention saved',
        'The next daily sweep removes nothing.',
      );
      expect(page.find('unsaved-changes')).toBeNull();
    });

    it('ask before one gets shorter, and say what then goes', async () => {
      await open('OWNER');
      await type('contentDays', '30');
      expect(sent(await submit(), 'PUT')).toEqual([]);
      expect(text('shorter-periods')).toContain('Keep conversations only 30 days?');
      expect(text('shorter-periods-count')).toContain(
        'With these periods, the next sweep deletes 1,204 messages, 40 questions and approvals, 9 files and the content of 31 conversations.',
      );
      expect(text('shorter-periods-count')).toContain(
        'Legal holds keep 40 messages and the content of 1 conversation from it.',
      );

      const nextSweep = noSweep({ conversations: 3 });
      const saved = await page.click(page.find('confirm-save-retention'), {
        [PUT]: aRetention({ contentDays: 30, defaults: false, nextSweep }),
      });
      expect(sent(saved, 'PUT').map((r) => r.body)).toEqual([{ ...PERIODS, contentDays: 30 }]);
      expect(page.find('shorter-periods')).toBeNull();
      expect(text('due')).toContain('The next sweep removes the content of 3 conversations');
    });

    it('count what they delete once the typing pauses, never while one is marked', async () => {
      await open('OWNER');
      // Typed in a row: one question, for the periods as they ended up.
      typeInto(field('contentDays'), '20');
      typeInto(field('contentDays'), '200');
      const counted = await type('contentDays', '180');
      expect(sent(counted, 'POST').map((r) => r.body)).toEqual([{ ...PERIODS, contentDays: 180 }]);
      expect(text('due')).toContain('The next sweep would remove the content of 31 conversations');

      expect(await type('contentDays', '10')).toEqual([]);
      expect(text('due')).toContain('The next sweep removes nothing');
      expect(await type('contentDays', '365')).toEqual([]);
      expect(page.find('unsaved-changes')).toBeNull();
    });

    it('say when that could not be counted, and count again', async () => {
      await open('OWNER');
      await type('filesDays', '30', new Refuse(500, 'INTERNAL'));
      expect(text('due-preview-failed')).toContain('what the new ones delete couldn’t be counted');
      await submit();
      expect(text('shorter-periods-count')).toContain('It could not be counted now.');
      await page.click(page.button('Cancel'));

      await page.click(page.find('due-preview-retry'), {
        [PREVIEW]: aRetentionPreview({ proposed: noSweep({ files: 3 }), held: noSweep() }),
      });
      expect(text('due')).toContain('With these periods, the next sweep deletes 3 files.');
    });

    it('go back to the saved ones on Discard', async () => {
      await open('OWNER');
      await type('filesDays', '');
      expect(text('periods')).toContain('Was 365 days');
      await page.click(page.find('discard-changes'));
      expect(field('filesDays').value).toBe('365');
      expect(page.find('unsaved-changes')).toBeNull();
    });

    it('are checked as they are typed, and again by the server', async () => {
      await open('OWNER');
      expect(await type('chatContentDays', '400')).toEqual([]);
      expect(text('periods')).toContain('Not longer than conversations.');
      expect(text('unsaved-changes')).toBe('Correct the marked period first');
      expect(page.find<HTMLButtonElement>('save-retention')!.disabled).toBe(true);
      expect(await submit()).toEqual([]);

      await type('chatContentDays', '40');
      await submit({ [PUT]: new Refuse(400, 'RETENTION_INVALID') });
      expect(text('periods-error')).toContain('A period is out of range');
    });

    it('list the open conversations older than theirs by key, never by title', async () => {
      await open('OWNER', { settings: aRetention({ openOlder: 1 }) });
      expect(text('open-conversations')).toContain('1 open conversation is older');
      const row = page.find('open-conversations')!.querySelector('li');
      expect(words(row)).toBe('SHOP-9-1, on an issue, open for 400 days');
      expect(row?.querySelector('a')?.getAttribute('href')).toBe('/c/c1/conversations/cv-old');
    });
  });

  describe('the legal holds', () => {
    const HOLDS = `${BASE}/holds`;
    const again = (holds: LegalHold[]) => ({
      [`GET ${HOLDS}`]: { items: holds },
      [`GET ${BASE}/retention`]: aRetention(),
    });
    const onConversation = (key: string) =>
      aHold({
        principalId: null,
        principalName: null,
        conversationId: CONVERSATION,
        conversationKey: key,
      });
    const openSet = async (kind?: 'conversation') => {
      await page.click(tab('holds'));
      await page.click(page.find('set-hold'));
      if (kind) await page.click(overlay()!.querySelector<HTMLElement>(`#hold-kind-${kind}`));
    };
    const set = async (reason: string, routes: Record<string, Answer>, conversation?: string) => {
      if (conversation) typeInto(overlay()!.querySelector('#hold-conversation'), conversation);
      typeInto(overlay()!.querySelector('#hold-reason'), reason);
      await page.answer();
      submitForm(overlay()!.querySelector('#hold-form'));
      return page.answer(routes);
    };

    it('hold a person, who is not told', async () => {
      await open('OWNER');
      await openSet();
      expect(text('hold-panel')).toContain('Nobody is told.');
      const asked = await set('Litigation', {
        [`POST ${HOLDS}`]: aHold(),
        ...again([aHold({ setByUserId: IDS.ownerUser })]),
      });
      expect(sent(asked, 'POST').map((r) => r.body)).toEqual([
        { reason: 'Litigation', principalId: IDS.alice },
      ]);
      expect(page.find('hold-panel')).toBeNull();
      expect(words(page.el.querySelector('[data-hold=Alice]'))).toMatch(
        /Alice .*“Litigation with a customer” Set by Olga Owner · since/,
      );
      expect(words(tab('holds'))).toContain('1');
    });

    it('hold a conversation by its link', async () => {
      await open('OWNER');
      await openSet('conversation');
      const asked = await set(
        'A customer’s claim',
        { [`POST ${HOLDS}`]: onConversation('SHOP-1-1'), ...again([]) },
        `https://t.test/c/c1/conversations/${CONVERSATION}`,
      );
      expect(sent(asked, 'POST').map((r) => r.body)).toEqual([
        { reason: 'A customer’s claim', conversationId: CONVERSATION },
      ]);
      expect(page.notify.success).toHaveBeenCalledWith('SHOP-1-1 is on hold');
    });

    it('hold a conversation by its key, looked up without reading it', async () => {
      await open('OWNER');
      await openSet('conversation');
      const asked = await set(
        'A claim',
        {
          [`GET ${HOLDS}/conversations/SHOP-12-1`]: {
            conversationId: CONVERSATION,
            key: 'SHOP-12-1',
          },
          [`POST ${HOLDS}`]: onConversation('SHOP-12-1'),
          ...again([onConversation('SHOP-12-1')]),
        },
        ' SHOP-12-1 ',
      );
      expect(sent(asked, 'POST')[0].body.conversationId).toBe(CONVERSATION);
      expect(page.el.querySelector('[aria-label="Open SHOP-12-1"]')?.getAttribute('href')).toBe(
        `/c/c1/conversations/${CONVERSATION}`,
      );
    });

    it('say when no conversation has the key', async () => {
      await open('OWNER');
      await openSet('conversation');
      await set(
        'A claim',
        { [`GET ${HOLDS}/conversations/NOPE-1`]: new Refuse(404, 'NOT_FOUND') },
        'NOPE-1',
      );
      expect(text('hold-error')).toBe('No conversation of this company has this key.');
    });

    it('are lifted after a question', async () => {
      await open('OWNER', { holds: [aHold()] });
      await page.click(tab('holds'));
      await page.click(page.button('Lift the hold on Alice'));
      expect(text('lift-hold-dialog')).toContain('Nobody is told.');
      await page.click(page.find('confirm-lift-hold'), {
        [`DELETE ${HOLDS}/hold-1`]: null,
        ...again([]),
      });
      expect(page.notify.success).toHaveBeenCalledWith('The hold on Alice is lifted');
      expect(text('no-holds')).toContain('None is set');
    });
  });

  describe('the erasure', () => {
    const DAVE = { erase: 'p-dave', name: 'Dave' };
    const ERASE = `POST ${BASE}/principals/p-dave/erase`;
    const PREVIEW = `${ERASE}/preview`;
    const onDave = aHold({
      id: 'hold-dave',
      principalId: 'p-dave',
      principalName: 'Dave',
      reason: 'Audit 2026',
      setByUserId: IDS.ownerUser,
    });
    /** On a conversation that the erasure reaches. */
    const onConversation = aHold({
      id: 'hold-conv',
      principalId: null,
      principalName: null,
      conversationId: CONVERSATION,
      conversationKey: 'SHOP-4-1',
      reason: 'Audit 2026',
      setByUserId: IDS.ownerUser,
    });
    const nothing = {
      conversations: 0,
      messages: 0,
      decisions: 0,
      outputs: 0,
      files: 0,
      runs: 0,
      runEvents: 0,
    };
    const review = (answer: Answer) => page.click(page.find('erase-review'), { [PREVIEW]: answer });
    const confirm = async (typed: string, routes: Record<string, Answer>) => {
      typeInto(page.el.querySelector('#erase-typed'), typed);
      await page.answer();
      submitForm(page.el.querySelector('#erase-form'));
      return page.answer(routes);
    };

    it('of a person who left takes three steps, and says what remains', async () => {
      await open('OWNER', { query: DAVE });
      expect(shown()).toEqual(['erasure']);
      expect(page.el.querySelector<HTMLSelectElement>('#erase-person')!.value).toBe('p-dave');
      expect(text('erasure')).toContain('They left: everything of theirs goes.');

      const counted = await review(anErasurePreview());
      expect(sent(counted, 'POST').map((r) => r.body)).toEqual([{}]);
      expect(text('erasure-target')).toContain('Step 2 of 3 What goes of Dave');
      expect(text('erasure-goes')).toContain('Goes now Conversations');
      expect(text('erasure-goes')).toContain('14');
      expect(text('erasure-stays')).toContain('What each conversation was');
      expect(text('erasure-elsewhere')).toContain('The agent’s own words · 2');
      expect(text('erasure-counted')).toContain('nothing is erased yet');
      expect(page.find('erasure-held')).toBeNull();

      // The confirmation counts what goes; the dry run is not asked again.
      expect(await page.click(page.find('erase-next'))).toEqual([]);
      expect(text('erase-lead')).toBe(
        'Dave’s content goes now: 2 conversations, 14 messages, 1 decision, 1 file, the texts of 3 turns and the transcripts of 3 turns. It can’t be undone.',
      );
      expect(page.find<HTMLButtonElement>('confirm-erase')!.disabled).toBe(true);
      await confirm(' dave ', { [ERASE]: anErasure() });
      expect(text('erasure-result')).toContain('Dave: erased Erased 2 conversations, 14 messages');
      expect(text('erasure-result')).toContain('In the audit log as principal.erased.');
      expect(text('erasure-remains')).toContain('The source system The issue’s comments on Jira.');

      await page.click(page.find('erase-again'));
      expect(page.find('erase-review')).not.toBeNull();
    });

    it('stops at the review when a hold covers the person, naming it and whom to ask', async () => {
      await open('OWNER', { holds: [onDave], query: DAVE });
      await review(anErasurePreview({ holds: [onDave] }));
      expect(text('erasure-held')).toContain(
        'A legal hold covers Dave’s content “Audit 2026” Dave · Set by Olga Owner · since',
      );
      expect(text('erasure-ask')).toBe(
        'Nothing goes until then. Ask Olga Owner, who set it, whether it can be lifted.',
      );
      expect(text('erasure-goes')).toContain('Would go, once nothing holds it');
      // No way on to the erasure while the hold stands.
      expect(page.find('erase-next')).toBeNull();
      expect(page.find('erase-count-again')).not.toBeNull();

      await page.click(page.find('erase-to-holds'));
      expect(shown()).toEqual(['holds']);
    });

    it('stops there too when the dry run finds a hold on a conversation it reaches', async () => {
      await open('OWNER', { query: DAVE });
      // The owner who set it is the one reviewing.
      TestBed.inject(Session).setUser(currentUser({ id: IDS.ownerUser }));
      await review(anErasurePreview({ holds: [onConversation] }));
      expect(text('erasure-held')).toContain(
        'A legal hold covers some of it “Audit 2026” SHOP-4-1 · Set by Olga Owner · since',
      );
      expect(text('erasure-ask')).toContain('You set it: lift it under Legal holds, then erase.');
      expect(page.find('erase-next')).toBeNull();
    });

    it('names the holds that refuse it, found only as it is made', async () => {
      await open('OWNER', { holds: [onConversation], query: DAVE });
      await review(anErasurePreview());
      await page.click(page.find('erase-next'));
      // The holds are read again: one may have been set meanwhile; the dry run then names it.
      await confirm('Dave', {
        [ERASE]: new Refuse(409, 'ON_HOLD', { holdIds: ['hold-conv'] } as object),
        [`GET ${BASE}/holds`]: { items: [onConversation] },
        [`GET ${BASE}/retention`]: aRetention(),
        [PREVIEW]: anErasurePreview({ holds: [onConversation] }),
      });
      expect(text('erasure-refused')).toContain(
        'Dave: nothing was erased A legal hold covers some of it. Lift the hold first:',
      );
      expect(text('erasure-holds')).toBe('SHOP-4-1: “Audit 2026”');
      expect(page.find<HTMLButtonElement>('confirm-erase')!.disabled).toBe(true);
    });

    it('is reviewed in words when the dry run fails, goes on, and counts again', async () => {
      await open('OWNER', { query: DAVE });
      await review(new Refuse(500, 'INTERNAL'));
      expect(text('erasure-preview-failed')).toContain('The erasure still refuses if a hold');
      expect(text('erasure-goes')).toContain('Goes now Their personal conversations');
      expect(page.find<HTMLButtonElement>('erase-next')!.disabled).toBe(false);

      await page.click(page.find('erasure-preview-retry'), {
        [PREVIEW]: anErasurePreview({ erases: { ...anErasurePreview().erases, ...nothing } }),
      });
      expect(page.find('erasure-preview-failed')).toBeNull();
      expect(text('erasure-nothing')).toBe('Nothing of theirs is left to erase.');
    });

    it('says why a member’s open conversation stops it', async () => {
      await open('OWNER', { query: DAVE });
      await review(anErasurePreview());
      await page.click(page.find('erase-next'));
      await confirm('Dave', { [ERASE]: new Refuse(409, 'ERASURE_NOT_ALLOWED') });
      expect(text('erasure-refused')).toContain('One of their conversations is still open');
    });

    it('of someone outside goes by their id at the system', async () => {
      const identity = `POST ${BASE}/systems/${IDS.jira}/identities/jdoe/erase`;
      await open('OWNER');
      await page.click(tab('erase'));
      await page.click(page.el.querySelector('#erase-who-outside'));
      expect(page.find<HTMLButtonElement>('erase-review')!.disabled).toBe(true);
      typeInto(page.el.querySelector('#erase-external'), ' jdoe ');
      await page.answer();
      await page.click(page.find('erase-review'), {
        [`${identity}/preview`]: anErasurePreview({
          erases: { ...nothing, runEvents: 2, other: { messages: 3, decisions: 1 } },
          remains: anErasurePreview().remains.filter((r) => r.what !== 'USER_ACCOUNT'),
        }),
      });
      expect(text('erasure-target')).toContain('What goes of jdoe on Jira');
      expect(text('erasure-goes')).toContain('Their messages Replaced by the removal marker');
      expect(text('erasure-elsewhere')).toContain(
        'Their messages stay in Jira: remove them there.',
      );
      await page.click(page.find('erase-next'));
      expect(text('erase-lead')).toContain(
        'The words of jdoe on Jira go now: the transcripts of 2 turns, 3 messages and 1 decision.',
      );
      await confirm('JDOE', { [identity]: anErasure({ remains: [] }) });
      expect(text('erasure-result')).toContain('jdoe on Jira: erased');
      expect(text('erasure-result')).toContain('identity.erased');
    });
  });
});
