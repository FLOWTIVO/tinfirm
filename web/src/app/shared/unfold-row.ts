import { booleanAttribute, ChangeDetectionStrategy, Component, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronDown } from '@ng-icons/lucide';

/**
 * A subject of a page's details as one row: its name and, under it, what matters of it in a few
 * words; the rest unfolds in place. So a phone shows every subject at once instead of one long
 * scroll. `icon` is one the host provides; a state in its colour (`unfoldState`) leads the summary.
 */
@Component({
  selector: 'app-unfold-row',
  imports: [NgIcon],
  providers: [provideIcons({ lucideChevronDown })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block border-t' },
  template: `
    <details class="group" [open]="unfolded()">
      <summary
        class="hover:bg-accent/60 focus-visible:ring-ring/50 flex min-h-14 cursor-pointer list-none items-center gap-3.5 px-4 py-2 outline-none focus-visible:ring-3 focus-visible:ring-inset [&::-webkit-details-marker]:hidden"
      >
        <ng-icon
          class="text-muted-foreground shrink-0 text-lg"
          [name]="icon()"
          aria-hidden="true"
        />
        <span class="flex min-w-0 flex-1 flex-col">
          <h2 class="text-[0.9375rem] leading-5 font-semibold">{{ heading() }}</h2>
          <span class="text-muted-foreground truncate text-[0.8125rem] leading-[1.125rem]"
            ><ng-content select="[unfoldState]" />{{ summary() }}</span
          >
        </span>
        <ng-icon
          name="lucideChevronDown"
          class="text-muted-foreground shrink-0 text-lg transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none"
          aria-hidden="true"
        />
      </summary>
      <div
        class="flex min-w-0 flex-col text-sm"
        [class]="bare() ? 'border-t' : 'gap-2 ps-12 pe-4 pb-3.5'"
      >
        <ng-content />
      </div>
    </details>
  `,
})
export class UnfoldRow {
  readonly icon = input.required<string>();
  readonly heading = input.required<string>();
  /** What matters of it while it is folded. */
  readonly summary = input('');
  /** Unfolded from the start; the reader folds it. */
  readonly unfolded = input(false);
  /** What unfolds brings its own padding: rows from edge to edge. */
  readonly bare = input(false, { transform: booleanAttribute });
}
