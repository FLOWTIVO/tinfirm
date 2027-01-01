import { booleanAttribute, ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * One of a few ways, as a card of its own with a line of what it means: the label of a radio input
 * that the host brings (`<label app-choice heading="…"><input type="radio" … /></label>`), green
 * while it is picked. For a short choice without explanations use `app-segmented`.
 */
@Component({
  // eslint-disable-next-line @angular-eslint/component-selector
  selector: 'label[app-choice]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'bg-card has-checked:border-primary has-focus-visible:ring-ring/50 flex min-h-11 cursor-pointer items-start gap-3 rounded-[14px] border px-3.5 py-3 has-checked:ring-1 has-checked:ring-primary has-disabled:cursor-not-allowed has-disabled:opacity-60 has-focus-visible:ring-3 [&_input]:accent-primary [&_input]:mt-0.5 [&_input]:size-4.5 [&_input]:shrink-0 [&_input]:outline-none',
  },
  template: `
    <ng-content />
    <span class="flex min-w-0 flex-col">
      <span class="text-[0.9375rem] leading-5 font-semibold">{{ heading() }}</span>
      <span
        class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] text-pretty empty:hidden"
        >{{ note() }}<ng-content select="[choiceNote]"
      /></span>
    </span>
  `,
})
export class Choice {
  readonly heading = input.required<string>();
  readonly note = input('');
}

/**
 * A line of a list to tick: the label of a checkbox, or of a radio input, that the host brings, which
 * stands at its end (`<label app-tick name="…"><input type="checkbox" … /></label>`).
 */
@Component({
  // eslint-disable-next-line @angular-eslint/component-selector
  selector: 'label[app-tick]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'hover:bg-accent/50 has-focus-visible:ring-ring/50 flex min-h-12.5 cursor-pointer items-center gap-3 py-1.5 has-disabled:cursor-not-allowed has-disabled:opacity-60 has-focus-visible:ring-3 has-focus-visible:ring-inset [&_input]:accent-primary [&_input]:size-5 [&_input]:shrink-0 [&_input]:outline-none',
  },
  template: `
    <ng-content select="[tickLead]" />
    <span class="flex min-w-0 flex-1 flex-col">
      <span
        class="leading-5 wrap-anywhere"
        [class]="
          mono() ? 'font-mono text-[0.8125rem] font-medium' : 'text-[0.9375rem] font-semibold'
        "
        >{{ name() }}
        @if (count() !== undefined) {
          <span class="text-muted-foreground font-mono text-xs font-medium">{{ count() }}</span>
        }
      </span>
      <span
        class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] text-pretty empty:hidden"
        >{{ note() }}<ng-content select="[tickNote]"
      /></span>
    </span>
    <ng-content />
  `,
})
export class Tick {
  readonly name = input.required<string>();
  readonly note = input('');
  /** How many it stands for. */
  readonly count = input<number>();
  /** A name that is machine text: a model, a repository. */
  readonly mono = input(false, { transform: booleanAttribute });
}
