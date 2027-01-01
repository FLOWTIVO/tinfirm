import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationStart, Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideCheck,
  lucideChevronRight,
  lucideChevronsUpDown,
  lucideEllipsis,
  lucidePlus,
  lucideShare,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { filter } from 'rxjs';
import { CurrentCompany } from '../core/current-company';
import { currentUrl } from '../core/current-url';
import { InboxCounts } from '../core/inbox-counts';
import { InstallApp } from '../core/install-app';
import { mayWork } from '../core/permissions';
import { PLACE_ICONS, type PlaceId, placeOf } from '../core/places';
import { Session } from '../core/session';
import { Panel } from '../shared/place/panel';
import { Tile } from '../shared/place/tile';
import { capitalised } from '../shared/words';
import { Companies, letterOf } from './companies';
import { Menu, type MenuItem } from './menu';

/** The places in the bar itself; the others are under "More". */
const IN_BAR: readonly PlaceId[] = ['inbox', 'conversations', 'agents'];

/**
 * The phone's navigation (ADR-0145, ADR-0146), in place of the sidebar: a bar at the bottom of the
 * screen with the inbox and its badge, the conversations, a new conversation, the agents, and "More",
 * a sheet with every other place, the reader's own pages, the company and the card that installs the
 * app.
 */
@Component({
  selector: 'app-phone-nav',
  imports: [RouterLink, NgIcon, NgTemplateOutlet, HlmButton, Panel, Tile],
  providers: [
    provideIcons({
      ...PLACE_ICONS,
      lucideCheck,
      lucideChevronRight,
      lucideChevronsUpDown,
      lucideEllipsis,
      lucidePlus,
      lucideShare,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'bg-background sticky bottom-0 z-20 block shrink-0 border-t' },
  template: `
    <nav class="flex h-16 items-center px-1.5" aria-label="Main" data-testid="phone-tabs">
      @for (item of tabs(); track item.place.id) {
        @if (item.place.id === 'agents' && worker()) {
          <a
            class="bg-primary text-primary-foreground focus-visible:ring-ring/50 mx-1.5 flex size-[50px] shrink-0 items-center justify-center rounded-full outline-none focus-visible:ring-3"
            aria-label="New conversation"
            data-testid="tab-new"
            [routerLink]="['/c', companyId(), 'conversations', 'new']"
          >
            <ng-icon name="lucidePlus" size="24" aria-hidden="true" />
          </a>
        }
        <a
          [class]="tab"
          [routerLink]="item.link"
          [attr.aria-current]="item.place.id === placeId() ? 'page' : null"
          [attr.data-nav]="item.place.id"
        >
          <span class="relative inline-flex">
            <ng-icon size="22" aria-hidden="true" [name]="item.place.icon" />
            @if (item.place.id === 'inbox' && inbox.needsYou(); as count) {
              <span
                class="bg-human text-human-foreground absolute -top-1.5 left-3 h-[18px] min-w-[18px] rounded-full px-1 text-center text-[0.6875rem] leading-[18px] font-semibold"
                data-testid="inbox-badge"
                aria-hidden="true"
                >{{ count > 99 ? '99+' : count }}</span
              >
            }
          </span>
          <span>{{ item.place.label }}</span>
          @if (item.place.id === 'inbox' && inbox.needsYou(); as count) {
            <span class="sr-only">, {{ count }} need you</span>
          }
        </a>
      }
      <button
        type="button"
        aria-haspopup="dialog"
        data-testid="tab-more"
        [class]="tab"
        [class.text-primary]="elsewhere()"
        (click)="open.set('more')"
      >
        <ng-icon name="lucideEllipsis" size="22" aria-hidden="true" />
        More
      </button>
    </nav>

    <app-panel
      heading="More"
      testId="more-sheet"
      [open]="open() === 'more'"
      (closed)="close('more')"
    >
      @if (app.way(); as way) {
        <section
          class="bg-secondary mb-2.5 flex flex-wrap items-center gap-3 rounded-[14px] px-3.5 py-3"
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

      @if (session.user(); as user) {
        <a
          class="bg-muted focus-visible:ring-ring/50 flex min-h-15 items-center gap-3 rounded-[14px] px-3 outline-none focus-visible:ring-3"
          data-testid="more-you"
          [routerLink]="youLink()"
          [attr.aria-current]="placeId() === 'you' ? 'page' : null"
        >
          <app-tile class="size-10!" [person]="user.displayName" />
          <span class="flex min-w-0 flex-1 flex-col">
            <span class="truncate text-[0.9375rem] leading-5 font-semibold">{{
              user.displayName
            }}</span>
            <span class="text-muted-foreground text-[0.8125rem] leading-[1.125rem]">{{
              youNote()
            }}</span>
          </span>
          <ng-container [ngTemplateOutlet]="arrow" />
        </a>
      }

      @for (group of more(); track group.id) {
        <nav [attr.aria-label]="group.label">
          <h3 class="text-muted-foreground mt-3 text-[0.8125rem] leading-[1.125rem] font-semibold">
            {{ group.label }}
          </h3>
          <ul>
            @for (item of group.items; track item.place.id) {
              <li>
                <a
                  class="focus-visible:ring-ring/50 flex min-h-[50px] items-center gap-3.5 rounded-lg outline-none focus-visible:ring-3"
                  [routerLink]="item.link"
                  [attr.aria-current]="item.place.id === placeId() ? 'page' : null"
                  [attr.data-nav]="item.place.id"
                >
                  <ng-icon
                    size="20"
                    class="text-muted-foreground shrink-0"
                    aria-hidden="true"
                    [name]="item.place.icon"
                  />
                  <span class="flex min-w-0 flex-1 flex-col">
                    <span class="text-[0.9375rem] leading-5 font-semibold">{{
                      item.place.label
                    }}</span>
                    <span
                      class="text-muted-foreground truncate text-[0.8125rem] leading-[1.125rem]"
                      >{{ item.place.note }}</span
                    >
                  </span>
                  <ng-container [ngTemplateOutlet]="arrow" />
                </a>
              </li>
            }
          </ul>
        </nav>
      }

      @if (companies.several()) {
        <div class="mt-2 border-t pt-1">
          <button
            type="button"
            class="focus-visible:ring-ring/50 flex min-h-12 w-full items-center gap-3 rounded-lg text-start text-[0.9375rem] outline-none focus-visible:ring-3"
            aria-haspopup="dialog"
            data-testid="more-company"
            (click)="open.set('companies')"
          >
            <span
              class="bg-primary text-primary-foreground flex size-8 shrink-0 items-center justify-center rounded-[10px] text-[0.8125rem] font-semibold"
              aria-hidden="true"
              >{{ letter() }}</span
            >
            <span class="min-w-0 flex-1 truncate font-semibold">{{ companies.name() }}</span>
            <span class="text-muted-foreground text-[0.8125rem]">{{ companies.role() }}</span>
            <span class="sr-only">&ngsp;Switch company</span>
            <ng-icon
              name="lucideChevronsUpDown"
              class="text-muted-foreground shrink-0"
              aria-hidden="true"
            />
          </button>
        </div>
      }
    </app-panel>

    <app-panel
      heading="Your companies"
      testId="companies-sheet"
      [open]="open() === 'companies'"
      (closed)="close('companies')"
    >
      <ul>
        @for (company of companies.all(); track company.membership.companyId) {
          <li>
            <button
              type="button"
              class="focus-visible:ring-ring/50 flex min-h-14 w-full items-center gap-3 rounded-lg text-start text-[0.9375rem] outline-none focus-visible:ring-3"
              [attr.aria-current]="company.current ? 'true' : null"
              (click)="open.set(null); companies.switchTo(company.membership)"
            >
              <span
                class="flex size-9 shrink-0 items-center justify-center rounded-[10px] text-[0.8125rem] font-semibold"
                aria-hidden="true"
                [class]="
                  company.current
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-secondary text-muted-foreground'
                "
                >{{ company.letter }}</span
              >
              <span class="min-w-0 flex-1 truncate font-semibold">{{ company.name }}</span>
              <span class="text-muted-foreground text-[0.8125rem]">{{ company.role }}</span>
              <span class="text-primary flex w-5 shrink-0">
                @if (company.current) {
                  <ng-icon name="lucideCheck" size="18" aria-label="current" />
                }
              </span>
            </button>
          </li>
        }
      </ul>
      @if (session.isInstanceAdmin()) {
        <button
          type="button"
          class="focus-visible:ring-ring/50 mt-2 flex min-h-14 w-full items-center gap-3.5 border-t pt-1.5 text-start outline-none focus-visible:ring-3"
          (click)="open.set(null); companies.openAll()"
        >
          <ng-icon
            name="lucideBuilding2"
            size="20"
            class="text-muted-foreground mx-2 shrink-0"
            aria-hidden="true"
          />
          <span class="flex flex-col">
            <span class="text-[0.9375rem] leading-5 font-semibold">All companies</span>
            <span class="text-muted-foreground text-[0.8125rem] leading-[1.125rem]"
              >For who runs this Tinfirm</span
            >
          </span>
        </button>
      }
    </app-panel>

    <ng-template #arrow>
      <ng-icon
        name="lucideChevronRight"
        size="18"
        class="text-muted-foreground shrink-0"
        aria-hidden="true"
      />
    </ng-template>
  `,
})
export class PhoneNav {
  private readonly current = inject(CurrentCompany);
  private readonly menu = inject(Menu);
  protected readonly session = inject(Session);
  protected readonly inbox = inject(InboxCounts);
  protected readonly app = inject(InstallApp);
  protected readonly companies = inject(Companies);
  protected readonly letter = computed(() => letterOf(this.companies.name()));

  protected readonly tab =
    'text-muted-foreground aria-[current=page]:text-primary focus-visible:ring-ring/50 flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-lg text-xs font-semibold outline-none focus-visible:ring-3';

  /** The sheet that is open. */
  protected readonly open = signal<'more' | 'companies' | null>(null);

  protected readonly companyId = this.current.navTargetId;
  /** A Viewer starts no conversation (ADR-0077). */
  protected readonly worker = computed(() => mayWork(this.current.navAccess()));

  private readonly url = currentUrl();
  protected readonly placeId = computed(() => placeOf(this.url())?.place.id);
  /** The page shown is one of a place under "More". */
  protected readonly elsewhere = computed(() => {
    const id = this.placeId();
    return !!id && !IN_BAR.includes(id);
  });

  private readonly inBar = (item: MenuItem) => IN_BAR.includes(item.place.id);
  protected readonly tabs = computed(() =>
    this.menu.groups().flatMap((group) => group.items.filter(this.inBar)),
  );
  /** What "More" lists, by group: the places without one in the bar. */
  protected readonly more = computed(() =>
    this.menu.groups().map((group) => ({
      ...group,
      items: group.items
        .filter((item) => !this.inBar(item))
        .map((item) => ({ ...item, link: item.place.phone ? [item.place.phone] : item.link })),
    })),
  );
  protected readonly youLink = this.menu.youLink;
  /** What is under the reader's name: a Viewer has no accounts. */
  protected readonly youNote = computed(() => capitalised(this.menu.youNote()));

  constructor() {
    inject(Router)
      .events.pipe(
        filter((event) => event instanceof NavigationStart),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.open.set(null));
  }

  /** A sheet that closes as the other one opens does not close that one. */
  protected close(sheet: 'more' | 'companies'): void {
    if (this.open() === sheet) this.open.set(null);
  }
}
