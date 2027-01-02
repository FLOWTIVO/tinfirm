import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronRight } from '@ng-icons/lucide';

/**
 * A budget in a line with its meter: how much is spent or left, of what, and when it starts over.
 * A link or a button leads to where it is set; a `div` only says it.
 */
@Component({
  // eslint-disable-next-line @angular-eslint/component-selector
  selector: 'a[app-budget-line], button[app-budget-line], div[app-budget-line]',
  imports: [NgIcon],
  providers: [provideIcons({ lucideChevronRight })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'flex w-full min-w-0 flex-col gap-2 px-4 py-3 text-start outline-none @2xl:px-4.5 [&:is(a,button)]:hover:bg-accent/50 focus-visible:ring-ring/50 focus-visible:ring-3 focus-visible:ring-inset',
  },
  template: `
    <span class="flex min-w-0 items-baseline gap-1.5 text-sm leading-5">
      <strong class="text-base font-semibold tabular-nums">{{ amount() }}</strong>
      <span class="text-muted-foreground min-w-0 flex-1">{{ of() }}</span>
      @if (note()) {
        <span class="text-muted-foreground text-end text-[0.8125rem]">{{ note() }}</span>
      }
      @if (opens()) {
        <ng-icon
          name="lucideChevronRight"
          class="text-muted-foreground shrink-0 self-center text-lg"
          aria-hidden="true"
        />
      }
    </span>
    @if (percent(); as p) {
      <span
        class="bg-accent block h-1.5 overflow-hidden rounded-full"
        role="meter"
        aria-label="Share of the budget spent"
        aria-valuemin="0"
        aria-valuemax="100"
        [attr.aria-valuenow]="p.now"
      >
        <span
          class="block h-full min-w-1.5 rounded-full"
          [class]="p.now >= 100 ? 'bg-destructive' : 'bg-primary'"
          [style.width.%]="p.now"
        ></span>
      </span>
    }
  `,
})
export class BudgetLine {
  /** "$12.40". */
  readonly amount = input.required<string>();
  /** "of $40.00 per 30 days", "left of your $200.00". */
  readonly of = input('');
  /** "Resets 31 December". */
  readonly note = input('');
  /** The share of the budget that is spent, 0 to 1; null while unknown, and then no meter. */
  readonly spent = input<number | null>(null);
  readonly opens = input(false, { transform: booleanAttribute });

  protected readonly percent = computed(() => {
    const spent = this.spent();
    return spent === null ? null : { now: Math.round(Math.min(1, Math.max(0, spent)) * 100) };
  });
}
