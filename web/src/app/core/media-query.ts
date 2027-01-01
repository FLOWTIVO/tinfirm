import { DestroyRef, DOCUMENT, inject, type Signal, signal } from '@angular/core';
import type { CanMatchFn } from '@angular/router';

/** A wide screen: Tailwind's `lg` breakpoint, where a page shows its side column beside it. */
export const WIDE_SCREEN = '(min-width: 64rem)';

/** A phone: below Tailwind's `md`, where the bottom bar stands in for the sidebar. */
export const PHONE_SCREEN = '(max-width: 47.99rem)';

/** Room for an open item beside a list of what waits; on a smaller screen it opens over the list. */
export const LIST_AND_ITEM = '(min-width: 72rem)';

/** Room for a conversation between the list and its details (ADR-0145). */
export const THREE_COLUMNS = '(min-width: 90rem)';

/**
 * Whether a media query matches, as a signal kept current until the calling component is
 * destroyed; `fallback` where the window cannot tell (no `matchMedia`, as in unit tests). Must be
 * called in an injection context.
 */
export function mediaQuery(query: string, fallback = false): Signal<boolean> {
  const view = inject(DOCUMENT).defaultView;
  const list = typeof view?.matchMedia === 'function' ? view.matchMedia(query) : null;
  const matches = signal(list ? list.matches : fallback);
  if (list) {
    const onChange = (event: MediaQueryListEvent) => matches.set(event.matches);
    list.addEventListener('change', onChange);
    inject(DestroyRef).onDestroy(() => list.removeEventListener('change', onChange));
  }
  return matches.asReadonly();
}

/** Matches a route on a phone alone: a page that stands in for what a wider screen shows as tabs. */
export const phoneGuard: CanMatchFn = () => {
  const view = inject(DOCUMENT).defaultView;
  return typeof view?.matchMedia === 'function' && view.matchMedia(PHONE_SCREEN).matches;
};
