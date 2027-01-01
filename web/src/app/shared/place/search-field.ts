import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideSearch } from '@ng-icons/lucide';
import { HlmInput } from '@spartan-ng/helm/input';

/**
 * A field that narrows the rows under it as one types (ADR-0146), in a form or a panel: always open,
 * and Enter in it sends nothing. For the search of a whole page see `app-find`.
 */
@Component({
  selector: 'app-search-field',
  imports: [HlmInput, NgIcon],
  providers: [provideIcons({ lucideSearch })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="relative">
      <ng-icon
        name="lucideSearch"
        class="text-faint pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2"
        aria-hidden="true"
      />
      <input
        hlmInput
        class="w-full rounded-full ps-10"
        type="search"
        autocomplete="off"
        [id]="inputId()"
        [attr.aria-label]="label()"
        [placeholder]="label()"
        [value]="q()"
        (input)="q.set($any($event.target).value)"
        (keydown.enter)="$event.preventDefault()"
      />
    </div>
  `,
})
export class SearchField {
  /** What it finds: "Find a skill". */
  readonly label = input.required<string>();
  readonly inputId = input.required<string>();
  readonly q = model('');
}
