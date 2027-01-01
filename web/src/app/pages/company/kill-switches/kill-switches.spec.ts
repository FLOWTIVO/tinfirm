import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { KillSwitch, KillSwitches, Role } from '../../../api/generated/models';
import {
  aPausedSystem,
  aRunsStop,
  aSuspendedMember,
  aSystem,
  IDS,
  noSwitches,
} from '../../../testing/fixtures';
import {
  fakeCurrentCompany,
  fakeNotify,
  problem,
  provideTestHttp,
  settle,
  submitForm,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { KillSwitchesPage } from './kill-switches';
import { pausableSystems, resumeTriggersLabel, switchGroups } from './kill-switches-view';

const SWITCHES = '/api/companies/c1/kill-switches';

describe('the kill switches, grouped', () => {
  it('groups the switches by what they hold, without the company’s stop', () => {
    const groups = switchGroups([
      aSuspendedMember({ kind: 'RUNS_STOPPED', name: 'Acme' }),
      aSuspendedMember({ kind: 'AGENT_PAUSED', name: 'Analyst' }),
      aPausedSystem(),
      aSuspendedMember(),
      aSuspendedMember({ kind: 'SERVICE_IDENTITY_SUSPENDED', name: 'svc-reader' }),
      aSuspendedMember({ kind: 'PERSONAL_MCP_SERVERS_OFF', name: 'Personal MCP servers' }),
    ]);
    expect(groups.map((g) => [g.heading, g.rows.map((r) => r.name)])).toEqual([
      ['Systems', ['GitHub', 'Members’ own MCP servers']],
      ['People and service accounts', ['Dave', 'svc-reader']],
      ['Agents and triggers', ['Analyst']],
    ]);
    expect(switchGroups([])).toEqual([]);
  });

  it.each<[Partial<KillSwitch>, string, string]>([
    [{ kind: 'SYSTEM_PAUSED', pausedTriggers: [] }, 'Paused', ''],
    [
      { kind: 'SYSTEM_PAUSED', pausedTriggers: [{ id: 't1', name: 'T' }] },
      'Paused',
      '1 trigger waits with it',
    ],
    [{ cause: 'ADMIN' }, 'Suspended', ''],
    [{ cause: 'SCIM' }, 'Suspended by the company’s identity provider', 'Only it resumes them'],
    [
      { cause: 'USER_DEACTIVATED' },
      'Suspended with their Tinfirm account',
      'An instance admin reactivates it',
    ],
    [{ kind: 'TRIGGER_PAUSED', cause: 'USER' }, 'Paused', ''],
    [
      { kind: 'TRIGGER_PAUSED', cause: 'ACCOUNT_BROKEN' },
      'Paused itself: a sign-in it acts with ended',
      '',
    ],
    [{ kind: 'PERSONAL_MCP_SERVERS_OFF', cause: null }, 'Off for everyone', ''],
  ])('says what was done, and what waits with it: %o', (change, verb, note) => {
    const [row] = switchGroups([aSuspendedMember(change)])[0].rows;
    expect([row.verb, row.note]).toEqual([verb, note]);
  });

  it('offers only the company’s systems not paused yet, by name', () => {
    const systems = pausableSystems([
      aSystem({ id: 's-jira', name: 'Jira' }),
      aSystem({ id: 's-mine', name: 'My notes', personal: true }),
      aSystem({ id: 's-gh', name: 'GitHub', paused: true }),
      aSystem({ id: 's-crm', name: 'CRM' }),
    ]);
    expect(systems.map((s) => s.name)).toEqual(['CRM', 'Jira']);
  });

  it.each<[number, string | null]>([
    [0, null],
    [1, 'Resume its trigger too'],
    [3, 'Resume its 3 triggers too'],
  ])('offers to resume %i triggers', (n, label) => {
    const triggers = Array.from({ length: n }, (_, i) => ({ id: `t${i}`, name: `T${i}` }));
    expect(resumeTriggersLabel(aPausedSystem({ pausedTriggers: triggers }))).toBe(label);
  });
});

describe('KillSwitchesPage', () => {
  let fixture: ComponentFixture<KillSwitchesPage>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let notify: ReturnType<typeof fakeNotify>['notify'];

  async function open(role: Role | null, switches: KillSwitches, instanceAdmin = false) {
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      imports: [KillSwitchesPage],
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany(role, instanceAdmin).provider,
        notifier.provider,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(KillSwitchesPage);
    el = fixture.nativeElement;
    await settle();
    for (const req of http.match(SWITCHES)) req.flush(switches);
    for (const req of http.match((r) => r.url === '/api/companies/c1/systems')) {
      req.flush({
        items: [
          aSystem({ id: IDS.jira, name: 'Jira' }),
          aSystem({ id: IDS.github, name: 'GitHub' }),
        ],
      });
    }
    await settle();
    await fixture.whenStable();
  }

  const q = (id: string) => el.querySelector<HTMLElement>(`[data-testid=${id}]`);
  const row = (name: string) => el.querySelector<HTMLElement>(`[data-switch="${name}"]`);
  const overlay = () => document.querySelector('.cdk-overlay-container') as HTMLElement;
  const inOverlay = (id: string) => overlay().querySelector<HTMLElement>(`[data-testid=${id}]`);

  afterEach(() => {
    http.verify();
    overlay()?.replaceChildren();
  });

  it.each<[string, KillSwitches, string, string]>([
    [
      'works',
      noSwitches(),
      'runs-going',
      'Every agent works When an Owner or Admin stops them all, you see here who did it and why.',
    ],
    [
      'is stopped',
      noSwitches({ runsStop: aRunsStop() }),
      'runs-stopped',
      'by Adam Admin on 12 Oct 2026: “A leaked key”. People can write, but no agent answers, nothing is approved and no trigger fires.',
    ],
  ])('tells a member only whether every agent %s', async (_, ks, id, text) => {
    await open('MEMBER', ks);
    expect(words(q(id))).toContain(text);
    expect(el.querySelectorAll('button')).toHaveLength(0);
    expect(q('nothing-off')).toBeNull();
    expect(words(el.querySelector('h1'))).toBe('Kill switches');
  });

  it('says when nothing is switched off', async () => {
    await open('ADMIN', noSwitches());
    expect(words(el.querySelector('h1'))).toBe('Security');
    expect(words(q('runs-going'))).toContain('Stop every agent');
    expect(words(q('nothing-off'))).toContain('Nothing.');
  });

  it('shows an admin everything that is switched off, with who, when, why and its page', async () => {
    await open(
      'ADMIN',
      noSwitches({
        switches: [
          aPausedSystem(),
          aSuspendedMember(),
          aSuspendedMember({
            kind: 'AGENT_PAUSED',
            targetId: IDS.agent,
            name: 'Analyst',
            reason: null,
          }),
          aSuspendedMember({
            kind: 'SERVICE_IDENTITY_SUSPENDED',
            targetId: IDS.svcReader,
            name: 'svc-reader',
            reason: null,
          }),
          aSuspendedMember({
            kind: 'PERSONAL_MCP_SERVERS_OFF',
            since: null,
            byName: null,
            reason: null,
            cause: null,
          }),
        ],
      }),
    );
    expect(Array.from(el.querySelectorAll('h3')).map((h) => words(h))).toEqual([
      'Systems',
      'People and service accounts',
      'Agents and triggers',
    ]);
    const shown = (name: string) => [
      words(row(name)),
      row(name)?.querySelector('a')?.getAttribute('href'),
    ];
    expect(shown('GitHub')).toEqual([
      'GitHub Paused by Adam Admin on 12 Oct 2026: “The app was leaked” · 1 trigger waits with it Resume',
      `/c/c1/systems/${IDS.github}`,
    ]);
    expect(shown('Members’ own MCP servers')).toEqual([
      'Members’ own MCP servers Off for everyone',
      '/c/c1/settings',
    ]);
    expect(shown('Dave')).toEqual([
      'Dave Suspended by Adam Admin on 12 Oct 2026: “Laptop stolen”',
      '/c/c1/members',
    ]);
    expect(shown('svc-reader')).toEqual([
      'svc-reader Suspended by Adam Admin on 12 Oct 2026',
      `/c/c1/service-identities/${IDS.svcReader}`,
    ]);
    expect(shown('Analyst')).toEqual([
      'Analyst Paused by Adam Admin on 12 Oct 2026',
      `/c/c1/agents/${IDS.agent}`,
    ]);
  });

  it.each<[string, Partial<KillSwitch>, boolean]>([
    ['suspended by an admin', { userId: IDS.daveUser }, true],
    ['without a user named', { userId: null }, false],
    ['by the user’s deactivation', { userId: IDS.daveUser, cause: 'USER_DEACTIVATED' }, false],
    ['by the identity provider', { userId: IDS.daveUser, cause: 'SCIM' }, false],
  ])('offers to resume a member %s in place', async (_, change, offered) => {
    await open('ADMIN', noSwitches({ switches: [aSuspendedMember(change)] }));
    const resume = el.querySelector<HTMLButtonElement>('button[aria-label="Resume Dave"]');
    expect(!!resume).toBe(offered);
    if (!resume) return;
    resume.click();
    await settle();
    http
      .expectOne({ method: 'POST', url: `/api/companies/c1/members/${IDS.daveUser}/resume` })
      .flush({ userId: IDS.daveUser, principalId: IDS.dave, status: 'ACTIVE' });
    await settle();
    http.expectOne(SWITCHES).flush(noSwitches());
    await settle();
    await fixture.whenStable();
    expect(notify.success).toHaveBeenCalledWith(
      'Dave is resumed',
      'What waits for them goes on. Their triggers stay paused until someone resumes each.',
    );
    expect(row('Dave')).toBeNull();
  });

  it('stops every agent with a reason', async () => {
    await open('OWNER', noSwitches());
    q('stop-runs')!.click();
    await settle();
    await fixture.whenStable();
    const confirm = inOverlay('stop-dialog-confirm') as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    typeInto(overlay().querySelector('textarea'), ' A leaked key ');
    await settle();
    submitForm(overlay().querySelector('form'));
    await settle();
    const req = http.expectOne({ method: 'POST', url: '/api/companies/c1/runs-stop' });
    expect(req.request.body).toEqual({ reason: 'A leaked key' });
    req.flush({ runsStop: aRunsStop(), runsCancelled: 2 });
    await settle();
    http.expectOne(SWITCHES).flush(noSwitches({ runsStop: aRunsStop() }));
    await settle();
    await fixture.whenStable();
    expect(notify.success).toHaveBeenCalledWith('Every agent is stopped', '2 runs cancelled.');
    expect(q('runs-stopped')).not.toBeNull();
  });

  it('shows why the stop was refused', async () => {
    await open('ADMIN', noSwitches());
    q('stop-runs')!.click();
    await settle();
    await fixture.whenStable();
    typeInto(overlay().querySelector('textarea'), 'x');
    await settle();
    submitForm(overlay().querySelector('form'));
    await settle();
    http
      .expectOne('/api/companies/c1/runs-stop')
      .flush(problem(403), { status: 403, statusText: 'Forbidden' });
    await settle();
    await fixture.whenStable();
    expect(words(overlay())).toContain('Only owners and admins pull and undo these switches.');
  });

  it('lifts the stop and says what goes on again and what stays on', async () => {
    await open(
      'ADMIN',
      noSwitches({ runsStop: aRunsStop(), counts: [{ kind: 'SYSTEM_PAUSED', count: 1 }] }),
    );
    q('lift-runs')!.click();
    await settle();
    await fixture.whenStable();
    expect(words(inOverlay('lift-dialog'))).toContain('Still on: 1 paused system.');
    inOverlay('confirm-lift')!.click();
    await settle();
    http.expectOne({ method: 'DELETE', url: '/api/companies/c1/runs-stop' }).flush({
      triggersArmed: 3,
      heldRowsReleased: 1,
      stillOn: [{ kind: 'SYSTEM_PAUSED', count: 1 }],
    });
    await settle();
    http.expectOne(SWITCHES).flush(noSwitches({ counts: [{ kind: 'SYSTEM_PAUSED', count: 1 }] }));
    await settle();
    await fixture.whenStable();
    expect(notify.success).toHaveBeenCalledWith(
      'Every agent works again',
      '3 triggers fire again. 1 held result is sent. Still on: 1 paused system.',
    );
    expect(q('runs-going')).not.toBeNull();
  });

  it('pauses a system with a reason, cancelling its running turns when asked', async () => {
    await open('ADMIN', noSwitches());
    q('pause-system')!.click();
    await settle();
    await fixture.whenStable();
    const select = overlay().querySelector<HTMLSelectElement>('#pause-system-id')!;
    expect(Array.from(select.options).map((o) => o.text)).toEqual(['GitHub', 'Jira']);
    (inOverlay('pause-stop-running') as HTMLInputElement).click();
    typeInto(overlay().querySelector('textarea'), 'The app leaked');
    await settle();
    submitForm(overlay().querySelector('form'));
    await settle();
    const req = http.expectOne({
      method: 'POST',
      url: `/api/companies/c1/systems/${IDS.github}/pause`,
    });
    expect(req.request.body).toEqual({ reason: 'The app leaked', stopRunning: true });
    req.flush({
      systemId: IDS.github,
      pausedAt: '2026-10-12T09:00:00Z',
      reason: 'The app leaked',
      runsCancelled: 1,
      triggersPaused: 2,
    });
    await settle();
    http.expectOne(SWITCHES).flush(noSwitches({ switches: [aPausedSystem()] }));
    http.expectOne((r) => r.url === '/api/companies/c1/systems').flush({ items: [] });
    await settle();
    await fixture.whenStable();
    expect(notify.success).toHaveBeenCalledWith(
      'GitHub is paused',
      '1 run cancelled, 2 triggers paused.',
    );
  });

  it.each<[string, boolean, boolean]>([
    ['with its triggers', true, true],
    ['without them', false, false],
  ])('resumes a system %s', async (_, keep, sent) => {
    await open('ADMIN', noSwitches({ switches: [aPausedSystem()] }));
    el.querySelector<HTMLButtonElement>('button[aria-label="Resume GitHub"]')!.click();
    await settle();
    await fixture.whenStable();
    const dialog = inOverlay('resume-dialog');
    expect(words(dialog)).toContain('Resume its trigger too');
    expect(words(dialog)).toContain('Review pull requests, by Alice');
    const box = inOverlay('resume-triggers') as HTMLInputElement;
    expect(box.checked).toBe(true);
    if (!keep) box.click();
    inOverlay('confirm-resume')!.click();
    await settle();
    const req = http.expectOne(`/api/companies/c1/systems/${IDS.github}/resume`);
    expect(req.request.body).toEqual({ resumeTriggers: sent });
    req.flush({
      systemId: IDS.github,
      triggersResumed: sent ? 1 : 0,
      triggersStillPaused: sent ? 0 : 1,
    });
    await settle();
    http.expectOne(SWITCHES).flush(noSwitches());
    http.expectOne((r) => r.url === '/api/companies/c1/systems').flush({ items: [] });
    await settle();
    await fixture.whenStable();
    expect(notify.success).toHaveBeenCalledWith(
      'GitHub is resumed',
      sent ? '1 trigger resumed.' : '1 trigger stays paused.',
    );
  });
});
