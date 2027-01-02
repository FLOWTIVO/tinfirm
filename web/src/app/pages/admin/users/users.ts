import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideSearchX, lucideUserPlus } from '@ng-icons/lucide';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { Api } from '../../../api/generated/api';
import { listUsers } from '../../../api/generated/functions';
import type { User } from '../../../api/generated/models';
import { pagedResource } from '../../../core/paged-resource';
import { Session } from '../../../core/session';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { LoadMore } from '../../../shared/load-more';
import { ROWS } from '../../../shared/place/rows';
import { SearchBox } from '../../../shared/place/search-box';
import { lowered } from '../../../shared/words';
import { INSTANCE } from '../instance-page';
import { lastSignIn, matchesUser, SIGN_IN_LABELS, usersLine } from '../instance-view';
import { NewUserPanel } from './new-user-panel';
import { UserPanel } from './user-panel';
import { UserPasswordPanel } from './user-password-panel';

const PAGE_SIZE = 100;

/**
 * Instance › Users: everyone with an account on this Tinfirm, how they sign in and when they last
 * did. One opens in a panel with what an instance admin may do about them.
 */
@Component({
  selector: 'app-users',
  imports: [
    ErrorState,
    HlmBadge,
    HlmButton,
    HlmEmptyImports,
    INSTANCE,
    ListSkeleton,
    LoadMore,
    NewUserPanel,
    NgIcon,
    ROWS,
    SearchBox,
    UserPanel,
    UserPasswordPanel,
  ],
  providers: [provideIcons({ lucideSearchX, lucideUserPlus })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-instance-page heading="Users" [note]="counted()">
      <button
        instanceActions
        hlmBtn
        type="button"
        class="max-md:text-foreground max-md:size-11 max-md:border-transparent max-md:bg-transparent max-md:p-0 max-md:text-xl max-md:shadow-none"
        aria-haspopup="dialog"
        data-testid="new-user"
        (click)="creating.set(true)"
      >
        <ng-icon name="lucideUserPlus" aria-hidden="true" />
        <span class="max-md:sr-only">New user</span>
      </button>
      <app-search-box
        instanceBar
        class="w-full md:w-64"
        label="Find a person"
        testId="user-search"
        [(value)]="query"
      />

      @if (users.firstLoad()) {
        <app-list-skeleton [rows]="5" />
      } @else if (users.failed()) {
        <app-error-state
          class="block max-md:p-4"
          [error]="users.error()"
          heading="Couldn’t load the users"
          (retry)="users.retry()"
        />
      } @else {
        <app-sheet data-testid="user-list">
          <ul class="divide-y" aria-label="Users of this instance">
            @for (user of shown(); track user.id) {
              <li [attr.data-testid]="'user-' + user.email">
                <button
                  app-setting
                  type="button"
                  class="min-h-16 gap-3!"
                  aria-haspopup="dialog"
                  [class.text-muted-foreground]="!user.active"
                  [name]="user.displayName + (user.id === myId() ? ' (you)' : '')"
                  [opens]="false"
                  (click)="open(user)"
                >
                  <app-tile settingLead [person]="user.displayName" [off]="!user.active" />
                  <span settingValue class="@2xl:hidden"
                    >{{ signsIn[user.authSource] }} · {{ lowered(last(user)) }}</span
                  >
                  <span settingValue class="hidden @2xl:inline">{{ user.email }}</span>
                  <span
                    settingEnd
                    class="flex shrink-0 items-center text-[0.8125rem] @2xl:grid @2xl:grid-cols-[8.5rem_8rem_10rem]"
                  >
                    <span>
                      @if (!user.active) {
                        <span hlmBadge variant="secondary">Deactivated</span>
                      } @else if (user.instanceAdmin) {
                        <span hlmBadge variant="secondary">Admin</span>
                      }
                    </span>
                    <span class="text-muted-foreground hidden @2xl:inline">{{
                      signsIn[user.authSource]
                    }}</span>
                    <span class="text-muted-foreground hidden text-end @2xl:inline">{{
                      last(user)
                    }}</span>
                  </span>
                </button>
              </li>
            } @empty {
              <li>
                <div hlmEmpty data-testid="no-user-matches">
                  <div hlmEmptyHeader>
                    <div hlmEmptyMedia variant="icon">
                      <ng-icon name="lucideSearchX" aria-hidden="true" />
                    </div>
                    <div hlmEmptyTitle>No user matches “{{ query().trim() }}”</div>
                  </div>
                  <div hlmEmptyContent>
                    <button hlmBtn variant="outline" type="button" (click)="query.set('')">
                      Show everyone
                    </button>
                  </div>
                </div>
              </li>
            }
          </ul>
        </app-sheet>
        @if (users.moreFailed()) {
          <app-error-state
            class="block max-md:p-4"
            [error]="users.error()"
            heading="Couldn’t load more"
            (retry)="users.retry()"
          />
        } @else if (users.hasMore()) {
          <div class="flex justify-center max-md:py-3"><app-load-more [list]="users" /></div>
        }
      }
    </app-instance-page>

    <app-user-panel
      [open]="opened()"
      [user]="chosen()"
      (changed)="replace($event)"
      (password)="opened.set(false); settingPassword.set(true)"
      (closed)="opened.set(false)"
    />
    <app-user-password-panel
      [open]="settingPassword()"
      [user]="chosen()"
      (closed)="settingPassword.set(false)"
    />
    <app-new-user-panel
      [open]="creating()"
      (created)="users.refresh()"
      (closed)="creating.set(false)"
    />
  `,
})
export class Users {
  private readonly api = inject(Api);
  private readonly session = inject(Session);

  protected readonly signsIn = SIGN_IN_LABELS;
  protected readonly lowered = lowered;
  protected readonly myId = computed(() => this.session.user()?.id);

  protected readonly users = pagedResource<User, true>({
    params: () => true,
    load: (_, cursor) => this.api.invoke(listUsers, { limit: PAGE_SIZE, cursor }),
  });
  protected readonly counted = computed(() =>
    this.users.firstLoad() || this.users.failed()
      ? ''
      : usersLine(this.users.items(), this.users.hasMore()),
  );

  protected readonly query = signal('');
  protected readonly shown = computed(() =>
    this.users.items().filter((user) => matchesUser(user, this.query())),
  );

  /** The user whose panel is open, or was last. */
  protected readonly chosen = signal<User | null>(null);
  protected readonly opened = signal(false);
  protected readonly settingPassword = signal(false);
  protected readonly creating = signal(false);

  protected last(user: User): string {
    return lastSignIn(user.lastLoginAt);
  }

  protected open(user: User): void {
    this.chosen.set(user);
    this.opened.set(true);
  }

  protected replace(user: User): void {
    this.chosen.set(user);
    this.users.update((items) => items.map((u) => (u.id === user.id ? user : u)));
  }
}
