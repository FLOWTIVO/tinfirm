import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideSearch } from '@ng-icons/lucide';
import { HlmInput } from '@spartan-ng/helm/input';

/** The search of a list: a round field that says what it finds, and filters while one types. */
@Component({
  selector: 'app-search-box',
  imports: [HlmInput, NgIcon],
  providers: [provideIcons({ lucideSearch })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'relative block min-w-0' },
  template: `
    <ng-icon
      name="lucideSearch"
      class="text-muted-foreground pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2"
      aria-hidden="true"
    />
    <input
      hlmInput
      type="search"
      class="w-full rounded-full ps-9.5"
      autocomplete="off"
      [placeholder]="label()"
      [attr.aria-label]="label()"
      [attr.data-testid]="testId()"
      [value]="value()"
      (input)="value.set($any($event.target).value)"
    />
  `,
})
export class SearchBox {
  /** What it finds: "Find a person". */
  readonly label = input.required<string>();
  readonly value = model('');
  readonly testId = input<string>();
}
