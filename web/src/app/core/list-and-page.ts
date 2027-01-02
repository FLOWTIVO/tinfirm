import { computed, inject, linkedSignal, type Signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  ActivatedRoute,
  type ActivatedRouteSnapshot,
  NavigationEnd,
  Router,
} from '@angular/router';
import { filter, map } from 'rxjs';
import { mediaQuery, THREE_COLUMNS } from './media-query';

/** A list whose pages are its child routes (ADR-0145): what is open, and whether the list shows. */
export interface ListAndPage {
  /** The child page that is open: the value of its route's parameter, or its path (`new`). */
  readonly openId: Signal<string | undefined>;
  /** Room for the list beside the open page. */
  readonly beside: Signal<boolean>;
  /** The list is in view. */
  readonly shown: Signal<boolean>;
  /** The list was in view once: a link to a page does not read the list behind it. */
  readonly seen: Signal<boolean>;
}

/** What a list that stays beside its pages may need besides the parameter. */
export interface ListAndPageOptions {
  /** The media query of a screen that has room for both: 90rem when left out. */
  readonly room?: string;
  /**
   * Whether the reader may see the list at all; who may only open one of its pages (a member their
   * own MCP server) gets the page alone.
   */
  readonly lists?: () => boolean;
}

/**
 * For the page that is the parent of `:{param}` and stays while one is open: beside it from 90rem
 * (`room`), else under it, so that the way back leads to the same place in the same list. Must be
 * called in an injection context of that route.
 */
export function listAndPage(
  param: string,
  { room = THREE_COLUMNS, lists = () => true }: ListAndPageOptions = {},
): ListAndPage {
  const router = inject(Router);
  const route = inject(ActivatedRoute);
  const openOf = () => {
    let child: ActivatedRouteSnapshot | null = route.snapshot?.firstChild ?? null;
    let open: string | undefined;
    for (; child; child = child.firstChild) {
      open = child.paramMap.get(param) ?? open ?? (child.routeConfig?.path || undefined);
    }
    return open;
  };
  const openId = toSignal(
    router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(openOf),
    ),
    { initialValue: openOf() },
  );
  const wide = mediaQuery(room);
  const beside = computed(() => wide() && lists());
  const shown = computed(() => lists() && (beside() || !openId()));
  const seen = linkedSignal<boolean, boolean>({
    source: shown,
    computation: (now, before) => now || !!before?.value,
  });
  return { openId, beside, shown, seen };
}
