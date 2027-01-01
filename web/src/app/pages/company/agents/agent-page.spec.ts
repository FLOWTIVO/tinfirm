import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { Agent, Role } from '../../../api/generated/models';
import { ListChanges } from '../../../core/list-changes';
import {
  aMyAccount,
  anAccessReview,
  anAgent,
  anAgentSettings,
  anAgentSkill,
  aModelAccess,
  aReadiness,
  aTestCase,
  aWidening,
  IDS,
} from '../../../testing/fixtures';
import { type Answer, Refuse, serve } from '../../../testing/serve';
import {
  fakeCurrentCompany,
  fakeNotify,
  fakeScreen,
  provideTestHttp,
  settle,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { AgentPage } from './agent-page';

const API = '/api/companies/c1';
const AGENT = `${API}/agents/${IDS.agent}`;

/** The agent as Alice sees it: her role, the screen's width in rem, and the part of the address. */
interface At {
  readonly role?: Role;
  readonly rem?: number;
  readonly part?: string;
}

describe('AgentPage', () => {
  let fixture: ComponentFixture<AgentPage>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let notify: ReturnType<typeof fakeNotify>['notify'];

  async function open(agent: Agent | Refuse, { role = 'MEMBER', rem = 64, part }: At = {}) {
    fakeScreen(rem);
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      imports: [AgentPage],
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany(role).provider,
        notifier.provider,
      ],
    });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AgentPage);
    fixture.componentRef.setInput('agentId', IDS.agent);
    fixture.componentRef.setInput('part', part);
    el = fixture.nativeElement;
    return answer({ [`GET ${AGENT}`]: agent });
  }

  /** What the page reads around the agent, and what a step of the reader's answers. */
  const answer = (routes: Record<string, Answer> = {}) =>
    serve(http, {
      [`GET ${AGENT}/readiness`]: aReadiness(),
      [`GET ${AGENT}/access-review`]: anAccessReview(),
      [`GET ${AGENT}/test-cases`]: { items: [aTestCase()] },
      [`GET ${API}/me/accounts`]: { items: [aMyAccount()] },
      [`GET ${API}/me/model-access`]: aModelAccess(),
      ...routes,
    });

  afterEach(() => {
    http.verify();
    vi.unstubAllGlobals();
    document.querySelector('.cdk-overlay-container')?.replaceChildren();
  });

  const body = () => document.body;
  const q = <T extends Element = HTMLElement>(id: string) =>
    body().querySelector<T>(`[data-testid=${id}]`);
  const navigate = () => TestBed.inject(Router).navigate;
  async function press(id: string): Promise<void> {
    q<HTMLButtonElement>(id)!.click();
    await settle();
  }
  /** Opens the menu behind the three dots and takes an action of it. */
  async function act(id: string): Promise<void> {
    await press('agent-menu');
    await press(id);
  }

  it('says what it does and, folded, who acts and who pays, whom it is shared with and its version', async () => {
    await open(anAgent());
    expect(words(q('page-title'))).toBe('Business analyst');
    expect(words(q('agent-handle'))).toBe('@ba');
    expect([...el.querySelectorAll('[role=tab]')].map((t) => words(t))).toEqual([
      'About',
      'Access',
      'My settings',
    ]);
    const when = q('when-you-use-it')!;
    expect([...when.querySelectorAll('[data-part=acts] li')].map((li) => words(li))).toEqual([
      'GitHub: your own account',
      'Jira: connect when first needed',
    ]);
    expect(when.querySelector('[data-part=pays]')?.textContent).toContain(
      'Your budget: $38.20 of $50.00 left',
    );
    expect(words(q('agent-sharing'))).toContain('Shared with Analysts');
    expect(words(q('agent-version'))).toContain('Version 4');
    expect(words(q('agent-instructions'))).toBe(
      'Instructions Read the issue and the code, then write a brief.',
    );
    expect(q('talk-to')?.getAttribute('href')).toContain('/conversations/new?agentId=');
    expect(q('edit-agent')).toBeNull();
    expect(q('agent-tests')).toBeNull();
    expect(q('widening-notice')).toBeNull();
  });

  it('leads its editors to Edit and to its test cases', async () => {
    await open(anAgent({ editableByMe: true }));
    expect(q('edit-agent')?.getAttribute('href')).toBe(`/c/c1/agents/${IDS.agent}/edit`);
    expect(q('agent-tests')?.getAttribute('href')).toBe(`/c/c1/agents/${IDS.agent}/tests`);
    expect(words(q('agent-tests'))).toContain('Test cases');
  });

  it('puts the instructions behind a row on a phone, and Talk to at its foot', async () => {
    await open(anAgent({ editableByMe: true }), { rem: 24 });
    expect(q('agent-instructions')).toBeNull();
    expect(q('instructions-row')?.getAttribute('href')).toBe(
      `/c/c1/agents/${IDS.agent}/instructions`,
    );
    expect(words(q('page-foot'))).toBe('Talk to Business analyst');

    fixture.componentRef.setInput('part', 'instructions');
    await settle();
    expect(words(q('page-title'))).toBe('Instructions');
    expect(el.querySelectorAll('[role=tab]')).toHaveLength(0);
    expect(words(q('agent-instructions'))).toBe('Read the issue and the code, then write a brief.');
    expect(q('page-back')?.getAttribute('href')).toBe(`/c/c1/agents/${IDS.agent}`);
    expect(q('edit-agent')?.getAttribute('href')).toBe(
      `/c/c1/agents/${IDS.agent}/edit?tab=instructions`,
    );
    expect(q('page-foot')).toBeNull();
  });

  it('opens a tab at its own address, and keeps the list’s filter', async () => {
    await open(anAgent());
    await press('tab-access');
    expect(navigate()).toHaveBeenCalledWith(['/c', 'c1', 'agents', IDS.agent, 'access'], {
      queryParamsHandling: 'preserve',
      replaceUrl: true,
    });
    fixture.componentRef.setInput('part', 'access');
    await answer();
    expect(q('agent-access')).not.toBeNull();
    // What is known of its use is for its editors (ADR-0128).
    expect(q('access-review-summary')).toBeNull();
  });

  it('says that a new version waits, and accepts it once the reader has seen what it adds', async () => {
    const waiting = anAgent({
      version: 6,
      acceptedVersion: 4,
      wideningPending: true,
      widening: aWidening(),
    });
    await open(waiting);
    const notice = q('widening-notice')!;
    expect(notice.dataset['tone']).toBe('human');
    expect(words(notice)).toBe(
      'Version 6 may do more. Your conversations keep version 4 until you accept it. Look at version 6',
    );
    expect(q('review-version')?.getAttribute('href')).toBe(`/c/c1/agents/${IDS.agent}/version`);

    fixture.componentRef.setInput('part', 'version');
    await answer();
    expect(words(q('page-title'))).toBe('New version of Business analyst');
    expect(el.querySelector('[data-section=tools]')?.textContent).toContain('Open a pull request');
    const list = TestBed.inject(ListChanges);
    await press('accept-version');
    const served = await answer({
      [`POST ${AGENT}/accept`]: anAgentSettings({ acceptedVersion: 6, currentVersion: 6 }),
      [`GET ${AGENT}`]: anAgent({ version: 6, acceptedVersion: 6 }),
    });
    expect(served[0].request.body).toEqual({ version: 6 });
    expect(list.count('agents')).toBe(1);
    expect(navigate()).toHaveBeenCalledWith(['/c', 'c1', 'agents', IDS.agent], {
      queryParamsHandling: 'preserve',
      replaceUrl: true,
    });
    expect(notify.success).toHaveBeenCalledWith(
      'Version accepted',
      'Your conversations use it from their next turn.',
    );
    // Nothing waits any more: the address of the version shows the agent.
    expect(words(q('page-title'))).toBe('Business analyst');
    expect(q('widening-notice')).toBeNull();
  });

  it('names the people it is shared with on their own beside its groups', async () => {
    await open(
      anAgent({
        memberShares: [{ principalId: IDS.carol, userId: IDS.carolUser, name: 'Carol Dvořák' }],
      }),
    );
    const sharing = q('agent-sharing');
    expect(sharing?.querySelector(`[data-person="${IDS.carol}"]`)?.textContent).toContain(
      'Carol Dvořák',
    );
    expect(words(sharing)).toContain('Analysts and Carol Dvořák');
  });

  it('warns where runs that start from outside the company would run in a container (ADR-0113)', async () => {
    await open(
      anAgent({
        isolation: {
          setting: 'AUTOMATIC',
          level: 'CONTAINER',
          offered: ['CONTAINER'],
          chosenUnavailable: false,
          outsideStarts: true,
          containerWarning: true,
        },
      }),
    );
    expect(q('container-warning')?.textContent).toContain('can start from outside the company');
    expect(q('isolation-unavailable')).toBeNull();
  });

  it('says when no runner host reports the level chosen for it', async () => {
    await open(
      anAgent({
        isolation: {
          setting: 'VM_JAIL',
          offered: ['CONTAINER'],
          chosenUnavailable: true,
          outsideStarts: false,
          containerWarning: false,
        },
      }),
    );
    expect(q('isolation-unavailable')?.textContent).toContain(
      'No company runner host reports vm-jail any more',
    );
    expect(q('container-warning')).toBeNull();
  });

  it('tells a reader who may not use it whom to ask, and offers no settings', async () => {
    await open(anAgent({ usableByMe: false, acceptedVersion: null }), {
      role: 'ADMIN',
      part: 'settings',
    });
    expect(q('not-usable')?.textContent).toContain(
      'Shared with Analysts; ask its owner Bob Svoboda to share it with you.',
    );
    expect(q('when-you-use-it')).toBeNull();
    expect(q('talk-to')).toBeNull();
    expect(q('tab-settings')).toBeNull();
    expect(q('my-settings')).toBeNull();
  });

  it('lets a Viewer read it, and says what they cannot do', async () => {
    await open(anAgent(), { role: 'VIEWER' });
    expect(q('viewer-notice')).not.toBeNull();
    expect(q('talk-to')).toBeNull();
    expect(q('tab-settings')).toBeNull();
  });

  it('pauses the agent, stopping the turns that run when asked to, and resumes it', async () => {
    await open(anAgent({ editableByMe: true }));
    await act('pause-agent');
    await press('stop-running');
    await press('confirm-pause');
    const paused = anAgent({
      editableByMe: true,
      status: 'PAUSED',
      pausedAt: '2026-10-12T08:00:00Z',
    });
    const served = await answer({ [`POST ${AGENT}/pause`]: paused });
    expect(served[0].request.body).toEqual({ stopRunning: true });
    expect(words(q('agent-status'))).toBe('· Paused');
    expect(words(q('paused-banner'))).toContain('Paused since Oct 12, 2026. Its turns wait.');
    expect(q('paused-banner')?.dataset['tone']).toBe('muted');
    expect(TestBed.inject(ListChanges).count('agents')).toBe(1);

    await press('resume-agent');
    await answer({ [`POST ${AGENT}/resume`]: anAgent({ editableByMe: true }) });
    expect(q('paused-banner')).toBeNull();
    expect(q('agent-status')).toBeNull();
  });

  it('keeps the agent while a run of it is active, and says why', async () => {
    await open(anAgent({ editableByMe: true }));
    await act('delete-agent');
    await press('confirm-delete');
    await answer({ [`DELETE ${AGENT}`]: new Refuse(409, 'AGENT_HAS_ACTIVE_RUNS') });
    expect(q('delete-error')?.textContent).toContain('A run of this agent is queued or running.');

    await press('confirm-delete');
    await answer({ [`DELETE ${AGENT}`]: null });
    expect(navigate()).toHaveBeenCalledWith(['/c', 'c1', 'agents'], {
      queryParamsHandling: 'preserve',
    });
    expect(TestBed.inject(ListChanges).count('agents')).toBe(1);
  });

  it('shows the not-found page and nothing more for an agent the reader does not see', async () => {
    await open(new Refuse(404, 'NOT_FOUND'));
    expect(el.querySelector('app-not-found')).not.toBeNull();
    expect(q('agent-page')).toBeNull();
  });

  describe('its skills (ADR-0064)', () => {
    const skills = [
      anAgentSkill(),
      anAgentSkill({
        skillId: 'sk-ask-the-wiki',
        name: 'ask-the-wiki',
        description: 'Finds the answer in the wiki.',
        version: 1,
        latestVersion: 1,
        deleted: true,
      }),
    ];
    const row = (id: string) =>
      el.querySelector<HTMLElement>(`[data-testid=agent-skills] [data-skill="${id}"]`)!;

    it('lets whoever sees the agent download each skill at the version it pins', async () => {
      await open(anAgent({ skills }));
      const jira = row(IDS.skill);
      expect(words(jira.querySelector('[data-testid=skill-name]'))).toBe('write-jira-ticket');
      // A reader who does not edit the agent is not sent to the library, nor told of updates.
      expect(jira.querySelector('a[data-testid=skill-name]')).toBeNull();
      expect(words(jira.querySelector('[data-testid=skill-pinned]'))).toBe('v2');
      expect(jira.querySelector('[data-testid=skill-update]')).toBeNull();
      expect(jira.textContent).toContain('Writes a Jira ticket from a brief');
      const download = jira.querySelector<HTMLAnchorElement>('[data-testid=skill-download]')!;
      expect(download.getAttribute('href')).toBe(
        `/api/companies/c1/agents/${IDS.agent}/skills/${IDS.skill}/content`,
      );
      expect(download.getAttribute('download')).toBe('write-jira-ticket-v2.zip');
      expect(words(row('sk-ask-the-wiki').querySelector('[data-testid=skill-deleted]'))).toBe(
        'Deleted from the library ·',
      );
      expect(el.querySelector('[data-testid=edit-skills]')).toBeNull();
    });

    it('tells its editors of an update, and where to move the pin', async () => {
      await open(anAgent({ editableByMe: true, skills }));
      const update = row(IDS.skill).querySelector('[data-testid=skill-update]')!;
      expect(words(update)).toBe('Update to v3');
      expect(update.getAttribute('href')).toBe(`/c/c1/agents/${IDS.agent}/edit?tab=skills`);
      expect(row(IDS.skill).querySelector('a[data-testid=skill-name]')?.getAttribute('href')).toBe(
        `/c/c1/skills/${IDS.skill}`,
      );
      // A deleted skill has no update and no page in the library.
      expect(row('sk-ask-the-wiki').querySelector('[data-testid=skill-update]')).toBeNull();
      expect(row('sk-ask-the-wiki').querySelector('a[data-testid=skill-name]')).toBeNull();
      expect(el.querySelector('[data-testid=edit-skills]')?.getAttribute('href')).toBe(
        `/c/c1/agents/${IDS.agent}/edit?tab=skills`,
      );
    });

    it('says when it has none', async () => {
      await open(anAgent());
      expect(words(el.querySelector('[data-testid=no-skills]'))).toBe(
        'None: it works from its instructions alone.',
      );
    });
  });

  describe('its menu (ADR-0139)', () => {
    it('copies it into a new agent, and exports it as a file', async () => {
      await open(anAgent());
      await press('agent-menu');
      expect(q('import-change')).toBeNull();
      expect(q('pause-agent')).toBeNull();
      await press('duplicate-agent');
      expect(navigate()).toHaveBeenCalledWith(['/c', 'c1', 'agents', 'new'], {
        queryParams: { from: IDS.agent },
      });
      const saved = vi
        .spyOn(HTMLAnchorElement.prototype, 'click')
        .mockImplementation(() => undefined);
      URL.createObjectURL = vi.fn(() => 'blob:file');
      URL.revokeObjectURL = vi.fn();
      await act('export-agent');
      await answer({ [`GET ${AGENT}/file`]: new Blob(['---']) });
      expect((saved.mock.contexts[0] as HTMLAnchorElement).download).toBe(
        `${anAgent().handle}.agent.md`,
      );
      saved.mockRestore();
    });

    it('imports a change for whoever edits it', async () => {
      await open(anAgent({ editableByMe: true }));
      await act('import-change');
      expect(q('agent-import-dialog')?.textContent).toContain(
        'Import a change of Business analyst',
      );
    });

    it('offers none of it on an agent that ships with Tinfirm', async () => {
      await open(anAgent({ builtIn: true }));
      expect(q('agent-menu')).toBeNull();
      expect(words(q('agent-sharing'))).toContain('Every member');
    });
  });
});
