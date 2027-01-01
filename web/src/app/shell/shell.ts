import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  DOCUMENT,
  effect,
  inject,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  type ActivatedRouteSnapshot,
  NavigationEnd,
  Router,
  RouterLink,
  RouterOutlet,
} from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { HlmSidebarImports, HlmSidebarService } from '@spartan-ng/helm/sidebar';
import { filter, map } from 'rxjs';
import { CurrentCompany } from '../core/current-company';
import { InboxCounts } from '../core/inbox-counts';
import { mediaQuery, PHONE_SCREEN } from '../core/media-query';
import { PLACE_ICONS, placeOf } from '../core/places';
import { pollWhileVisible } from '../core/polling';
import { Session } from '../core/session';
import { Logo } from '../shared/logo';
import { PlaceTabs } from '../shared/place/place-tabs';
import { Tile } from '../shared/place/tile';
import { CompanySwitcher } from './company-switcher';
import { Menu } from './menu';
import { PhoneNav } from './phone-nav';

/** How often the inbox badge is read again while the page is visible. */
const INBOX_POLL_MS = 30_000;

/** What the shell asks of the page shown: its `title` and its route's `data`. */
interface ShownPage {
  readonly url: string;
  readonly title?: string;
  /** Wide content (transcripts) takes the full width. */
  readonly wide: boolean;
  /**
   * A page that is a screen of its own and scrolls inside it (ADR-0145): a `list`, or a `page`
   * opened from one, which on a phone covers the bottom bar. Others scroll with the window.
   */
  readonly screen?: 'list' | 'page';
}

function shownPage(router: Router): ShownPage {
  let route: ActivatedRouteSnapshot = router.routerState.snapshot.root;
  let title = route.title;
  while (route.firstChild) {
    route = route.firstChild;
    title = route.title ?? title;
  }
  return {
    url: router.url,
    title,
    wide: route.data['wide'] === true,
    screen: route.data['screen'],
  };
}

/**
 * App frame for logged-in pages: the menu of the app's places (ADR-0146) in the sidebar, which folds
 * to their icons, and the page; on a phone the bottom bar (`PhoneNav`) in place of the sidebar.
 */
@Component({
  selector: 'app-shell',
  imports: [
    RouterOutlet,
    RouterLink,
    NgIcon,
    HlmSidebarImports,
    Logo,
    CompanySwitcher,
    PhoneNav,
    PlaceTabs,
    Tile,
  ],
  providers: [provideIcons(PLACE_ICONS)],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './shell.html',
})
export class Shell {
  protected readonly session = inject(Session);
  private readonly current = inject(CurrentCompany);
  private readonly router = inject(Router);

  private readonly view = inject(DOCUMENT).defaultView;

  private readonly sidebar = inject(HlmSidebarService);
  protected readonly folded = computed(() => this.sidebar.state() === 'collapsed');
  protected readonly inbox = inject(InboxCounts);

  private readonly places = inject(Menu);
  protected readonly menu = this.places.groups;
  protected readonly youLink = this.places.youLink;
  protected readonly youNote = this.places.youNote;

  constructor() {
    pollWhileVisible(() => {
      if (this.current.navTargetId()) this.inbox.refresh();
    }, INBOX_POLL_MS);
    // The installed app's icon carries the inbox's count, where the system shows one.
    effect(() => {
      const view = this.view?.navigator as Partial<Navigator> | undefined;
      void view?.setAppBadge?.(this.inbox.needsYou()).catch(() => undefined);
    });
    this.keepAboveKeyboard();
  }

  protected readonly page = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(() => shownPage(this.router)),
    ),
    { initialValue: shownPage(this.router) },
  );
  protected readonly screen = computed(() => this.page().screen);
  protected readonly phone = mediaQuery(PHONE_SCREEN);
  /** The bottom bar, which a page opened from a list covers. */
  protected readonly tabs = computed(() => this.phone() && this.screen() !== 'page');

  private readonly at = computed(() => placeOf(this.page().url));
  /** The place of the page shown, which the menu marks. */
  protected readonly placeId = computed(() => this.at()?.place.id);

  /** The place whose tabs stand above the page: of a page that is one of them and no screen. */
  protected readonly tabsOf = computed(() => {
    const { url } = this.page();
    const at = this.at();
    const isTab = at?.page && url.split(/[?#]/)[0].endsWith(at.page.path);
    return !this.screen() && isTab ? at.place.id : undefined;
  });

  /**
   * An iPhone's keyboard covers the page instead of making it shorter (`interactive-widget` in
   * index.html does that elsewhere): a screen is then as tall as what is left above it.
   */
  private keepAboveKeyboard(): void {
    const view = this.view;
    const visual = view?.visualViewport;
    if (!view || !visual) return;
    const root = view.document.documentElement;
    const onResize = () => {
      const covered = this.screen() && visual.scale === 1 && view.innerHeight - visual.height > 120;
      if (covered) {
        root.style.setProperty('--screen-height', `${visual.height}px`);
        view.scrollTo(0, 0);
      } else {
        root.style.removeProperty('--screen-height');
      }
    };
    visual.addEventListener('resize', onResize);
    inject(DestroyRef).onDestroy(() => visual.removeEventListener('resize', onResize));
  }
}
