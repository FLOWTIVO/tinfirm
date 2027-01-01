import { booleanAttribute, ChangeDetectionStrategy, Component, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronRight } from '@ng-icons/lucide';

/**
 * What few readers need, folded to one muted line with an arrow before its name (ADR-0146): the
 * request as it is sent, what was decided already. The content stands under the line.
 */
@Component({
  selector: 'app-folded',
  imports: [NgIcon],
  providers: [provideIcons({ lucideChevronRight })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <details class="group/fold" [open]="unfolded()">
      <summary
        class="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 flex min-h-9 w-fit cursor-pointer list-none items-center gap-2 rounded-md pe-2 text-[0.8125rem] font-semibold outline-none focus-visible:ring-3 max-md:min-h-11 [&::-webkit-details-marker]:hidden"
      >
        <ng-icon
          name="lucideChevronRight"
          class="shrink-0 text-base transition-transform duration-150 group-open/fold:rotate-90 motion-reduce:transition-none"
          aria-hidden="true"
        />
        {{ heading() }}
        @if (count() !== undefined) {
          <span class="font-mono text-xs font-medium">{{ count() }}</span>
        }
      </summary>
      <ng-content />
    </details>
  `,
})
export class Folded {
  readonly heading = input.required<string>();
  readonly count = input<number>();
  /** Unfolded from the start; the reader folds it. */
  readonly unfolded = input(false, { transform: booleanAttribute });
}
