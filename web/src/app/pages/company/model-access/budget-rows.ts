import type { ModelAccessView } from '../../../api/generated/models';
import { formatDay } from '../../../shared/labels';
import { type BudgetMeter, budgetMeter, budgetStateText, modelsPhrase } from './model-access-view';

/**
 * The rows of Budgets (ADR-0146): every member with a principal and every service
 * identity, and the company's own key (ADR-0065), each with its model access as read, in one list.
 * Pure functions, so that the order, the filters and the words are tested as tables.
 */

/** The company key's row id: no principal's. */
export const COMPANY_KEY_ROW = 'company';

/** A member's, a service account's or the company key's budget, or why it could not be read. */
export interface BudgetRow {
  /** The principal's id: what `getPrincipalModelAccess` takes; `COMPANY_KEY_ROW` for the company key. */
  readonly principalId: string;
  /** `company`: the company's own key, which pays for Tinfirm's own requests. */
  readonly kind: 'member' | 'identity' | 'company';
  readonly name: string;
  /** A member's email: what the row's test id names it by. */
  readonly email?: string;
  readonly suspended: boolean;
  readonly access: ModelAccessView | null;
  readonly error: string | null;
}

/** A row with its spend bar; null while its model access could not be read. */
export interface ShownRow {
  readonly row: BudgetRow;
  readonly meter: BudgetMeter | null;
  readonly own: boolean;
}

/** Everyone, those near or past their limit, and those with a budget of their own. */
export type BudgetFilter = 'all' | 'limit' | 'own';

export const BUDGET_FILTERS: readonly { value: BudgetFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'limit', label: 'Near or spent' },
  { value: 'own', label: 'Own budget' },
];

export function shownRow(row: BudgetRow): ShownRow {
  return {
    row,
    meter: row.access ? budgetMeter(row.access) : null,
    own: !!row.access?.budgetOverridden,
  };
}

/** The state of a row's budget that its last line starts with, and the rest of the line. */
export function rowWords(r: ShownRow): {
  readonly state: { readonly tone: 'warn' | 'fail' | 'muted'; readonly text: string } | null;
  readonly note: string;
} {
  const { row, own } = r;
  const access = row.access;
  const state = access ? budgetStateText(access) : null;
  const resets = formatDay(access?.budgetResetsAt);
  const parts = [
    row.kind === 'identity' ? 'service account' : null,
    row.kind === 'company' ? 'pays Tinfirm’s own requests' : null,
    row.suspended && access?.keyStatus !== 'BLOCKED' ? 'suspended' : null,
    // Among those of their own the group says it already.
    own && r.meter?.state !== 'ok' ? 'own budget' : null,
    access?.modelsOverridden ? lowerFirst(modelsPhrase(access.models)) : null,
    access?.keyHint ? `key …${access.keyHint}` : null,
    resets ? `resets ${resets}` : null,
  ].filter((part): part is string => part !== null);
  const note = parts.join(' · ');
  return { state, note: state ? note : note.charAt(0).toUpperCase() + note.slice(1) };
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** How many rows each filter shows. */
export function budgetCounts(rows: readonly ShownRow[]): Record<BudgetFilter, number> {
  return {
    all: rows.length,
    limit: rows.filter(nearOrSpent).length,
    own: rows.filter((r) => r.own).length,
  };
}

function nearOrSpent(r: ShownRow): boolean {
  return !!r.meter && r.meter.state !== 'ok';
}

const RANK = { spent: 0, near: 1, ok: 2 } as const;

/** Spent first, then near the limit, then their own budget before the default, then by name. */
export function compareRows(a: ShownRow, b: ShownRow): number {
  const rank = (r: ShownRow) => (r.meter ? RANK[r.meter.state] : 3);
  return rank(a) - rank(b) || Number(b.own) - Number(a.own) || a.row.name.localeCompare(b.row.name);
}

/** Whether a row passes the filter and the search (by name, or a member's email). */
export function matchesRow(r: ShownRow, filter: BudgetFilter, query: string): boolean {
  const q = query.trim().toLowerCase();
  const found =
    !q || r.row.name.toLowerCase().includes(q) || (r.row.email?.toLowerCase().includes(q) ?? false);
  if (!found) return false;
  switch (filter) {
    case 'all':
      return true;
    case 'own':
      return r.own;
    case 'limit':
      return nearOrSpent(r);
  }
}

/** A group of the list; a filtered or searched list is one group without a heading. */
export interface RowGroup {
  readonly id: string;
  readonly label: string;
  readonly heading: boolean;
  readonly rows: readonly ShownRow[];
}

/**
 * The list as shown: everyone in three groups (near or past the limit, their own budget, the
 * default), or, filtered or searched, the matches in one.
 */
export function groupRows(
  rows: readonly ShownRow[],
  filter: BudgetFilter,
  query: string,
): RowGroup[] {
  const shown = rows.filter((r) => matchesRow(r, filter, query)).sort(compareRows);
  if (filter !== 'all' || query.trim()) {
    return shown.length ? [{ id: 'matches', label: 'Budgets', heading: false, rows: shown }] : [];
  }
  const groups: RowGroup[] = [
    {
      id: 'attention',
      label: 'Near or past the limit',
      heading: true,
      rows: shown.filter(nearOrSpent),
    },
    {
      id: 'own',
      label: 'Own budget',
      heading: true,
      rows: shown.filter((r) => r.meter?.state === 'ok' && r.own),
    },
    {
      id: 'default',
      label: 'On the default',
      heading: true,
      rows: shown.filter((r) => r.meter?.state === 'ok' && !r.own),
    },
    {
      id: 'unread',
      label: 'Not read',
      heading: true,
      rows: shown.filter((r) => !r.meter),
    },
  ];
  return groups.filter((g) => g.rows.length > 0);
}
