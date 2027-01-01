import { aModelAccess as access } from '../../../testing/fixtures';
import {
  budgetCounts,
  type BudgetFilter,
  type BudgetRow,
  groupRows,
  rowWords,
  shownRow,
} from './budget-rows';

/** A key of the gateway, as read. */
const aModelAccess = (overrides: Parameters<typeof access>[0] = {}) =>
  access({ keyHint: '9f3a', ...overrides });

function row(name: string, overrides: Partial<BudgetRow> = {}): BudgetRow {
  return {
    principalId: `p-${name.toLowerCase()}`,
    kind: 'member',
    name,
    email: `${name.toLowerCase()}@acme.test`,
    suspended: false,
    access: aModelAccess({ principalId: `p-${name.toLowerCase()}` }),
    error: null,
    ...overrides,
  };
}

const ROWS = [
  row('Alice', { access: aModelAccess({ spentUsd: 43.1 }) }),
  row('Bob'),
  row('Carol', { access: aModelAccess({ budgetUsd: 25, budgetOverridden: true, spentUsd: 9.8 }) }),
  row('Dave', {
    access: aModelAccess({
      budgetUsd: 100,
      budgetOverridden: true,
      spentUsd: 100,
      keyStatus: 'BUDGET_SPENT',
    }),
  }),
  row('svc-dev', {
    kind: 'identity',
    email: undefined,
    access: aModelAccess({ budgetUsd: 200, budgetOverridden: true, spentUsd: 51.3 }),
  }),
  row('Erin', { access: null, error: 'Not found' }),
].map(shownRow);

const names = (groups: ReturnType<typeof groupRows>) =>
  groups.map((g) => [g.label, g.rows.map((r) => r.row.name)]);

describe('everyone’s budgets', () => {
  it('lists near or past the limit first, then their own budgets, then the default', () => {
    expect(names(groupRows(ROWS, 'all', ''))).toEqual([
      ['Near or past the limit', ['Dave', 'Alice']],
      ['Own budget', ['Carol', 'svc-dev']],
      ['On the default', ['Bob']],
      ['Not read', ['Erin']],
    ]);
    expect(groupRows(ROWS, 'all', '').every((g) => g.heading)).toBe(true);
  });

  it.each<[BudgetFilter, string, string[]]>([
    ['own', '', ['Dave', 'Carol', 'svc-dev']],
    ['limit', '', ['Dave', 'Alice']],
    ['all', 'car', ['Carol']],
    ['all', 'BOB@acme', ['Bob']],
    ['own', 'alice', []],
  ])('filters %s, searched for %j', (filter, query, shown) => {
    const groups = groupRows(ROWS, filter, query);
    expect(groups.flatMap((g) => g.rows.map((r) => r.row.name))).toEqual(shown);
    expect(groups.every((g) => !g.heading)).toBe(true);
  });

  it('counts each filter', () => {
    expect(budgetCounts(ROWS)).toEqual({ all: 6, limit: 2, own: 3 });
  });

  it.each<[string, Partial<BudgetRow>, string | null, string]>([
    ['on the default', {}, null, 'Key …9f3a · resets 1 Nov'],
    [
      'near its limit, their own',
      { access: aModelAccess({ spentUsd: 23, budgetUsd: 25, budgetOverridden: true }) },
      '92%',
      'own budget · key …9f3a · resets 1 Nov',
    ],
    [
      'with a model of their own',
      { access: aModelAccess({ modelsOverridden: true, models: ['gpt-5.4'] }) },
      null,
      'Only gpt-5.4 · key …9f3a · resets 1 Nov',
    ],
    ['a service account', { kind: 'identity' }, null, 'Service account · key …9f3a · resets 1 Nov'],
    [
      'the company key',
      { kind: 'company' },
      null,
      'Pays Tinfirm’s own requests · key …9f3a · resets 1 Nov',
    ],
    [
      'suspended, its key still open',
      { suspended: true },
      null,
      'Suspended · key …9f3a · resets 1 Nov',
    ],
    [
      'suspended, its key blocked',
      { suspended: true, access: aModelAccess({ keyStatus: 'BLOCKED' }) },
      'Blocked while suspended',
      'key …9f3a · resets 1 Nov',
    ],
  ])('says each row’s state and notes: %s', (_, overrides, state, note) => {
    const words = rowWords(shownRow(row('Alice', overrides)));
    expect(words.state?.text ?? null).toBe(state);
    expect(words.note).toBe(note);
  });
});
