import { describe, expect, it } from 'vitest';
import { cronOf, timesOf } from './schedule-times';

describe('timesOf', () => {
  it('reads a day, some weekdays and a day of the month', () => {
    expect(timesOf('0 7 * * *')).toMatchObject({ every: 'DAY', time: '07:00' });
    expect(timesOf('30 16 * * 1-5')).toMatchObject({
      every: 'WEEK',
      time: '16:30',
      weekdays: [1, 2, 3, 4, 5],
    });
    expect(timesOf('0 9 * * 7')).toMatchObject({ every: 'WEEK', weekdays: [0] });
    expect(timesOf('0 9 15 * *')).toMatchObject({ every: 'MONTH', day: 15 });
  });

  it.each(['0 9 1-7 * 1', '*/30 * * * *', '0 9,15 * * *', '0 9 1 1 *', '0 9 1,15 * *', 'nonsense'])(
    'leaves %s to cron',
    (cron) => {
      expect(timesOf(cron)).toBeNull();
    },
  );
});

describe('cronOf', () => {
  it.each(['0 7 * * *', '30 16 * * 1,3,5', '5 0 31 * *'])('writes %s back as it was', (cron) => {
    expect(cronOf(timesOf(cron)!)).toBe(cron);
  });
});
