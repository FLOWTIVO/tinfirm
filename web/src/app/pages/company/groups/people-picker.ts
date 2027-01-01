import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  model,
  resource,
} from '@angular/core';
import { Api } from '../../../api/generated/api';
import { listMembers } from '../../../api/generated/functions';
import type { Member } from '../../../api/generated/models';
import { loadAll } from '../../../core/company-data';
import { CurrentCompany } from '../../../core/current-company';
import { holdsSeat } from '../../../core/permissions';
import { Session } from '../../../core/session';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { Tick } from '../../../shared/place/choice';
import { SearchBox } from '../../../shared/place/search-box';
import { Tile } from '../../../shared/place/tile';
import { matchesMember, pickNote } from '../members/members-view';

/** From how many people on a list to pick from has a search. */
const SEARCH_FROM = 8;

/**
 * The company's members to pick from, several or one (`single`), by name; a search heads a longer
 * list. They are read each time the panel around it opens, every page of them.
 */
@Component({
  selector: 'app-people-picker',
  imports: [ErrorState, ListSkeleton, SearchBox, Tick, Tile],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    @if (members.error()) {
      <app-error-state
        [error]="members.error()"
        heading="Couldn’t load the members"
        (retry)="members.reload()"
      />
    } @else if (!members.hasValue()) {
      <app-list-skeleton [rows]="4" />
    } @else {
      @if (offered().length >= searchFrom) {
        <app-search-box
          class="mb-1.5"
          label="Find a person"
          testId="people-search"
          [(value)]="query"
        />
      }
      <div
        class="divide-y"
        data-testid="people"
        [attr.role]="single() ? 'radiogroup' : 'group'"
        [attr.aria-label]="label()"
      >
        @for (member of shown(); track member.userId) {
          <label
            app-tick
            [name]="member.displayName"
            [note]="member.userId === myId() ? note(member) + ', you' : note(member)"
            [attr.data-person]="member.email"
          >
            <app-tile tickLead small [person]="member.displayName" [off]="member.suspended" />
            <input
              name="person"
              [type]="single() ? 'radio' : 'checkbox'"
              [checked]="picked().includes(member.userId)"
              (change)="toggle(member.userId)"
            />
          </label>
        } @empty {
          <p class="text-muted-foreground py-3 text-sm">
            {{ offered().length ? 'No member matches.' : 'Everyone is in it.' }}
          </p>
        }
      </div>
    }
  `,
})
export class PeoplePicker {
  private readonly api = inject(Api);
  private readonly current = inject(CurrentCompany);

  /** The panel around it is open: read the members then. */
  readonly active = input.required<boolean>();
  readonly label = input('People');
  /** The user ids left out: who is in the group already. */
  readonly without = input<readonly string[]>([]);
  /** Only members who may work now: not suspended, and no Viewer. */
  readonly working = input(false, { transform: booleanAttribute });
  readonly single = input(false, { transform: booleanAttribute });
  /** The user ids picked. */
  readonly picked = model<readonly string[]>([]);

  protected readonly searchFrom = SEARCH_FROM;
  protected readonly note = pickNote;
  private readonly session = inject(Session);
  protected readonly myId = computed(() => this.session.user()?.id);

  readonly members = resource({
    params: () => (this.active() ? this.current.id() : undefined),
    loader: ({ params: companyId }) =>
      loadAll((cursor) => this.api.invoke(listMembers, { companyId, limit: 100, cursor })),
  });
  protected readonly offered = computed<readonly Member[]>(() => {
    const without = new Set(this.without());
    return (this.members.hasValue() ? (this.members.value() ?? []) : [])
      .filter((m) => !without.has(m.userId))
      .filter((m) => !this.working() || (!m.suspended && !!m.principalId && holdsSeat(m.role)))
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  });
  protected readonly query = linkedSignal({ source: this.active, computation: () => '' });
  protected readonly shown = computed(() =>
    this.offered().filter((m) => matchesMember(m, 'all', this.query())),
  );

  /** The members picked, once read. */
  readonly chosen = computed(() => this.offered().filter((m) => this.picked().includes(m.userId)));

  protected toggle(userId: string): void {
    if (this.single()) this.picked.set([userId]);
    else {
      this.picked.update((ids) =>
        ids.includes(userId) ? ids.filter((id) => id !== userId) : [...ids, userId],
      );
    }
  }
}
