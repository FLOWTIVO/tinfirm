import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { HlmSwitch } from '@spartan-ng/helm/switch';
import { Api } from '../../../api/generated/api';
import { putModelHosting, putModelWithoutPrice } from '../../../api/generated/functions';
import type { ModelHosting } from '../../../api/generated/models';
import { validationMessage } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { ErrorAlert } from '../../../shared/error-alert';
import { Tick } from '../../../shared/place/choice';
import { Field } from '../../../shared/place/field';
import { PANEL } from '../../../shared/place/panel';
import { Setting } from '../../../shared/place/rows';
import { MODEL_HOSTING_LABELS } from '../../../shared/security-levels';
import { allowanceWords, modelNameError, type ModelRow, suggestionWords } from './model-rows';
import { MODELS_FORBIDDEN } from './model-settings-store';

const WHERE: readonly { value: ModelHosting; note: string }[] = [
  { value: 'CLOUD', note: 'A provider’s own service' },
  { value: 'PRIVATE_CLOUD', note: 'Yours at a provider. May read confidential systems' },
  { value: 'SELF_HOSTED', note: 'On your own hosts. May read restricted systems too' },
];

const PRICES_GUIDE =
  'https://docs.tinfirm.com/operator-guide/model-gateway/#prices-and-provider-keys';

/**
 * One model, or one to add: where it runs (ADR-0131), which decides the systems it may read, and
 * whether agents may use it although the gateway has no price for it (ADR-0135). Only an admin's
 * answer counts; the gateway only suggests. A prefix (`ollama/*`) answers for every model it begins
 * that has no answer of its own, and is allowed nothing without a price: that is by whole names.
 */
@Component({
  selector: 'app-model-panel',
  imports: [ErrorAlert, Field, HlmButton, HlmInput, HlmSpinner, HlmSwitch, PANEL, Setting, Tick],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      width="narrow"
      testId="model-panel"
      [heading]="adding() ? 'Add a model' : (row()?.model ?? '')"
      [open]="open()"
      (closed)="closed.emit()"
    >
      <form
        id="model-form"
        class="flex flex-col gap-4"
        novalidate
        (submit)="$event.preventDefault(); save()"
      >
        <app-error-alert [message]="error()" testId="model-error" />
        @if (adding()) {
          <app-field
            for="model-name"
            label="Its name at the gateway"
            hint="End with * for every model that starts with it."
            [error]="tried() ? nameError() : null"
          >
            <input
              hlmInput
              id="model-name"
              class="font-mono"
              autocomplete="off"
              autocapitalize="none"
              spellcheck="false"
              placeholder="ollama/*"
              [value]="name()"
              (input)="name.set($any($event.target).value)"
            />
          </app-field>
        }
        <fieldset class="min-w-0">
          <legend
            class="text-muted-foreground pb-1.5 text-[0.8125rem] leading-[1.125rem] font-semibold"
          >
            Where it runs
          </legend>
          <div class="divide-y border-t">
            @for (place of where; track place.value) {
              <label app-tick [name]="places[place.value]" [note]="place.note">
                <input
                  type="radio"
                  name="model-where"
                  [id]="'where-' + place.value"
                  [checked]="hosting() === place.value"
                  (change)="hosting.set(place.value)"
                />
              </label>
            }
            @if (noAnswer(); as words) {
              <label app-tick name="No answer of its own" [note]="words">
                <input
                  type="radio"
                  name="model-where"
                  id="where-none"
                  [checked]="hosting() === null"
                  (change)="hosting.set(null)"
                />
              </label>
            }
          </div>
          @if (tried() && nothingSaid()) {
            <p class="text-destructive pt-1.5 text-[0.8125rem] font-medium" role="alert">
              Say where it runs, or let agents use it without a price.
            </p>
          }
          @if (whereNote(); as text) {
            <p
              class="text-muted-foreground pt-1.5 text-[0.8125rem] leading-[1.1875rem] text-pretty"
              data-testid="hosting-detail"
            >
              {{ text }}
            </p>
          }
        </fieldset>
        @if (showsPrice()) {
          <div data-testid="model-price">
            <div
              app-setting
              wrap
              class="px-0!"
              name="Use it without a price"
              [value]="priceWords()"
              [opens]="false"
            >
              <hlm-switch
                settingEnd
                class="shrink-0"
                inputId="without-price"
                aria-label="Use it without a price"
                [checked]="without()"
                (checkedChange)="without.set($event)"
              />
            </div>
            <a
              class="text-primary text-sm font-semibold underline-offset-4 hover:underline"
              target="_blank"
              rel="noopener noreferrer"
              [href]="guide"
              >How to add a price to your gateway</a
            >
          </div>
        }
      </form>
      <div panelFoot class="contents">
        <button
          hlmBtn
          type="submit"
          form="model-form"
          class="max-md:flex-1"
          data-testid="save-model"
          [disabled]="saving()"
        >
          @if (saving()) {
            <hlm-spinner aria-hidden="true" />
          }
          {{ adding() ? 'Add' : 'Save' }}
        </button>
      </div>
    </app-panel>
  `,
})
export class ModelPanel {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);

  readonly open = input.required<boolean>();
  /** The model it shows; null to add one. */
  readonly row = input.required<ModelRow | null>();
  readonly adding = input(false);
  /** The gateway tells no prices (ADR-0094): nothing is said about them. */
  readonly prices = input(true);
  readonly closed = output<void>();
  readonly saved = output<void>();

  protected readonly where = WHERE;
  protected readonly places = MODEL_HOSTING_LABELS;
  protected readonly guide = PRICES_GUIDE;

  protected readonly name = linkedSignal({ source: this.open, computation: () => '' });
  protected readonly hosting = linkedSignal<boolean, ModelHosting | null>({
    source: this.open,
    computation: () => this.row()?.hosting ?? null,
  });
  protected readonly without = linkedSignal<boolean, boolean>({
    source: this.open,
    computation: () => !!this.row()?.allowed,
  });
  protected readonly tried = linkedSignal({ source: this.open, computation: () => false });
  protected readonly error = linkedSignal<boolean, string | null>({
    source: this.open,
    computation: () => null,
  });
  protected readonly saving = signal(false);

  protected readonly nameError = computed(() => modelNameError(this.name()));
  private readonly prefix = computed(() =>
    this.adding() ? this.name().trim().endsWith('*') : !!this.row()?.prefix,
  );
  /** Something to take back: its own answer, or its prefix's, which counts without one. */
  protected readonly noAnswer = computed(() => {
    const row = this.row();
    if (!row) return '';
    if (row.matchedBy) return `${MODEL_HOSTING_LABELS[row.effective]}, as ${row.matchedBy} says`;
    return row.hosting ? 'Counts as cloud' : '';
  });
  protected readonly whereNote = computed(() => {
    const row = this.row();
    if (!row) return '';
    const open = row.hosting || row.matchedBy ? '' : 'Nobody has said yet, so it counts as cloud. ';
    return `${open}${suggestionWords(row)}`.trim();
  });
  protected readonly showsPrice = computed(() => {
    if (!this.prices() || this.prefix()) return false;
    const row = this.row();
    return !row || row.allowed !== null || row.price === 'REFUSED';
  });
  protected readonly priceWords = computed(() => {
    const row = this.row();
    return row ? allowanceWords(row) : 'Its turns count as $0 on every budget';
  });
  protected readonly nothingSaid = computed(
    () => this.adding() && this.hosting() === null && !(this.without() && this.showsPrice()),
  );

  protected async save(): Promise<void> {
    const companyId = this.current.id();
    if (!companyId || this.saving()) return;
    this.tried.set(true);
    const row = this.row();
    if (this.adding() && (this.nameError() || this.nothingSaid())) return;
    const model = row?.model ?? this.name().trim();
    const hosting = this.hosting();
    const allowed = this.without() && this.showsPrice();
    const moves = hosting !== (row?.hosting ?? null);
    const prices = this.showsPrice() && allowed !== !!row?.allowed;
    this.saving.set(true);
    this.error.set(null);
    try {
      if (moves) await this.api.invoke(putModelHosting, { companyId, body: { model, hosting } });
      if (prices) {
        await this.api.invoke(putModelWithoutPrice, { companyId, body: { model, allowed } });
      }
      if (moves || prices) {
        this.notify.success(`${model} saved`);
        this.saved.emit();
      }
      this.closed.emit();
    } catch (error) {
      this.error.set(validationMessage(error, MODELS_FORBIDDEN));
      // What was saved before the refusal shows in the list.
      if (moves && prices) this.saved.emit();
    } finally {
      this.saving.set(false);
    }
  }
}
