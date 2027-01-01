import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  resource,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { provideIcons } from '@ng-icons/core';
import {
  lucideCirclePause,
  lucideCirclePlay,
  lucideUserCog,
  lucideUserMinus,
  lucideUsers,
  lucideWallet,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { getPrincipalModelAccess, resumeMember } from '../../../api/generated/functions';
import type { Member } from '../../../api/generated/models';
import { CurrentCompany } from '../../../core/current-company';
import { mediaQuery, THREE_COLUMNS } from '../../../core/media-query';
import { Notify } from '../../../core/notify';
import { can, canModifyMember, isBreakGlass, ROLE_LABELS } from '../../../core/permissions';
import { Session } from '../../../core/session';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { ActionsMenu, type MenuAction } from '../../../shared/place/actions-menu';
import { Notice } from '../../../shared/place/notice';
import { ROWS } from '../../../shared/place/rows';
import { THING } from '../../../shared/place/thing-page';
import { SYSTEM_ICON, SYSTEM_ICON_SET, SYSTEM_KIND_ICONS } from '../../../shared/system-icons';
import { MemberGroupsPanel } from './member-groups-panel';
import { MemberRolePanel } from './member-role-panel';
import { MembersData } from './members-data';
import { accountStatus, addedOn, budgetWords, isChatAccount, managedBy } from './members-view';
import { RemoveMemberPanel } from './remove-member-panel';
import { SuspendMemberPanel, suspensionMessages } from './suspend-member-panel';
import { UnlinkChat } from './unlink-chat';

/**
 * People › Members › one member (ADR-0146): their role, budget and groups, each with how it stands
 * and a way to change it, and their accounts per system (status only, I4). Suspend and Remove are
 * behind the three dots; each says what it does before it does it. What may not be changed says why
 * in its place: the only owner keeps their role, and only an owner changes an owner.
 */
@Component({
  selector: 'app-member-page',
  imports: [
    ActionsMenu,
    ErrorState,
    HlmButton,
    HlmSpinner,
    ListSkeleton,
    MemberGroupsPanel,
    MemberRolePanel,
    Notice,
    ROWS,
    RemoveMemberPanel,
    RouterLink,
    SuspendMemberPanel,
    THING,
    UnlinkChat,
  ],
  providers: [
    provideIcons({
      ...SYSTEM_ICON_SET,
      lucideCirclePause,
      lucideCirclePlay,
      lucideUserCog,
      lucideUserMinus,
      lucideUsers,
      lucideWallet,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-thing-page
      backLabel="members"
      [heading]="member()?.displayName ?? 'Member'"
      [back]="['/c', current.id(), 'members']"
      [beside]="beside()"
    >
      @if (member(); as m) {
        <app-tile thingLead [person]="m.displayName" [off]="m.suspended" />
      }
      @if (member(); as m) {
        <span thingState class="truncate">{{ m.email }} · since {{ added(m.addedAt) }}</span>
      }
      <app-actions-menu
        thingActions
        testId="member-actions"
        [actions]="actions()"
        [heading]="member()?.displayName ?? ''"
        [busy]="resuming()"
        (picked)="act($event)"
      />
      @if (member(); as m) {
        <div class="flex max-w-2xl flex-col md:gap-4 md:p-5">
          @if (m.suspended) {
            <app-notice
              class="max-md:m-4"
              tone="muted"
              brief
              heading="Suspended"
              data-testid="member-suspended"
            >
              Nothing acts or pays as {{ m.displayName }} until resumed.
              @if (!locked()) {
                <button
                  noticeAction
                  hlmBtn
                  variant="outline"
                  type="button"
                  data-testid="resume-member"
                  [disabled]="resuming()"
                  (click)="resume()"
                >
                  @if (resuming()) {
                    <hlm-spinner aria-hidden="true" />
                  }
                  Resume
                </button>
              }
            </app-notice>
          }
          <app-sheet>
            <ul class="divide-y" [attr.aria-label]="'About ' + m.displayName">
              <li>
                @if (roleLock(); as why) {
                  <div
                    app-setting
                    wrap
                    icon="lucideUserCog"
                    name="Role"
                    data-testid="member-role"
                    [value]="roles[m.role] + '. ' + why"
                    [opens]="false"
                  ></div>
                } @else {
                  <button
                    app-setting
                    type="button"
                    icon="lucideUserCog"
                    name="Role"
                    aria-haspopup="dialog"
                    data-testid="member-role"
                    [value]="roleValue()"
                    (click)="open.set('role')"
                  ></button>
                }
              </li>
              @if (m.principalId; as principalId) {
                <li>
                  @if (budget.error()) {
                    <div
                      app-setting
                      icon="lucideWallet"
                      name="Budget"
                      value="Couldn’t read the budget"
                      data-testid="member-budget"
                      [opens]="false"
                    >
                      <button
                        settingEnd
                        hlmBtn
                        variant="outline"
                        size="sm"
                        type="button"
                        (click)="budget.reload()"
                      >
                        Try again
                      </button>
                    </div>
                  } @else {
                    <a
                      app-setting
                      icon="lucideWallet"
                      name="Budget"
                      data-testid="member-budget"
                      [value]="budgetText().text"
                      [tone]="budgetText().tone"
                      [routerLink]="['/c', current.id(), 'budgets']"
                      [queryParams]="{ open: principalId }"
                    ></a>
                  }
                </li>
              }
              @if (data.canManageGroups()) {
                <li>
                  <button
                    app-setting
                    type="button"
                    icon="lucideUsers"
                    name="Groups"
                    aria-haspopup="dialog"
                    data-testid="member-groups"
                    [value]="groupsText()"
                    (click)="open.set('groups')"
                  ></button>
                </li>
              }
            </ul>
          </app-sheet>
          @if (data.canManage()) {
            <app-sheet class="max-md:border-t">
              @if (accounts(); as read) {
                @if (read.error) {
                  <app-error-state
                    class="block p-4"
                    [error]="read.error"
                    [heading]="'Couldn’t load the accounts of ' + m.displayName"
                    (retry)="readAccounts()"
                  />
                } @else if (read.value; as items) {
                  <app-row-group heading="Accounts" [count]="items.length">
                    @for (account of items; track account.systemId) {
                      @let status = statusOf(account);
                      <li>
                        <div
                          app-setting
                          [name]="account.systemName"
                          [opens]="false"
                          [attr.data-testid]="'member-account-' + account.systemName"
                        >
                          <app-tile
                            settingLead
                            [icon]="account.systemKind ? icons[account.systemKind] : otherIcon"
                          />
                          <span settingValue class="text-muted-foreground">
                            @if (status.tone === 'muted') {
                              {{ status.text }}
                            } @else {
                              <app-state [tone]="status.tone">{{ status.text }}</app-state>
                            }
                          </span>
                          @if (isChat(account)) {
                            <app-unlink-chat
                              settingEnd
                              [userId]="m.userId"
                              [name]="m.displayName"
                              [account]="account"
                              (removed)="readAccounts()"
                            />
                          }
                        </div>
                      </li>
                    } @empty {
                      <li
                        class="text-muted-foreground px-4 py-3 text-sm"
                        data-testid="no-member-accounts"
                      >
                        No account on a company system yet
                      </li>
                    }
                  </app-row-group>
                } @else {
                  <app-list-skeleton [rows]="2" />
                }
              }
            </app-sheet>
            <p
              class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty max-md:border-t max-md:px-4 max-md:py-3"
            >
              @if (self()) {
                You connect and disconnect yours in
                <a
                  class="text-primary font-semibold underline-offset-4 hover:underline"
                  [routerLink]="['/c', current.id(), 'accounts']"
                  >your accounts</a
                >.
              } @else {
                Only {{ m.displayName }} connects and disconnects these. You see their state, never
                who they are there.
              }
            </p>
          }
        </div>
      } @else if (data.members.failed() || data.members.moreFailed()) {
        <app-error-state
          class="block p-4"
          [error]="data.members.error()"
          heading="Couldn’t load the member"
          (retry)="data.members.retry()"
        />
      } @else if (missing()) {
        <p class="text-muted-foreground p-4 text-sm md:p-5" data-testid="member-missing">
          Nobody here is a member with this address. They may have left:
          <a
            class="text-primary font-semibold underline-offset-4 hover:underline"
            [routerLink]="['/c', current.id(), 'left']"
            >see who left</a
          >.
        </p>
      } @else {
        <app-list-skeleton class="block md:p-5" [rows]="3" />
      }
    </app-thing-page>

    @if (member(); as m) {
      <app-member-role-panel
        [open]="open() === 'role'"
        [member]="m"
        [onlyOwner]="m.userId === data.onlyOwner()"
        (closed)="open.set(null)"
      />
      <app-member-groups-panel
        [open]="open() === 'groups'"
        [member]="m"
        (closed)="open.set(null)"
      />
      <app-suspend-member-panel
        [open]="open() === 'suspend'"
        [member]="m"
        (closed)="open.set(null)"
      />
      <app-remove-member-panel
        [open]="open() === 'remove'"
        [member]="m"
        [self]="self()"
        (closed)="open.set(null)"
      />
    }
  `,
})
export class MemberPage {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly session = inject(Session);
  protected readonly current = inject(CurrentCompany);
  protected readonly data = inject(MembersData);

  /** From the route. */
  readonly userId = input.required<string>();

  protected readonly beside = mediaQuery(THREE_COLUMNS);
  protected readonly roles = ROLE_LABELS;
  protected readonly added = addedOn;
  protected readonly statusOf = accountStatus;
  protected readonly isChat = isChatAccount;
  protected readonly icons = SYSTEM_KIND_ICONS;
  protected readonly otherIcon = SYSTEM_ICON;

  protected readonly member = computed<Member | null>(
    () => this.data.members.items().find((m) => m.userId === this.userId()) ?? null,
  );
  protected readonly missing = computed(
    () => !this.member() && !this.data.members.firstLoad() && !this.data.members.hasMore(),
  );
  protected readonly self = computed(() => this.userId() === this.session.user()?.id);
  protected readonly open = signal<'role' | 'groups' | 'suspend' | 'remove' | null>(null);

  constructor() {
    // Opening a member reads their accounts and every group's members again.
    effect(() => {
      const userId = this.userId();
      untracked(() => {
        this.open.set(null);
        this.data.seek(userId);
        if (this.accounts()) this.readAccounts();
        if (this.data.canManageGroups()) this.data.wantGroupDetails();
      });
    });
  }

  // --- Role ---------------------------------------------------------------------------------------

  /**
   * An instance admin who is not a member (break-glass) appoints an owner, but never demotes,
   * suspends or removes one, which the server refuses (CONVENTIONS §6).
   */
  private readonly breakGlass = computed(() => isBreakGlass(this.current.access()));

  /** Why this member is not the caller's to change; empty when they are. */
  protected readonly locked = computed(() => {
    const m = this.member();
    if (!m) return '';
    if (m.userId === this.data.onlyOwner()) return 'The only owner: make someone else one first';
    if (this.breakGlass() && m.role === 'OWNER') {
      return 'As an instance admin you appoint owners, and never change one';
    }
    return canModifyMember(this.current.access(), m) ? '' : 'Only an owner changes an owner';
  });
  /** Why the role cannot change here: an identity provider's says so too (ADR-0088). */
  protected readonly roleLock = computed(() => {
    const m = this.member();
    const manager = m?.roleManagedBy;
    if (this.locked() || !manager || can.manageOwners(this.current.access())) return this.locked();
    const when = manager.source === 'SCIM' ? 'update' : 'sign-in';
    return `Managed by ${manager.name}, and changes at their next ${when}`;
  });
  protected readonly roleValue = computed(() => {
    const m = this.member()!;
    const managed = managedBy(m);
    return managed ? `${ROLE_LABELS[m.role]} · ${managed}` : ROLE_LABELS[m.role];
  });

  // --- Budget, groups and accounts ------------------------------------------------------------------

  /** The member's own budget, or the company's default (`getPrincipalModelAccess`). */
  protected readonly budget = resource({
    params: () => {
      const companyId = this.current.id();
      const principalId = this.member()?.principalId;
      return companyId && principalId && this.data.canManage()
        ? { companyId, principalId }
        : undefined;
    },
    loader: ({ params }) => this.api.invoke(getPrincipalModelAccess, params),
  });
  protected readonly budgetText = computed(() => {
    const access = this.budget.hasValue() ? this.budget.value() : undefined;
    return access ? budgetWords(access) : { tone: 'muted' as const, text: 'Loading…' };
  });

  protected readonly groupsText = computed(() => {
    const groups = this.data.groupsOf(this.userId());
    if (!groups) return this.data.groupDetails.error() ? 'Couldn’t read the groups' : 'Loading…';
    return groups.map((g) => g.name).join(', ') || 'In no group';
  });

  protected readonly accounts = computed(() => this.data.accounts.of(this.userId()));

  protected readAccounts(): void {
    this.data.accounts.reload([this.userId()]);
  }

  // --- Suspend and remove ---------------------------------------------------------------------------

  protected readonly actions = computed<readonly MenuAction[]>(() => {
    const m = this.member();
    if (!m || !this.data.canManage()) return [];
    const company = this.current.name() ?? 'the company';
    const why = this.locked();
    const suspend: MenuAction = m.suspended
      ? {
          id: 'resume',
          label: 'Resume',
          icon: 'lucideCirclePlay',
          note: 'Their waiting turns go on, their triggers stay paused',
          disabled: !!why,
        }
      : {
          id: 'suspend',
          label: 'Suspend',
          icon: 'lucideCirclePause',
          note:
            why ||
            (this.self()
              ? 'Another admin can suspend you'
              : 'Nothing acts or pays as them until you resume'),
          disabled: !!why || this.self(),
        };
    return [
      suspend,
      {
        id: 'remove',
        label: this.self() ? `Leave ${company}` : `Remove from ${company}`,
        icon: 'lucideUserMinus',
        note:
          why || (this.self() ? 'You lose access at once' : 'Lists what someone must take over'),
        danger: true,
        disabled: !!why,
      },
    ];
  });

  protected act(id: string): void {
    if (id === 'resume') void this.resume();
    else this.open.set(id as 'suspend' | 'remove');
  }

  protected readonly resuming = signal(false);

  protected async resume(): Promise<void> {
    const member = this.member();
    const companyId = this.current.id();
    if (!member || !companyId || this.resuming()) return;
    this.resuming.set(true);
    try {
      await this.api.invoke(resumeMember, { companyId, userId: member.userId });
      this.data.members.update((items) =>
        items.map((m) => (m.userId === member.userId ? { ...m, suspended: false } : m)),
      );
      this.notify.success(
        `${member.displayName} is resumed`,
        'Their waiting turns go on; triggers they wrote stay paused until resumed.',
      );
    } catch (error) {
      this.notify.error(`Couldn't resume ${member.displayName}`, error, suspensionMessages(member));
    } finally {
      this.resuming.set(false);
    }
  }
}
