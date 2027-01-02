import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { shortId } from '../../../shared/audit-event-view';
import { actorChoice, type AuditFilters, fromActorChoice } from './audit-filters';

export interface AuditPerson {
  readonly userId: string;
  readonly displayName: string;
  readonly principalId?: string | null;
}

/** Who did it: anyone, a kind of actor, or one member. */
@Component({
  selector: 'app-audit-who',
  imports: [HlmNativeSelectImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block [&>hlm-native-select]:w-full' },
  template: `
    <hlm-native-select
      selectId="audit-who"
      [selectClass]="selectClass()"
      [value]="actor()"
      (valueChange)="apply.emit(choice($event ?? ''))"
    >
      <option hlmNativeSelectOption value="" [selected]="actor() === ''">Anyone</option>
      <option hlmNativeSelectOption value="USER" [selected]="actor() === 'USER'">Any person</option>
      <option hlmNativeSelectOption value="AGENT" [selected]="actor() === 'AGENT'">
        Any agent
      </option>
      <option hlmNativeSelectOption value="SYSTEM" [selected]="actor() === 'SYSTEM'">
        Tinfirm itself
      </option>
      @if (people().length || unknown()) {
        <optgroup hlmNativeSelectOptGroup label="Members">
          @for (person of people(); track person.userId) {
            <option
              hlmNativeSelectOption
              [value]="'USER:' + person.userId"
              [selected]="actor() === 'USER:' + person.userId"
            >
              {{ person.displayName }}
            </option>
          }
          @if (unknown(); as id) {
            <option hlmNativeSelectOption [value]="'USER:' + id" selected>
              A person, {{ short(id) }}
            </option>
          }
        </optgroup>
      }
    </hlm-native-select>
  `,
})
export class AuditWho {
  readonly filters = input.required<AuditFilters>();
  readonly people = input<readonly AuditPerson[]>([]);
  readonly selectClass = input('');
  readonly apply = output<Pick<AuditFilters, 'actorType' | 'actorId'>>();

  protected readonly choice = fromActorChoice;
  protected readonly short = shortId;
  protected readonly actor = computed(() => actorChoice(this.filters()));
  /** A person in the URL who is not a member any more. */
  protected readonly unknown = computed(() => {
    const { actorType, actorId } = this.filters();
    return actorType === 'USER' && actorId && !this.people().some((p) => p.userId === actorId)
      ? actorId
      : null;
  });
}
