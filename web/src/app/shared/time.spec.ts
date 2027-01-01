import { formatShort } from './time';

describe('formatShort', () => {
  // In the reader's own time zone, as the page shows it.
  const now = new Date(2027, 0, 6, 14, 0);

  it.each<[string, Date, string | RegExp]>([
    ['this minute', new Date(2027, 0, 6, 13, 59, 45), 'now'],
    ['an hour ago at most', new Date(2027, 0, 6, 13, 18), '42 min'],
    ['today', new Date(2027, 0, 6, 9, 40), /^0?9:40/],
    ['yesterday, by the calendar', new Date(2027, 0, 5, 23, 50), 'Yesterday'],
    ['this week', new Date(2027, 0, 2, 9, 0), /^\p{L}{2,4}\.?$/u],
    ['another year', new Date(2026, 11, 20), /2026/],
  ])('%s', (_case, date, says) => {
    expect(formatShort(date, now)).toMatch(says);
  });

  it('leaves the year out of a day of this one', () => {
    expect(formatShort(new Date(2026, 8, 26), new Date(2026, 9, 12))).not.toContain('2026');
  });
});
