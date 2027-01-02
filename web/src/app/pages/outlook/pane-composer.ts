import { ChangeDetectionStrategy, Component, input, model, output } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowUp } from '@ng-icons/lucide';
import { HlmSpinner } from '@spartan-ng/helm/spinner';

/** The box at the foot of the pane: one row that grows, sent with its button or Ctrl+Enter. */
@Component({
  selector: 'app-pane-composer',
  imports: [HlmSpinner, NgIcon],
  providers: [provideIcons({ lucideArrowUp })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'bg-card block shrink-0 px-2.5 pt-2 pb-3' },
  template: `
    <form
      class="focus-within:ring-ring/40 mx-auto flex max-w-xl items-end gap-1 rounded-[26px] border p-[3px] transition-shadow focus-within:ring-3"
      (submit)="submit($event)"
    >
      <label class="sr-only" [for]="inputId()">{{ label() }}</label>
      <textarea
        #box
        rows="1"
        class="placeholder:text-muted-foreground max-h-[min(12rem,40dvh)] min-h-11 min-w-0 flex-1 resize-none bg-transparent ps-4 pe-1.5 pt-2.5 pb-2.5 text-base leading-6 outline-none [field-sizing:content]"
        [id]="inputId()"
        [placeholder]="placeholder()"
        [value]="value()"
        (input)="value.set(box.value)"
        (keydown.control.enter)="submit($event)"
        (keydown.meta.enter)="submit($event)"
      ></textarea>
      <button
        type="submit"
        class="bg-primary text-primary-foreground focus-visible:ring-ring/50 inline-flex size-11 shrink-0 items-center justify-center rounded-full outline-none hover:opacity-90 focus-visible:ring-3 disabled:opacity-50"
        title="Send"
        [disabled]="disabled() || busy() || !value().trim()"
      >
        @if (busy()) {
          <hlm-spinner class="size-4" aria-hidden="true" />
        } @else {
          <ng-icon name="lucideArrowUp" class="text-xl" aria-hidden="true" />
        }
        <span class="sr-only">Send</span>
      </button>
    </form>
  `,
})
export class PaneComposer {
  readonly inputId = input.required<string>();
  readonly label = input.required<string>();
  readonly placeholder = input.required<string>();
  readonly value = model.required<string>();
  readonly busy = input(false);
  readonly disabled = input(false);
  readonly sent = output<void>();

  protected submit(event: Event): void {
    event.preventDefault();
    if (!this.disabled() && !this.busy() && this.value().trim()) this.sent.emit();
  }
}
