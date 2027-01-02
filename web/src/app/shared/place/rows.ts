import { booleanAttribute, ChangeDetectionStrategy, Component, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronRight } from '@ng-icons/lucide';
import { Time } from '../time';
import { StateText, type Tone, TONE_TEXT } from './state-text';
import { Tile } from './tile';

/** A white sheet of rows: with a hairline and round corners from `md`, from edge to edge on a phone. */
@Component({
  selector: 'app-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'bg-card block md:overflow-hidden md:rounded-[14px] md:border',
    '[class]': "card() ? 'max-md:overflow-hidden max-md:rounded-[14px] max-md:border' : ''",
  },
  template: `<ng-content />`,
})
export class Sheet {
  /** A card on the ground on a phone too. */
  readonly card = input(false, { transform: booleanAttribute });
}

/** The rows under one heading of a sheet: `<ul>` with an `<li>` for each row; no heading, no name. */
@Component({
  selector: 'app-row-group',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'group/rows block not-first:border-t' },
  template: `
    @if (heading(); as text) {
      <div
        class="flex min-h-10 items-center gap-2 border-b px-4 pt-2.5 pb-2 text-[0.8125rem] leading-[1.125rem] font-semibold @2xl:px-4.5"
        [class]="tones[tone()]"
      >
        <h2 class="flex items-center gap-2">
          {{ text }}
          @if (count() !== undefined) {
            <span class="font-mono text-xs font-medium">{{ count() }}</span>
          }
        </h2>
        <span class="ms-auto empty:hidden"><ng-content select="[groupAction]" /></span>
      </div>
    }
    <ul class="divide-y" [attr.aria-label]="heading() || label() || null">
      <ng-content />
    </ul>
  `,
})
export class RowGroup {
  readonly heading = input('');
  /** The list's name where no heading shows. */
  readonly label = input('');
  readonly count = input<number | string>();
  readonly tone = input<Tone>('muted');
  protected readonly tones = TONE_TEXT;
}

/**
 * A row of a list (ADR-0146), a link or a button, or a `div` that opens nothing: what leads it
 * (`rowLead`: an `app-tile`), a muted line of who or what kind (`rowOver`) with the time at its end,
 * its name, and one line of state and what matters (`rowNote`, led by an `app-state`). In a list of 42rem and wider the line of kind
 * moves under the name, and state and time have columns; before the time stands `rowMeta` (whose it
 * is), which shows only there; `rowEnd` stands at the end of a narrow row's first line instead. A
 * short word may follow the name (`rowTag`: a version, "(you)"), and a time that is not said as how
 * long ago comes as `rowTime`.
 *
 * `stacked`: in a wide list too the note stays under the name, and only `rowMeta` has a column.
 *
 * What acts on the row without opening it stands after it in its `<li class="flex items-center">`.
 */
@Component({
  // eslint-disable-next-line @angular-eslint/component-selector
  selector: 'a[app-row], button[app-row], div[app-row]',
  imports: [Time],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      '[&:is(a,button)]:hover:bg-accent/50 focus-visible:ring-ring/50 grid w-full min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 px-4 py-3 text-start outline-none [grid-template-areas:"lead_over_time"_"lead_title_title"_"lead_note_note"] focus-visible:ring-3 focus-visible:ring-inset @max-2xl:has-[>[data-over]:empty]:[grid-template-areas:"lead_title_time"_"lead_note_note"] @2xl:items-center @2xl:px-4.5 has-[>[data-lead]:empty]:ps-1 @2xl:has-[>[data-lead]:empty]:ps-1.5',
    '[class]': 'stacked() ? STACKED : COLUMNS',
    '[class.bg-accent!]': 'selected()',
    '[attr.aria-current]': "selected() ? 'page' : null",
  },
  template: `
    <!-- Without one the row starts where its column would end: the gap after it is taken back. -->
    <span class="self-center [grid-area:lead] empty:hidden" data-lead
      ><ng-content select="[rowLead]"
    /></span>
    <span
      class="text-muted-foreground truncate pb-0.5 text-[0.8125rem] leading-[1.125rem] [grid-area:over] empty:hidden @2xl:pt-0.5 @2xl:pb-0"
      data-over
      ><ng-content select="[rowOver]"
    /></span>
    <span
      class="text-muted-foreground flex items-center justify-end gap-1.5 text-end text-xs leading-[1.125rem] whitespace-nowrap [grid-area:time] empty:hidden @2xl:text-[0.8125rem]"
    >
      <span
        class="hidden min-w-0 truncate empty:hidden! @2xl:inline"
        [class]="time() ? 'flex-1 text-start' : ''"
        ><ng-content select="[rowMeta]"
      /></span>
      <span class="empty:hidden @2xl:hidden"><ng-content select="[rowEnd]" /></span>
      @if (time(); as at) {
        <app-time mode="short" [value]="at" />
      }
      <ng-content select="[rowTime]" />
    </span>
    <span
      class="line-clamp-2 text-[0.9375rem] leading-5 font-semibold wrap-anywhere [grid-area:title] @2xl:line-clamp-1"
      [class.text-muted-foreground]="off()"
      [class]="mono() ? 'font-mono text-sm font-medium!' : ''"
      >{{ heading()
      }}<span class="text-muted-foreground ms-1.5 text-[0.8125rem] font-normal empty:hidden"
        ><ng-content select="[rowTag]" /></span
    ></span>
    <span
      class="text-muted-foreground flex min-w-0 items-center gap-1.5 pt-0.5 text-[0.8125rem] leading-[1.1875rem] [grid-area:note] empty:hidden @2xl:pt-0 [&>*:not(app-state)]:truncate"
      ><ng-content select="[rowNote]"
    /></span>
  `,
})
export class Row {
  readonly heading = input.required<string>();
  /** When it happened last. */
  readonly time = input<string | null>();
  readonly selected = input(false);
  /** A name that is machine text: a model, an address. */
  readonly mono = input(false, { transform: booleanAttribute });
  /** Of something that is off, paused or ended. */
  readonly off = input(false, { transform: booleanAttribute });
  /** The note says what the thing is, rather than how it stands: it stays under the name. */
  readonly stacked = input(false, { transform: booleanAttribute });

  protected readonly COLUMNS =
    '@2xl:grid-cols-[auto_minmax(0,1fr)_var(--row-note,17rem)_var(--row-meta,6.5rem)] @2xl:grid-rows-[1fr_auto] @2xl:[grid-template-areas:"lead_title_note_time"_"lead_over_note_time"]';
  protected readonly STACKED =
    '@2xl:grid-cols-[auto_minmax(0,1fr)_auto] @2xl:[grid-template-areas:"lead_title_time"_"lead_note_time"]';
}

/**
 * A line of settings or facts (ADR-0146): its name, its value under it, and where it leads. A link
 * or a button opens it; a `div` only holds a control (`settingEnd`: a switch, a small button), and
 * a `label` the control that the whole line changes.
 */
@Component({
  // eslint-disable-next-line @angular-eslint/component-selector
  selector: 'a[app-setting], button[app-setting], div[app-setting], label[app-setting]',
  imports: [NgIcon],
  providers: [provideIcons({ lucideChevronRight })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'flex min-h-14 w-full min-w-0 items-center gap-3.5 px-4 py-2 text-start outline-none @2xl:px-4.5 [&:is(a,button)]:hover:bg-accent/50 focus-visible:ring-ring/50 focus-visible:ring-3 focus-visible:ring-inset',
  },
  template: `
    @if (icon(); as glyph) {
      <ng-icon class="text-muted-foreground shrink-0 text-lg" aria-hidden="true" [name]="glyph" />
    }
    <ng-content select="[settingLead]" />
    <span class="flex min-w-0 flex-1 flex-col">
      <span
        class="leading-5 wrap-anywhere"
        [class]="mono() ? 'font-mono text-sm font-medium' : 'text-[0.9375rem] font-semibold'"
        [class.text-muted-foreground]="off()"
        >{{ name() }}</span
      >
      <span
        class="text-[0.8125rem] leading-[1.125rem] empty:hidden"
        [class]="tones[tone()] + (wrap() ? ' text-pretty' : ' truncate')"
        >{{ value() }}<ng-content select="[settingValue]"
      /></span>
    </span>
    <ng-content select="[settingEnd]" />
    @if (opens()) {
      <ng-icon
        name="lucideChevronRight"
        class="text-muted-foreground shrink-0 text-lg"
        aria-hidden="true"
      />
    }
  `,
})
export class Setting {
  readonly name = input.required<string>();
  readonly value = input('');
  /** One the host provides. */
  readonly icon = input<string>();
  readonly tone = input<Tone>('muted');
  /** A name that is machine text: a secret's. */
  readonly mono = input(false, { transform: booleanAttribute });
  /** Of something that is off or not set up. */
  readonly off = input(false, { transform: booleanAttribute });
  /** The value takes the lines it needs. */
  readonly wrap = input(false, { transform: booleanAttribute });
  /** It leads somewhere, which the arrow at its end says. */
  readonly opens = input(true, { transform: booleanAttribute });
  protected readonly tones = TONE_TEXT;
}

/** A name and its value on one line, in a `<dl>`: `<div app-fact name="Address">…</div>`. */
@Component({
  // eslint-disable-next-line @angular-eslint/component-selector
  selector: 'div[app-fact]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex items-baseline gap-3 py-1.5 text-sm leading-5' },
  template: `
    <dt class="text-muted-foreground w-29 shrink-0">{{ name() }}</dt>
    <dd class="min-w-0 flex-1 wrap-anywhere"><ng-content /></dd>
  `,
})
export class Fact {
  readonly name = input.required<string>();
}

/** What a page of rows imports. */
export const ROWS = [Sheet, RowGroup, Row, Setting, Fact, StateText, Tile] as const;
