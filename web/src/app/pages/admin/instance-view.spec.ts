import { aLicence, anErrorReport, anInstanceEvent, aUser } from '../../testing/fixtures';
import {
  companiesCount,
  companiesLine,
  ended,
  lastSignIn,
  licenceLine,
  matchesUser,
  newestError,
  newestEvent,
  seenWords,
  usersLine,
} from './instance-view';

const NOW = new Date(2026, 9, 16, 12, 0);
const at = (day: number, hour = 9) => new Date(2026, 9, day, hour, 5).toISOString();

describe('the words of the instance', () => {
  it('say when someone signed in last', () => {
    expect(lastSignIn(at(16), NOW)).toBe('Signed in today');
    expect(lastSignIn(at(15), NOW)).toBe('Signed in yesterday');
    expect(lastSignIn(at(2), NOW)).toMatch(/^Signed in on .*2/);
    expect(lastSignIn(null, NOW)).toBe('Never signed in');
  });

  it('count the users and their admins, without admins while more are to load', () => {
    const alice = aUser('Alice Analyst', { instanceAdmin: true });
    expect(usersLine([alice])).toBe('1 person, 1 instance admin');
    expect(usersLine([alice, aUser('Bob Builder')])).toBe('2 people, 1 instance admin');
    expect(usersLine([aUser('Bob Builder')])).toBe('1 person');
    expect(usersLine([alice, aUser('Bob Builder')], true)).toBe('2+ people');
  });

  it('find a user by name or email', () => {
    const alice = aUser('Alice Analyst');
    expect(matchesUser(alice, '')).toBe(true);
    expect(matchesUser(alice, ' ANALYST ')).toBe(true);
    expect(matchesUser(alice, 'alice@acme')).toBe(true);
    expect(matchesUser(alice, 'bob')).toBe(false);
  });

  it('name the companies while they are few, and count them as the licence caps them', () => {
    const named = (...names: string[]) => names.map((name) => ({ name }));
    expect(companiesLine([])).toBe('None yet');
    expect(companiesLine(named('Acme', 'Beta Labs'))).toBe('Acme and Beta Labs');
    expect(companiesLine(named('A', 'B', 'C', 'D'))).toBe('4 companies');
    expect(companiesLine(named('A', 'B'), true)).toBe('2+ companies');
    expect(companiesCount(1, false, null)).toBe('1 company');
    expect(companiesCount(100, true, null)).toBe('100+ companies');
    expect(companiesCount(2, false, 5)).toBe('2 of up to 5 companies');
  });

  it('tell the newest event and the newest error, with the time where it was today', () => {
    expect(newestEvent(undefined, NOW)).toBe('Nothing was recorded yet');
    expect(newestEvent(anInstanceEvent({ occurredAt: at(16) }), NOW)).toBe(
      'Newest: Alice Analyst signed in, at 09:05',
    );
    expect(newestEvent(anInstanceEvent({ occurredAt: at(15) }), NOW)).toContain(', yesterday');
    expect(newestError(undefined, NOW)).toBe('Nothing broke in the last 90 days');
    expect(newestError(anErrorReport({ lastSeenAt: at(16) }), NOW)).toBe(
      'The newest was seen at 09:05',
    );
    expect(seenWords(at(15), NOW)).toBe('Seen yesterday');
  });

  it('say until when the licence lasts, and to enter a new key once it ended', () => {
    expect(licenceLine(null)).toBe('');
    expect(licenceLine(aLicence())).toBe('Pro until 31 March 2027');
    expect(licenceLine(aLicence({ edition: 'COMMUNITY', state: 'NONE', endsAt: null }))).toBe(
      'Community',
    );
    expect(licenceLine(aLicence({ state: 'GRACE', endsAt: '2026-10-10' }))).toBe(
      'Ended on 10 October 2026, enter a new key',
    );
    expect(
      ['ACTIVE', 'EXPIRING', 'GRACE', 'EXPIRED', 'NONE'].map((state) => ended({ state } as never)),
    ).toEqual([false, false, true, true, false]);
  });
});
