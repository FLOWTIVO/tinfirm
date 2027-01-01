import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  type ElementRef,
  inject,
  input,
  linkedSignal,
  output,
  resource,
  viewChild,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePlus, lucideX } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { getSpend$Json } from '../../../api/generated/functions';
import type { ModelSettings } from '../../../api/generated/models';
import { CurrentCompany } from '../../../core/current-company';
import { ErrorAlert } from '../../../shared/error-alert';
import { formatUsd } from '../../../shared/labels';
import { Field } from '../../../shared/place/field';
import { PANEL } from '../../../shared/place/panel';
import { DEFAULT_THRESHOLDS, settingsErrors, settingsForm } from './model-access-view';
import { ModelSettingsStore } from './model-settings-store';

/** At most this many percentages of a budget tell its person. */
const MOST = 3;

const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' });

/**
 * Who is told of spending, in the inbox (the package 6 contract, §5.3): a person at one to three
 * percentages of their budget, and the admins when the company's month passes an amount. An alert
 * caps nothing.
 */
@Component({
  selector: 'app-alerts-panel',
  imports: [ErrorAlert, Field, HlmButton, HlmInput, HlmSpinner, NgIcon, PANEL],
  providers: [provideIcons({ lucidePlus, lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      heading="Alerts"
      width="narrow"
      testId="alerts-panel"
      [open]="open()"
      (closed)="closed.emit()"
    >
      <form
        id="alerts-form"
        class="flex flex-col gap-5"
        novalidate
        (submit)="$event.preventDefault(); save()"
      >
        <app-error-alert [message]="store.saveError()" testId="save-error" />
        <app-field
          group
          for="alert-thresholds"
          label="Tell a person when they have spent"
          hint="Up to three, in their inbox. Admins are told of service accounts, and of everyone’s budget once it is spent."
          [error]="tried() ? percentError() : addError()"
        >
          <div
            class="flex flex-wrap items-center gap-2"
            role="group"
            aria-labelledby="alert-thresholds-label"
          >
            @for (percent of percents(); track percent) {
              <button
                type="button"
                class="bg-primary/10 text-primary hover:bg-primary/15 focus-visible:ring-ring/50 inline-flex h-11 items-center gap-1.5 rounded-full ps-4 pe-3.5 text-sm font-semibold tabular-nums outline-none focus-visible:ring-3 md:h-9"
                [attr.aria-label]="'No alert at ' + percent + '%'"
                [attr.data-percent]="percent"
                (click)="remove(percent)"
              >
                {{ percent }}%
                <ng-icon name="lucideX" size="14" aria-hidden="true" />
              </button>
            }
            @if (adding() !== null) {
              <span class="relative inline-block">
                <input
                  hlmInput
                  #added
                  id="alert-add"
                  class="w-20 rounded-full pe-7 tabular-nums"
                  inputmode="numeric"
                  autocomplete="off"
                  aria-label="Percentage of a budget"
                  [value]="adding()"
                  [attr.aria-invalid]="addError() ? 'true' : null"
                  (input)="adding.set($any($event.target).value)"
                  (keydown.enter)="$event.preventDefault(); add()"
                  (blur)="add()"
                />
                <span
                  class="text-muted-foreground pointer-events-none absolute end-3 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                  >%</span
                >
              </span>
            } @else if (percents().length < most) {
              <button
                hlmBtn
                variant="outline"
                type="button"
                data-testid="alert-add"
                (click)="adding.set('')"
              >
                <ng-icon name="lucidePlus" aria-hidden="true" />
                Add
              </button>
            }
          </div>
        </app-field>
        <app-field
          for="monthly-alert"
          label="Tell admins when the company passes"
          [error]="tried() ? monthlyError() : null"
          [hint]="monthHint()"
        >
          <div class="flex items-center gap-3">
            <div class="relative w-36">
              <span
                class="text-muted-foreground pointer-events-none absolute start-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
                >$</span
              >
              <input
                hlmInput
                id="monthly-alert"
                class="w-full ps-7 tabular-nums"
                inputmode="decimal"
                autocomplete="off"
                placeholder="No alert"
                [value]="monthly()"
                (input)="monthly.set($any($event.target).value)"
              />
            </div>
            <span class="text-muted-foreground text-sm">a month</span>
          </div>
        </app-field>
      </form>
      <div panelFoot class="contents">
        <button
          hlmBtn
          type="submit"
          form="alerts-form"
          class="max-md:flex-1"
          data-testid="save-alerts"
          [disabled]="store.saving()"
        >
          @if (store.saving()) {
            <hlm-spinner aria-hidden="true" />
          }
          Save
        </button>
      </div>
    </app-panel>
  `,
})
export class AlertsPanel {
  private readonly api = inject(Api);
  private readonly current = inject(CurrentCompany);
  protected readonly store = inject(ModelSettingsStore);

  readonly open = input.required<boolean>();
  readonly settings = input.required<ModelSettings>();
  readonly closed = output<void>();

  protected readonly most = MOST;
  /** What is stored, each time the panel opens. */
  protected readonly percents = linkedSignal<boolean, readonly number[]>({
    source: this.open,
    computation: () => this.settings().budgetAlertThresholds ?? DEFAULT_THRESHOLDS,
  });
  protected readonly monthly = linkedSignal({
    source: this.open,
    computation: () => settingsForm(this.settings()).monthlyAlert,
  });
  /** The percentage being typed; null while none is. */
  protected readonly adding = linkedSignal<boolean, string | null>({
    source: this.open,
    computation: () => null,
  });
  protected readonly tried = linkedSignal({ source: this.open, computation: () => false });

  private readonly form = computed(() => ({
    ...settingsForm(this.settings()),
    thresholds: this.percents().join(', '),
    monthlyAlert: this.monthly(),
  }));
  private readonly errors = computed(() => settingsErrors(this.form(), this.settings()));
  protected readonly percentError = computed(() =>
    this.errors().thresholds ? 'Keep at least one percentage.' : this.addError(),
  );
  protected readonly monthlyError = computed(() => this.errors().monthlyAlert);
  protected readonly addError = computed(() => {
    const typed = this.adding()?.trim().replace(/%$/, '') ?? '';
    if (!typed) return null;
    if (!/^\d{1,3}$/.test(typed) || Number(typed) < 1 || Number(typed) > 100) {
      return 'Enter a whole percentage from 1 to 100.';
    }
    return null;
  });

  /** What the company spent this calendar month (UTC), as the alert counts it. */
  private readonly month = resource({
    params: () => (this.open() ? this.current.id() : undefined),
    loader: async ({ params: companyId }) =>
      (await this.api.invoke(getSpend$Json, { companyId })).totals.costUsd,
  });
  protected readonly monthHint = computed(() => {
    const spent = this.month.hasValue() ? (this.month.value() ?? null) : null;
    const soFar = spent === null ? '' : `${MONTH.format(new Date())} so far: ${formatUsd(spent)}. `;
    return `${soFar}Leave it empty for no alert. It caps nothing.`;
  });

  private readonly added = viewChild<ElementRef<HTMLInputElement>>('added');

  constructor() {
    afterRenderEffect(() => this.added()?.nativeElement.focus());
  }

  protected remove(percent: number): void {
    this.percents.update((all) => all.filter((p) => p !== percent));
  }

  /** Takes the percentage typed into the list; one that cannot be taken stays to be corrected. */
  protected add(): void {
    const typed = this.adding()?.trim().replace(/%$/, '') ?? '';
    if (this.addError()) return;
    if (typed) {
      this.percents.update((all) =>
        [...new Set([...all, Number(typed)])].sort((a, b) => a - b).slice(0, MOST),
      );
    }
    this.adding.set(null);
  }

  protected async save(): Promise<void> {
    this.add();
    this.tried.set(true);
    if (this.percentError() || this.monthlyError()) return;
    if (await this.store.save(this.form(), 'Alerts saved')) this.closed.emit();
  }
}
