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
import { Api } from '../../../api/generated/api';
import {
  deleteCompanyModelKey,
  deletePrincipalModelKey,
  putCompanyModelKey,
  putPrincipalModelKey,
  updateCompanyKeyModelAccess,
  updatePrincipalModelAccess,
} from '../../../api/generated/functions';
import type { ModelAccessView } from '../../../api/generated/models';
import { hasProblemCode, problemMessage } from '../../../api/problem';
import { Notify } from '../../../core/notify';
import { ErrorAlert } from '../../../shared/error-alert';
import { formatDay } from '../../../shared/labels';
import { Choice } from '../../../shared/place/choice';
import { Field } from '../../../shared/place/field';
import { Bar } from '../../../shared/place/measure';
import { Notice } from '../../../shared/place/notice';
import { PANEL } from '../../../shared/place/panel';
import {
  type BudgetForm,
  budgetForm,
  budgetMeter,
  budgetPhrase,
  budgetUpdate,
  parseUsd,
  periodPhrase,
  providedKeyState,
} from './model-access-view';
import { ModelPicker } from './model-picker';

/**
 * Whose budget the panel sets: a service account (its id is its principal's), a member's principal,
 * or the company's own key (ADR-0065), which is no principal's.
 */
export interface BudgetPrincipal {
  readonly id: string;
  readonly name: string;
  /** A member, whose own values are "their own"; a service account's are "its own". */
  readonly member?: boolean;
  /** The company's own key: `updateCompanyKeyModelAccess`. */
  readonly company?: boolean;
}

/** The company's defaults, which a principal without its own values uses. */
export interface BudgetDefaults {
  readonly budgetUsd: number;
  readonly period: string;
  readonly models: readonly string[];
}

const ERRORS = {
  'status:403': 'Only owners and admins set budgets.',
  'status:404': 'They no longer exist here. Reload the page.',
};

const CLOSED: BudgetForm = { budgetOwn: false, budget: '', modelsOwn: false, models: [] };

/**
 * Sets or clears one principal's budget and models (`updatePrincipalModelAccess`), a member's or a
 * service account's, or the company key's (`updateCompanyKeyModelAccess`): the company's default or
 * their own. What is spent heads it, against the budget as chosen. It sends only what changed, and
 * `clear…` to go back to the default. Where the gateway's team makes the keys (ADR-0094) it takes
 * the key instead: the gateway holds its budget and its models.
 */
@Component({
  selector: 'app-budget-panel',
  imports: [
    Bar,
    Choice,
    ErrorAlert,
    Field,
    HlmButton,
    HlmInput,
    HlmSpinner,
    ModelPicker,
    Notice,
    PANEL,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      width="narrow"
      testId="budget-panel"
      [heading]="(provided() ? 'Key of ' : 'Budget of ') + (principal()?.name ?? '')"
      [open]="open()"
      (closed)="closed.emit()"
    >
      <form
        id="budget-form"
        class="flex flex-col gap-4"
        novalidate
        (submit)="$event.preventDefault(); provided() ? saveKey() : save()"
      >
        <app-error-alert [message]="error()" testId="budget-error" />
        @if (provided()) {
          <app-notice data-testid="provided-key-state">{{ keyState() }}</app-notice>
          <app-field
            for="provided-key"
            label="A new key from your gateway"
            hint="Kept in the vault. Nobody can read it again. Your gateway holds its budget and its models."
            [error]="keyError()"
          >
            <input
              hlmInput
              id="provided-key"
              type="password"
              class="font-mono placeholder:font-sans"
              autocomplete="new-password"
              spellcheck="false"
              placeholder="Paste the key"
              [value]="key()"
              (input)="key.set($any($event.target).value)"
            />
          </app-field>
        } @else {
          @if (meter(); as m) {
            <div class="flex flex-col gap-2" data-testid="spent-now">
              <p class="flex items-baseline justify-between gap-3">
                <span class="text-[0.9375rem]"
                  ><span class="font-semibold tabular-nums">{{ m.spent }}</span
                  ><span class="text-muted-foreground"> of {{ m.limit }} spent</span></span
                >
                @if (resets(); as day) {
                  <span class="text-muted-foreground text-[0.8125rem]">Resets {{ day }}</span>
                }
              </p>
              <app-bar
                [share]="m.share"
                [tone]="m.tone"
                [meter]="'Budget of ' + principal()?.name + ' spent'"
                [text]="m.spent + ' of ' + m.limit"
              />
            </div>
          }
          <fieldset class="flex min-w-0 flex-col gap-2.5">
            <legend class="sr-only">Budget</legend>
            <label app-choice heading="The default" [note]="defaultBudget()">
              <input
                type="radio"
                name="budget-own"
                id="budget-default"
                [checked]="!form().budgetOwn"
                (change)="patch({ budgetOwn: false })"
              />
            </label>
            <label app-choice [heading]="ownWords()">
              <input
                type="radio"
                name="budget-own"
                id="budget-own"
                [checked]="form().budgetOwn"
                (change)="patch({ budgetOwn: true })"
              />
            </label>
          </fieldset>
          @if (form().budgetOwn) {
            <app-field
              for="budget-amount"
              label="Amount"
              [error]="
                tried() && amountWrong()
                  ? 'Enter an amount from 0 to 1,000,000, such as 25 or 12.50.'
                  : null
              "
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
                    id="budget-amount"
                    class="w-full ps-7 tabular-nums"
                    inputmode="decimal"
                    autocomplete="off"
                    [value]="form().budget"
                    (input)="patch({ budget: $any($event.target).value })"
                  />
                </div>
                <span class="text-muted-foreground text-sm">every {{ periodWords() }}</span>
              </div>
            </app-field>
          }
          <app-model-picker
            inputId="budget-models"
            all="The default"
            [limited]="form().modelsOwn"
            [picked]="form().models"
            [served]="served()"
            [note]="
              served().length === 0 ? 'The gateway lists its models once it passes its test.' : null
            "
            [error]="tried() && modelsWrong() ? 'Pick at least one model.' : null"
            (limitedChange)="patch({ modelsOwn: $event })"
            (pickedChange)="patch({ models: $event })"
          />
        }
      </form>
      <div panelFoot class="contents">
        @if (provided() && view()?.keyProvided) {
          <button
            hlmBtn
            variant="destructive"
            type="button"
            data-testid="remove-key"
            [disabled]="busy()"
            (click)="removeKey()"
          >
            Remove
          </button>
        }
        <button
          hlmBtn
          type="submit"
          form="budget-form"
          class="max-md:flex-1"
          [attr.data-testid]="provided() ? 'save-key' : 'save-budget'"
          [disabled]="busy() || (provided() && !key().trim())"
        >
          @if (busy()) {
            <hlm-spinner aria-hidden="true" />
          }
          {{ !provided() ? 'Save' : view()?.keyProvided ? 'Replace the key' : 'Save the key' }}
        </button>
      </div>
    </app-panel>
  `,
})
export class BudgetPanel {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  readonly open = input.required<boolean>();
  readonly companyId = input.required<string>();
  readonly principal = input<BudgetPrincipal | null>(null);
  /** The principal's model access as last read. */
  readonly view = input<ModelAccessView | null>(null);
  readonly defaults = input.required<BudgetDefaults>();
  /** The models the gateway serves; empty while it has not passed its test. */
  readonly served = input<readonly string[]>([]);
  /** The company's gateway team provides the keys (ADR-0094): a key to enter, no budget to set. */
  readonly provided = input(false);
  readonly closed = output<void>();
  /** What the server answered: the panel closes itself once a budget is saved. */
  readonly saved = output<ModelAccessView>();

  /** Each opening starts from the principal's model access as read. */
  protected readonly form = linkedSignal<boolean, BudgetForm>({
    source: this.open,
    computation: () => {
      const view = this.view();
      return view ? budgetForm(view) : CLOSED;
    },
  });
  protected readonly tried = linkedSignal({ source: this.open, computation: () => false });
  protected readonly error = linkedSignal<boolean, string | null>({
    source: this.open,
    computation: () => null,
  });
  protected readonly busy = signal(false);
  /** A provided key as typed; never shown back. */
  protected readonly key = linkedSignal({ source: this.open, computation: () => '' });
  protected readonly keyError = linkedSignal<boolean, string | null>({
    source: this.open,
    computation: () => null,
  });
  /** Where the provided key stands: none yet, or who entered it, its end and when. */
  protected readonly keyState = computed(() => providedKeyState(this.view()));

  protected readonly ownWords = computed(() =>
    this.principal()?.member ? 'A budget of their own' : 'A budget of its own',
  );
  protected readonly defaultBudget = computed(() =>
    budgetPhrase(this.defaults().budgetUsd, this.defaults().period),
  );
  protected readonly periodWords = computed(() =>
    periodPhrase(this.view()?.budgetPeriod ?? this.defaults().period),
  );

  /** The spend against the budget as chosen: the one typed, or the default. */
  protected readonly meter = computed(() => {
    const view = this.view();
    if (!view) return null;
    const form = this.form();
    const typed = form.budgetOwn ? parseUsd(form.budget) : null;
    return budgetMeter(
      view,
      typed ?? (form.budgetOwn ? view.budgetUsd : this.defaults().budgetUsd),
    );
  });
  protected readonly resets = computed(() => formatDay(this.view()?.budgetResetsAt));
  protected readonly amountWrong = computed(
    () => this.form().budgetOwn && parseUsd(this.form().budget) === null,
  );
  protected readonly modelsWrong = computed(
    () => this.form().modelsOwn && this.form().models.length === 0,
  );

  protected patch(change: Partial<BudgetForm>): void {
    this.form.update((f) => ({ ...f, ...change }));
  }

  /** Enters the key the gateway team made: the server checks it with the gateway first. */
  protected async saveKey(): Promise<void> {
    const principal = this.principal();
    const key = this.key().trim();
    if (!principal || !key || this.busy()) return;
    this.busy.set(true);
    this.keyError.set(null);
    const companyId = this.companyId();
    try {
      const updated = principal.company
        ? await this.api.invoke(putCompanyModelKey, { companyId, body: { key } })
        : await this.api.invoke(putPrincipalModelKey, {
            companyId,
            principalId: principal.id,
            body: { key },
          });
      this.saved.emit(updated);
      this.notify.success(`Key of ${principal.name} saved`, 'The gateway accepted it.');
      this.closed.emit();
    } catch (error) {
      this.keyError.set(
        hasProblemCode(error, 'MODEL_KEY_REFUSED')
          ? 'The gateway refused this key. Check it with your gateway team.'
          : problemMessage(error, ERRORS),
      );
    } finally {
      this.busy.set(false);
    }
  }

  /** Forgets the key here; it stays at the gateway, its team's to revoke. */
  protected async removeKey(): Promise<void> {
    const principal = this.principal();
    if (!principal || this.busy()) return;
    this.busy.set(true);
    this.keyError.set(null);
    const companyId = this.companyId();
    try {
      const updated = principal.company
        ? await this.api.invoke(deleteCompanyModelKey, { companyId })
        : await this.api.invoke(deletePrincipalModelKey, { companyId, principalId: principal.id });
      this.saved.emit(updated);
      this.notify.success(
        `Key of ${principal.name} removed`,
        'Ask your gateway team to revoke it at the gateway.',
      );
      this.closed.emit();
    } catch (error) {
      this.keyError.set(problemMessage(error, ERRORS));
    } finally {
      this.busy.set(false);
    }
  }

  protected async save(): Promise<void> {
    const principal = this.principal();
    const view = this.view();
    if (!principal || !view || this.busy()) return;
    this.tried.set(true);
    if (this.amountWrong() || this.modelsWrong()) return;
    const body = budgetUpdate(view, this.form());
    if (!body) {
      this.closed.emit();
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    const companyId = this.companyId();
    try {
      const updated = principal.company
        ? await this.api.invoke(updateCompanyKeyModelAccess, { companyId, body })
        : await this.api.invoke(updatePrincipalModelAccess, {
            companyId,
            principalId: principal.id,
            body,
          });
      this.saved.emit(updated);
      this.notify.success(
        `Budget of ${principal.name} saved`,
        `${budgetPhrase(updated.budgetUsd, updated.budgetPeriod)}${updated.budgetOverridden ? '' : ', the default'}.`,
      );
      this.closed.emit();
    } catch (error) {
      this.error.set(problemMessage(error, ERRORS));
    } finally {
      this.busy.set(false);
    }
  }
}
