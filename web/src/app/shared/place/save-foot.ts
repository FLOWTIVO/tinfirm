import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';

/**
 * What a page has not saved yet, in its foot (`thingFoot`) while there is something: what changed,
 * Discard and Save. Fields wait here; a switch saves at once and never does. With `form`, Save
 * submits that form.
 */
@Component({
  selector: 'app-save-foot',
  imports: [HlmButton, HlmSpinner],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex min-w-0 flex-1 flex-wrap items-center gap-2.5',
    role: 'region',
    'aria-label': 'Unsaved changes',
  },
  template: `
    <p
      class="min-w-0 flex-1 truncate text-sm"
      aria-live="polite"
      data-testid="unsaved-changes"
      [class]="
        blocked() ? 'text-destructive max-md:basis-full' : 'text-muted-foreground max-md:sr-only'
      "
    >
      {{ said() }}
    </p>
    <button
      hlmBtn
      variant="outline"
      type="button"
      data-testid="discard-changes"
      class="max-md:h-11.5"
      [disabled]="saving()"
      (click)="discard.emit()"
    >
      Discard
    </button>
    <button
      hlmBtn
      class="max-md:h-11.5 max-md:flex-1"
      [type]="form() ? 'submit' : 'button'"
      [attr.form]="form() || null"
      [attr.data-testid]="saveTestId()"
      [disabled]="saving() || !!blocked()"
      (click)="form() || save.emit()"
    >
      @if (saving()) {
        <hlm-spinner aria-hidden="true" />
      }
      {{ saveLabel() }}
    </button>
  `,
})
export class SaveFoot {
  /** What changed, in a few words each: "Conversations: 365 days, was 730". */
  readonly changes = input.required<readonly string[]>();
  readonly saving = input(false);
  /** Why it cannot be saved as it is; Save waits until it is gone. */
  readonly blocked = input<string | null>(null);
  /** The id of the form Save submits; without one, Save emits `save`. */
  readonly form = input('');
  readonly saveLabel = input('Save');
  readonly saveTestId = input('save-changes');

  readonly discard = output<void>();
  readonly save = output<void>();

  protected readonly said = computed(
    () => this.blocked() || `Not saved yet: ${this.changes().join(', ')}`,
  );
}
