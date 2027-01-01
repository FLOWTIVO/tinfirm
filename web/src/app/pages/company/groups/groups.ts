import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  untracked,
} from '@angular/core';
import { Router, RouterLink, RouterOutlet } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePlus, lucideUsersRound } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import type { Group, GroupSummary } from '../../../api/generated/models';
import { CurrentCompany } from '../../../core/current-company';
import { listAndPage } from '../../../core/list-and-page';
import { mediaQuery, PHONE_SCREEN } from '../../../core/media-query';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { LoadMore } from '../../../shared/load-more';
import { ListAndPageFrame } from '../../../shared/place/list-and-page-frame';
import { PlacePage } from '../../../shared/place/place-page';
import { ROWS } from '../../../shared/place/rows';
import { plural } from '../../../shared/words';
import { MembersData } from '../members/members-data';
import { GroupFormPanel } from './group-form-panel';
import { GroupUsages, usageSummary } from './group-usage';

/** How many faces a group's row stacks before "+2". */
const FACES = 4;

/**
 * People › Groups (ADR-0146): the named sets of members (ADR-0049 §2) that agents are shared with,
 * grants lend systems' credentials to, and service accounts name as their users. A row says how
 * many people it has and what they share by it; a group opens as a page beside the list.
 * `?open=new` opens the form of a new one.
 */
@Component({
  selector: 'app-groups',
  imports: [
    ErrorState,
    GroupFormPanel,
    HlmButton,
    HlmEmptyImports,
    ListAndPageFrame,
    ListSkeleton,
    LoadMore,
    NgIcon,
    PlacePage,
    ROWS,
    RouterLink,
    RouterOutlet,
  ],
  providers: [GroupUsages, MembersData, provideIcons({ lucidePlus, lucideUsersRound })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-list-and-page [at]="at">
      <app-place-page
        list
        id="people"
        [heading]="beside() ? 'Groups' : undefined"
        [beside]="beside()"
        [needs]="data.needs()"
      >
        <button
          pageActions
          hlmBtn
          type="button"
          aria-haspopup="dialog"
          data-testid="new-group"
          [variant]="beside() ? 'ghost' : 'default'"
          [class]="
            beside()
              ? 'size-9 p-0 text-lg'
              : 'max-md:text-foreground max-md:size-11 max-md:bg-transparent max-md:p-0 max-md:text-xl'
          "
          (click)="show('new')"
        >
          <ng-icon name="lucidePlus" aria-hidden="true" />
          <span [class]="beside() ? 'sr-only' : 'max-md:sr-only'">New group</span>
        </button>

        @if (groups.firstLoad()) {
          <app-list-skeleton [rows]="3" />
        } @else if (groups.failed()) {
          <app-error-state
            class="block max-md:p-4"
            [error]="groups.error()"
            heading="Couldn’t load the groups"
            (retry)="groups.retry()"
          />
        } @else if (groups.empty()) {
          <app-sheet>
            <div hlmEmpty>
              <div hlmEmptyHeader>
                <div hlmEmptyMedia variant="icon">
                  <ng-icon name="lucideUsersRound" aria-hidden="true" />
                </div>
                <div hlmEmptyTitle>No group yet</div>
                <p hlmEmptyDescription>
                  Share an agent or a credential with people at once: put them in a group.
                </p>
              </div>
            </div>
          </app-sheet>
        } @else {
          <app-sheet style="--row-note: 15rem; --row-meta: 15rem">
            <ul class="divide-y" aria-label="Groups" data-testid="group-list">
              @for (group of groups.items(); track group.id) {
                <li [attr.data-group]="group.name">
                  <a
                    app-row
                    [heading]="group.name"
                    [selected]="beside() && at.openId() === group.id"
                    [routerLink]="['/c', current.id(), 'groups', group.id]"
                  >
                    <app-tile rowLead icon="lucideUsersRound" />
                    <span rowOver class="hidden @2xl:inline">{{
                      group.description || 'No description'
                    }}</span>
                    <span rowNote class="@2xl:hidden" data-testid="group-words"
                      >{{ people(group) }}{{ uses(group) && ' · ' + uses(group) }}</span
                    >
                    <span
                      rowNote
                      class="hidden items-center @2xl:grid @2xl:grid-cols-[9rem_minmax(0,1fr)]"
                    >
                      <span class="flex ps-1.5" aria-hidden="true">
                        @for (face of faces(group).shown; track face.userId) {
                          <app-tile
                            class="border-card -ms-1.5 size-8! border-2 text-[0.6875rem]!"
                            [person]="face.displayName"
                          />
                        }
                        @if (faces(group).more; as more) {
                          <span class="ms-1.5 self-center font-mono text-xs">+{{ more }}</span>
                        }
                      </span>
                      <span>{{ people(group) }}</span>
                    </span>
                    <span rowMeta>{{ uses(group) }}</span>
                  </a>
                </li>
              }
            </ul>
          </app-sheet>
          @if (groups.moreFailed()) {
            <app-error-state
              class="block max-md:p-4"
              [error]="groups.error()"
              heading="Couldn’t load more"
              (retry)="groups.retry()"
            />
          } @else if (groups.hasMore()) {
            <div class="flex justify-center max-md:py-3">
              <app-load-more [list]="groups" />
            </div>
          }
        }
      </app-place-page>
      <router-outlet />
    </app-list-and-page>

    <app-group-form-panel
      [open]="open() === 'new'"
      [group]="null"
      (closed)="show(null)"
      (saved)="created($event)"
    />
  `,
})
export class Groups {
  private readonly router = inject(Router);
  protected readonly current = inject(CurrentCompany);
  protected readonly data = inject(MembersData);
  private readonly usages = inject(GroupUsages);

  /** From the query: `new` opens the form of a new group. */
  readonly open = input<string>();

  protected readonly groups = this.data.groups;
  protected readonly at = listAndPage('groupId');
  protected readonly beside = computed(() => !!this.at.openId() && this.at.beside());
  private readonly phone = mediaQuery(PHONE_SCREEN);

  constructor() {
    effect(() => {
      if (!this.at.seen()) return;
      const phone = this.phone();
      untracked(() => {
        this.usages.wantAll();
        // The faces of a group show on a wider screen only.
        if (!phone) this.data.wantGroupDetails();
      });
    });
  }

  protected people(group: GroupSummary): string {
    return plural(group.memberCount, 'person', 'people');
  }

  /** What the group shares; empty until it is read. */
  protected uses(group: GroupSummary): string {
    const read = this.usages.usage.of(group.id);
    if (read?.error) return 'Couldn’t read what it may use';
    return read?.value ? usageSummary(read.value) : '';
  }

  protected faces(group: GroupSummary) {
    const members = this.data.groupOf(group.id)?.members ?? [];
    return { shown: members.slice(0, FACES), more: Math.max(0, members.length - FACES) };
  }

  protected show(open: 'new' | null): void {
    void this.router.navigate([], {
      queryParams: { open },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  protected created(group: Group): void {
    void this.router.navigate(['/c', this.current.id(), 'groups', group.id]);
  }
}
