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
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { HlmSeparator } from '@spartan-ng/helm/separator';
import { HlmSidebarImports, HlmSidebarService } from '@spartan-ng/helm/sidebar';
import { filter, map } from 'rxjs';
import { CurrentCompany } from '../core/current-company';
import { InboxCounts } from '../core/inbox-counts';
import { mediaQuery, PHONE_SCREEN } from '../core/media-query';
import { pollWhileVisible } from '../core/polling';
import { Session } from '../core/session';
import { Logo } from '../shared/logo';
import { CompanySwitcher } from './company-switcher';
import { ADMIN_NAV, companyNav, NAV_ICONS } from './navigation';
import { PhoneNav } from './phone-nav';
import { UserMenu } from './user-menu';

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
 * App frame for logged-in pages: the sidebar (company switcher, nav, user menu) and the content; on
 * a phone the bottom bar (`PhoneNav`) in place of the sidebar.
 */
@Component({
  selector: 'app-shell',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    NgIcon,
    HlmSidebarImports,
    HlmSeparator,
    Logo,
    CompanySwitcher,
    PhoneNav,
    UserMenu,
  ],
  providers: [provideIcons(NAV_ICONS)],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './shell.html',
})
export class Shell {
  protected readonly session = inject(Session);
  protected readonly current = inject(CurrentCompany);
  private readonly router = inject(Router);

  private readonly view = inject(DOCUMENT).defaultView;

  protected readonly sidebar = inject(HlmSidebarService);
  protected readonly inbox = inject(InboxCounts);

  /** The company's navigation by group (plan §3): five items for a member, and the setup for admins. */
  protected readonly companyNav = computed(() => companyNav(this.current.navAccess()));

  protected readonly adminNav = ADMIN_NAV;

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

  protected readonly inCompany = computed(() => this.current.id() !== undefined);

  /** The drafts page has no item of its own: it is reached from the inbox, whose item stays marked. */
  protected readonly onDrafts = computed(() =>
    /^\/c\/[^/]+\/drafts(\/|$|\?)/.test(this.page().url),
  );

  /** First crumb of the top bar: the company, or the instance-admin area. */
  protected readonly crumb = computed(() => {
    if (this.inCompany()) return this.current.name();
    return this.page().url.startsWith('/admin') ? 'Instance admin' : undefined;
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
