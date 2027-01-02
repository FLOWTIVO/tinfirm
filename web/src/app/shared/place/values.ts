import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
  model,
  type ElementRef,
  viewChild,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideX } from '@ng-icons/lucide';

/** What stands in the field: the values taken, and what is being typed after them. */
interface Typed {
  readonly taken: readonly string[];
  readonly text: string;
}

function split(text: string): string[] {
  return text
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

function join({ taken, text }: Typed): string {
  return [...taken, text.trim()].filter(Boolean).join(', ');
}

/**
 * A field of several short values, such as statuses or labels (ADR-0146): each stands as a pill that
 * a tap takes out, and a comma, Enter or leaving the field takes what was typed. Its value is the
 * comma-separated text, which has what is being typed too, so a form never misses the last one.
 */
@Component({
  selector: 'app-values',
  imports: [NgIcon],
  providers: [provideIcons({ lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'bg-card border-input has-focus-visible:border-ring has-focus-visible:ring-ring/50 flex min-h-11 w-full min-w-0 flex-wrap items-center gap-1.5 rounded-[14px] border px-2 py-1.5 has-focus-visible:ring-3 md:min-h-9',
    '(click)': 'field().nativeElement.focus()',
  },
  template: `
    @for (value of typed().taken; track $index; let i = $index) {
      <button
        type="button"
        class="bg-secondary hover:bg-accent focus-visible:ring-ring/50 inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-full px-2.5 text-[0.8125rem] font-semibold outline-none focus-visible:ring-3"
        [class.font-mono]="mono()"
        [attr.aria-label]="'Take out ' + value"
        [attr.data-value]="value"
        (click)="take(i)"
      >
        <span class="truncate">{{ value }}</span>
        <ng-icon name="lucideX" size="14" class="text-muted-foreground" aria-hidden="true" />
      </button>
    }
    <input
      #input
      type="text"
      class="placeholder:text-muted-foreground h-7 min-w-24 flex-1 bg-transparent px-1.5 text-base outline-none md:text-sm"
      autocomplete="off"
      autocapitalize="off"
      [class.font-mono]="mono()"
      [id]="inputId()"
      [attr.maxlength]="maxlength()"
      [attr.aria-label]="label() || null"
      [attr.aria-describedby]="describedBy() || null"
      [placeholder]="typed().taken.length ? add() : placeholder() || add()"
      [value]="typed().text"
      (input)="type($any($event.target).value)"
      (keydown.enter)="commit(); $event.preventDefault()"
      (keydown.backspace)="back(input.value)"
      (blur)="commit()"
    />
  `,
})
export class Values {
  /** Comma-separated. */
  readonly value = model.required<string>();
  readonly inputId = input.required<string>();
  /** The accessible name, where no label names the field. */
  readonly label = input('');
  readonly placeholder = input('');
  /** Once it has a value: "Add a status". */
  readonly add = input('Add another');
  readonly describedBy = input('');
  readonly maxlength = input(255);
  readonly mono = input(false, { transform: booleanAttribute });

  protected readonly field = viewChild.required<ElementRef<HTMLInputElement>>('input');
  protected readonly typed = linkedSignal<string, Typed>({
    source: () => this.value(),
    computation: (value, previous) =>
      previous && join(previous.value) === value
        ? previous.value
        : { taken: split(value), text: '' },
  });
  /** How many values it has. */
  readonly count = computed(() => split(this.value()).length);

  protected type(text: string): void {
    const parts = text.split(',');
    const last = parts.pop() ?? '';
    this.set({ taken: [...this.typed().taken, ...split(parts.join(','))], text: last });
  }

  protected commit(): void {
    const { taken, text } = this.typed();
    if (text.trim()) this.set({ taken: [...taken, text.trim()], text: '' });
  }

  protected take(i: number): void {
    const { taken, text } = this.typed();
    this.set({ taken: taken.filter((_, j) => j !== i), text });
  }

  /** Backspace in an empty field takes the last value out. */
  protected back(text: string): void {
    if (!text && this.typed().taken.length) this.take(this.typed().taken.length - 1);
  }

  private set(typed: Typed): void {
    this.typed.set(typed);
    this.value.set(join(typed));
  }
}
