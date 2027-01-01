import { HttpTestingController, type TestRequest } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Licence, Member, Role } from '../../../api/generated/models';
import { Session } from '../../../core/session';
import {
  aCommunityLicence,
  aLicence,
  aMember,
  aMemberAccount,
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
import { Members } from './members';

const API = '/api/companies/c1';

const OWNER = aMember({
  userId: 'u-me',
  email: 'me@example.com',
  displayName: 'Me Myself',
  role: 'OWNER',
});
const OLGA = aMember({
  userId: 'u-olga',
  email: 'olga@example.com',
  displayName: 'Olga Owner',
  role: 'OWNER',
});
const OSCAR = aMember({
  userId: 'u-oscar',
  email: 'oscar@example.com',
  displayName: 'Oscar Member',
  role: 'MEMBER',
  addedAt: '2026-09-03T10:00:00Z',
});
const SUE = aMember({
  userId: 'u-sue',
  email: 'sue@example.com',
  displayName: 'Sue Spended',
  suspended: true,
});

const accountsOf = (userId: string) => `GET ${API}/members/${userId}/accounts`;

describe('Members', () => {
  let fixture: ComponentFixture<Members>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let notify: ReturnType<typeof fakeNotify>['notify'];
  let routes: Record<string, Answer>;

  async function open(
    members: Member[],
    {
      role = 'OWNER' as Role,
      licence = aLicence() as Licence,
      extra = {} as Record<string, Answer>,
    } = {},
  ): Promise<TestRequest[]> {
    const notifier = fakeNotify();
    notify = notifier.notify;
    routes = {
      [`GET ${API}/members`]: { items: members },
      [`GET ${API}/groups`]: { items: [] },
      [`GET ${API}/departures`]: { items: [] },
      ...Object.fromEntries([...members, OSCAR].map((m) => [accountsOf(m.userId), { items: [] }])),
      ...extra,
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany(role).provider,
        notifier.provider,
        fakeLicence(licence).provider,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(Session).setUser(currentUser());
    fixture = TestBed.createComponent(Members);
    el = fixture.nativeElement;
    return answer();
  }

  const answer = async (extra: Record<string, Answer> = {}): Promise<TestRequest[]> => {
    const sent = await serve(http, { ...routes, ...extra });
    await fixture.whenStable();
    return sent;
  };
  const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
    document.querySelector<T>(selector)!;
  const by = (testId: string) => $(`[data-testid="${testId}"]`);
  const click = async (selector: string) => {
    $(selector).click();
    await answer();
  };
  const shown = () =>
    Array.from(el.querySelectorAll('li[data-testid^=member-]')).map((li) =>
      li.getAttribute('data-testid')!.replace('member-', ''),
    );
  const wordsOf = (email: string) =>
    words(by(`member-${email}`).querySelector('[data-testid=member-words]'));
  const roles = () =>
    Array.from(
      document.querySelectorAll<HTMLInputElement>('[name=add-member-role]'),
      (r) => r.value,
    );

  afterEach(() => {
    http.verify();
    $('.cdk-overlay-container')?.replaceChildren();
    fixture.destroy();
  });

  it('lists who they are, their role and what of them needs someone', async () => {
    const sent = await open([OWNER, OSCAR, SUE], {
      extra: {
        [accountsOf('u-oscar')]: {
          items: [
            aMemberAccount(),
            aMemberAccount({ systemId: IDS.jira, systemName: 'Jira', status: 'RECONNECT' }),
          ],
        },
      },
    });
    expect(sent[0].request.params.get('limit')).toBe('100');
    expect(wordsOf('me@example.com')).toBe('Owner · No account yet');
    expect(words(by('member-me@example.com'))).toContain('Me Myself (you)');
    expect(wordsOf('oscar@example.com')).toBe('Member · Must sign in to Jira again');
    expect(words(by('member-oscar@example.com'))).toContain('Since 3 Sep 2026');
    expect(wordsOf('sue@example.com')).toBe('Member · Suspended');
    // The whole row leads to the member.
    expect(by('member-oscar@example.com').querySelector('a')!.getAttribute('href')).toBe(
      '/c/c1/members/u-oscar',
    );
  });

  it('filters by role, searches, and shows everyone again', async () => {
    await open([OWNER, OLGA, OSCAR, SUE], { role: 'ADMIN' });
    await click('[data-testid=member-filter]');
    expect(
      Array.from(by('member-filters').querySelectorAll('label')).map((label) => words(label)),
    ).toEqual(['Every role 4', 'Owners 2', 'Admins 0', 'Members 2', 'Viewers 0', 'Suspended 1']);
    await click('[data-testid=filter-OWNER]');
    expect(shown()).toEqual(['me@example.com', 'olga@example.com']);
    expect(words(by('member-filter'))).toBe('Owners');

    await click('[data-testid=member-filter]');
    await click('[data-testid=filter-all]');
    typeInto(by('member-search'), 'OSCAR');
    await answer();
    expect(shown()).toEqual(['oscar@example.com']);

    typeInto(by('member-search'), 'nobody');
    await answer();
    expect(words(by('members-filtered-empty'))).toBe('No member matches Show everyone');
    await click('[data-testid=members-filtered-empty] button');
    expect(shown()).toHaveLength(4);
  });

  it('says on its tabs how many who left still need someone', async () => {
    await open([OWNER], {
      extra: {
        [`GET ${API}/departures`]: {
          items: [{ principalId: 'p-dora', userId: 'u-dora', name: 'Dora', leftAt: OSCAR.addedAt }],
        },
      },
    });
    const left = Array.from(el.querySelectorAll('nav a')).find((a) => words(a)!.includes('Left'))!;
    expect(left.getAttribute('href')).toBe('/c/c1/left');
    expect(words(left)).toMatch(/^Left 1/);
  });

  it('shows an error state with retry when the list fails', async () => {
    await open([OWNER], { extra: { [`GET ${API}/members`]: new Refuse(500, 'INTERNAL') } });
    expect(words(el)).toContain('Couldn’t load the members');
    expect(words(el)).toContain('Something went wrong on the server.');
    await click('app-error-state button');
    expect(words(el)).toContain('Couldn’t load the members');
  });

  describe('adding one', () => {
    it('adds a member by email and role, then reads the list again', async () => {
      await open([OWNER]);
      await click('[data-testid=add-member]');
      expect(roles()).toEqual(['OWNER', 'ADMIN', 'MEMBER', 'VIEWER']);
      typeInto($('#add-member-email'), 'oscar@example.com');
      await click('#add-member-role-ADMIN');
      submitForm($('#add-member-form'));
      const admin = { ...OSCAR, role: 'ADMIN' as Role };
      const sent = await answer({
        [`POST ${API}/members`]: admin,
        [`GET ${API}/members`]: { items: [OWNER, admin] },
      });
      expect(sent[0].request.body).toEqual({ email: 'oscar@example.com', role: 'ADMIN' });
      // Of the accounts only the new member's are read.
      expect(sent.map((r) => r.request.url).filter((url) => url.endsWith('/accounts'))).toEqual([
        `${API}/members/u-oscar/accounts`,
      ]);
      expect(notify.success).toHaveBeenCalledWith('Oscar Member added as Admin');
      expect(shown()).toHaveLength(2);
    });

    it('lets an admin add members and admins, never owners', async () => {
      await open([OWNER], { role: 'ADMIN' });
      await click('[data-testid=add-member]');
      expect(roles()).toEqual(['ADMIN', 'MEMBER', 'VIEWER']);
      expect(words(by('add-member-panel'))).toContain('Only an owner adds an owner.');
    });

    it('says at the email that no user has it', async () => {
      await open([OWNER]);
      await click('[data-testid=add-member]');
      typeInto($('#add-member-email'), 'ghost@example.com');
      submitForm($('#add-member-form'));
      await answer({ [`POST ${API}/members`]: new Refuse(404, 'USER_NOT_FOUND') });
      expect(words(by('add-member-panel'))).toContain('No user has this email.');
    });
  });

  // --- Seats (ADR-0077) ---------------------------------------------------------------------------

  it.each<[string, Licence, string, string]>([
    [
      'a licence',
      aLicence(),
      '2 people · 12 of 20 seats used',
      'Owners, Admins and Members of every company here hold a seat each. Viewers hold none.',
    ],
    ['Community, which counts nothing', aCommunityLicence(), '2 people · 12 seats used', ''],
    [
      'every seat taken',
      aLicence({ seats: { licensed: 20, used: 20 } }),
      '2 people · 20 of 20 seats used',
      'Every seat of this instance is taken. New people join as Viewers, who hold none, until one is free.',
    ],
  ])('counts the instance’s seats: %s', async (_, licence, count, note) => {
    await open([OWNER, OSCAR], { licence });
    expect(words(by('seat-count'))).toBe(count);
    expect(words(by('seats-note')) ?? '').toBe(note);
  });

  it('with every seat taken, picks a Viewer first and words SEATS_EXHAUSTED', async () => {
    await open([OWNER], { licence: aLicence({ seats: { licensed: 20, used: 20 } }) });
    await click('[data-testid=add-member]');
    expect($<HTMLInputElement>('#add-member-role-VIEWER').checked).toBe(true);
    expect(by('add-no-seat')).not.toBeNull();
    typeInto($('#add-member-email'), 'oscar@example.com');
    await click('#add-member-role-MEMBER');
    submitForm($('#add-member-form'));
    await answer({
      [`POST ${API}/members`]: new Refuse(409, 'SEATS_EXHAUSTED', {
        details: { licensed: 20, used: 20 },
      }),
    });
    expect(words(by('add-member-panel'))).toContain(
      'All 20 seats of the licence are taken. Owners, Admins and Members each hold a seat; a Viewer holds none.',
    );
  });
});
