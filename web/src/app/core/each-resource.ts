import { effect, signal, untracked } from '@angular/core';
import { loadEach } from './company-data';

/** How many reads go out at a time. */
const AT_A_TIME = 6;

/** One thing read for one row: loading (neither a value nor an error), read, or failed. */
export interface EachRead<T> {
  readonly value: T | null;
  readonly error: unknown;
}

export interface EachResource<T> {
  /** What was read for the row; null before it was asked for. */
  of(id: string): EachRead<T> | null;
  /** Reads the rows again; what was read before stays until the answer. */
  reload(ids: readonly string[]): void;
  /** A value the server answered to a change. */
  put(id: string, value: T): void;
}

/**
 * One read per row of a list, for what the list's endpoint leaves out: each row's once, a few at a
 * time, as the rows come in, and all of them again in another company. `undefined` params wait, and
 * forget what was read: the reader may no longer see it.
 * Must be called in an injection context.
 */
export function eachResource<T>(options: {
  params: () => { readonly companyId: string; readonly ids: readonly string[] } | undefined;
  load: (companyId: string, id: string) => Promise<T>;
}): EachResource<T> {
  const reads = signal<ReadonlyMap<string, EachRead<T>>>(new Map());
  let company: string | undefined;
  /** The newest read of each row that still counts: an older one, or one a change overtook, is late. */
  const newest = new Map<string, symbol>();

  const set = (id: string, read: EachRead<T>) => reads.update((map) => new Map(map).set(id, read));

  const read = async (companyId: string, ids: readonly string[]) => {
    const asked = Symbol(companyId);
    for (const id of ids) {
      newest.set(id, asked);
      set(id, { value: reads().get(id)?.value ?? null, error: null });
    }
    await loadEach(ids, AT_A_TIME, async (id) => {
      let result: EachRead<T>;
      try {
        result = { value: await options.load(companyId, id), error: null };
      } catch (error) {
        result = { value: null, error };
      }
      if (newest.get(id) === asked) set(id, result);
    });
  };

  effect(() => {
    const params = options.params();
    untracked(() => {
      if (params?.companyId !== company) {
        company = params?.companyId;
        newest.clear();
        reads.set(new Map());
      }
      if (!params) return;
      const fresh = params.ids.filter((id) => !reads().has(id));
      if (fresh.length) void read(params.companyId, fresh);
    });
  });

  return {
    of: (id) => reads().get(id) ?? null,
    reload(ids) {
      if (company) void read(company, ids);
    },
    put(id, value) {
      newest.delete(id);
      set(id, { value, error: null });
    },
  };
}
