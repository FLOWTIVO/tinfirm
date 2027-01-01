import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';

/** What a bar says: a plain share, a budget near its limit, or one that is spent. */
export type BarTone = 'muted' | 'warn' | 'fail';

const FILL: Record<BarTone, string> = {
  muted: 'bg-faint',
  warn: 'bg-warning',
  fail: 'bg-destructive',
};

/** A thin bar: a share of the largest, or how much of a limit is used (`meter`, then named). */
@Component({
  selector: 'app-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'bg-secondary block h-[5px] overflow-hidden rounded-full',
    '[attr.role]': "meter() ? 'meter' : null",
    '[attr.aria-hidden]': "meter() ? null : 'true'",
    '[attr.aria-label]': 'meter() || null',
    '[attr.aria-valuemin]': "meter() ? '0' : null",
    '[attr.aria-valuemax]': "meter() ? '100' : null",
    '[attr.aria-valuenow]': 'meter() ? percent() : null',
    '[attr.aria-valuetext]': 'meter() ? text() : null',
  },
  template: `<span
    class="block h-full rounded-full"
    [class]="fill[tone()]"
    [style.width.%]="percent()"
  ></span>`,
})
export class Bar {
  /** 0 to 1. */
  readonly share = input.required<number>();
  readonly tone = input<BarTone>('muted');
  /** What it measures, where it is more than a picture of a number beside it. */
  readonly meter = input('');
  readonly text = input('');
  protected readonly fill = FILL;
  protected readonly percent = computed(() =>
    Math.min(100, Math.max(0, Math.round(this.share() * 100))),
  );
}

/**
 * A row that compares an amount (ADR-0146): what leads it (`measureLead`), its name with the amount
 * at its end, a thin bar of the share, and one muted line (`note`, or `measureNote` for a state). In
 * a list of 42rem and wider the bar and the amount have columns (`--row-bar`, `--row-value`), and
 * `figures` stand between them instead of the note, and the kind beside the name.
 */
@Component({
  // eslint-disable-next-line @angular-eslint/component-selector
  selector: 'a[app-measure], button[app-measure], div[app-measure]',
  imports: [Bar],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      '[&:is(a,button)]:hover:bg-accent/50 focus-visible:ring-ring/50 grid w-full min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 px-4 text-start outline-none [grid-template-areas:"lead_name_value"_"lead_bar_bar"_"lead_note_note"] focus-visible:ring-3 focus-visible:ring-inset @2xl:grid-cols-[auto_minmax(0,1fr)_var(--row-bar,17.5rem)_auto_var(--row-value,9rem)] @2xl:px-4.5',
    '[class]': 'look()',
  },
  template: `
    <span class="[grid-area:lead] empty:hidden"><ng-content select="[measureLead]" /></span>
    <span
      class="truncate leading-5 [grid-area:name]"
      [class]="
        (under() ? 'text-sm' : 'text-[0.9375rem] font-semibold') + (mono() ? ' font-mono' : '')
      "
      >{{ heading() }}
      @if (figures().length > 0 && kind()) {
        <span
          class="text-muted-foreground hidden font-sans text-[0.8125rem] font-normal @2xl:inline"
          aria-hidden="true"
        >
          {{ kind() }}</span
        >
      }
    </span>
    <span
      class="text-end text-sm leading-5 whitespace-nowrap tabular-nums [grid-area:value]"
      data-testid="amount"
      ><span class="font-semibold">{{ amount() }}</span>
      @if (of(); as limit) {
        <span class="text-muted-foreground"> of {{ limit }}</span>
      }
    </span>
    @if (share() !== null) {
      <app-bar
        class="my-1.25 [grid-area:bar] @2xl:mx-3"
        [share]="share()!"
        [tone]="tone()"
        [meter]="meter()"
        [text]="of() ? amount() + ' of ' + of() : amount()"
      />
    }
    <span
      class="text-muted-foreground truncate text-[0.8125rem] leading-[1.125rem] [grid-area:note] empty:hidden"
      [class.@2xl:hidden]="figures().length > 0"
      ><ng-content select="[measureNote]" />{{ line() }}</span
    >
    <span
      class="hidden items-center text-sm tabular-nums [grid-area:figures] @2xl:flex"
      aria-hidden="true"
    >
      @for (figure of figures(); track $index) {
        <span class="w-20 text-end">{{ figure }}</span>
      }
    </span>
  `,
})
export class Measure {
  readonly heading = input.required<string>();
  /** A name that is machine text: a model, a key. */
  readonly mono = input(false, { transform: booleanAttribute });
  readonly amount = input.required<string>();
  /** The limit the amount counts against: "$50.00 of $50". */
  readonly of = input('');
  /** 0 to 1; null for what has no share. */
  readonly share = input<number | null>(null);
  readonly tone = input<BarTone>('muted');
  /** Names the bar as a meter, where it says how much of a limit is used. */
  readonly meter = input('');
  /** What kind of thing it is, where its name does not say it: "Service account". */
  readonly kind = input('');
  readonly note = input('');
  /** The note's figures, as columns of a wide list. */
  readonly figures = input<readonly string[]>([]);
  /** A part of the row above it. */
  readonly under = input(false, { transform: booleanAttribute });

  protected readonly line = computed(() => [this.kind(), this.note()].filter(Boolean).join(' · '));
  protected readonly look = computed(
    () =>
      (this.under() ? 'bg-muted py-2 ps-16! @2xl:ps-[4.125rem]! ' : 'py-3 ') +
      (this.figures().length > 0
        ? '@2xl:[grid-template-areas:"lead_name_bar_figures_value"]'
        : '@2xl:grid-rows-[1fr_auto] @2xl:[grid-template-areas:"lead_name_bar_figures_value"_"lead_note_bar_figures_value"]'),
  );
}
