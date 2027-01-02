import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Draft } from '../../../api/generated/models';
import {
  aChangeDraft,
  aDraft,
  aModelAccess,
  anAccountDraft,
  anAgent,
  anOpenToAnyone,
  aSystem,
  aSystemTool,
  aTriggerDraft,
  aTriggerPreview,
  IDS,
} from '../../../testing/fixtures';
import { type Answer, Refuse, serve } from '../../../testing/serve';
import {
  fakeCurrentCompany,
  fakeNotify,
  provideTestHttp,
  settle,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { ConversationDrafts } from './conversation-drafts';
import { madeObjects } from './drafts';

const API = '/api/companies/c1';

describe('ConversationDrafts', () => {
  let fixture: ComponentFixture<ConversationDrafts>;
  let http: HttpTestingController;
  let el: HTMLElement;

  async function open(drafts: Draft[], routes: Record<string, Answer> = {}): Promise<void> {
    TestBed.configureTestingModule({
      imports: [ConversationDrafts],
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany('MEMBER').provider,
        fakeNotify().provider,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(ConversationDrafts);
    fixture.componentRef.setInput('companyId', 'c1');
    fixture.componentRef.setInput('conversationId', 'conv1');
    el = fixture.nativeElement;
    await answer(drafts, routes);
  }

  const answer = (drafts: Draft[], routes: Record<string, Answer> = {}) =>
    serve(http, {
      [`GET ${API}/conversations/conv1/drafts`]: { items: drafts },
      [`GET ${API}/inbox`]: { items: [], counts: {} },
      [`GET ${API}/me/model-access`]: aModelAccess({ principalId: IDS.alice }),
      [`GET ${API}/systems`]: { items: [] },
      ...routes,
    });

  const say = (testid: string) => words(el.querySelector(`[data-testid=${testid}]`));
  const sheet = () => document.querySelector<HTMLElement>('[data-testid=draft-sheet]');

  afterEach(() => {
    fixture.destroy();
    http.verify();
  });

  it('shows nothing without drafts', async () => {
    await open([]);
    expect(el.querySelector('[data-testid=conversation-drafts]')).toBeNull();
  });

  it('says how many wait, a line for each, and opens one in a sheet to review', async () => {
    await open([aDraft({ state: 'APPLIED', objectId: 'a9' }), aTriggerDraft(), anAccountDraft()]);
    expect(say('conversation-drafts')).toContain('2 drafts to review');
    expect(el.querySelectorAll('[data-testid=draft-line]')).toHaveLength(3);
    // What makes something new is one trigger: no Apply all for one.
    expect(el.querySelector('[data-testid=apply-all]')).toBeNull();
    expect(el.querySelector('[data-testid=all-drafts]')?.getAttribute('href')).toBe('/c/c1/drafts');

    el.querySelector<HTMLElement>('[data-testid=draft-line][data-draft=d3]')!.click();
    await answer([]);
    expect(words(sheet())).toContain('Connect your Jira');
    // The sheet stands in the conversation: it needs no link back to it.
    expect(sheet()!.querySelector('[data-testid=draft-from] a')).toBeNull();
  });

  it('opens the draft that Apply all stopped at', async () => {
    const drafts = [aDraft(), aTriggerDraft()];
    await open(drafts);
    expect(say('apply-all')).toBe('Apply all 2');
    el.querySelector<HTMLElement>('[data-testid=apply-all]')!.click();
    await settle();
    document.querySelector<HTMLElement>('[data-testid=apply-drafts-apply]')!.click();
    await answer(drafts, { [`POST ${API}/agents`]: new Refuse(409, 'DUPLICATE_AGENT_NAME') });
    expect(sheet()!.querySelector('[data-testid=draft-review]')?.getAttribute('data-draft')).toBe(
      'd1',
    );
    expect(words(sheet()!.querySelector('[data-testid=draft-error]'))).toBe(
      'An agent with this name already exists.',
    );
  });

  describe('with one that waits', () => {
    /** Starts an agent that is there already: nothing has to be applied before it. */
    const trigger = (body: Record<string, unknown> = {}) =>
      aTriggerDraft({
        dependsOn: [],
        body: { ...aTriggerDraft().body, agentId: IDS.agent, ...body },
      });
    const agent = (mode: string, extra: Record<string, unknown> = {}) =>
      aDraft({
        body: {
          ...aDraft().body,
          systems: [{ systemId: IDS.github, tools: [{ name: 'create_pull_request', mode }] }],
          ...extra,
        },
      });
    const reads: Record<string, Answer> = {
      [`GET ${API}/systems`]: { items: [aSystem()] },
      [`GET ${API}/systems/${IDS.github}/tools`]: {
        items: [
          aSystemTool({
            name: 'create_pull_request',
            title: 'Open a pull request',
            effect: 'WRITE',
          }),
        ],
      },
      [`GET ${API}/agents/${IDS.agent}`]: anAgent(),
      [`POST ${API}/triggers/preview`]: aTriggerPreview({ accounts: [] }),
    };
    const button = (testid: string) =>
      el.querySelector<HTMLButtonElement>(`[data-testid=${testid}]`);

    beforeEach(() => {
      for (const id of ['d1', 'd2', 'd6']) madeObjects().delete(id);
    });

    it('says in a card what it makes, and applies it from there as the person', async () => {
      await open([trigger({ maxFiringsPerHour: 4 })], reads);
      expect(say('draft-card')).toContain('Draft · nothing is changed yet');
      expect(say('draft-card')).toContain('A monthly report New trigger, starts Business analyst');
      expect(words(el.querySelector('[data-field=schedule]'))).toContain('Europe/Prague');
      expect(words(el.querySelector('[data-field=acts]'))).toBe('You, at most 4 times an hour');
      expect(el.querySelector('[data-testid=draft-line]')).toBeNull();
      expect(say('draft-card-open')).toBe('See all of it');

      button('draft-card-apply')!.click();
      const served = await answer([{ ...trigger(), state: 'APPLIED', objectId: 't9' }], {
        ...reads,
        [`POST ${API}/triggers`]: { id: 't9' },
        [`POST ${API}/drafts/d2/applied`]: { ...trigger(), state: 'APPLIED', objectId: 't9' },
      });
      expect(served.filter((r) => r.request.method === 'POST').map((r) => r.request.url)).toEqual([
        `${API}/triggers`,
        `${API}/drafts/d2/applied`,
      ]);
      expect(el.querySelector('[data-testid=draft-card]')).toBeNull();
      expect(say('draft-line')).toContain('A monthly report Applied');
    });

    it('opens the review when it is refused, which says why', async () => {
      await open([trigger()], reads);
      button('draft-card-apply')!.click();
      await answer([trigger()], {
        ...reads,
        [`POST ${API}/triggers`]: new Refuse(409, 'OPEN_EVENTS_NOT_ACKNOWLEDGED'),
      });
      expect(sheet()!.querySelector('[data-testid=draft-error]')).not.toBeNull();
      expect(say('draft-card-first')).toContain('Tinfirm refused it');
    });

    it('applies an agent from there only when its writes ask first', async () => {
      await open([agent('ASK')], reads);
      expect(words(el.querySelector('[data-field=reach]'))).toBe('GitHub');
      expect(words(el.querySelector('[data-field=asks]'))).toBe('It asks you first');
      expect(button('draft-card-apply')?.disabled).toBe(false);
    });

    it.each<[string, Draft, Record<string, Answer>, string]>([
      ['a write that does not ask', agent('ALLOW'), {}, 'It would write without asking you.'],
      [
        'a network host',
        agent('ASK', { hosts: [{ host: 'example.com' }] }),
        {},
        'It may reach a host on the internet.',
      ],
      [
        'a system whose tools cannot be read',
        agent('ASK'),
        { [`GET ${API}/systems/${IDS.github}/tools`]: new Refuse(503, 'UNAVAILABLE') },
        'Look at what it may do before you apply it.',
      ],
      [
        'a system that cannot be read',
        agent('ASK'),
        { [`GET ${API}/systems`]: new Refuse(503, 'UNAVAILABLE') },
        'Look at what it may do before you apply it.',
      ],
      [
        'a trigger that anyone may drive',
        trigger(),
        {
          [`POST ${API}/triggers/preview`]: aTriggerPreview({ openToAnyone: anOpenToAnyone() }),
        },
        'Anyone who can write there can drive it.',
      ],
      [
        'a trigger that would be refused',
        trigger(),
        { [`POST ${API}/triggers/preview`]: new Refuse(400, 'VALIDATION_FAILED') },
        'Tinfirm would refuse it as it stands.',
      ],
      ['a change', aChangeDraft(), {}, 'Look at what it changes before you apply it.'],
      ['an account', anAccountDraft(), {}, 'You connect it yourself, on your Accounts page.'],
      ['one whose agent was discarded', aTriggerDraft(), {}, 'It needs “d1”, which was discarded.'],
    ])('has %s read first', async (_, draft, routes, why) => {
      await open([draft], { ...reads, ...routes });
      expect(say('draft-card-first')).toContain(why);
      expect(button('draft-card-apply')).toBeNull();
      expect(say('draft-card-open')).toBe('Review it');
      button('draft-card-open')!.click();
      await answer([draft], { ...reads, ...routes });
      expect(sheet()!.querySelector('[data-testid=draft-review]')).not.toBeNull();
    });
  });

  it('says when it could not read them', async () => {
    await open([], { [`GET ${API}/conversations/conv1/drafts`]: new Refuse(500, 'INTERNAL') });
    expect(say('drafts-error')).toContain('Couldn’t read the assistant’s drafts');
  });
});
