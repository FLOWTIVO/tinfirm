import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  output,
  type Resource,
  signal,
} from '@angular/core';
import type { GroupSummary } from '../api/generated/models';
import { Option } from './place/fields';
import { ROWS } from './place/rows';
import { SearchField } from './place/search-field';
import { matchesPerson, type SharePerson } from './share-people';
import { plural } from './words';

/** A group or a person, shared with or no longer. */
export interface ShareChange {
  readonly id: string;
  readonly on: boolean;
}

/**
 * Whom an agent or a skill is shared with (CONVENTIONS §15.5; the skills contract §4.3): the
 * company's groups, then single people, each to tick, found with one search. The host keeps what is
 * ticked and saves it.
 */
@Component({
  selector: 'app-share-with',
  imports: [Option, ...ROWS, SearchField],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-w-0 flex-col gap-3.5' },
  template: `
    <app-search-field
      class="max-lg:px-4"
      label="Find a group or a person"
      inputId="sharing-find"
      [(q)]="q"
    />
    <app-sheet class="max-lg:rounded-none! max-lg:border-x-0! max-lg:border-y">
      <app-row-group
        heading="Groups"
        data-testid="sharing-groups"
        [count]="groupIds().length || undefined"
      >
        @for (g of shownGroups(); track g.id) {
          <li class="px-4" [attr.data-group]="g.id">
            <app-option
              many
              [heading]="g.name"
              [note]="plural(g.memberCount, 'member')"
              [checked]="groupIds().includes(g.id)"
              [disabled]="disabled()"
              (picked)="groupPicked.emit({ id: g.id, on: $event })"
            />
          </li>
        } @empty {
          <li class="text-muted-foreground px-4 py-3 text-[0.8125rem] text-pretty">
            @if (groupsRes().isLoading()) {
              Loading the groups…
            } @else if (groupsRes().error()) {
              <span class="text-destructive" role="alert"
                >Couldn't load the groups. The sharing stays as it is.</span
              >
            } @else if (q().trim()) {
              No group matches.
            } @else {
              The company has no groups yet. An admin makes them.
            }
          </li>
        }
      </app-row-group>
      <app-row-group
        heading="People"
        data-testid="sharing-people"
        [count]="principalIds().length || undefined"
      >
        @for (person of shownPeople(); track person.principalId) {
          <li class="px-4" [attr.data-person]="person.principalId">
            <app-option
              many
              [heading]="person.name"
              [note]="person.email"
              [checked]="principalIds().includes(person.principalId)"
              [disabled]="disabled()"
              (picked)="personPicked.emit({ id: person.principalId, on: $event })"
            />
          </li>
        } @empty {
          <li class="text-muted-foreground px-4 py-3 text-[0.8125rem]">
            @if (membersRes().isLoading()) {
              Loading the people…
            } @else if (q().trim()) {
              Nobody matches.
            } @else {
              Nobody else to share it with.
            }
          </li>
        }
      </app-row-group>
    </app-sheet>
    @if (membersRes().error()) {
      <p class="text-destructive text-xs max-lg:px-4" role="alert">
        Couldn't load the company's people. Only those it is shared with are listed.
      </p>
    }
  `,
})
export class ShareWith {
  readonly groups = input.required<readonly GroupSummary[]>();
  readonly people = input.required<readonly SharePerson[]>();
  /** What reads them, to say that it still does or could not. */
  readonly groupsRes = input.required<Pick<Resource<unknown>, 'isLoading' | 'error'>>();
  readonly membersRes = input.required<Pick<Resource<unknown>, 'isLoading' | 'error'>>();
  readonly groupIds = input.required<readonly string[]>();
  readonly principalIds = input.required<readonly string[]>();
  readonly disabled = input(false);
  readonly groupPicked = output<ShareChange>();
  readonly personPicked = output<ShareChange>();

  protected readonly plural = plural;
  protected readonly q = signal('');

  protected readonly shownGroups = computed(() => {
    const q = this.q().trim().toLowerCase();
    return this.groups().filter((g) => !q || g.name.toLowerCase().includes(q));
  });
  protected readonly shownPeople = computed(() =>
    this.people().filter((p) => matchesPerson(p, this.q())),
  );
}
