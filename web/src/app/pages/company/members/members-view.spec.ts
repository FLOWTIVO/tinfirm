import type { Member, MemberAccount, Role } from '../../../api/generated/models';
import { aMember, aMemberAccount, aModelAccess, IDS } from '../../../testing/fixtures';
import {
  accountStatus,
  accountsWords,
  addedOn,
  budgetWords,
  emptyTitle,
  filterCounts,
  firstName,
  lowersRole,
  matchesMember,
  memberWords,
  onlyOwnerId,
  pickNote,
  roleChangeLabel,
  roleChangePoints,
} from './members-view';

const owner = (userId: string): Member => aMember({ userId, role: 'OWNER' });

describe('the only owner', () => {
  it.each<[string, Member[], boolean, string | null]>([
    ['one owner, all loaded', [owner('u-1'), aMember()], true, 'u-1'],
    ['one owner, more to load', [owner('u-1'), aMember()], false, null],
    ['two owners', [owner('u-1'), owner('u-2')], true, null],
    ['no owner loaded', [aMember()], true, null],
  ])('%s', (_, members, complete, id) => {
    expect(onlyOwnerId(members, complete)).toBe(id);
  });
});

describe('the list’s search and filters', () => {
  const ALICE = aMember();
  const OLGA = aMember({
    userId: 'u-olga',
    displayName: 'Olga Owner',
    email: 'olga@acme.test',
    role: 'OWNER',
  });
  const DAVE = aMember({
    userId: 'u-dave',
    displayName: 'Dave',
    email: 'dave@acme.test',
    suspended: true,
  });

  it('counts each filter', () => {
    expect(filterCounts([ALICE, OLGA, DAVE])).toEqual({
      all: 3,
      OWNER: 1,
      ADMIN: 0,
      MEMBER: 2,
      VIEWER: 0,
      suspended: 1,
    });
  });

  it.each<[string, Member, Parameters<typeof matchesMember>[1], string, boolean]>([
    ['everyone', ALICE, 'all', '', true],
    ['by role', OLGA, 'MEMBER', '', false],
    ['the suspended', DAVE, 'suspended', '', true],
    ['by name, ignoring case', ALICE, 'all', 'NOVAK', true],
    ['by email', OLGA, 'all', 'olga@', true],
    ['neither', ALICE, 'all', 'bob', false],
  ])('matches %s', (_, member, filter, query, shown) => {
    expect(matchesMember(member, filter, query)).toBe(shown);
  });

  it('says who is missing', () => {
    expect(emptyTitle('suspended', '')).toBe('Nobody is suspended');
    expect(emptyTitle('suspended', 'x')).toBe('No member matches');
    expect(emptyTitle('ADMIN', '')).toBe('No member matches');
  });
});

describe('a member’s accounts', () => {
  const slack = aMemberAccount({ systemId: IDS.slack, systemName: 'Slack', systemKind: 'SLACK' });

  it.each<[string, MemberAccount, string, string]>([
    ['an account', aMemberAccount(), 'Connected', 'muted'],
    ['a chat account', slack, 'Linked', 'muted'],
    ['one to sign in again', { ...slack, status: 'RECONNECT' }, 'Must sign in again', 'warn'],
    ['one that fails', aMemberAccount({ status: 'ERROR' }), 'Not working', 'fail'],
  ])('says the state of %s', (_, account, text, tone) => {
    expect(accountStatus(account)).toEqual({ text, tone });
  });

  it.each<[string, MemberAccount[], string, string]>([
    ['none', [], 'No account yet', 'muted'],
    ['those in order', [aMemberAccount(), slack], '2 accounts', 'muted'],
    [
      'one to sign in again, first',
      [aMemberAccount(), aMemberAccount({ systemName: 'Jira', status: 'RECONNECT' })],
      'Must sign in to Jira again',
      'warn',
    ],
    [
      'two to sign in again',
      [aMemberAccount({ status: 'RECONNECT' }), { ...slack, status: 'RECONNECT' }],
      'Must sign in to 2 systems again',
      'warn',
    ],
    [
      'one failing before them',
      [
        aMemberAccount({ status: 'RECONNECT' }),
        aMemberAccount({ systemName: 'CRM', status: 'ERROR' }),
      ],
      'CRM isn’t working',
      'fail',
    ],
  ])('sums up %s in a few words', (_, accounts, text, tone) => {
    expect(accountsWords(accounts)).toEqual({ text, tone });
  });

  const MANAGED = aMember({ roleManagedBy: { source: 'IDP', provider: 'okta', name: 'Okta' } });

  it.each<[string, Member, MemberAccount[] | null, boolean, string]>([
    ['a suspension first', aMember({ suspended: true }), [aMemberAccount()], false, 'Suspended'],
    [
      'an account that needs them before who manages them',
      MANAGED,
      [aMemberAccount({ systemName: 'Jira', status: 'RECONNECT' })],
      false,
      'Must sign in to Jira again',
    ],
    ['who manages them', MANAGED, [aMemberAccount()], false, 'Managed by Okta'],
    ['how many accounts', aMember(), [aMemberAccount()], false, '1 account'],
    ['nothing while they are read', aMember(), null, false, ''],
    ['that they could not be read', aMember(), null, true, 'Couldn’t read the accounts'],
  ])('says beside a role %s', (_, member, accounts, failed, text) => {
    expect(memberWords(member, accounts, failed).text).toBe(text);
  });
});

describe('a change of role', () => {
  const said = (from: Role, to: Role, self = false) =>
    roleChangePoints(from, to, self).map((point) => [point.icon, point.text]);

  it('says what making a member an admin gives', () => {
    expect(said('MEMBER', 'ADMIN')).toEqual([
      [
        'lucidePlus',
        'Gets to systems and their credentials, groups, everyone’s budget and the models',
      ],
      ['lucidePlus', 'Adds, suspends and removes members, except owners'],
      ['lucidePlus', 'Sees every agent and reads the audit log'],
      ['lucideMinus', 'Loses nothing'],
    ]);
  });

  it('says what a viewer keeps and loses, and that the seat is freed (ADR-0077)', () => {
    expect(said('MEMBER', 'VIEWER')).toEqual([
      ['lucideCheck', 'Keeps reading what is shared with their groups'],
      [
        'lucideMinus',
        'Loses: starting and answering conversations, their agents and their triggers, and the seat',
      ],
    ]);
    // An admin made a viewer also stops setting the company up.
    expect(said('ADMIN', 'VIEWER').filter(([icon]) => icon === 'lucideMinus')).toHaveLength(2);
  });

  it('says that a viewer made a member takes a seat', () => {
    expect(said('VIEWER', 'MEMBER')).toContainEqual([
      'lucidePlus',
      'Takes one of the licence’s seats',
    ]);
  });

  it('tells you that lowering yourself closes these pages', () => {
    const closes = ['lucideMinus', 'These pages close for you at once'];
    expect(said('ADMIN', 'MEMBER', true)).toContainEqual(closes);
    expect(said('OWNER', 'ADMIN', true)).not.toContainEqual(closes);
  });

  it.each<[Role, Role, boolean, string, boolean]>([
    ['MEMBER', 'ADMIN', false, 'Make Bob an admin', false],
    ['ADMIN', 'MEMBER', false, 'Make Bob a member', true],
    ['MEMBER', 'VIEWER', false, 'Make Bob a viewer', true],
    ['OWNER', 'ADMIN', true, 'Make me an admin', true],
    ['VIEWER', 'OWNER', false, 'Make Bob an owner', false],
  ])('%s to %s (yourself: %s) reads “%s”', (from, to, self, label, lowers) => {
    expect(roleChangeLabel(to, 'Bob Marek', self)).toBe(label);
    expect(lowersRole(from, to)).toBe(lowers);
  });
});

describe('a member’s budget, name and day', () => {
  it('reads what is spent, and when it starts afresh', () => {
    expect(
      budgetWords(aModelAccess({ spentUsd: 44.1, budgetResetsAt: '2026-11-12T00:00:00Z' })),
    ).toEqual({ tone: 'warn', text: '$44.10 of $50 spent, resets 12 Nov' });
    expect(budgetWords(aModelAccess({ spentUsd: 0, budgetResetsAt: null })).text).toBe(
      '$0.00 of $50 spent',
    );
  });

  it('writes the day with its year, and the first name on a button', () => {
    expect(addedOn('2026-09-21T10:00:00Z')).toBe('21 Sep 2026');
    expect(addedOn('no day')).toBe('no day');
    expect(firstName('Dan Novak')).toBe('Dan');
  });

  it('says who is suspended where people are picked', () => {
    expect(pickNote(aMember())).toBe('Member');
    expect(pickNote(aMember({ role: 'ADMIN', suspended: true }))).toBe('Admin, suspended');
  });
});
