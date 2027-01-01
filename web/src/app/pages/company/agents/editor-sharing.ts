import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ShareWith } from '../../../shared/share-with';
import { AgentEditing } from './agent-editing';

/** The editor's section of whom the agent is shared with: groups and single people, one search. */
@Component({
  selector: 'app-editor-sharing',
  imports: [ShareWith],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-3.5 pb-4 max-lg:pt-3.5 lg:pb-0' },
  template: `
    @let d = editing.draft();
    <app-share-with
      [groups]="editing.groups()"
      [people]="editing.people()"
      [groupsRes]="editing.groupsRes"
      [membersRes]="editing.membersRes"
      [groupIds]="d.shareGroupIds"
      [principalIds]="d.sharePrincipalIds"
      (groupPicked)="editing.shareWithGroup($event.id, $event.on)"
      (personPicked)="editing.shareWithPerson($event.id, $event.on)"
    />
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
}
