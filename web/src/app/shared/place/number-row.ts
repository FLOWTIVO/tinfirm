import { booleanAttribute, ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleAlert } from '@ng-icons/lucide';
import { HlmInput } from '@spartan-ng/helm/input';

/**
 * A line of settings with a number at its end, typed in place: its name, one line of what it limits
 * or, once it changed, what it was; and what is wrong with it. The number stays text until the host
 * saves it.
 */
@Component({
  selector: 'app-number-row',
  imports: [HlmInput, NgIcon],
  providers: [provideIcons({ lucideCircleAlert })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-14 flex-wrap items-center gap-x-3.5 px-4 py-1.5 @2xl:px-4.5' },
  template: `
    <div class="flex min-w-0 flex-1 flex-col">
      <label class="text-[0.9375rem] leading-5 font-semibold" [for]="inputId()">{{ name() }}</label>
      <span
        class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] text-pretty empty:hidden"
        [id]="inputId() + '-help'"
        >{{ was() === null ? note() : 'Was ' + was() }}</span
      >
    </div>
    <span class="flex shrink-0 items-center gap-2">
      @if (before(); as sign) {
        <span class="text-muted-foreground text-sm">{{ sign }}</span>
      }
      <input
        hlmInput
        autocomplete="off"
        class="w-20 text-end tabular-nums max-md:h-11"
        [class.border-primary]="was() !== null && !error()"
        [id]="inputId()"
        [inputMode]="decimal() ? 'decimal' : 'numeric'"
        [attr.data-testid]="inputId()"
        [aria-describedby]="error() ? inputId() + '-error' : inputId() + '-help'"
        [placeholder]="placeholder()"
        [readOnly]="readOnly()"
        [forceInvalid]="!!error()"
        [value]="value()"
        (input)="value.set($any($event.target).value)"
      />
      @if (unit(); as text) {
        <span class="text-muted-foreground text-sm">{{ text }}</span>
      }
    </span>
    @if (error(); as text) {
      <p
        class="text-destructive flex w-full items-start gap-1.5 pt-1 text-[0.8125rem] leading-[1.125rem] font-medium"
        role="alert"
        [id]="inputId() + '-error'"
      >
        <ng-icon name="lucideCircleAlert" class="mt-0.5 shrink-0" size="14" aria-hidden="true" />{{
          text
        }}
      </p>
    }
  `,
})
export class NumberRow {
  readonly inputId = input.required<string>();
  readonly name = input.required<string>();
  readonly note = input('');
  readonly value = model.required<string>();
  /** What stands before or after the number: "$", "days". */
  readonly before = input('');
  readonly unit = input('');
  /** The saved value that a change replaces; null while it is the same. */
  readonly was = input<string | null>(null);
  readonly error = input<string | null>(null);
  readonly placeholder = input('');
  readonly decimal = input(false, { transform: booleanAttribute });
  readonly readOnly = input(false);
}
