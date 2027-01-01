import type { SpendDimension } from '../../../api/generated/models';
import { anAmounts } from '../../../testing/fixtures';
import {
  addDays,
  type Bucket,
  bucketOf,
  bucketsOf,
  columnPhrase,
  filterCount,
  filterParams,
  nextGrouping,
  NO_FILTERS,
  periodPhrase,
  rangePhrase,
  rowKey,
  type SpendFilters,
} from './spend-data';

const TODAY = '2026-12-15';

describe('the spend filters', () => {
  it.each<[string, Partial<SpendFilters>, Record<string, string>]>([
    ['none', {}, {}],
    [
      'a payer and a source',
      { payerId: 'p-bob', source: 'RELAY' },
      { payerId: 'p-bob', source: 'RELAY' },
    ],
    ['a model, trimmed', { model: ' claude-sonnet-4-5 ' }, { model: 'claude-sonnet-4-5' }],
    ['a blank model', { model: '  ' }, {}],
    [
      'every one',
      { payerId: 'p', actorId: 'q', agentId: 'a', triggerId: 't', model: 'm', source: 'GATEWAY' },
      { payerId: 'p', actorId: 'q', agentId: 'a', triggerId: 't', model: 'm', source: 'GATEWAY' },
    ],
  ])('sends only those set: %s', (_, change, params) => {
    const filters = { ...NO_FILTERS, ...change };
    expect(filterParams(filters)).toEqual(params);
    expect(filterCount(filters)).toBe(Object.keys(params).length);
  });
});

describe('the days of the spend', () => {
  it('counts days over the end of a month and of a year', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it.each<[string, string, string]>([
    // This month, until today.
    ['2026-12-01', '2027-01-01', '1 to 15 December'],
    ['2026-11-01', '2026-12-01', '1 to 30 November'],
    ['2026-11-28', '2026-12-16', '28 Nov to 15 Dec'],
    ['2025-11-01', '2026-02-01', '1 Nov 2025 to 31 Jan 2026'],
    ['2026-12-10', '2026-12-11', '10 December'],
    // Days that are still to come.
    ['2027-02-01', '2027-02-04', '1 to 3 February'],
  ])('reads %s until %s as %s', (from, to, words) => {
    expect(rangePhrase(from, to, TODAY)).toBe(words);
  });

  it.each<[string, Bucket, string, string]>([
    ['2026-12-15', 'DAY', 'Tue 15 December', '15 Dec'],
    ['2026-12-14', 'WEEK', 'Week of 14 December', '14 Dec'],
    ['2026-12-01', 'MONTH', 'December 2026', 'December'],
    ['no day', 'DAY', 'no day', ''],
  ])('names the period of %s per %s', (day, bucket, row, column) => {
    expect(periodPhrase(day, bucket)).toBe(row);
    if (column) expect(columnPhrase(day, bucket)).toBe(column);
  });

  it.each<[string, string, Bucket]>([
    ['2026-12-01', '2027-01-01', 'DAY'],
    ['2026-10-01', '2026-12-10', 'DAY'],
    ['2026-07-01', '2027-01-01', 'WEEK'],
    ['2026-01-01', '2027-01-01', 'MONTH'],
  ])('draws %s until %s per %s', (from, to, bucket) => {
    expect(bucketOf(from, to)).toBe(bucket);
  });

  it('has a column for every period until today, also where nothing was spent', () => {
    expect(bucketsOf('2026-12-12', '2027-01-01', 'DAY', TODAY)).toEqual([
      '2026-12-12',
      '2026-12-13',
      '2026-12-14',
      '2026-12-15',
    ]);
    // A week starts on its Monday, as the server cuts them.
    expect(bucketsOf('2026-12-02', '2027-01-01', 'WEEK', TODAY)).toEqual([
      '2026-11-30',
      '2026-12-07',
      '2026-12-14',
    ]);
    expect(bucketsOf('2026-10-15', '2026-12-31', 'MONTH', TODAY)).toEqual([
      '2026-10-01',
      '2026-11-01',
      '2026-12-01',
    ]);
  });
});

describe('the rows of the spend', () => {
  it('finds the row a part belongs to, folded conversations by their person', () => {
    const amounts = anAmounts();
    expect(rowKey({ keys: [{ dimension: 'payer', id: 'p-bob', folded: false }], amounts })).toBe(
      'p-bob',
    );
    expect(
      rowKey({
        keys: [{ dimension: 'conversation', folded: true, personPrincipalId: 'p-bob' }],
        amounts,
      }),
    ).toBe('folded:p-bob');
  });

  it.each<[SpendDimension, boolean, ReturnType<typeof nextGrouping>]>([
    ['payer', true, { filter: 'payerId', by: 'agent' }],
    ['agent', true, { filter: 'agentId', by: 'payer' }],
    // A member sees no people to group by.
    ['agent', false, { filter: 'agentId', by: 'model' }],
    ['trigger', false, { filter: 'triggerId', by: 'period' }],
    ['model', true, { filter: 'model', by: 'agent' }],
    ['conversation', true, null],
    ['period', true, null],
  ])('opens a row by %s (an admin: %s)', (dimension, manages, next) => {
    expect(nextGrouping(dimension, manages)).toEqual(next);
  });
});
