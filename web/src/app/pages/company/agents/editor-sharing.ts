import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Option } from '../../../shared/place/fields';
import { ROWS } from '../../../shared/place/rows';
import { SearchField } from '../../../shared/place/search-field';
import { matchesPerson } from '../../../shared/share-people';
import { plural } from '../../../shared/words';
import { AgentEditing } from './agent-editing';

/** The editor's section of whom the agent is shared with: groups and single people, one search. */
@Component({
  selector: 'app-editor-sharing',
  imports: [Option, ...ROWS, SearchField],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-3.5 pb-4 lg:pb-0' },
  template: `
    @let d = editing.draft();
    <app-search-field
      class="max-lg:px-4 max-lg:pt-3.5"
      label="Find a group or a person"
      inputId="sharing-find"
      [(q)]="q"
    />
    <app-sheet class="max-lg:rounded-none! max-lg:border-x-0! max-lg:border-y">
      <app-row-group
        heading="Groups"
        data-testid="sharing-groups"
        [count]="d.shareGroupIds.length || undefined"
      >
        @for (g of groups(); track g.id) {
          <li class="px-4" [attr.data-group]="g.id">
            <app-option
              many
              [heading]="g.name"
              [note]="plural(g.memberCount, 'member')"
              [checked]="d.shareGroupIds.includes(g.id)"
              (picked)="editing.shareWithGroup(g.id, $event)"
            />
          </li>
        } @empty {
          <li class="text-muted-foreground px-4 py-3 text-[0.8125rem] text-pretty">
            @if (editing.groupsRes.isLoading()) {
              Loading the groups…
            } @else if (editing.groupsRes.error()) {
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
        [count]="d.sharePrincipalIds.length || undefined"
      >
        @for (person of people(); track person.principalId) {
          <li class="px-4" [attr.data-person]="person.principalId">
            <app-option
              many
              [heading]="person.name"
              [note]="person.email"
              [checked]="d.sharePrincipalIds.includes(person.principalId)"
              (picked)="editing.shareWithPerson(person.principalId, $event)"
            />
          </li>
        } @empty {
          <li class="text-muted-foreground px-4 py-3 text-[0.8125rem]">
            @if (editing.membersRes.isLoading()) {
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
    @if (editing.membersRes.error()) {
      <p class="text-destructive text-xs max-lg:px-4" role="alert">
        Couldn't load the company's people. Only those it is shared with are listed.
      </p>
    }
    @if (editing.errors().shares; as message) {
      <p class="text-destructive text-sm max-lg:px-4" role="alert" data-error="shares">
        {{ message }}
      </p>
    }
    <p class="text-muted-foreground text-xs text-pretty max-lg:px-4">
      Each works with their own accounts and budget. Nobody else may use it.
    </p>
  `,
})
export class EditorSharing {
  protected readonly editing = inject(AgentEditing);
  protected readonly plural = plural;
  protected readonly q = signal('');

  protected readonly groups = computed(() => {
    const q = this.q().trim().toLowerCase();
    return this.editing.groups().filter((g) => !q || g.name.toLowerCase().includes(q));
  });
  protected readonly people = computed(() =>
    this.editing.people().filter((p) => matchesPerson(p, this.q())),
  );
}
