import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronDown, lucideSearchX, lucideUserPlus } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { CurrentCompany } from '../../../core/current-company';
import { LicenceState } from '../../../core/licence';
import { listAndPage } from '../../../core/list-and-page';
import { ROLE_LABELS } from '../../../core/permissions';
import { Session } from '../../../core/session';
import { ErrorState } from '../../../shared/error-state';
import { seatsFull, seatsLine } from '../../../shared/licence-labels';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { LoadMore } from '../../../shared/load-more';
import { Tick } from '../../../shared/place/choice';
import { ListAndPageFrame } from '../../../shared/place/list-and-page-frame';
import { Panel } from '../../../shared/place/panel';
import { PlacePage } from '../../../shared/place/place-page';
import { ROWS } from '../../../shared/place/rows';
import { SearchBox } from '../../../shared/place/search-box';
import { plural } from '../../../shared/words';
import { AddMemberPanel } from './add-member-panel';
import { MembersData } from './members-data';
import {
  addedOn,
  emptyTitle,
  filterCounts,
  MEMBER_FILTERS,
  type MemberFilter,
  matchesMember,
  memberWords,
} from './members-view';

/**
 * People › Members (ADR-0146): who is in the company, as what (CONVENTIONS §6), and whether
 * something of theirs needs attention; searched, and filtered by role. A member opens as a page
 * beside the list. Someone new is an existing user of this Tinfirm, added by their email.
 */
@Component({
  selector: 'app-members',
  imports: [
    AddMemberPanel,
    ErrorState,
    HlmButton,
    HlmEmptyImports,
    ListAndPageFrame,
    ListSkeleton,
    LoadMore,
    NgIcon,
    Panel,
    PlacePage,
    ROWS,
    RouterLink,
    RouterOutlet,
    SearchBox,
    Tick,
  ],
  providers: [MembersData, provideIcons({ lucideChevronDown, lucideSearchX, lucideUserPlus })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-list-and-page [at]="at">
      <app-place-page
        list
        id="people"
        [heading]="beside() ? 'Members' : undefined"
        [beside]="beside()"
        [needs]="data.needs()"
      >
        @if (data.canManage()) {
          <button
            pageActions
            hlmBtn
            type="button"
            aria-haspopup="dialog"
            data-testid="add-member"
            [variant]="beside() ? 'ghost' : 'default'"
            [class]="
              beside()
                ? 'size-9 p-0 text-lg'
                : 'max-md:text-foreground max-md:size-11 max-md:bg-transparent max-md:p-0 max-md:text-xl'
            "
            (click)="adding.set(true)"
          >
            <ng-icon name="lucideUserPlus" aria-hidden="true" />
            <span [class]="beside() ? 'sr-only' : 'max-md:sr-only'">Add a member</span>
          </button>
        }
        <div
          pageBar
          class="flex min-w-0 flex-1 items-center gap-2"
          [class.hidden]="members.failed()"
        >
          <app-search-box
            class="min-w-0 flex-1"
            label="Find a person"
            testId="member-search"
            [class]="beside() ? '' : 'md:max-w-64'"
            [(value)]="query"
          />
          @if (!beside()) {
            <button
              hlmBtn
              variant="outline"
              type="button"
              class="max-md:h-11"
              aria-haspopup="dialog"
              data-testid="member-filter"
              (click)="filtering.set(true)"
            >
              {{ filterLabel() }}
              <ng-icon name="lucideChevronDown" class="text-muted-foreground" aria-hidden="true" />
            </button>
            <p class="text-muted-foreground ms-auto text-sm max-md:hidden">{{ counted() }}</p>
          }
        </div>

        @if (members.firstLoad()) {
          <app-list-skeleton [rows]="5" />
        } @else if (members.failed()) {
          <app-error-state
            class="block max-md:p-4"
            [error]="members.error()"
            heading="Couldn’t load the members"
            (retry)="members.retry()"
          />
        } @else {
          @if (!beside()) {
            <p
              class="text-muted-foreground px-4 py-2.5 text-[0.8125rem] leading-[1.125rem] max-md:border-b md:hidden"
              data-testid="seat-count"
            >
              {{ counted() }}
            </p>
          }
          <app-sheet
            data-testid="member-list"
            style="--row-note: minmax(0, 24rem); --row-meta: 9rem"
          >
            <ul class="divide-y" aria-label="Members">
              @for (item of shown(); track item.member.userId) {
                @let m = item.member;
                <li [attr.data-testid]="'member-' + m.email">
                  <a
                    app-row
                    [heading]="m.displayName"
                    [off]="m.suspended"
                    [selected]="beside() && at.openId() === m.userId"
                    [routerLink]="['/c', current.id(), 'members', m.userId]"
                  >
                    <app-tile rowLead [person]="m.displayName" [off]="m.suspended" />
                    @if (m.userId === myId()) {
                      <ng-container rowTag>(you)</ng-container>
                    }
                    <span rowOver class="hidden @2xl:inline">{{ m.email }}</span>
                    <span rowNote class="@2xl:hidden" data-testid="member-words">
                      {{ roles[m.role] }}
                      @if (item.words.text) {
                        ·
                        @if (item.stated) {
                          <app-state [tone]="item.words.tone">{{ item.words.text }}</app-state>
                        } @else {
                          {{ item.words.text }}
                        }
                      }
                    </span>
                    <span
                      rowNote
                      class="hidden w-full items-center @2xl:grid @2xl:grid-cols-[7.5rem_minmax(0,1fr)]"
                    >
                      <span class="text-foreground">{{ roles[m.role] }}</span>
                      <span class="truncate">
                        @if (item.stated) {
                          <app-state [tone]="item.words.tone">{{ item.words.text }}</app-state>
                        } @else {
                          {{ item.words.text }}
                        }
                      </span>
                    </span>
                    <span rowMeta>Since {{ added(m.addedAt) }}</span>
                  </a>
                </li>
              } @empty {
                <li>
                  <div hlmEmpty data-testid="members-filtered-empty">
                    <div hlmEmptyHeader>
                      <div hlmEmptyMedia variant="icon">
                        <ng-icon name="lucideSearchX" aria-hidden="true" />
                      </div>
                      <div hlmEmptyTitle>{{ emptyTitle() }}</div>
                    </div>
                    <div hlmEmptyContent>
                      <button hlmBtn variant="outline" type="button" (click)="showEveryone()">
                        Show everyone
                      </button>
                    </div>
                  </div>
                </li>
              }
            </ul>
          </app-sheet>
          @if (members.moreFailed()) {
            <app-error-state
              class="block max-md:p-4"
              [error]="members.error()"
              heading="Couldn’t load more"
              (retry)="members.retry()"
            />
          } @else if (members.hasMore()) {
            <div class="flex justify-center max-md:py-3">
              <app-load-more [list]="members" />
            </div>
          }
          @if (!beside() && seatsNote(); as note) {
            <p
              class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty max-md:border-t max-md:px-4 max-md:py-3"
              data-testid="seats-note"
            >
              {{ note }}
            </p>
          }
        }
      </app-place-page>
      <router-outlet />
    </app-list-and-page>

    <app-panel
      heading="Show"
      width="narrow"
      testId="member-filters"
      [open]="filtering()"
      (closed)="filtering.set(false)"
    >
      <div class="divide-y" role="radiogroup" aria-label="Show">
        @for (f of filters; track f.value) {
          <label app-tick [name]="f.label" [count]="counts()[f.value]">
            <input
              type="radio"
              name="member-filter"
              [value]="f.value"
              [attr.data-testid]="'filter-' + f.value"
              [checked]="filter() === f.value"
              (click)="show(f.value)"
            />
          </label>
        }
      </div>
    </app-panel>

    <app-add-member-panel
      [open]="adding()"
      [noSeatLeft]="noSeatLeft()"
      (closed)="adding.set(false)"
    />
  `,
})
export class Members {
  protected readonly current = inject(CurrentCompany);
  private readonly session = inject(Session);
  private readonly licence = inject(LicenceState);
  protected readonly data = inject(MembersData);

  protected readonly roles = ROLE_LABELS;
  protected readonly added = addedOn;
  protected readonly members = this.data.members;
  protected readonly myId = computed(() => this.session.user()?.id);

  protected readonly at = listAndPage('userId');
  protected readonly beside = computed(() => !!this.at.openId() && this.at.beside());

  constructor() {
    // A member's page opened by its address reads that member alone.
    effect(() => {
      if (this.at.seen()) untracked(() => this.data.wantAccounts());
    });
  }

  // --- Seats (ADR-0077) ---------------------------------------------------------------------------

  /** The instance's seats, counted across its companies; null until the licence is read. */
  private readonly seats = computed(() => this.licence.value()?.seats ?? null);
  /** Every seat taken: an Owner, Admin or Member more is refused (`409 SEATS_EXHAUSTED`). */
  protected readonly noSeatLeft = computed(() => {
    const seats = this.seats();
    return !!seats && seatsFull(seats);
  });
  /** "6 people · 5 of 20 seats used"; "100+" while more are to load. */
  protected readonly counted = computed(() => {
    const count = this.members.items().length;
    const people = this.members.hasMore() ? `${count}+ people` : plural(count, 'person', 'people');
    const seats = this.seats();
    return seats ? `${people} · ${seatsLine(seats)}` : people;
  });
  protected readonly seatsNote = computed(() => {
    if (this.seats()?.licensed == null) return '';
    return this.noSeatLeft()
      ? 'Every seat of this instance is taken. New people join as Viewers, who hold none, until one is free.'
      : 'Owners, Admins and Members of every company here hold a seat each. Viewers hold none.';
  });

  // --- Search and filter --------------------------------------------------------------------------

  protected readonly filters = MEMBER_FILTERS;
  protected readonly filter = signal<MemberFilter>('all');
  protected readonly filtering = signal(false);
  protected readonly query = signal('');
  protected readonly counts = computed(() => filterCounts(this.members.items()));
  protected readonly filterLabel = computed(
    () => MEMBER_FILTERS.find((f) => f.value === this.filter())!.label,
  );
  protected readonly emptyTitle = computed(() => emptyTitle(this.filter(), this.query()));
  protected readonly shown = computed(() =>
    this.members
      .items()
      .filter((member) => matchesMember(member, this.filter(), this.query()))
      .map((member) => {
        const accounts = this.data.accounts.of(member.userId);
        const words = memberWords(member, accounts?.value ?? null, !!accounts?.error);
        return { member, words, stated: member.suspended || words.tone !== 'muted' };
      }),
  );

  protected show(filter: MemberFilter): void {
    this.filter.set(filter);
    this.filtering.set(false);
  }

  protected showEveryone(): void {
    this.filter.set('all');
    this.query.set('');
  }

  protected readonly adding = signal(false);
}
