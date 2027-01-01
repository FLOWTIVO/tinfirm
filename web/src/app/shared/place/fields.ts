import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  output,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronDown, lucideChevronRight } from '@ng-icons/lucide';
import { Tile } from './tile';

/**
 * A field of a form (ADR-0146): its name, what it takes, and one line under it that says what is not
 * obvious. `for` names the control; without it the name is that of a group, whose control says
 * `aria-labelledby="{labelId}"`.
 */
@Component({
  selector: 'app-field',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-w-0 flex-col gap-1.5 [&>hlm-native-select]:w-full' },
  template: `
    @if (for(); as id) {
      <label class="text-[0.8125rem] font-semibold" [attr.for]="id" [attr.id]="labelId() || null">{{
        name()
      }}</label>
    } @else {
      <span class="text-[0.8125rem] font-semibold" [attr.id]="labelId() || null">{{ name() }}</span>
    }
    <ng-content />
    @if (hint(); as text) {
      <p class="text-muted-foreground text-xs text-pretty" [attr.id]="hintId() || null">
        {{ text }}
      </p>
    }
    @if (error(); as text) {
      <p class="text-destructive text-xs text-pretty" role="alert">{{ text }}</p>
    }
  `,
})
export class Field {
  readonly name = input.required<string>();
  readonly for = input('');
  readonly labelId = input('');
  readonly hint = input<string | null | undefined>('');
  readonly hintId = input('');
  readonly error = input<string | null | undefined>('');
}

/**
 * One of several choices, each with a line that says what it does: a radio, or with `many` a
 * checkbox. `framed` puts each in a frame, for two or three that decide much; without it they stand
 * as rows of a list. What a picked choice opens up stands under it, in the content.
 */
@Component({
  selector: 'app-option',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
  template: `
    <label
      class="has-focus-visible:ring-ring/50 flex min-w-0 cursor-pointer items-start gap-3 rounded-[14px] has-disabled:cursor-not-allowed has-focus-visible:ring-3"
      [class]="
        framed()
          ? 'has-checked:border-primary has-checked:ring-primary/20 border px-3.5 py-3'
          : many()
            ? 'py-2'
            : 'has-checked:bg-secondary hover:bg-accent px-3 py-2.5'
      "
    >
      <input
        class="accent-primary size-[1.125rem] shrink-0"
        [class.mt-px]="note()"
        [attr.type]="many() ? 'checkbox' : 'radio'"
        [attr.name]="group() || null"
        [attr.id]="inputId() || null"
        [attr.data-testid]="testId() || null"
        [value]="value()"
        [checked]="checked()"
        [disabled]="disabled()"
        (change)="picked.emit($any($event.target).checked)"
      />
      <span class="flex min-w-0 flex-1 flex-col gap-0.5" [class.opacity-60]="disabled()">
        <span
          class="text-sm leading-5 wrap-anywhere"
          [class.font-semibold]="!!note() || framed()"
          >{{ heading() }}</span
        >
        @if (note(); as text) {
          <span class="text-muted-foreground text-xs text-pretty wrap-anywhere">{{ text }}</span>
        }
      </span>
    </label>
    <ng-content />
  `,
})
export class Option {
  readonly heading = input.required<string>();
  readonly note = input<string | null | undefined>('');
  /** The radio group's name. */
  readonly group = input('');
  readonly value = input('');
  readonly checked = input(false);
  readonly many = input(false, { transform: booleanAttribute });
  readonly framed = input(false, { transform: booleanAttribute });
  readonly disabled = input(false);
  readonly inputId = input('');
  readonly testId = input('');
  /** Ticked or not; a radio only ever says true. */
  readonly picked = output<boolean>();
}

/**
 * A switch with its name and a line that says what it does, on a row of a form: on or off at once.
 */
@Component({
  selector: 'app-switch',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
  template: `
    <label
      class="has-focus-visible:ring-ring/50 flex min-h-11 min-w-0 cursor-pointer items-center gap-4 rounded-lg has-disabled:cursor-not-allowed has-disabled:opacity-60 has-focus-visible:ring-3"
    >
      <span class="flex min-w-0 flex-1 flex-col gap-0.5">
        <span class="text-sm font-semibold">{{ heading() }}</span>
        @if (note(); as text) {
          <span class="text-muted-foreground text-xs text-pretty">{{ text }}</span>
        }
      </span>
      <input
        type="checkbox"
        role="switch"
        class="sr-only"
        [attr.id]="inputId() || null"
        [attr.data-testid]="testId() || null"
        [checked]="checked()"
        [disabled]="disabled()"
        (change)="picked.emit($any($event.target).checked)"
      />
      <span
        class="flex h-6 w-10 shrink-0 items-center rounded-full px-0.5 transition-colors"
        aria-hidden="true"
        [class]="checked() ? 'bg-primary justify-end' : 'bg-input justify-start'"
      >
        <span class="bg-card size-5 rounded-full shadow-sm"></span>
      </span>
    </label>
  `,
})
export class SwitchRow {
  readonly heading = input.required<string>();
  readonly note = input<string | null | undefined>('');
  readonly checked = input(false);
  readonly disabled = input(false);
  readonly inputId = input('');
  readonly testId = input('');
  readonly picked = output<boolean>();
}

/**
 * A field that is chosen in a panel: it shows what is chosen, as a select does, or with `more` as a
 * row that leads on. A choice with a picture shows it (`icon`, or `tile` for an agent's letters).
 */
@Component({
  // A button for the host, so that a label, a form and the keyboard treat it as one.
  // eslint-disable-next-line @angular-eslint/component-selector
  selector: 'button[app-pick]',
  imports: [NgIcon, Tile],
  providers: [provideIcons({ lucideChevronDown, lucideChevronRight })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    type: 'button',
    'aria-haspopup': 'dialog',
    class:
      'bg-card hover:bg-accent focus-visible:ring-ring/50 flex min-h-11 w-full min-w-0 items-center gap-3 rounded-[14px] border px-3.5 py-2 text-start text-[0.9375rem] outline-none focus-visible:ring-3 disabled:opacity-60 md:min-h-10 md:text-sm',
  },
  template: `
    @if (agent(); as name) {
      <app-tile small [agent]="name" />
    } @else if (icon(); as name) {
      <ng-icon class="text-primary shrink-0" size="18" aria-hidden="true" [name]="name" />
    }
    <span class="flex min-w-0 flex-1 flex-col">
      <span
        class="wrap-anywhere"
        [class.font-semibold]="!!note()"
        [class.text-muted-foreground]="!value()"
        >{{ value() || placeholder() }}</span
      >
      @if (note(); as text) {
        <span
          class="text-xs wrap-anywhere"
          [class]="needs() ? 'text-human' : 'text-muted-foreground'"
          >{{ text }}</span
        >
      }
    </span>
    <ng-icon
      class="text-muted-foreground shrink-0"
      size="18"
      aria-hidden="true"
      [name]="chevron()"
    />
  `,
})
export class Pick {
  readonly value = input<string | null | undefined>('');
  readonly placeholder = input('Choose');
  readonly note = input<string | null | undefined>('');
  /** The note is something the reader must do. */
  readonly needs = input(false);
  readonly icon = input<string | null | undefined>('');
  readonly agent = input<string | null | undefined>('');
  /** It leads to more than a choice. */
  readonly more = input(false, { transform: booleanAttribute });
  protected readonly chevron = computed(() =>
    this.more() ? 'lucideChevronRight' : 'lucideChevronDown',
  );
}

export const FIELDS = [Field, Option, SwitchRow, Pick] as const;
