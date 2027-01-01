import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePlus } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { addGroupMember, removeGroupMember } from '../../../api/generated/functions';
import type { Member } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { ErrorAlert } from '../../../shared/error-alert';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { Tick } from '../../../shared/place/choice';
import { PANEL } from '../../../shared/place/panel';
import { plural } from '../../../shared/words';
import { MembersData } from './members-data';

/**
 * The groups a member is in, ticked: what else they may use comes from groups. Save puts them in
 * and takes them out one group at a time, this member alone, so a change another admin makes to a
 * group meanwhile stays.
 */
@Component({
  selector: 'app-member-groups-panel',
  imports: [
    ErrorAlert,
    ErrorState,
    HlmButton,
    HlmSpinner,
    ListSkeleton,
    NgIcon,
    PANEL,
    RouterLink,
    Tick,
  ],
  providers: [provideIcons({ lucidePlus })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      testId="member-groups-panel"
      [heading]="'Groups of ' + member().displayName"
      [open]="open()"
      (closed)="closed.emit()"
    >
      <app-error-alert class="mb-3 block" [message]="error()" />
      @if (data.groupDetails.hasValue()) {
        <div class="divide-y" role="group" aria-label="Groups">
          @for (group of data.groups.items(); track group.id) {
            <label
              app-tick
              [name]="group.name"
              [note]="people(group.memberCount)"
              [attr.data-group]="group.name"
            >
              <input
                type="checkbox"
                [checked]="picked().has(group.id)"
                [disabled]="busy()"
                (change)="toggle(group.id)"
              />
            </label>
          } @empty {
            <p class="text-muted-foreground py-3 text-sm">The company has no group yet.</p>
          }
        </div>
        <a
          hlmBtn
          variant="link"
          class="mt-1 px-0"
          [routerLink]="['/c', current.id(), 'groups']"
          [queryParams]="{ open: 'new' }"
        >
          <ng-icon name="lucidePlus" aria-hidden="true" />
          New group
        </a>
      } @else if (data.groupDetails.error() ?? data.groups.error(); as failed) {
        <app-error-state
          [error]="failed"
          heading="Couldn’t read the groups"
          (retry)="data.groups.failed() ? data.groups.retry() : data.groupDetails.reload()"
        />
      } @else {
        <app-list-skeleton [rows]="3" />
      }
      <div panelFoot class="contents">
        <button
          hlmBtn
          type="button"
          class="max-md:flex-1"
          data-testid="save-member-groups"
          [disabled]="busy() || changes().length === 0"
          (click)="save()"
        >
          @if (busy()) {
            <hlm-spinner aria-hidden="true" />
          }
          Save
        </button>
      </div>
    </app-panel>
  `,
})
export class MemberGroupsPanel {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  protected readonly current = inject(CurrentCompany);
  protected readonly data = inject(MembersData);

  readonly open = input.required<boolean>();
  readonly member = input.required<Member>();
  readonly closed = output<void>();

  private readonly before = computed(
    () => new Set((this.data.groupsOf(this.member().userId) ?? []).map((g) => g.id)),
  );
  /** As the member's groups are, each time the panel opens. */
  protected readonly picked = linkedSignal<unknown, ReadonlySet<string>>({
    source: () => [this.open(), this.before()],
    computation: () => this.before(),
  });
  protected readonly changes = computed(() =>
    this.data.groups.items().filter((g) => this.picked().has(g.id) !== this.before().has(g.id)),
  );
  protected readonly busy = signal(false);
  protected readonly error = linkedSignal<boolean, string | null>({
    source: this.open,
    computation: () => null,
  });

  protected people(count: number): string {
    return plural(count, 'person', 'people');
  }

  protected toggle(groupId: string): void {
    this.picked.update((ids) => {
      const next = new Set(ids);
      if (!next.delete(groupId)) next.add(groupId);
      return next;
    });
  }

  /**
   * Both ways are idempotent: when someone else made the same change meanwhile, the server changes
   * nothing and answers the group all the same. What is refused leaves the panel open with the
   * groups as they are then.
   */
  protected async save(): Promise<void> {
    const companyId = this.current.id();
    const { userId, displayName } = this.member();
    if (!companyId || this.busy()) return;
    const picked = this.picked();
    this.busy.set(true);
    this.error.set(null);
    try {
      for (const group of this.changes()) {
        const params = { companyId, groupId: group.id, userId };
        this.data.putGroup(
          picked.has(group.id)
            ? await this.api.invoke(addGroupMember, params)
            : await this.api.invoke(removeGroupMember, params),
        );
      }
      this.closed.emit();
      this.notify.success(`The groups of ${displayName} are saved`);
    } catch (error) {
      this.error.set(
        problemMessage(error, { 'status:403': 'Only owners and admins can change groups.' }),
      );
    } finally {
      this.busy.set(false);
    }
  }
}
