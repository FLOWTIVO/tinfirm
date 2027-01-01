import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationStart, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideEllipsis, lucidePlus, lucideShare } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSheetImports } from '@spartan-ng/helm/sheet';
import { filter } from 'rxjs';
import { CurrentCompany } from '../core/current-company';
import { InboxCounts } from '../core/inbox-counts';
import { InstallApp } from '../core/install-app';
import { mayWork } from '../core/permissions';
import { Session } from '../core/session';
import { CompanySwitcher } from './company-switcher';
import { ADMIN_NAV, companyNav, NAV_ICONS, type NavItem } from './navigation';
import { UserMenu } from './user-menu';

/** The pages with a place of their own in the bar; the others are under "More". */
const TABS = ['inbox', 'conversations', 'agents'];

/**
 * The phone's navigation (ADR-0145), in place of the sidebar: a bar at the bottom of the screen with
 * the inbox and its badge, the conversations, a new conversation, the agents, and "More", a sheet
 * with every other page, the company, the account menu and the card that installs the app.
 */
@Component({
  selector: 'app-phone-nav',
  imports: [
    RouterLink,
    RouterLinkActive,
    NgIcon,
    HlmButton,
    HlmSheetImports,
    CompanySwitcher,
    UserMenu,
  ],
  providers: [provideIcons({ ...NAV_ICONS, lucideEllipsis, lucidePlus, lucideShare })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'bg-background sticky bottom-0 z-20 block shrink-0 border-t' },
  template: `
    <nav class="flex h-16 items-center px-1.5" aria-label="Main" data-testid="phone-tabs">
      @if (companyId(); as company) {
        @for (item of tabs(); track item.path) {
          @if (item.path === 'agents' && worker()) {
            <a
              class="bg-primary text-primary-foreground focus-visible:ring-ring/50 mx-1.5 flex size-[50px] shrink-0 items-center justify-center rounded-full outline-none focus-visible:ring-3"
              aria-label="New conversation"
              data-testid="tab-new"
              [routerLink]="['/c', company, 'conversations', 'new']"
            >
              <ng-icon name="lucidePlus" size="24" aria-hidden="true" />
            </a>
          }
          <a
            [class]="tab"
            routerLinkActive="text-primary"
            ariaCurrentWhenActive="page"
            [routerLink]="['/c', company, item.path]"
            [attr.data-nav]="item.path"
          >
            <span class="relative inline-flex">
              <ng-icon size="22" aria-hidden="true" [name]="item.icon" />
              @if (item.path === 'inbox' && inbox.needsYou(); as count) {
                <span
                  class="bg-human text-human-foreground absolute -top-1.5 left-3 h-[18px] min-w-[18px] rounded-full px-1 text-center text-[0.6875rem] leading-[18px] font-semibold"
                  data-testid="inbox-badge"
                  aria-hidden="true"
                  >{{ count > 99 ? '99+' : count }}</span
                >
              }
            </span>
            <span>{{ item.label }}</span>
            @if (item.path === 'inbox' && inbox.needsYou(); as count) {
              <span class="sr-only">, {{ count }} need you</span>
            }
          </a>
        }
      }
      <button
        type="button"
        aria-haspopup="dialog"
        data-testid="tab-more"
        [class]="tab"
        (click)="open.set(true)"
      >
        <ng-icon name="lucideEllipsis" size="22" aria-hidden="true" />
        More
      </button>
    </nav>

    <hlm-sheet side="bottom" [state]="open() ? 'open' : 'closed'" (closed)="open.set(false)">
      <hlm-sheet-content
        *hlmSheetPortal="let ctx"
        class="max-h-[92dvh] gap-0 overflow-y-auto rounded-t-[20px] px-4 pb-4"
        data-testid="more-sheet"
      >
        <h2 hlmSheetTitle class="py-3.5 text-lg font-bold">More</h2>

        @if (app.way(); as way) {
          <section
            class="bg-secondary mb-2 flex flex-wrap items-center gap-3 rounded-[14px] px-3.5 py-3"
            aria-labelledby="install-app"
            data-testid="install-app"
          >
            <img src="/icons/icon-192.png" alt="" width="44" height="44" class="rounded-[11px]" />
            <div class="min-w-0 flex-1 text-sm">
              <h3 id="install-app" class="text-[0.9375rem] font-semibold">Install Tinfirm</h3>
              <p class="text-muted-foreground">
                {{ way === 'button' ? 'Its own icon, and a full screen' : 'In two taps' }}
              </p>
            </div>
            @if (way === 'button') {
              <button hlmBtn type="button" class="h-11 px-4.5" (click)="app.install()">
                Install
              </button>
            } @else {
              <ol class="w-full list-decimal ps-5 text-[0.9375rem] leading-relaxed">
                <li>
                  Tap <strong class="font-semibold">Share</strong>
                  <ng-icon
                    name="lucideShare"
                    size="18"
                    class="text-primary mx-1 inline-flex align-[-3px]"
                    aria-hidden="true"
                  />
                  in the browser’s bar.
                </li>
                <li>Choose <strong class="font-semibold">Add to Home Screen</strong>.</li>
              </ol>
            }
          </section>
        }

        @for (section of sections(); track section.label) {
          <nav class="border-b py-2 first-of-type:pt-0" [attr.aria-label]="section.label">
            <h3 class="text-muted-foreground py-1 text-[0.8125rem] font-semibold">
              {{ section.heading }}
            </h3>
            <ul class="grid grid-cols-2 gap-x-3">
              @for (item of section.items; track item.label) {
                <li>
                  <a
                    class="focus-visible:ring-ring/50 [&_ng-icon]:text-muted-foreground flex min-h-[46px] items-center gap-3 rounded-lg text-[0.9375rem] font-medium outline-none focus-visible:ring-3"
                    routerLinkActive="text-primary"
                    ariaCurrentWhenActive="page"
                    [routerLink]="item.link"
                  >
                    <ng-icon size="20" aria-hidden="true" [name]="item.icon" />
                    <span>{{ item.label }}</span>
                  </a>
                </li>
              }
            </ul>
          </nav>
        }

        <div class="flex flex-col gap-1 pt-2">
          @if (session.memberships().length > 1 || session.isInstanceAdmin()) {
            <app-company-switcher />
          }
          <app-user-menu />
        </div>
      </hlm-sheet-content>
    </hlm-sheet>
  `,
})
export class PhoneNav {
  private readonly current = inject(CurrentCompany);
  protected readonly session = inject(Session);
  protected readonly inbox = inject(InboxCounts);
  protected readonly app = inject(InstallApp);

  protected readonly tab =
    'text-muted-foreground focus-visible:ring-ring/50 flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-lg text-xs font-semibold outline-none focus-visible:ring-3';

  /** The "More" sheet is open. */
  protected readonly open = signal(false);

  protected readonly companyId = this.current.navTargetId;
  /** A Viewer starts no conversation (ADR-0077). */
  protected readonly worker = computed(() => mayWork(this.current.navAccess()));

  private readonly pages = computed(() => companyNav(this.current.navAccess()));
  protected readonly tabs = computed(() =>
    this.pages().flatMap((section) => section.items.filter((item) => TABS.includes(item.path))),
  );

  /** What "More" lists, by group: the pages without a place in the bar, and the instance's. */
  protected readonly sections = computed(() => {
    const companyId = this.companyId();
    const link = (item: NavItem) => ({ ...item, link: ['/c', companyId, item.path] });
    const company = companyId
      ? this.pages().map(({ label, items }) => ({
          label,
          heading: label,
          items: items.filter((item) => !TABS.includes(item.path)).map(link),
        }))
      : [];
    const instance = {
      label: 'Instance administration',
      heading: 'Instance admin',
      items: ADMIN_NAV.map((item) => ({ ...item, link: [item.path] })),
    };
    return this.session.isInstanceAdmin() ? [...company, instance] : company;
  });

  constructor() {
    inject(Router)
      .events.pipe(
        filter((event) => event instanceof NavigationStart),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.open.set(false));
  }
}
