import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import type { ModelSettings } from '../../../api/generated/models';
import { ErrorAlert } from '../../../shared/error-alert';
import { Field } from '../../../shared/place/field';
import { PANEL } from '../../../shared/place/panel';
import {
  PERIOD_UNITS,
  type ReachedPrincipal,
  reachPhrase,
  settingsChanges,
  settingsErrors,
  type SettingsForm,
  settingsForm,
} from './model-access-view';
import { ModelPicker } from './model-picker';
import { ModelSettingsStore } from './model-settings-store';

/**
 * Everyone's budget: the amount, how often it starts afresh, and the models of every member and
 * service account without their own. It says whose key a change reaches before it is saved.
 */
@Component({
  selector: 'app-default-budget-panel',
  imports: [
    ErrorAlert,
    Field,
    HlmButton,
    HlmInput,
    HlmNativeSelectImports,
    HlmSpinner,
    ModelPicker,
    PANEL,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      heading="Everyone’s budget"
      width="narrow"
      testId="default-budget-panel"
      [open]="open()"
      (closed)="closed.emit()"
    >
      <form
        id="default-budget-form"
        class="flex flex-col gap-4"
        novalidate
        (submit)="$event.preventDefault(); save()"
      >
        <app-error-alert [message]="store.saveError()" testId="save-error" />
        <div class="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-3.5">
          <app-field for="default-budget" label="Amount" [error]="shown().budget">
            <div class="relative">
              <span
                class="text-muted-foreground pointer-events-none absolute start-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
                >$</span
              >
              <input
                hlmInput
                id="default-budget"
                class="w-full ps-7 tabular-nums"
                inputmode="decimal"
                autocomplete="off"
                [value]="form().budget"
                (input)="patch({ budget: $any($event.target).value })"
              />
            </div>
          </app-field>
          <app-field for="budget-period-count" label="Every" [error]="shown().period">
            <div class="flex gap-2">
              <input
                hlmInput
                id="budget-period-count"
                class="w-16 tabular-nums"
                inputmode="numeric"
                autocomplete="off"
                [value]="form().periodCount"
                (input)="patch({ periodCount: $any($event.target).value })"
              />
              <label class="sr-only" for="budget-period-unit">Period unit</label>
              <hlm-native-select
                class="min-w-0 flex-1"
                selectId="budget-period-unit"
                [value]="form().periodUnit"
                (valueChange)="setUnit($event)"
              >
                @for (unit of units; track unit.value) {
                  <option [value]="unit.value">
                    {{ form().periodCount.trim() === '1' ? unit.one : unit.many }}
                  </option>
                }
              </hlm-native-select>
            </div>
          </app-field>
        </div>
        <app-model-picker
          inputId="default-models"
          [limited]="form().modelsLimited"
          [picked]="form().models"
          [served]="store.models()"
          [note]="store.modelsNote()"
          [error]="shown().models"
          (limitedChange)="patch({ modelsLimited: $event })"
          (pickedChange)="patch({ models: $event })"
        />
        <p
          class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty"
          aria-live="polite"
          data-testid="reach"
        >
          {{
            reach() ??
              'For every member and service account without a budget of their own. A period counts from when a key was made.'
          }}
        </p>
      </form>
      <div panelFoot class="contents">
        <button
          hlmBtn
          type="submit"
          form="default-budget-form"
          class="max-md:flex-1"
          data-testid="save-default-budget"
          [disabled]="store.saving()"
        >
          @if (store.saving()) {
            <hlm-spinner aria-hidden="true" />
          }
          Save for everyone
        </button>
      </div>
    </app-panel>
  `,
})
export class DefaultBudgetPanel {
  protected readonly store = inject(ModelSettingsStore);

  readonly open = input.required<boolean>();
  readonly settings = input.required<ModelSettings>();
  /** Everyone whose key a change may reach, as read. */
  readonly principals = input.required<readonly ReachedPrincipal[]>();
  readonly closed = output<void>();
  readonly saved = output<void>();

  protected readonly units = PERIOD_UNITS;
  /** What is stored, each time the panel opens. */
  protected readonly form = linkedSignal<boolean, SettingsForm>({
    source: this.open,
    computation: () => settingsForm(this.settings()),
  });
  private readonly tried = linkedSignal({ source: this.open, computation: () => false });
  private readonly errors = computed(() => settingsErrors(this.form(), this.settings()));
  protected readonly shown = computed(() => (this.tried() ? this.errors() : {}));
  private readonly changes = computed(() => settingsChanges(this.form(), this.settings()));
  protected readonly reach = computed(() => {
    const { budget, period, models } = this.errors();
    return budget || period || models ? null : reachPhrase(this.changes(), this.principals());
  });

  protected patch(change: Partial<SettingsForm>): void {
    this.form.update((form) => ({ ...form, ...change }));
  }

  protected setUnit(value: string | null | undefined): void {
    const unit = PERIOD_UNITS.find((u) => u.value === value)?.value;
    if (unit) this.patch({ periodUnit: unit });
  }

  protected async save(): Promise<void> {
    this.tried.set(true);
    const { budget, period, models } = this.errors();
    if (budget || period || models) return;
    if (this.changes().length === 0) {
      this.closed.emit();
      return;
    }
    if (await this.store.save(this.form(), 'Everyone’s budget saved')) this.saved.emit();
  }
}
