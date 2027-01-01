import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  resource,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideKeyRound,
  lucidePencil,
  lucidePlug,
  lucideTrash2,
  lucideUserPlus,
  lucideUsersRound,
  lucideX,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import {
  addGroupMember,
  deleteGroup,
  getGroup,
  removeGroupMember,
} from '../../../api/generated/functions';
import type { Group, GroupMember } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { mediaQuery, THREE_COLUMNS, WIDE_SCREEN } from '../../../core/media-query';
import { Notify } from '../../../core/notify';
import { ROLE_LABELS } from '../../../core/permissions';
import { Confirmation, ConfirmDialog } from '../../../shared/confirm-dialog';
import { ErrorAlert } from '../../../shared/error-alert';
import { ErrorState } from '../../../shared/error-state';
import { ACCESS_LABELS } from '../../../shared/labels';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { ActionsMenu, type MenuAction } from '../../../shared/place/actions-menu';
import { PANEL } from '../../../shared/place/panel';
import { ROWS } from '../../../shared/place/rows';
import { THING, type ThingTab } from '../../../shared/place/thing-page';
import { plural } from '../../../shared/words';
import { MembersData } from '../members/members-data';
import { GroupFormPanel, GROUPS_FORBIDDEN } from './group-form-panel';
import { GroupUsages, usageCount } from './group-usage';
import { PeoplePicker } from './people-picker';

const ACTIONS: readonly MenuAction[] = [
  { id: 'edit', label: 'Edit name and description', icon: 'lucidePencil' },
  {
    id: 'delete',
    label: 'Delete the group',
    icon: 'lucideTrash2',
    note: 'People stay, what it shares goes',
    danger: true,
  },
];

/**
 * People › Groups › one group (ADR-0146): its people, and what they may use by it, as two tabs, or
 * beside each other on a wide screen. People are added and taken out one at a time
 * (`addGroupMember`, `removeGroupMember`), so that what another admin changes in it meanwhile
 * stays.
 */
@Component({
  selector: 'app-group-page',
  imports: [
    ActionsMenu,
    ConfirmDialog,
    ErrorAlert,
    ErrorState,
    GroupFormPanel,
    HlmButton,
    HlmSpinner,
    ListSkeleton,
    NgIcon,
    NgTemplateOutlet,
    PANEL,
    PeoplePicker,
    ROWS,
    RouterLink,
    THING,
  ],
  providers: [
    provideIcons({
      lucideKeyRound,
      lucidePencil,
      lucidePlug,
      lucideTrash2,
      lucideUserPlus,
      lucideUsersRound,
      lucideX,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-thing-page
      backLabel="groups"
      [heading]="known()?.name ?? 'Group'"
      [back]="['/c', current.id(), 'groups']"
      [keepQuery]="false"
      [beside]="beside()"
      [tabs]="tabs()"
      [(tab)]="tab"
    >
      <app-tile thingLead icon="lucideUsersRound" />
      @if (known()?.description; as text) {
        <span thingState class="truncate">{{ text }}</span>
      }
      @if (loaded() && wide()) {
        <button
          thingActions
          hlmBtn
          type="button"
          aria-haspopup="dialog"
          data-testid="add-people"
          (click)="open.set('add')"
        >
          <ng-icon name="lucideUserPlus" aria-hidden="true" />
          Add people
        </button>
      }
      @if (loaded(); as g) {
        <app-actions-menu
          thingActions
          testId="group-actions"
          [actions]="actions"
          [heading]="g.name"
          (picked)="act($event)"
        />
      }
      @if (loaded(); as g) {
        @if (wide() || tab() === 'people') {
          <app-row-group
            [heading]="wide() ? 'People' : ''"
            [label]="'People of ' + g.name"
            [count]="g.members.length"
          >
            @for (person of g.members; track person.userId) {
              <li [attr.data-person]="person.email">
                <div app-setting [name]="person.displayName" [value]="note(person)" [opens]="false">
                  <app-tile settingLead [person]="person.displayName" />
                  <button
                    settingEnd
                    hlmBtn
                    variant="ghost"
                    size="icon"
                    type="button"
                    class="text-muted-foreground -me-2.5 text-lg"
                    [attr.aria-label]="'Take ' + person.displayName + ' out'"
                    [disabled]="taking() !== null"
                    (click)="takeOut(person)"
                  >
                    @if (taking() === person.userId) {
                      <hlm-spinner aria-hidden="true" />
                    } @else {
                      <ng-icon name="lucideX" aria-hidden="true" />
                    }
                  </button>
                </div>
              </li>
            } @empty {
              <li class="text-muted-foreground px-4 py-3 text-sm" data-testid="nobody">
                Nobody yet, so nobody decides what this group is asked to approve.
              </li>
            }
          </app-row-group>
        } @else {
          <ng-container [ngTemplateOutlet]="mayUse" />
        }
      } @else if (group.error()) {
        <app-error-state
          class="block p-4"
          [error]="group.error()"
          heading="Couldn’t load the group"
          [messages]="{ 'status:404': 'This group does not exist any more.' }"
          (retry)="group.reload()"
        />
      } @else {
        <app-list-skeleton class="block p-4" [rows]="3" />
      }
      @if (loaded() && wide()) {
        <div thingAside><ng-container [ngTemplateOutlet]="mayUse" /></div>
      }
      @if (loaded() && !wide() && tab() === 'people') {
        <div thingFoot class="contents">
          <button
            hlmBtn
            type="button"
            class="max-md:h-11.5 max-md:flex-1"
            aria-haspopup="dialog"
            data-testid="add-people"
            (click)="open.set('add')"
          >
            <ng-icon name="lucideUserPlus" aria-hidden="true" />
            Add people
          </button>
        </div>
      }
    </app-thing-page>

    <ng-template #mayUse>
      @if (usage(); as read) {
        @if (read.value; as uses) {
          @if (uses.agents.length) {
            <app-row-group heading="Agents" [count]="uses.agents.length">
              @for (agent of uses.agents; track agent.id) {
                <li>
                  <a
                    app-setting
                    [name]="agent.name"
                    [opens]="false"
                    [routerLink]="['/c', current.id(), 'agents', agent.id]"
                  >
                    <app-tile settingLead [agent]="agent.name" />
                  </a>
                </li>
              }
            </app-row-group>
          }
          @if (uses.grants.length) {
            <app-row-group heading="Credentials" [count]="uses.grants.length">
              @for (grant of uses.grants; track grant.id) {
                <li>
                  <a
                    app-setting
                    [name]="grant.systemName + ', ' + grant.credentialName"
                    [value]="access[grant.access]"
                    [opens]="false"
                    [routerLink]="['/c', current.id(), 'systems', grant.systemId]"
                    [fragment]="'credential-' + grant.credentialId"
                  >
                    <app-tile settingLead icon="lucidePlug" />
                  </a>
                </li>
              }
            </app-row-group>
          }
          @if (uses.serviceIdentities.length) {
            <app-row-group heading="Service accounts" [count]="uses.serviceIdentities.length">
              @for (identity of uses.serviceIdentities; track identity.id) {
                <li>
                  <a
                    app-setting
                    [name]="identity.name"
                    [opens]="false"
                    [routerLink]="['/c', current.id(), 'service-identities', identity.id]"
                  >
                    <app-tile settingLead icon="lucideKeyRound" />
                  </a>
                </li>
              }
            </app-row-group>
          }
          @if (count(uses) === 0) {
            <p class="text-muted-foreground p-4 text-sm text-pretty" data-testid="shares-nothing">
              It may use nothing yet. Share an agent with it on the agent’s page, or lend it a
              credential on a system’s page.
            </p>
          }
        } @else if (read.error) {
          <app-error-state
            class="block p-4"
            [error]="read.error"
            heading="Couldn’t read what it may use"
            (retry)="usages.usage.reload([groupId()])"
          />
        } @else {
          <app-list-skeleton class="block p-4" [rows]="2" />
        }
      }
    </ng-template>

    @if (loaded(); as g) {
      <app-group-form-panel
        [open]="open() === 'edit'"
        [group]="g"
        (closed)="open.set(null)"
        (saved)="group.set($event)"
      />
      <app-panel
        testId="add-people-panel"
        [heading]="'Add people to ' + g.name"
        [open]="open() === 'add'"
        (closed)="open.set(null)"
      >
        <app-error-alert class="mb-3 block" [message]="addError()" />
        <app-people-picker [active]="open() === 'add'" [without]="inIt()" [(picked)]="picked" />
        <div panelFoot class="contents">
          <button
            hlmBtn
            type="button"
            class="max-md:flex-1"
            data-testid="confirm-add-people"
            [disabled]="picked().length === 0 || adding()"
            (click)="add()"
          >
            @if (adding()) {
              <hlm-spinner aria-hidden="true" />
            }
            {{ picked().length ? 'Add ' + people(picked().length) : 'Pick someone' }}
          </button>
        </div>
      </app-panel>
    }

    <app-confirm-dialog
      [open]="deleting.open()"
      heading="Delete {{ deleting.subject()?.name }}?"
      confirmLabel="Delete the group"
      [busy]="deleting.busy()"
      [error]="deleting.error()"
      confirmTestId="confirm-delete-group"
      errorTestId="delete-error"
      (confirm)="remove()"
      (closed)="deleting.close()"
    >
      Its people no longer use the agents shared with it, the credentials lent to it, or its service
      accounts. They stay members. This cannot be undone.
    </app-confirm-dialog>
  `,
})
export class GroupPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly notify = inject(Notify);
  protected readonly current = inject(CurrentCompany);
  protected readonly data = inject(MembersData);
  protected readonly usages = inject(GroupUsages);

  /** From the route. */
  readonly groupId = input.required<string>();

  protected readonly actions = ACTIONS;
  protected readonly access = ACCESS_LABELS;
  protected readonly count = usageCount;
  protected readonly beside = mediaQuery(THREE_COLUMNS);
  protected readonly wide = mediaQuery(WIDE_SCREEN);

  constructor() {
    effect(() => this.usages.seek(this.groupId()));
    effect(() => {
      this.groupId();
      untracked(() => this.open.set(null));
    });
  }

  protected readonly group = resource({
    params: () => {
      const companyId = this.current.id();
      return companyId ? { companyId, groupId: this.groupId() } : undefined;
    },
    loader: ({ params }) => this.api.invoke(getGroup, params),
  });
  protected readonly loaded = computed<Group | null>(() =>
    this.group.hasValue() ? (this.group.value() ?? null) : null,
  );
  /** Its name and description, from the list while the group is read. */
  protected readonly known = computed(
    () => this.loaded() ?? this.data.groups.items().find((g) => g.id === this.groupId()) ?? null,
  );
  protected readonly usage = computed(() => this.usages.usage.of(this.groupId()));

  protected readonly tab = linkedSignal({ source: this.groupId, computation: () => 'people' });
  protected readonly tabs = computed<readonly ThingTab[]>(() => {
    const group = this.loaded();
    if (!group || this.wide()) return [];
    const usage = this.usage()?.value;
    return [
      { id: 'people', label: 'People', count: group.members.length },
      { id: 'use', label: 'May use', count: usage ? usageCount(usage) : undefined },
    ];
  });

  protected people(count: number): string {
    return plural(count, 'person', 'people');
  }

  /** The person's role, or their email when the list of members does not hold them. */
  protected note(person: GroupMember): string {
    const member = this.data.members.items().find((m) => m.userId === person.userId);
    return member ? ROLE_LABELS[member.role] : person.email;
  }

  private put(group: Group): void {
    this.group.set(group);
    this.data.putGroup(group);
  }

  // --- Its people ----------------------------------------------------------------------------------

  protected readonly open = signal<'edit' | 'add' | null>(null);
  protected readonly inIt = computed(() => (this.loaded()?.members ?? []).map((m) => m.userId));
  protected readonly picked = linkedSignal<unknown, readonly string[]>({
    source: this.open,
    computation: () => [],
  });
  private readonly picker = viewChild(PeoplePicker);
  protected readonly adding = signal(false);
  protected readonly addError = linkedSignal<unknown, string | null>({
    source: this.open,
    computation: () => null,
  });

  protected async add(): Promise<void> {
    const companyId = this.current.id();
    const groupId = this.groupId();
    const ids = this.picked();
    if (!companyId || ids.length === 0 || this.adding()) return;
    const only = this.picker()?.chosen()[0]?.displayName;
    this.adding.set(true);
    this.addError.set(null);
    try {
      for (const userId of ids) {
        this.put(await this.api.invoke(addGroupMember, { companyId, groupId, userId }));
      }
      this.open.set(null);
      this.notify.success(
        `${ids.length === 1 && only ? only : this.people(ids.length)} added to ${this.loaded()?.name}`,
      );
    } catch (error) {
      // Who was added before it is in the group: only the rest stay picked.
      const now = new Set(this.inIt());
      this.picked.set(ids.filter((id) => !now.has(id)));
      this.addError.set(problemMessage(error, GROUPS_FORBIDDEN));
    } finally {
      this.adding.set(false);
    }
  }

  /** The person being taken out. */
  protected readonly taking = signal<string | null>(null);

  protected async takeOut(person: GroupMember): Promise<void> {
    const companyId = this.current.id();
    if (!companyId || this.taking()) return;
    this.taking.set(person.userId);
    try {
      const group = await this.api.invoke(removeGroupMember, {
        companyId,
        groupId: this.groupId(),
        userId: person.userId,
      });
      this.put(group);
      this.notify.success(`${person.displayName} is out of ${group.name}`);
    } catch (error) {
      this.notify.error(`Couldn't take ${person.displayName} out`, error, GROUPS_FORBIDDEN);
    } finally {
      this.taking.set(null);
    }
  }

  // --- The group -----------------------------------------------------------------------------------

  protected readonly deleting = new Confirmation<Group>();

  protected act(id: string): void {
    const group = this.loaded();
    if (id === 'edit') this.open.set('edit');
    else if (group) this.deleting.ask(group);
  }

  protected async remove(): Promise<void> {
    const companyId = this.current.id();
    if (!companyId) return;
    const group = await this.deleting.run(
      ({ id }) => this.api.invoke(deleteGroup, { companyId, groupId: id }),
      GROUPS_FORBIDDEN,
    );
    if (!group) return;
    this.notify.success(`${group.name} deleted`);
    await this.router.navigate(['/c', companyId, 'groups']);
    this.data.dropGroup(group.id);
  }
}
