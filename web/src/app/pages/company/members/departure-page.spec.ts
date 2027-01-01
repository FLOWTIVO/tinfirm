import { HttpTestingController, type TestRequest } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { Departure } from '../../../api/generated/models';
import { aDeparture, anAgent, aMember, IDS } from '../../../testing/fixtures';
import { type Answer, Refuse, serve } from '../../../testing/serve';
import { fakeCurrentCompany, fakeNotify, provideTestHttp } from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { DeparturePage } from './departure-page';
import { MembersData } from './members-data';

const API = '/api/companies/c1';
const DEPARTURE = `${API}/principals/${IDS.dave}/departure`;
const DONE: Partial<Departure> = { open: false, triggers: [], connectedCredentials: [] };

describe('DeparturePage', () => {
  let fixture: ComponentFixture<DeparturePage>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let notify: ReturnType<typeof fakeNotify>['notify'];
  let navigate: ReturnType<typeof vi.spyOn>;
  let routes: Record<string, Answer>;

  async function open(departure: Answer = aDeparture()) {
    const notifier = fakeNotify();
    notify = notifier.notify;
    routes = {
      [`GET ${DEPARTURE}`]: departure,
      [`GET ${API}/departures`]: { items: [] },
      [`GET ${API}/groups`]: { items: [] },
      [`GET ${API}/members`]: {
        items: [
          aMember({ userId: IDS.bobUser, principalId: IDS.bob, displayName: 'Bob Marek' }),
          aMember({
            userId: IDS.carolUser,
            principalId: IDS.carol,
            displayName: 'Carol',
            suspended: true,
          }),
          aMember({ userId: 'u-vic', principalId: 'p-vic', displayName: 'Vic', role: 'VIEWER' }),
        ],
      },
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany('ADMIN').provider,
        notifier.provider,
        MembersData,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    fixture = TestBed.createComponent(DeparturePage);
    fixture.componentRef.setInput('principalId', IDS.dave);
    el = fixture.nativeElement;
    await answer();
  }

  const answer = async (extra: Record<string, Answer> = {}): Promise<TestRequest[]> => {
    const sent = await serve(http, { ...routes, ...extra });
    await fixture.whenStable();
    return sent;
  };
  const by = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!;
  const click = async (testId: string, extra: Record<string, Answer> = {}) => {
    by(testId).click();
    return answer(extra);
  };
  const heads = () =>
    Object.fromEntries(
      ['triggers', 'accounts', 'groups', 'agents', 'changes'].map((part) => [
        part,
        words(by(`departure-${part}`).querySelector('summary')),
      ]),
    );

  afterEach(() => {
    http.verify();
    document.querySelector('.cdk-overlay-container')?.replaceChildren();
    fixture.destroy();
  });

  it('says of each part what needs someone, and unfolds the first that does', async () => {
    await open();
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('Dave left');
    expect(words(by('departure-state'))).toMatch(/ · 2 things need someone$/);
    expect(heads()).toEqual({
      triggers: 'Triggers 1 paused, take over or delete',
      accounts: 'System credentials 1 may be theirs, give it a new one',
      groups: 'Groups None left empty',
      agents: 'Agents 1 is with the admins, give it an owner',
      changes: 'Change requests 1 open under their name',
    });
    const unfolded = Array.from(el.querySelectorAll('details[open] summary'), (s) => words(s));
    expect(unfolded).toEqual([expect.stringContaining('Triggers')]);
    expect(words(by('departure-triggers'))).toContain(
      'Triage new issues Paused · 2 conversations wait',
    );
    // A credential they connected is stored again, or signed in again, on its system's page
    // (ADR-0072): its kind says which.
    expect(words(by('departure-credential'))).toBe('Jira, svc-reader Store a new token');
    expect(by('departure-credential').querySelector('a')!.getAttribute('href')).toBe(
      `/c/c1/systems/${IDS.jira}#credential-acc-svc-reader-jira`,
    );
    expect(words(by('departure-changes'))).toContain('acme/shop/pull/7 Open');
    expect(words(by('departure-conversations'))).toContain('4 ended, retention removes them');
  });

  it('says a sign-in they connected is signed in again', async () => {
    await open(
      aDeparture({
        connectedCredentials: [
          {
            credentialId: IDS.readerGithubAccount,
            systemId: IDS.github,
            systemName: 'GitHub',
            credentialName: 'Release bot',
            kind: 'OAUTH',
          },
        ],
      }),
    );
    expect(words(by('departure-credential'))).toBe('GitHub, Release bot Sign it in again');
  });

  it('says when no member who left has this list', async () => {
    await open(new Refuse(404, 'NOT_FOUND'));
    expect(words(el)).toContain('No member who left has this list.');
    expect(by('close-departure')).toBeNull();
  });

  it('gives an agent a new owner, one who may work', async () => {
    await open();
    el.querySelector<HTMLElement>('[data-agent=Triager] button')!.click();
    await answer();
    // Who is suspended or a Viewer owns nothing new.
    const people = Array.from(by('people').querySelectorAll('label'), (label) => words(label));
    expect(people).toEqual(['BM Bob Marek Member']);
    by('people').querySelector('input')!.click();
    await answer();
    expect(words(by('confirm-give'))).toBe('Give to Bob');
    const sent = await click('confirm-give', {
      [`PUT ${API}/agents/a-triager/owner`]: anAgent({ id: 'a-triager', name: 'Triager' }),
      [`GET ${DEPARTURE}`]: aDeparture({ agents: [] }),
    });
    expect(sent[0].request.body).toEqual({ principalId: IDS.bob });
    expect(notify.success).toHaveBeenCalledWith('Bob Marek owns Triager now');
    expect(heads()['agents']).toBe('Agents None without an owner');
  });

  it('closes the list once nothing needs anyone', async () => {
    await open(aDeparture(DONE));
    expect(words(by('departure-state'))).toContain('Nothing needs anyone');
    const sent = await click('close-departure', { [`POST ${DEPARTURE}/close`]: aDeparture(DONE) });
    expect(sent[0].request.body).toEqual({ force: false });
    expect(notify.success).toHaveBeenCalledWith('The list is closed');
    expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'left']);
  });

  it('asks before it closes a list with things open', async () => {
    await open();
    expect(await click('close-departure')).toEqual([]);
    expect(words(by('force-panel'))).toContain('Close it with 2 things open?');
    const sent = await click('confirm-force', { [`POST ${DEPARTURE}/close`]: aDeparture(DONE) });
    expect(sent[0].request.body).toEqual({ force: true });
  });

  it('asks when something came up since it was read (DEPARTURE_OPEN)', async () => {
    await open(aDeparture(DONE));
    await click('close-departure', {
      [`POST ${DEPARTURE}/close`]: new Refuse(409, 'DEPARTURE_OPEN'),
      [`GET ${DEPARTURE}`]: aDeparture(),
    });
    expect(words(by('force-panel'))).toContain('Close it with 2 things open?');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('says when it was closed, with nothing left to press', async () => {
    await open(aDeparture({ ...DONE, closedAt: '2026-10-12T10:00:00Z' }));
    expect(words(by('departure-closed'))).toContain('The list is closed');
    expect(by('close-departure')).toBeNull();
  });
});
