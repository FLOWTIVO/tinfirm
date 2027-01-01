import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** One column: when it was, and how much. */
export interface Column {
  readonly label: string;
  readonly value: number;
  /** The amount in words: "$38.40". */
  readonly text: string;
}

/**
 * An amount over time as columns in one neutral hue: the highest is named, and the one under the
 * pointer instead of it; the first, the middle and the last day stand under them. The page shows
 * the same numbers as rows, so a screen reader gets only the sum of it (`label`).
 */
@Component({
  selector: 'app-columns',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0', role: 'img', '[attr.aria-label]': 'label()' },
  template: `
    <div class="group/columns flex items-end border-b" [style.height]="height()">
      @for (c of columns(); track $index) {
        <!-- The whole height takes the pointer: a low column is easy to miss. -->
        <span class="group/column relative flex h-full min-w-0 flex-1 items-end justify-center">
          <span
            class="bg-faint group-hover/column:bg-foreground/70 relative w-[86%] rounded-t-[4px]"
            [style.height.%]="heights()[$index]"
          >
            <span
              class="text-foreground pointer-events-none absolute -top-5 text-xs leading-4 font-semibold whitespace-nowrap opacity-0 group-hover/column:opacity-100!"
              [class]="side($index)"
              [class.opacity-100]="$index === best()"
              [class.group-hover/columns:opacity-0]="$index === best()"
              >{{ c.text
              }}<span class="text-muted-foreground hidden font-normal group-hover/column:inline">
                · {{ c.label }}</span
              ></span
            >
          </span>
        </span>
      }
    </div>
    <div class="text-muted-foreground flex justify-between pt-1.5 text-xs leading-4">
      @for (text of marks(); track $index) {
        <span>{{ text }}</span>
      }
    </div>
  `,
})
export class Columns {
  readonly columns = input.required<readonly Column[]>();
  readonly label = input.required<string>();
  readonly height = input('5.25rem');

  private readonly max = computed(() => Math.max(0, ...this.columns().map((c) => c.value)));
  /** The highest column, which is named; none while nothing was spent. */
  protected readonly best = computed(() =>
    this.max() > 0 ? this.columns().findIndex((c) => c.value === this.max()) : -1,
  );
  /** In percent of the height that leaves room for the name above the highest. */
  protected readonly heights = computed(() =>
    this.columns().map((c) => (c.value > 0 ? Math.max(2, (c.value / this.max()) * 78) : 0)),
  );
  protected readonly marks = computed(() => {
    const columns = this.columns();
    if (columns.length < 3) return columns.map((c) => c.label);
    return [0, Math.floor((columns.length - 1) / 2), columns.length - 1].map(
      (i) => columns[i].label,
    );
  });

  /** A name at the edge grows inwards. */
  protected side(index: number): string {
    const count = this.columns().length;
    if (index < count / 5) return 'start-0';
    return index >= count - count / 5 ? 'end-0' : 'start-1/2 -translate-x-1/2';
  }
}
