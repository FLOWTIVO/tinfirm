import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Draft } from '../../../api/generated/models';
import {
  aDraft,
  aModelAccess,
  anAccountDraft,
  aTriggerDraft,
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

  it('says when it could not read them', async () => {
    await open([], { [`GET ${API}/conversations/conv1/drafts`]: new Refuse(500, 'INTERNAL') });
    expect(say('drafts-error')).toContain('Couldn’t read the assistant’s drafts');
  });
});
