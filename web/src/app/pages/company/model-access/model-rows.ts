import type {
  AllowedModelWithoutPrice,
  ModelHosting,
  ModelHostingEntry,
} from '../../../api/generated/models';
import { formatDay } from '../../../shared/labels';
import type { Tone } from '../../../shared/place/state-text';
import { MODEL_HOSTING_LABELS } from '../../../shared/security-levels';

/**
 * The rows of Models (ADR-0146): every model the gateway lists and every name or prefix an admin
 * confirmed or allowed, each with where it runs (ADR-0131) and whether it has a price (ADR-0135).
 * Pure functions, so that what needs an admin is tested as a table.
 */

/** What the gateway's prices say of a model, and what the company does about it. */
export type ModelPrice =
  /** The budgets limit it. */
  | 'PRICED'
  /** No price, so Tinfirm refuses it. */
  | 'REFUSED'
  /** No price, and an admin allowed it: no budget limits it. */
  | 'ALLOWED'
  /** A prefix, or a model the gateway does not list: nothing is known. */
  | 'UNKNOWN';

export interface ModelRow {
  readonly model: string;
  /** A prefix ending in `*`, which speaks for every model it begins. */
  readonly prefix: boolean;
  /** The gateway lists it now. */
  readonly served: boolean;
  /** What an admin confirmed for this very name. */
  readonly hosting: ModelHosting | null;
  /** What counts: its own answer, its prefix's, else Cloud. */
  readonly effective: ModelHosting;
  readonly matchedBy: string | null;
  readonly suggested: ModelHosting | null;
  readonly suggestedFrom: readonly string[];
  readonly price: ModelPrice;
  /** Who allowed it without a price, and when. */
  readonly allowed: AllowedModelWithoutPrice | null;
}

/** What the page reads, which the rows come from. */
export interface ModelReads {
  readonly hosting: readonly ModelHostingEntry[];
  readonly served: readonly string[];
  readonly withoutPrice: readonly string[];
  readonly allowed: readonly AllowedModelWithoutPrice[];
}

/** The rows by name, a prefix after the models. */
export function modelRows(reads: ModelReads): ModelRow[] {
  const hosting = new Map(reads.hosting.map((entry) => [entry.model, entry]));
  const allowed = new Map(reads.allowed.map((entry) => [entry.model, entry]));
  const names = new Set([
    ...hosting.keys(),
    ...reads.served,
    ...reads.withoutPrice,
    ...allowed.keys(),
  ]);
  return [...names]
    .map((model) => {
      const entry = hosting.get(model);
      const may = allowed.get(model) ?? null;
      const served = reads.served.includes(model) || !!entry?.served;
      return {
        model,
        prefix: model.endsWith('*'),
        served,
        hosting: entry?.hosting ?? null,
        effective: entry?.effective ?? 'CLOUD',
        matchedBy: entry?.matchedBy ?? null,
        suggested: entry?.suggested ?? null,
        suggestedFrom: entry?.suggestedFrom ?? [],
        price: priceOf(served, reads.withoutPrice.includes(model), may !== null),
        allowed: may,
      };
    })
    .sort((a, b) => Number(a.prefix) - Number(b.prefix) || a.model.localeCompare(b.model));
}

function priceOf(served: boolean, withoutPrice: boolean, allowed: boolean): ModelPrice {
  if (withoutPrice) return allowed ? 'ALLOWED' : 'REFUSED';
  if (served) return 'PRICED';
  return allowed ? 'ALLOWED' : 'UNKNOWN';
}

/**
 * Nobody said where it runs, and the gateway does not say that it is a provider's cloud, which is
 * what it counts as: an admin's answer may open it for confidential systems.
 */
export function asksWhere(row: ModelRow): boolean {
  return row.served && !row.hosting && !row.matchedBy && row.suggested !== 'CLOUD';
}

/** Whether an admin has something to do about it. */
export function needsAdmin(row: ModelRow): boolean {
  return row.price === 'REFUSED' || asksWhere(row);
}

/** What a model may read besides the standard systems, by where it runs. */
const MAY_READ: Record<ModelHosting, string | null> = {
  CLOUD: null,
  PRIVATE_CLOUD: 'may read confidential systems',
  SELF_HOSTED: 'may read restricted systems',
};

/** The words of a row: what needs an admin, else where the model runs and what that allows. */
export interface ModelWords {
  readonly state: { readonly tone: Tone; readonly text: string } | null;
  readonly note: string;
  /** The columns of a wide list. */
  readonly where: { readonly tone: Tone | null; readonly text: string };
  readonly priced: { readonly tone: Tone | null; readonly text: string };
  /** What kind of entry it is, where it is not a model the gateway lists. */
  readonly kind: string;
}

export function modelWords(row: ModelRow): ModelWords {
  const asks = asksWhere(row);
  const where = MODEL_HOSTING_LABELS[row.effective];
  const kind = row.prefix
    ? 'Your own entry, for every model it begins'
    : row.served
      ? ''
      : 'The gateway does not list it now';
  const state: ModelWords['state'] =
    row.price === 'REFUSED'
      ? { tone: 'human', text: 'No price, so agents can’t use it' }
      : asks
        ? { tone: 'human', text: 'Where does it run?' }
        : null;
  const rest = [
    where,
    MAY_READ[row.effective],
    row.price === 'ALLOWED' ? 'used without a price' : null,
    kind ? kind.charAt(0).toLowerCase() + kind.slice(1) : null,
  ];
  return {
    state,
    note:
      row.price === 'REFUSED'
        ? ''
        : asks
          ? 'Counts as cloud until you say'
          : rest.filter(Boolean).join(' · '),
    where: asks ? { tone: 'human', text: 'Where does it run?' } : { tone: null, text: where },
    priced: {
      PRICED: { tone: null, text: 'Has a price' },
      REFUSED: { tone: 'human' as const, text: 'No price' },
      ALLOWED: { tone: null, text: 'Used without a price' },
      UNKNOWN: { tone: null, text: '' },
    }[row.price],
    kind,
  };
}

/** What the gateway says about where a model runs, for the answer an admin gives. */
export function suggestionWords(row: ModelRow): string {
  const from = row.suggestedFrom.length ? ` (${row.suggestedFrom.join('; ')})` : '';
  if (row.suggested) return `Your gateway suggests ${MODEL_HOSTING_LABELS[row.suggested]}${from}.`;
  return from ? `Your gateway names no place${from}.` : '';
}

/** What an allowance means by now, and who gave it. */
export function allowanceWords(row: ModelRow): string {
  const now =
    row.price === 'PRICED'
      ? 'It has a price now, so budgets limit it.'
      : row.allowed && !row.served
        ? 'The gateway does not list it, so its turns count as $0 while it has no price.'
        : 'The gateway has none for it, so its turns count as $0 on every budget.';
  if (!row.allowed) return now;
  const by = row.allowed.allowedByName ? ` by ${row.allowed.allowedByName}` : '';
  return `${now} Allowed${by} on ${formatDay(row.allowed.allowedAt)}.`;
}

/** A name as the server takes it: no whitespace, a `*` only at its end, never `*` alone. */
export function modelNameError(name: string): string | null {
  const value = name.trim();
  if (!value) return 'Name a model, or a prefix ending in *.';
  if (value === '*') return 'A prefix needs at least one character before the *.';
  if (/\s/.test(value)) return 'A model name has no spaces.';
  if (value.indexOf('*') !== -1 && value.indexOf('*') !== value.length - 1) {
    return 'A * may only end a prefix (ollama/*).';
  }
  if (value.length > 200) return 'At most 200 characters.';
  return null;
}
