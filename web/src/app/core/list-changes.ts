import { Injectable, signal, type WritableSignal } from '@angular/core';

/** A list whose pages may change what it shows. */
export type ListName =
  'agents' | 'skills' | 'triggers' | 'systems' | 'service-accounts' | 'runner-hosts';

/**
 * Tells a list that stays beside its open page (`core/list-and-page`) that the page changed
 * something of it: a name, a state, or that it is gone. The list reads `count` and reads itself
 * again when it moves.
 */
@Injectable({ providedIn: 'root' })
export class ListChanges {
  private readonly counts = new Map<ListName, WritableSignal<number>>();

  /** How often the list changed since the app started; a signal's read. */
  count(list: ListName): number {
    return this.of(list)();
  }

  changed(list: ListName): void {
    this.of(list).update((n) => n + 1);
  }

  private of(list: ListName): WritableSignal<number> {
    let count = this.counts.get(list);
    if (!count) {
      count = signal(0);
      this.counts.set(list, count);
    }
    return count;
  }
}
