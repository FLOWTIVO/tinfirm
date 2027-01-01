import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { Tick } from '../../../shared/place/choice';
import { Segmented, type SegmentedOption } from '../../../shared/segmented';
import { modelChoices } from './model-access-view';

/**
 * Which models a key may call: all of them (or the company's default), or only those ticked. What
 * was ticked and the gateway no longer serves stays in the list, so that nothing stored is dropped
 * unseen.
 */
@Component({
  selector: 'app-model-picker',
  imports: [Segmented, Tick],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-1.5' },
  template: `
    <span class="text-[0.8125rem] leading-[1.125rem] font-semibold" [id]="inputId() + '-label'"
      >Models</span
    >
    <div class="flex">
      <app-segmented
        [inputId]="inputId()"
        [labelledBy]="inputId() + '-label'"
        [options]="options()"
        [value]="limited() ? 'only' : 'all'"
        (valueChange)="limitedChange.emit($event === 'only')"
      />
    </div>
    @if (note(); as text) {
      <p
        class="text-muted-foreground text-[0.8125rem] leading-[1.125rem]"
        data-testid="models-note"
      >
        {{ text }}
      </p>
    }
    @if (limited()) {
      <ul class="divide-y border-t" aria-label="Models it may use">
        @for (choice of choices(); track choice.name) {
          <li>
            <label
              app-tick
              mono
              [name]="choice.name"
              [note]="choice.served ? '' : 'Not served by the gateway now'"
            >
              <input
                type="checkbox"
                [checked]="picked().includes(choice.name)"
                (change)="toggle(choice.name, $any($event.target).checked)"
              />
            </label>
          </li>
        }
      </ul>
    }
    @if (error(); as text) {
      <p class="text-destructive text-[0.8125rem] leading-[1.125rem] font-medium" role="alert">
        {{ text }}
      </p>
    }
  `,
})
export class ModelPicker {
  readonly inputId = input.required<string>();
  /** The first choice: "Every model", or "The default". */
  readonly all = input('Every model');
  readonly limited = input.required<boolean>();
  readonly picked = input.required<readonly string[]>();
  /** The models the gateway serves. */
  readonly served = input.required<readonly string[]>();
  readonly note = input<string | null>(null);
  readonly error = input<string | null>();
  readonly limitedChange = output<boolean>();
  readonly pickedChange = output<string[]>();

  protected readonly choices = computed(() => modelChoices(this.served(), this.picked()));
  protected readonly options = computed<SegmentedOption[]>(() => [
    { value: 'all', label: this.all() },
    { value: 'only', label: 'Only these', disabled: this.choices().length === 0 },
  ]);

  protected toggle(name: string, checked: boolean): void {
    const rest = this.picked().filter((model) => model !== name);
    this.pickedChange.emit(checked ? [...rest, name] : rest);
  }
}
