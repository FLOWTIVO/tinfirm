import { HttpTestingController, type TestRequest } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { DeparturePreview, Licence, Member, Role } from '../../../api/generated/models';
import { Session } from '../../../core/session';
import {
  aGroup,
  aGroupSummary,
  aLicence,
  aMember,
  aMemberAccount,
  aModelAccess,
  IDS,
} from '../../../testing/fixtures';
import { type Answer, Refuse, serve } from '../../../testing/serve';
import {
  currentUser,
  fakeCurrentCompany,
  fakeLicence,
  fakeNotify,
  provideTestHttp,
  submitForm,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { MemberPage } from './member-page';
import { MembersData } from './members-data';

const API = '/api/companies/c1';

const ME = aMember({ userId: 'u-me', displayName: 'Me Myself', role: 'OWNER' });
const OLGA = aMember({ userId: 'u-olga', displayName: 'Olga Owner', role: 'OWNER' });
const OSCAR = aMember({
  userId: 'u-oscar',
  email: 'oscar@example.com',
  displayName: 'Oscar Member',
  principalId: 'p-oscar',
  addedAt: '2026-09-03T10:00:00Z',
});
const MANAGED: Member = {
  ...OSCAR,
  roleManagedBy: { source: 'IDP', provider: 'entra', name: 'Entra ID' },
};
const NO_SEAT = aLicence({ seats: { licensed: 20, used: 20 } });

const inGroup = (...userIds: string[]) =>
  userIds.map((userId) => ({ userId, displayName: userId, email: `${userId}@example.com` }));
const ANALYSTS = aGroup({ id: 'g1', name: 'Analysts', members: inGroup('u-oscar') });
const QA = aGroup({ id: 'g2', name: 'QA', members: [] });

const ACCOUNTS = `${API}/members/u-oscar/accounts`;
const PREVIEW: DeparturePreview = {
  userId: 'u-oscar',
  principalId: 'p-oscar',
  triggersPausing: 0,
  conversationsEnding: 0,
  agentsPassing: 0,
  runnerHostsRemoved: 0,
  accountsRemoved: 0,
  groupsLeft: 0,
};

describe('MemberPage', () => {
  let fixture: ComponentFixture<MemberPage>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let notify: ReturnType<typeof fakeNotify>['notify'];
  let data: MembersData;
  let routes: Record<string, Answer>;
  let navigate: ReturnType<typeof vi.spyOn>;

  /** Opens the last of the members, as someone of this role reads them. */
  async function open(
    members: Member[] = [ME, OSCAR],
    {
      role = 'OWNER' as Role | null,
      instanceAdmin = false,
      licence = aLicence() as Licence,
      extra = {} as Record<string, Answer>,
    } = {},
  ) {
    const notifier = fakeNotify();
    notify = notifier.notify;
    const userId = members.at(-1)!.userId;
    routes = {
      [`GET ${API}/members`]: { items: members },
      [`GET ${API}/departures`]: { items: [] },
      [`GET ${API}/groups`]: {
        items: [
          aGroupSummary({ id: 'g1', name: 'Analysts', memberCount: 1 }),
          aGroupSummary({ id: 'g2', name: 'QA', memberCount: 0 }),
        ],
      },
      [`GET ${API}/groups/g1`]: ANALYSTS,
      [`GET ${API}/groups/g2`]: QA,
      [`GET ${API}/members/${userId}/accounts`]: { items: [aMemberAccount()] },
      [`GET ${API}/principals/p-oscar/model-access`]: aModelAccess({ principalId: 'p-oscar' }),
      ...extra,
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany(role, instanceAdmin).provider,
        notifier.provider,
        fakeLicence(licence).provider,
        MembersData,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    data = TestBed.inject(MembersData);
    TestBed.inject(Session).setUser(currentUser());
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    fixture = TestBed.createComponent(MemberPage);
    fixture.componentRef.setInput('userId', userId);
    el = fixture.nativeElement;
    await answer();
  }

  const answer = async (extra: Record<string, Answer> = {}): Promise<TestRequest[]> => {
    const sent = await serve(http, { ...routes, ...extra });
    await fixture.whenStable();
    return sent;
  };
  const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
    document.querySelector<T>(selector)!;
  const by = <T extends HTMLElement = HTMLElement>(testId: string) =>
    $<T>(`[data-testid="${testId}"]`);
  const click = async (testId: string, extra: Record<string, Answer> = {}) => {
    by(testId).click();
    return answer(extra);
  };
  /** Opens the menu of the member, and says what it offers. */
  const menu = async () => {
    await click('member-actions');
    return Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]')).map((item) => ({
      text: words(item),
      disabled: item.getAttribute('aria-disabled') === 'true' || item.hasAttribute('disabled'),
    }));
  };
  const act = async (id: string, extra: Record<string, Answer> = {}) => {
    await click('member-actions');
    await click(id, extra);
  };
  const radio = (role: Role) => $<HTMLInputElement>(`[data-testid=role-card-${role}] input`);
  const pickable = () =>
    (['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'] as Role[]).filter((r) => !radio(r).disabled);

  afterEach(() => {
    http.verify();
    $('.cdk-overlay-container')?.replaceChildren();
    fixture.destroy();
  });

  it('says who they are, and what they have: role, budget, groups and accounts', async () => {
    await open([ME, OSCAR], {
      extra: {
        [`GET ${ACCOUNTS}`]: {
          items: [
            aMemberAccount(),
            aMemberAccount({ systemId: IDS.jira, systemName: 'Jira', status: 'RECONNECT' }),
            aMemberAccount({ systemId: IDS.crm, systemName: 'CRM', status: 'ERROR' }),
          ],
        },
      },
    });
    expect(words($('h1'))).toBe('Oscar Member');
    expect(words(el)).toContain('oscar@example.com · since 3 Sep 2026');
    expect(words(by('member-role'))).toBe('Role Member');
    expect(words(by('member-budget'))).toBe('Budget $11.80 of $50 spent, resets 1 Nov');
    expect(by('member-budget').getAttribute('href')).toBe('/c/c1/budgets?open=p-oscar');
    expect(words(by('member-groups'))).toBe('Groups Analysts');
    // Which system and its status, never more (I4).
    expect(words(by('member-account-GitHub'))).toBe('GitHub Connected');
    expect(words(by('member-account-Jira'))).toBe('Jira Must sign in again');
    expect(words(by('member-account-CRM'))).toBe('CRM Not working');
    expect(words(el)).toContain('Only Oscar Member connects and disconnects these.');
  });

  it('leads to their own accounts, and says when there are none', async () => {
    await open([OSCAR, ME], { extra: { [`GET ${API}/members/u-me/accounts`]: { items: [] } } });
    expect(words(by('no-member-accounts'))).toBe('No account on a company system yet');
    const link = Array.from(el.querySelectorAll('a')).find((a) => words(a) === 'your accounts');
    expect(link!.getAttribute('href')).toBe('/c/c1/accounts');
  });

  it('says when nobody here has the address, and where to look', async () => {
    await open();
    fixture.componentRef.setInput('userId', 'u-gone');
    await answer({ [`GET ${API}/members/u-gone/accounts`]: new Refuse(404, 'NOT_FOUND') });
    expect(by('member-missing').querySelector('a')!.getAttribute('href')).toBe('/c/c1/left');
  });

  it('reads on until the list holds the member its address names', async () => {
    await open([ME, OSCAR], {
      extra: {
        [`GET ${API}/members`]: (r: TestRequest) =>
          r.request.params.has('cursor') ? { items: [OSCAR] } : { items: [ME], nextCursor: 'next' },
      },
    });
    expect(words($('h1'))).toBe('Oscar Member');
  });

  // --- Role ---------------------------------------------------------------------------------------

  it('changes a role: picking one says what it gives, the button makes it so', async () => {
    await open();
    await click('member-role');
    expect(radio('MEMBER').checked).toBe(true);
    expect(by<HTMLButtonElement>('save-role').disabled).toBe(true);
    radio('ADMIN').click();
    expect(await answer()).toEqual([]);
    expect(words(by('role-lines'))).toContain('Adds, suspends and removes members, except owners');
    expect(words(by('save-role'))).toBe('Make Oscar an admin');
    expect(by('save-role').className).not.toContain('text-destructive');
    const sent = await click('save-role', {
      [`PATCH ${API}/members/u-oscar`]: { ...OSCAR, role: 'ADMIN' },
    });
    expect(sent[0].request.body).toEqual({ role: 'ADMIN' });
    expect(notify.success).toHaveBeenCalledWith('Oscar Member is now Admin');
    expect(words(by('member-role'))).toBe('Role Admin');
  });

  it('marks the button that lowers you, and says what closes', async () => {
    await open([OLGA, ME]);
    await click('member-role');
    radio('MEMBER').click();
    await answer();
    expect(words(by('role-lines'))).toContain('These pages close for you at once');
    expect(words(by('save-role'))).toBe('Make me a member');
    expect(by('save-role').className).toContain('destructive');
  });

  it('keeps the panel open with why a change was refused', async () => {
    // Not every member is loaded, so the page cannot tell the last owner; the server can.
    await open([OSCAR, ME], {
      extra: {
        [`GET ${API}/members`]: { items: [OSCAR, ME], nextCursor: 'next' },
        [`GET ${API}/members/u-me/accounts`]: { items: [] },
      },
    });
    await click('member-role');
    radio('ADMIN').click();
    await answer();
    await click('save-role', { [`PATCH ${API}/members/u-me`]: new Refuse(409, 'LAST_OWNER') });
    expect(words(by('role-error'))).toBe(
      'Me Myself is the last owner. Make someone else an owner first.',
    );
    expect(words(by('member-role'))).toBe('Role Owner');
  });

  it.each<[string, Member[], Role | null, boolean, string]>([
    [
      'the only owner, to an owner',
      [OSCAR, ME],
      'OWNER',
      false,
      'The only owner: make someone else one first',
    ],
    [
      'the only owner, to an instance admin',
      [OSCAR, ME],
      null,
      true,
      'The only owner: make someone else one first',
    ],
    ['an owner, to an admin', [ME, OLGA], 'ADMIN', false, 'Only an owner changes an owner'],
    [
      'an owner, to an instance admin who is no member',
      [ME, OLGA],
      null,
      true,
      'As an instance admin you appoint owners, and never change one',
    ],
  ])('locks the role, and the menu, of %s', async (_, members, role, instanceAdmin, why) => {
    const userId = members.at(-1)!.userId;
    await open(members, {
      role,
      instanceAdmin,
      extra: { [`GET ${API}/members/${userId}/accounts`]: { items: [] } },
    });
    expect(words(by('member-role'))).toBe(`Role Owner. ${why}`);
    expect(by('member-role').tagName).toBe('DIV');
    for (const item of await menu()) {
      expect(item.disabled).toBe(true);
      expect(item.text).toContain(why);
    }
  });

  it('offers only the roles the reader may give', async () => {
    await open([ME, OLGA, OSCAR], { role: 'ADMIN' });
    await click('member-role');
    expect(pickable()).toEqual(['ADMIN', 'MEMBER', 'VIEWER']);
    expect(words(by('role-card-OWNER'))).toContain('Only an owner makes someone an owner.');
  });

  it('lets an owner only make an owner of whom an identity provider manages', async () => {
    await open([ME, MANAGED]);
    expect(words(by('member-role'))).toBe('Role Member · Managed by Entra ID');
    await click('member-role');
    expect(pickable()).toEqual(['OWNER', 'MEMBER']);
    expect(words(by('role-managed'))).toBe(
      'Entra ID decides this role at their next sign-in. Made an owner here, they stay one.',
    );
  });

  it('locks a managed role for an admin', async () => {
    await open([ME, MANAGED], { role: 'ADMIN' });
    expect(words(by('member-role'))).toBe(
      'Role Member. Managed by Entra ID, and changes at their next sign-in',
    );
  });

  it('says why a viewer cannot be given a seat while every seat is taken', async () => {
    await open([ME, { ...OSCAR, role: 'VIEWER' }], { licence: NO_SEAT });
    await click('member-role');
    expect(pickable()).toEqual(['VIEWER']);
    expect(words(by('role-card-MEMBER'))).toContain('Every seat is taken.');
  });

  // --- Groups -------------------------------------------------------------------------------------

  it('puts a member in a group and takes them out of another, each on its own', async () => {
    await open();
    await click('member-groups');
    const box = (group: string) =>
      $<HTMLInputElement>(`[data-testid=member-groups-panel] [data-group="${group}"] input`);
    expect([box('Analysts').checked, box('QA').checked]).toEqual([true, false]);
    expect(by<HTMLButtonElement>('save-member-groups').disabled).toBe(true);
    box('Analysts').click();
    box('QA').click();
    await answer();
    const sent = await click('save-member-groups', {
      [`DELETE ${API}/groups/g1/members/u-oscar`]: { ...ANALYSTS, members: [] },
      // Someone added Me Myself to QA meanwhile: the answer has them too.
      [`PUT ${API}/groups/g2/members/u-oscar`]: { ...QA, members: inGroup('u-me', 'u-oscar') },
    });
    expect(sent.map((r) => r.request.method)).toEqual(['DELETE', 'PUT']);
    expect(notify.success).toHaveBeenCalledWith('The groups of Oscar Member are saved');
    expect(words(by('member-groups'))).toBe('Groups QA');
    expect(data.groups.items().map((g) => [g.name, g.memberCount])).toEqual([
      ['Analysts', 0],
      ['QA', 2],
    ]);
  });

  it('explains a refused group change, and keeps what was saved before it', async () => {
    await open();
    await click('member-groups');
    $(`[data-testid=member-groups-panel] [data-group=QA] input`).click();
    await answer();
    await click('save-member-groups', {
      [`PUT ${API}/groups/g2/members/u-oscar`]: new Refuse(403, 'FORBIDDEN'),
    });
    expect(words(by('member-groups-panel'))).toContain('Only owners and admins can change groups.');
    expect(words(by('member-groups'))).toBe('Groups Analysts');
  });

  // --- Suspend and resume -------------------------------------------------------------------------

  it('suspends a member with a reason, and resumes them', async () => {
    await open([ME, OSCAR], { role: 'ADMIN' });
    await act('suspend');
    expect(words($('[data-testid=suspend-member-panel] h2'))).toBe('Suspend Oscar Member?');
    expect(by<HTMLButtonElement>('confirm-suspend').disabled).toBe(true);
    typeInto($('#suspend-reason'), 'A laptop was stolen');
    await answer();
    submitForm($('#suspend-member-form'));
    const sent = await answer({
      [`POST ${API}/members/u-oscar/suspend`]: { userId: 'u-oscar', status: 'SUSPENDED' },
    });
    expect(sent[0].request.body).toEqual({ reason: 'A laptop was stolen' });
    expect(notify.success).toHaveBeenCalledWith(
      'Oscar Member is suspended',
      'Their running turns are cancelled.',
    );
    expect(words(by('member-suspended'))).toContain('Nothing acts or pays as Oscar Member');

    await click('resume-member', {
      [`POST ${API}/members/u-oscar/resume`]: { userId: 'u-oscar', status: 'ACTIVE' },
    });
    expect(by('member-suspended')).toBeNull();
  });

  it.each([
    ['LAST_OWNER', 'Olga Owner is the last active owner. Make someone else an owner first.'],
    ['PRINCIPAL_SUSPENDED', 'Olga Owner’s suspension is not an admin’s'],
  ])('explains a refused suspension: %s', async (code, message) => {
    await open([ME, OLGA], { extra: { [`GET ${API}/members/u-olga/accounts`]: { items: [] } } });
    await act('suspend');
    typeInto($('#suspend-reason'), 'Why');
    await answer();
    submitForm($('#suspend-member-form'));
    await answer({ [`POST ${API}/members/u-olga/suspend`]: new Refuse(409, code) });
    expect(words(by('suspend-member-panel'))).toContain(message);
  });

  it('never offers you to suspend yourself', async () => {
    await open([OLGA, ME], { extra: { [`GET ${API}/members/u-me/accounts`]: { items: [] } } });
    const [suspend, leave] = await menu();
    expect(suspend).toEqual({ text: expect.stringContaining('Another admin can'), disabled: true });
    expect(leave).toEqual({ text: expect.stringContaining('Leave Acme'), disabled: false });
  });

  // --- Remove -------------------------------------------------------------------------------------

  it('says what removing a member does, removes them, and opens what they left', async () => {
    await open();
    await act('remove', {
      [`GET ${API}/members/u-oscar/departure`]: { ...PREVIEW, triggersPausing: 2 },
    });
    expect(words($('[data-testid=remove-member-panel] h2'))).toBe('Remove Oscar Member?');
    expect(words(by('departure-preview'))).toBe(
      '2 triggers pause until someone takes them over A list of what needs someone opens next',
    );
    await click('confirm-remove', { [`DELETE ${API}/members/u-oscar`]: null });
    expect(notify.success).toHaveBeenCalledWith('Oscar Member removed');
    expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'left', 'p-oscar']);
    expect(data.members.items().map((m) => m.userId)).toEqual(['u-me']);
  });

  it.each<[string, Answer, string]>([
    ['nothing of theirs', PREVIEW, 'Nothing of theirs needs someone else'],
    [
      'a preview that fails',
      new Refuse(500, 'INTERNAL'),
      'Couldn’t tell what else this changes: Something went wrong on the server',
    ],
  ])('asks all the same with %s', async (_, preview, text) => {
    await open();
    await act('remove', { [`GET ${API}/members/u-oscar/departure`]: preview });
    expect(words(by('departure-preview'))!.replace("Couldn't", 'Couldn’t')).toContain(text);
    expect(by<HTMLButtonElement>('confirm-remove').disabled).toBe(false);
  });

  it.each([
    [
      409,
      'LAST_OWNER',
      'Oscar Member is the last owner. Make someone else an owner before removing them.',
    ],
    [403, 'FORBIDDEN', 'Your role cannot remove this member.'],
  ])('keeps asking with why a removal was refused: %s %s', async (status, code, message) => {
    await open();
    await act('remove', { [`GET ${API}/members/u-oscar/departure`]: PREVIEW });
    await click('confirm-remove', { [`DELETE ${API}/members/u-oscar`]: new Refuse(status, code) });
    expect(words(by('remove-member-panel'))).toContain(message);
    expect(navigate).not.toHaveBeenCalled();
  });

  // --- A chat link ----------------------------------------------------------------------------------

  it('lets an admin remove a member’s chat link, and only that', async () => {
    const slack = aMemberAccount({
      systemId: IDS.slack,
      systemName: 'Acme Slack',
      systemKind: 'SLACK',
    });
    await open([ME, OSCAR], {
      role: 'ADMIN',
      extra: { [`GET ${ACCOUNTS}`]: { items: [aMemberAccount(), slack] } },
    });
    expect(words(by('member-account-Acme Slack'))).toContain('Linked');
    expect(el.querySelectorAll('[data-testid=remove-member-chat-account]')).toHaveLength(1);
    await click('remove-member-chat-account');
    await click('confirm-remove-member-chat-account', {
      [`DELETE ${API}/members/u-oscar/accounts/${IDS.slack}`]: null,
      [`GET ${ACCOUNTS}`]: { items: [aMemberAccount()] },
    });
    expect(by('member-account-Acme Slack')).toBeNull();
  });
});
