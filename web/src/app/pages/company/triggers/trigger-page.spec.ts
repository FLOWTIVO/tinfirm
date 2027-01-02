import { HttpErrorResponse } from '@angular/common/http';
import type { TestRequest } from '@angular/common/http/testing';
import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { Trigger, TriggerRights } from '../../../api/generated/models';
import {
  anAgent,
  anAgentSettings,
  aModelAccess,
  aTrigger,
  aTriggerAccount,
  aTriggerFiring,
  aMemoryNote,
  aWidening,
  IDS,
  someMemoryNotes,
} from '../../../testing/fixtures';
import { type Answer, Refuse, serve } from '../../../testing/serve';
import {
  fakeCurrentCompany,
  fakeNotify,
  provideTestHttp,
  settle,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { runNowRefusal } from './run-now-dialog';
import { TriggerPage } from './trigger-page';

const API = '/api/companies/c1';
const TRIGGER = `${API}/triggers/t-prepare`;

const AUTHOR: TriggerRights = {
  edits: true,
  runs: true,
  pauses: true,
  resumes: true,
  deletes: true,
  reassigns: false,
};
const TEAM: TriggerRights = {
  edits: false,
  runs: true,
  pauses: true,
  resumes: false,
  deletes: false,
  reassigns: false,
};
const ADMIN: TriggerRights = { ...AUTHOR, reassigns: true };

describe('TriggerPage', () => {
  let fixture: ComponentFixture<TriggerPage>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let given: Record<string, Answer>;

  function routes(trigger: Trigger, extra: Record<string, Answer> = {}): Record<string, Answer> {
    return {
      [`GET ${TRIGGER}`]: trigger,
      [`GET ${TRIGGER}/settings`]: anAgentSettings(),
      [`GET ${TRIGGER}/firings`]: { items: [aTriggerFiring()] },
      [`GET ${TRIGGER}/memory`]: someMemoryNotes({ inEffect: false, notes: [] }),
      [`GET ${API}/agents/${IDS.agent}`]: anAgent(),
      [`GET ${API}/me/model-access`]: aModelAccess({ principalId: IDS.alice }),
      ...extra,
    };
  }

  async function open(
    trigger: Trigger = aTrigger(),
    extra: Record<string, Answer> = {},
    tab?: string,
  ) {
    TestBed.configureTestingModule({
      imports: [TriggerPage],
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany('MEMBER').provider,
        fakeNotify().provider,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(TriggerPage);
    fixture.componentRef.setInput('triggerId', 't-prepare');
    fixture.componentRef.setInput('tab', tab);
    el = fixture.nativeElement;
    given = routes(trigger, extra);
    await serve(http, given);
  }

  async function answer(extra: Record<string, Answer> = {}): Promise<TestRequest[]> {
    return serve(http, { ...given, ...extra });
  }

  afterEach(() => http.verify());

  const $ = <T extends Element = HTMLElement>(selector: string) => el.querySelector<T>(selector);
  const byId = (testId: string) =>
    document.querySelector<HTMLButtonElement>(`[data-testid=${testId}]`);
  const tone = (testId: string) => byId(testId)?.getAttribute('data-tone');

  async function showTab(tab: string): Promise<void> {
    fixture.componentRef.setInput('tab', tab);
    await answer();
  }

  /** What its menu offers: the actions that are not the page's main button. */
  async function menu(): Promise<(string | null)[]> {
    byId('trigger-actions')?.click();
    await settle();
    return [...document.querySelectorAll('[role=menuitem]')].map((a) =>
      a.getAttribute('data-testid'),
    );
  }

  /** Picks an action of its menu. */
  async function pick(action: string): Promise<void> {
    await menu();
    byId(action)!.click();
    await settle();
  }

  it('reads as one sentence, lists its firings, and says at the side what it does and for whom', async () => {
    await open();
    expect(words($('h1'))).toBe('Prepare assigned issues');
    expect(words($('[data-testid=trigger-sentence]'))).toContain('When an issue in SHOP');
    expect(words($('[data-testid=trigger-active]'))).toBe('Active');
    expect(words($('[data-testid=trigger-meta]'))).toBe('· Jira · Business analyst');
    const facts = words($('[data-testid=trigger-facts]'));
    expect(facts).toContain('When An issue in SHOP is assigned to the trigger’s account');
    expect(facts).toContain('Acts as and pays svc-reader');
    expect(facts).toContain('Sees and decides Analysts');
    const firing = $('[data-firing=f1]')!;
    expect(words(firing)).toContain('SHOP-241');
    expect(words(firing)).toContain('Started a conversation');
    expect(firing.querySelector('a')?.getAttribute('href')).toBe('/c/c1/conversations/cv1');
  });

  it('says account by account who acts and who pays', async () => {
    await open(aTrigger(), {}, 'accounts');
    const who = words($('[data-testid=who-acts-who-pays]'));
    expect(who).toContain('Jira');
    expect(who).toContain('svc-reader with reader-bot');
    expect(who).toContain('GitHub');
    expect(words($('[data-testid=trigger-pays]'))).toContain('svc-reader’s budget');
  });

  it('names the triggers it hears, and lets rounds that wait go on (ADR-0140)', async () => {
    const waits = aTriggerFiring({
      id: 'f-waits',
      subjectKey: 'acme/shop#2',
      event: 'COMMENTED',
      outcome: 'SKIPPED_ROUNDS',
      reason: 'Other agents woke it 3 times since a person last did',
      heardTriggerId: 't-review',
      heardTriggerName: 'Review changes',
      waitsForPerson: true,
    });
    const over = { ...waits, id: 'f-over', waitsForPerson: false, heardTriggerName: null };
    const hears = {
      triggers: [{ triggerId: 't-review', name: 'Review changes' }, { triggerId: 't-hidden' }],
      maxRounds: 3,
    };
    await open(aTrigger({ hears }), { [`GET ${TRIGGER}/firings`]: { items: [waits, over] } });
    expect(words($('[data-firing=f-waits]'))).toContain('by the agent of Review changes');
    expect(words($('[data-firing=f-waits]'))).toContain('Waits for a person: Other agents woke it');
    expect(words($('[data-firing=f-over]'))).toContain('by the agent of another trigger');
    expect(words($('[data-firing=f-over]'))).toContain('Waited for a person');
    expect($('[data-waiting=f-over]')).toBeNull();

    $('[data-waiting=f-waits] [data-testid=go-on]')!.click();
    const wentOn = aTriggerFiring({ id: 'f-on', outcome: 'CONTINUED', manualBy: 'u-alice' });
    const served = await answer({
      [`POST ${TRIGGER}/firings/f-waits/go-on`]: wentOn,
      [`GET ${TRIGGER}/firings`]: { items: [wentOn, over] },
    });
    expect(served.filter((r) => r.request.method === 'POST')).toHaveLength(1);
    expect($('[data-testid=go-on]')).toBeNull();
    expect($('[data-firing=f-on]')).not.toBeNull();

    await showTab('rule');
    $('[data-testid=rule-goes-on] button')!.click();
    await settle();
    const rule = document.querySelector('[data-testid=trigger-hears]')!;
    expect(words(rule)).toContain('Review changes');
    expect(words(rule)).toContain('A trigger you do not see');
    expect(rule.querySelector('a')?.getAttribute('href')).toBe('/c/c1/triggers/t-review');
  });

  it('reads the firings again when someone else let them go on, and offers it to nobody who may not run it', async () => {
    const waits = aTriggerFiring({ outcome: 'SKIPPED_ROUNDS', waitsForPerson: true });
    await open(aTrigger(), { [`GET ${TRIGGER}/firings`]: { items: [waits] } });
    $('[data-testid=go-on]')!.click();
    await answer({
      [`POST ${TRIGGER}/firings/f1/go-on`]: new Refuse(409, 'ROUNDS_NOT_WAITING'),
      [`GET ${TRIGGER}/firings`]: { items: [{ ...waits, waitsForPerson: false }] },
    });
    expect($('[data-testid=go-on]')).toBeNull();
    TestBed.resetTestingModule();
    await open(aTrigger({ rights: { ...AUTHOR, runs: false } }), {
      [`GET ${TRIGGER}/firings`]: { items: [waits] },
    });
    expect($('[data-testid=go-on]')).toBeNull();
  });

  it.each<[string, TriggerRights, string[]]>([
    ['its author', AUTHOR, ['edit-trigger', 'pause-trigger', 'delete-trigger']],
    ['its team', TEAM, ['pause-trigger']],
    ['an admin', ADMIN, ['edit-trigger', 'pause-trigger', 'reassign-trigger', 'delete-trigger']],
  ])(
    'offers %s what the server allows, and Run now as the main button',
    async (_who, rights, actions) => {
      await open(aTrigger({ rights }));
      expect(byId('run-now')).not.toBeNull();
      expect(await menu()).toEqual(actions);
    },
  );

  it.each<[string, Partial<Trigger>, string, string, string]>([
    [
      'AUTHOR_LEFT',
      { pausedReason: 'AUTHOR_LEFT', rights: ADMIN },
      'An admin reassigns it to another member',
      'human',
      'reassign-trigger',
    ],
    [
      'ACCOUNT_BROKEN',
      { pausedReason: 'ACCOUNT_BROKEN' },
      'Once the account is signed in again',
      'human',
      'resume-trigger',
    ],
    [
      'SYSTEM_PAUSED',
      { pausedReason: 'SYSTEM_PAUSED' },
      'It resumes when an admin resumes the system.',
      'muted',
      'resume-trigger',
    ],
    [
      'USER',
      { pausedReason: 'USER' },
      'It fires nothing until its author or an admin resumes it.',
      'muted',
      'resume-trigger',
    ],
  ])('says what fixes a pause: %s', async (_reason, overrides, fix, orange, main) => {
    await open(aTrigger({ status: 'PAUSED', ...overrides }));
    expect(words($('[data-testid=paused-notice]'))).toContain(fix);
    expect(tone('paused-notice')).toBe(orange);
    expect(byId('run-now')).toBeNull();
    expect(byId(main)).not.toBeNull();
  });

  it('leads its author to sign in to their own account again', async () => {
    const account = aTriggerAccount({ holderPrincipalId: IDS.alice, status: 'RECONNECT_YOURS' });
    await open(aTrigger({ status: 'PAUSED', pausedReason: 'ACCOUNT_BROKEN', accounts: [account] }));
    expect(byId('sign-in-again')?.getAttribute('href')).toBe('/c/c1/accounts');
  });

  it('says why it waits, neutral', async () => {
    await open(
      aTrigger({ waitingReason: 'COMPANY_STOPPED', waitingSince: '2026-10-12T08:00:00Z' }),
    );
    expect(words($('[data-testid=waiting-notice]'))).toContain(
      'Waits: an admin stopped the company’s runs',
    );
    expect(tone('waiting-notice')).toBe('warn');
  });

  it('pauses, stopping the running turns when asked, and resumes', async () => {
    await open();
    await pick('pause-trigger');
    document.querySelector<HTMLInputElement>('[data-testid=stop-running]')!.click();
    document.querySelector<HTMLButtonElement>('[data-testid=confirm-pause]')!.click();
    const paused = aTrigger({ status: 'PAUSED', pausedReason: 'USER' });
    const sent = await answer({ [`POST ${TRIGGER}/pause`]: paused });
    expect(sent.find((r) => r.request.url.endsWith('/pause'))!.request.body).toEqual({
      stopRunning: true,
    });
    expect(words($('[data-testid=paused-notice]'))).toContain('Paused: Paused by hand');

    $<HTMLButtonElement>('[data-testid=resume-trigger]')!.click();
    await answer({ [`POST ${TRIGGER}/resume`]: aTrigger() });
    expect($('[data-testid=paused-notice]')).toBeNull();
  });

  it('says why a resume was refused, as the gate answered', async () => {
    await open(aTrigger({ status: 'PAUSED', pausedReason: 'ACCOUNT_BROKEN' }));
    $<HTMLButtonElement>('[data-testid=resume-trigger]')!.click();
    await answer({
      [`POST ${TRIGGER}/resume`]: new Refuse(409, 'TRIGGER_PAUSED', {
        detail: 'svc-reader’s Jira account needs signing in again.',
      }),
    });
    expect(words($('[data-testid=trigger-action-error]'))).toBe(
      'It stays paused: svc-reader’s Jira account needs signing in again.',
    );
  });

  it('runs now on an issue found in its scope, and links its conversation', async () => {
    await open();
    $<HTMLButtonElement>('[data-testid=run-now]')!.click();
    await answer({
      [`GET ${TRIGGER}/subjects`]: {
        items: [{ key: 'SHOP-241', kind: 'ISSUE', title: 'Checkout fails', status: 'Open' }],
      },
    });
    typeInto(document.querySelector('#run-now-key'), 'checkout');
    await new Promise((resolve) => setTimeout(resolve, 350));
    const searched = await answer({
      [`GET ${TRIGGER}/subjects`]: {
        items: [{ key: 'SHOP-241', kind: 'ISSUE', title: 'Checkout fails', status: 'Open' }],
      },
    });
    expect(searched.at(-1)!.request.params.get('query')).toBe('checkout');
    document.querySelector<HTMLElement>('[data-subject="SHOP-241"] input')!.click();
    await settle();
    document.querySelector<HTMLButtonElement>('[data-testid=confirm-run-now]')!.click();
    const sent = await answer({ [`POST ${TRIGGER}/run`]: aTriggerFiring({ manualBy: 'u-alice' }) });
    expect(sent.find((r) => r.request.url.endsWith('/run'))!.request.body).toEqual({
      subjectKey: 'SHOP-241',
    });
    expect(words($('[data-testid=run-now-result]'))).toContain(
      'Run now on SHOP-241: Started a conversation Open its conversation',
    );
  });

  it.each([
    [
      'TRIGGER_PAUSED',
      'COMPANY_STOPPED.',
      'The trigger is paused, so it did not run: COMPANY_STOPPED.',
    ],
    [
      'SUBJECT_NOT_VISIBLE',
      undefined,
      'The trigger’s account cannot read this issue, or it does not exist.',
    ],
    [
      'TRIGGER_CONDITIONS_FAIL',
      'status is Done, not one of Open',
      'This issue does not meet the trigger’s rules: status is Done, not one of Open.',
    ],
  ])('words a refused run now: %s', (code, detail, says) => {
    const error = new HttpErrorResponse({
      status: 409,
      error: { type: 'about:blank', title: 'Conflict', status: 409, code, detail },
    });
    expect(runNowRefusal(error)).toContain(says);
  });

  it('turns the review of results on for its author', async () => {
    await open(aTrigger(), {}, 'rule');
    $('[data-testid=rule-results] button')!.click();
    await settle();
    document.querySelector<HTMLButtonElement>('#trigger-page-review')!.click();
    const sent = await answer({
      [`PATCH ${TRIGGER}`]: aTrigger({
        results: { comment: true, review: true, onSuccess: [], onFailure: [] },
      }),
    });
    expect(sent.find((r) => r.request.method === 'PATCH')!.request.body).toEqual({
      results: { comment: true, review: true, onSuccess: [], onFailure: [] },
    });
  });

  it('offers a widening to accept, naming the version shown', async () => {
    const widened = aTrigger({ wideningPending: true, currentVersion: 6 });
    await open(widened, {
      [`GET ${TRIGGER}/settings`]: anAgentSettings({ widening: aWidening() }),
      [`GET ${API}/agents/${IDS.agent}`]: anAgent(),
    });
    const card = $('[data-testid=trigger-widening]')!;
    expect(words(card)).toContain('Version 6 may do more');
    expect(words(card)).toContain('It runs version 4 until you accept the new one.');
    expect(tone('trigger-widening')).toBe('human');
    $<HTMLButtonElement>('[data-testid=accept-trigger-version]')!.click();
    const sent = await answer({
      [`POST ${TRIGGER}/accept`]: aTrigger({ acceptedVersion: 6, currentVersion: 6 }),
    });
    expect(sent.find((r) => r.request.url.endsWith('/accept'))!.request.body).toEqual({
      version: 6,
    });
    expect($('[data-testid=trigger-widening]')).toBeNull();
  });

  it('says a version that changes only what the agent is told as such (ADR-0103)', async () => {
    await open(aTrigger({ wideningPending: true, currentVersion: 6 }), {
      [`GET ${TRIGGER}/settings`]: anAgentSettings({
        widening: aWidening({ systems: [], tools: [], repositories: [], hosts: [] }),
      }),
    });
    const card = words($('[data-testid=trigger-widening]'));
    expect(card).toContain('Version 6 is told something else');
    expect(card).toContain('It runs version 4 until you accept the new one.');
    expect(card).not.toContain('may do more');
  });

  it('shows the team a widening without the button', async () => {
    await open(aTrigger({ wideningPending: true, currentVersion: 6, rights: TEAM }), {
      [`GET ${TRIGGER}/settings`]: anAgentSettings({ widening: aWidening() }),
      [`GET ${API}/agents/${IDS.agent}`]: anAgent(),
      [`GET ${API}/me/model-access`]: aModelAccess({ principalId: IDS.bob }),
    });
    expect(words($('[data-testid=trigger-widening]'))).toContain('until Alice Novak accepts it');
    expect($('[data-testid=accept-trigger-version]')).toBeNull();
  });

  it('shows an admin a widening that waits for its author, without the button (H2)', async () => {
    await open(aTrigger({ wideningPending: true, currentVersion: 6, rights: ADMIN }), {
      [`GET ${TRIGGER}/settings`]: anAgentSettings({ widening: aWidening() }),
      [`GET ${API}/me/model-access`]: aModelAccess({ principalId: IDS.owner }),
    });
    expect(words($('[data-testid=trigger-widening]'))).toContain('until Alice Novak accepts it');
    expect(tone('trigger-widening')).toBe('muted');
    expect($('[data-testid=accept-trigger-version]')).toBeNull();
  });

  it('lets the new author accept a trigger reassigned to them, the open events once asked (H2)', async () => {
    await open(aTrigger({ status: 'PAUSED', pausedReason: 'TO_ACCEPT', currentVersion: 5 }));
    expect(tone('paused-notice')).toBe('human');
    expect(words($('[data-testid=paused-notice]'))).toContain('It is handed over to you');
    // What they take over shows at once: its rule, and whose accounts it acts and pays with.
    expect($('[data-testid=trigger-rule]')).not.toBeNull();
    expect($('[data-testid=who-acts-who-pays]')).not.toBeNull();
    // Nobody resumes it: its author accepts it, which resumes it.
    expect($('[data-testid=resume-trigger]')).toBeNull();
    const accept = () => $<HTMLButtonElement>('[data-testid=accept-trigger]')!;

    accept().click();
    let sent = await answer({
      [`POST ${TRIGGER}/accept`]: new Refuse(400, 'OPEN_EVENTS_NOT_ACKNOWLEDGED'),
    });
    expect(sent.find((r) => r.request.url.endsWith('/accept'))!.request.body).toEqual({
      version: 5,
      acknowledgeOpenEvents: false,
    });
    expect(words($('[data-testid=accept-ack-needed]'))).toContain('Acknowledge it');
    expect(accept().disabled).toBe(true);

    $<HTMLInputElement>('#trigger-accept-acknowledge')!.click();
    await answer();
    expect(accept().disabled).toBe(false);
    accept().click();
    sent = await answer({
      [`POST ${TRIGGER}/accept`]: aTrigger({ acceptedVersion: 5, currentVersion: 5 }),
    });
    expect(sent.find((r) => r.request.url.endsWith('/accept'))!.request.body).toEqual({
      version: 5,
      acknowledgeOpenEvents: true,
    });
    expect($('[data-testid=paused-notice]')).toBeNull();
  });

  it('shows anyone but the new author a reassigned trigger waiting for them', async () => {
    await open(aTrigger({ status: 'PAUSED', pausedReason: 'TO_ACCEPT', rights: ADMIN }), {
      [`GET ${API}/me/model-access`]: aModelAccess({ principalId: IDS.owner }),
    });
    expect(tone('paused-notice')).toBe('muted');
    expect($('[data-testid=accept-trigger]')).toBeNull();
    expect(words($('[data-testid=to-accept-waits]'))).toBe('Waiting for Alice Novak to accept it.');
  });

  it('says reassigning keeps it paused until the new author accepts it', async () => {
    await open(aTrigger({ status: 'PAUSED', pausedReason: 'AUTHOR_LEFT', rights: ADMIN }), {
      [`GET ${API}/members`]: { items: [] },
    });
    $<HTMLButtonElement>('[data-testid=reassign-trigger]')!.click();
    await answer();
    const dialog = document.querySelector('[data-testid=reassign-to-accept]');
    expect(words(dialog)).toContain('It stays paused until the new owner accepts its accounts');
    expect(words(dialog)).toContain('their inbox asks for it');
  });

  it('deletes after asking, and goes back to the list', async () => {
    await open();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await pick('delete-trigger');
    document.querySelector<HTMLButtonElement>('[data-testid=confirm-delete]')!.click();
    await answer({ [`DELETE ${TRIGGER}`]: null });
    expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'triggers']);
  });

  it('switches shadow mode on from its menu, and off only after asking', async () => {
    const rights = { ...AUTHOR, entersShadow: true, leavesShadow: true };
    await open(aTrigger({ rights }));
    await pick('enter-shadow');
    await answer({ [`POST ${TRIGGER}/shadow`]: aTrigger({ rights, shadow: true }) });
    expect(words($('[data-testid=trigger-shadow]'))).toBe('Shadow mode');
    expect($('[data-testid=trigger-shadow-card]')).not.toBeNull();

    byId('leave-shadow')!.click();
    expect(await answer()).toEqual([]);
    expect(words(byId('leave-shadow-confirm'))).toContain('write for real');
    byId('leave-shadow-confirmed')!.click();
    await answer({ [`POST ${TRIGGER}/shadow/leave`]: aTrigger({ rights, shadow: false }) });
    expect(words($('[data-testid=trigger-active]'))).toBe('Active');
  });

  it('is the not-found page for anyone outside its audience (T15)', async () => {
    await open(aTrigger(), { [`GET ${TRIGGER}`]: new Refuse(404, 'NOT_FOUND') });
    expect($('app-not-found')).not.toBeNull();
    expect($('h1')?.textContent).not.toContain('Prepare');
  });

  it('shows its memory’s proposals to its team, with the agent’s names', async () => {
    await open(
      aTrigger({ rights: TEAM }),
      {
        [`GET ${TRIGGER}/memory`]: someMemoryNotes({
          notes: [
            aMemoryNote({
              number: 2,
              state: 'PROPOSED',
              about: 'SYSTEM',
              systemId: IDS.jira,
              text: 'SHOP issues use the component field for the team.',
            }),
          ],
        }),
      },
      'memory',
    );
    const memory = el.querySelector<HTMLElement>('#memory')!;
    expect(words(memory.querySelector('[data-testid=memory-proposals]'))).toContain('About Jira,');
    expect(memory.querySelector('[data-testid=accept-note]')).not.toBeNull();
  });
});
