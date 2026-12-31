import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  resource,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleAlert, lucideTriangleAlert } from '@ng-icons/lucide';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { getRunReviewSettings, putRunReviewSettings } from '../../../api/generated/functions';
import type {
  RunReviewCallRule,
  RunReviewCheckTime,
  RunReviewSettings,
} from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { COMPANY_KEY_MODEL_REFUSED, companyKeyModels } from '../../../shared/company-key-models';
import { ErrorState } from '../../../shared/error-state';
import { formatAbsolute } from '../../../shared/time';

/** The settings as the form holds them; '' for no model. */
interface Checks {
  readonly checked: RunReviewCheckTime;
  readonly rules: readonly RunReviewCallRule[];
  readonly everyCallModel: string;
  readonly checkReads: boolean;
  readonly flaggedCallModel: string;
  readonly holdUnanswered: boolean;
}

const TIMES: readonly { value: RunReviewCheckTime; label: string; about: string; saved: string }[] =
  [
    {
      value: 'OFF',
      label: 'Off',
      about: 'No call is checked.',
      saved: 'No tool call is checked.',
    },
    {
      value: 'BEFORE_CALL',
      label: 'Before the call runs',
      about: 'A call waits for its checks. A suspicious one waits for a person, who reads why.',
      saved: 'Tool calls are checked before they run.',
    },
    {
      value: 'AFTER_CALL',
      label: 'Without waiting',
      about:
        'Calls run at once. A suspicious one becomes a finding, and Owners and Admins see it in their inbox.',
      saved: 'Tool calls are checked, and none waits for it.',
    },
  ];

const RULES: readonly { rule: RunReviewCallRule; label: string; about: string }[] = [
  {
    rule: 'NEW_TOOL',
    label: 'A tool the agent has not used for 90 days',
    about: 'If it may change something. Every call of it in that run is flagged.',
  },
  {
    rule: 'SECRET',
    label: 'A secret of the vault, or what looks like a key or token',
    about: 'No model decides about this one.',
  },
  {
    rule: 'HIDDEN_TEXT',
    label: 'Characters that nobody can see',
    about: 'They can carry a message or data past whoever reads the text.',
  },
];

function checksOf(saved: RunReviewSettings | undefined): Checks {
  return {
    checked: saved?.checked ?? 'OFF',
    rules: saved?.rules ?? [],
    everyCallModel: saved?.everyCallModel ?? '',
    checkReads: saved?.checkReads ?? true,
    flaggedCallModel: saved?.flaggedCallModel ?? '',
    holdUnanswered: saved?.holdUnanswered ?? true,
  };
}

/**
 * How tool calls that nobody approves are checked (ADR-0142), on the Findings page: when, by which
 * fixed rules, by which model that looks at every call and which that judges what was flagged, among
 * those the company key allows; and why a model gave no answer. Shown to whoever reads the findings;
 * they may set the key's budget too, so they choose here.
 */
@Component({
  selector: 'app-call-checks',
  imports: [
    RouterLink,
    NgIcon,
    HlmAlertImports,
    HlmButton,
    HlmNativeSelectImports,
    HlmSkeleton,
    HlmSpinner,
    ErrorState,
  ],
  providers: [provideIcons({ lucideCircleAlert, lucideTriangleAlert })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section
      class="bg-card rounded-xl border"
      aria-labelledby="call-checks-title"
      data-testid="call-checks"
    >
      <div class="px-4 pt-4 pb-3.5 sm:px-5">
        <h2 class="text-base font-bold" id="call-checks-title">Check tool calls</h2>
        <p class="text-muted-foreground mt-0.5 max-w-3xl text-sm text-pretty">
          Fixed rules and AI models can look at each tool call that nobody approves, and compare it
          with what the agent was told.
        </p>
      </div>
      @if (loading()) {
        <div class="border-t px-4 py-4 sm:px-5">
          <hlm-skeleton class="h-16 w-full rounded-lg" aria-busy="true" />
        </div>
      } @else if (settings.error()) {
        <div class="border-t p-4">
          <app-error-state
            [error]="settings.error()"
            heading="Couldn’t load this setting"
            (retry)="settings.reload()"
          />
        </div>
      } @else {
        <form
          class="flex flex-col gap-5 border-t px-4 py-4 sm:px-5"
          novalidate
          (submit)="save($event)"
        >
          <div class="flex min-w-0 flex-col gap-1.5 text-sm">
            <label class="font-semibold" for="checks-when">When</label>
            <hlm-native-select
              class="w-full sm:w-96"
              selectId="checks-when"
              [value]="checks().checked"
              [disabled]="saving()"
              (valueChange)="patch({ checked: $any($event) })"
            >
              @for (time of times; track time.value) {
                <option
                  hlmNativeSelectOption
                  [value]="time.value"
                  [selected]="time.value === checks().checked"
                >
                  {{ time.label }}
                </option>
              }
            </hlm-native-select>
            <p class="text-muted-foreground m-0 text-[0.8125rem] text-pretty">
              {{ time().about }}
            </p>
          </div>

          @if (checks().checked !== 'OFF') {
            <fieldset class="m-0 flex min-w-0 flex-col gap-2.5 border-0 p-0 text-sm">
              <legend class="mb-1.5 p-0 font-semibold">Rules that flag a call</legend>
              @for (rule of rules; track rule.rule) {
                <label class="flex items-start gap-2.5">
                  <input
                    type="checkbox"
                    class="accent-primary mt-0.5 size-4 shrink-0"
                    [attr.data-rule]="rule.rule"
                    [checked]="checks().rules.includes(rule.rule)"
                    [disabled]="saving()"
                    (change)="toggle(rule.rule, $any($event.target).checked)"
                  />
                  <span class="flex min-w-0 flex-col">
                    <span class="font-medium">{{ rule.label }}</span>
                    <span class="text-muted-foreground text-[0.8125rem] text-pretty">{{
                      rule.rule === 'SECRET' && checks().checked === 'BEFORE_CALL'
                        ? 'It always waits for a person, whatever a model would say.'
                        : rule.about
                    }}</span>
                  </span>
                </label>
              }
            </fieldset>

            <div class="flex min-w-0 flex-col gap-1.5 text-sm">
              <label class="font-semibold" for="checks-every">Model that looks at every call</label>
              <hlm-native-select
                class="w-full sm:w-96"
                selectId="checks-every"
                [value]="checks().everyCallModel"
                [disabled]="saving() || !ready()"
                (valueChange)="patch({ everyCallModel: $event ?? '' })"
              >
                <option hlmNativeSelectOption value="" [selected]="checks().everyCallModel === ''">
                  None: only the rules look
                </option>
                @for (m of everyChoices(); track m.value) {
                  <option
                    hlmNativeSelectOption
                    [value]="m.value"
                    [selected]="m.value === checks().everyCallModel"
                  >
                    {{ m.label }}
                  </option>
                }
              </hlm-native-select>
              <p class="text-muted-foreground m-0 max-w-3xl text-[0.8125rem] text-pretty">
                Best a decision model, such as Jev or Clef: it answers in a fraction of a second.
                Any other model takes a few seconds, for each call.
              </p>
              @if (slow(); as model) {
                <p
                  class="text-warning m-0 flex max-w-3xl items-start gap-1.5 text-[0.8125rem] text-pretty"
                  data-testid="checks-slow"
                >
                  <ng-icon
                    name="lucideTriangleAlert"
                    class="mt-0.5 shrink-0 text-sm"
                    aria-hidden="true"
                  />
                  <span class="min-w-0 break-words"
                    >{{ model }} is no decision model: every call waits for it, a few seconds each
                    time.</span
                  >
                </p>
              }
              @if (checks().everyCallModel) {
                <label class="mt-1 flex items-start gap-2.5">
                  <input
                    type="checkbox"
                    class="accent-primary mt-0.5 size-4 shrink-0"
                    data-testid="checks-reads"
                    [checked]="checks().checkReads"
                    [disabled]="saving()"
                    (change)="patch({ checkReads: $any($event.target).checked })"
                  />
                  <span class="min-w-0">Also calls that only read</span>
                </label>
              }
            </div>

            <div class="flex min-w-0 flex-col gap-1.5 text-sm">
              <label class="font-semibold" for="checks-flagged"
                >Model that judges flagged calls</label
              >
              <hlm-native-select
                class="w-full sm:w-96"
                selectId="checks-flagged"
                [value]="checks().flaggedCallModel"
                [disabled]="saving() || !ready()"
                (valueChange)="patch({ flaggedCallModel: $event ?? '' })"
              >
                <option
                  hlmNativeSelectOption
                  value=""
                  [selected]="checks().flaggedCallModel === ''"
                >
                  {{ checks().everyCallModel ? 'None: the model above decides' : 'None' }}
                </option>
                @for (m of flaggedChoices(); track m.value) {
                  <option
                    hlmNativeSelectOption
                    [value]="m.value"
                    [selected]="m.value === checks().flaggedCallModel"
                  >
                    {{ m.label }}
                  </option>
                }
              </hlm-native-select>
              <p class="text-muted-foreground m-0 max-w-3xl text-[0.8125rem] text-pretty">
                It has the last word on what a rule or the model above flagged, and says what is
                wrong with it. A few seconds, for flagged calls only.
              </p>
            </div>

            @if (checks().checked === 'BEFORE_CALL') {
              <div class="flex min-w-0 flex-col gap-1.5 text-sm">
                <label class="font-semibold" for="checks-unanswered"
                  >If a rule flags a call and no model judges it</label
                >
                <hlm-native-select
                  class="w-full sm:w-96"
                  selectId="checks-unanswered"
                  [value]="checks().holdUnanswered ? 'HOLD' : 'RUN'"
                  [disabled]="saving()"
                  (valueChange)="patch({ holdUnanswered: $event !== 'RUN' })"
                >
                  <option hlmNativeSelectOption value="HOLD" [selected]="checks().holdUnanswered">
                    It waits for a person
                  </option>
                  <option hlmNativeSelectOption value="RUN" [selected]="!checks().holdUnanswered">
                    It runs
                  </option>
                </hlm-native-select>
                <p class="text-muted-foreground m-0 max-w-3xl text-[0.8125rem] text-pretty">
                  No model is chosen, it did not answer, or the budget is spent.
                </p>
              </div>
            }

            <p class="text-muted-foreground m-0 max-w-3xl text-[0.8125rem] text-pretty">
              The models read the conversation’s messages, the agent’s instructions and the whole
              call. They also judge whether a run that asked for a lot of access had reason to. The
              company key pays; its budget and models are under
              <a
                class="text-primary font-semibold underline underline-offset-4"
                [routerLink]="['/c', companyId(), 'model-access']"
                [queryParams]="{ tab: 'budgets' }"
                >Model access</a
              >.
            </p>
            @if (models.note(); as note) {
              <p class="text-muted-foreground m-0 text-[0.8125rem]" data-testid="checks-model-note">
                {{ note }}
              </p>
            }
            @if (warning(); as text) {
              <p
                class="text-warning m-0 flex max-w-3xl items-start gap-1.5 text-[0.8125rem] text-pretty"
                data-testid="checks-warning"
              >
                <ng-icon
                  name="lucideTriangleAlert"
                  class="mt-0.5 shrink-0 text-sm"
                  aria-hidden="true"
                />
                <span class="min-w-0 break-words">{{ text }}</span>
              </p>
            }
          }

          @if (error(); as message) {
            <div hlmAlert variant="destructive" role="alert" data-testid="checks-error">
              <ng-icon name="lucideCircleAlert" aria-hidden="true" />
              <p hlmAlertDescription>{{ message }}</p>
            </div>
          }
          @if (dirty()) {
            <div>
              <button
                hlmBtn
                type="submit"
                class="max-sm:h-11 max-sm:w-full"
                data-testid="save-checks"
                [disabled]="saving()"
              >
                @if (saving()) {
                  <hlm-spinner aria-hidden="true" />
                }
                Save
              </button>
            </div>
          }
        </form>
      }
    </section>
  `,
})
export class CallChecks {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);

  protected readonly times = TIMES;
  protected readonly rules = RULES;

  protected readonly companyId = computed(() => this.current.id() ?? '');

  protected readonly settings = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) => this.api.invoke(getRunReviewSettings, { companyId }),
  });
  private readonly saved = computed(() =>
    this.settings.hasValue() ? this.settings.value() : undefined,
  );
  protected readonly checks = linkedSignal(() => checksOf(this.saved()));
  protected readonly dirty = computed(
    () => JSON.stringify(this.checks()) !== JSON.stringify(checksOf(this.saved())),
  );
  protected readonly time = computed(
    () => TIMES.find((time) => time.value === this.checks().checked) ?? TIMES[0],
  );

  protected readonly models = companyKeyModels(
    () => this.current.id(),
    () => '',
    'Set up the model gateway under Model access to choose a model.',
  );
  private readonly deciding = computed(() =>
    this.models.decisions().map((m) => ({ ...m, label: `${m.label} (decision model)` })),
  );
  /** Decision models first: that is what the every-call check is made for. */
  protected readonly everyChoices = computed(() =>
    withCurrent([...this.deciding(), ...this.models.choices()], this.checks().everyCallModel),
  );
  protected readonly flaggedChoices = computed(() =>
    withCurrent([...this.models.choices(), ...this.deciding()], this.checks().flaggedCallModel),
  );
  /** The model every call waits seconds for, when the one chosen is no decision model. */
  protected readonly slow = computed(() => {
    const { checked, everyCallModel } = this.checks();
    return checked === 'BEFORE_CALL' &&
      this.models.choices().some((m) => m.value === everyCallModel)
      ? everyCallModel
      : null;
  });
  /** Without a gateway no model can be chosen, but one chosen before can be taken away. */
  protected readonly ready = computed(
    () =>
      !!this.models.key()?.gatewayConfigured ||
      !!this.saved()?.everyCallModel ||
      !!this.saved()?.flaggedCallModel,
  );
  protected readonly loading = computed(
    () => (this.settings.isLoading() && !this.settings.hasValue()) || this.models.loading(),
  );

  /** Why a model chosen is not asked, or gave no answer the last time. */
  protected readonly warning = computed(() => {
    const saved = this.saved();
    if (!saved || this.dirty()) return null;
    if (saved.modelsNotAllowed.length > 0) {
      return `The company key no longer allows ${saved.modelsNotAllowed.join(' and ')}, so nobody asks it. Choose another model, or widen the key’s models.`;
    }
    const failure = saved.lastFailure;
    return failure
      ? `${failure.model} gave no answer on ${formatAbsolute(failure.at)}. ${failure.detail}`
      : null;
  });

  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected patch(change: Partial<Checks>): void {
    this.checks.update((checks) => ({ ...checks, ...change }));
    this.error.set(null);
  }

  protected toggle(rule: RunReviewCallRule, on: boolean): void {
    const chosen = this.checks().rules;
    this.patch({
      rules: RULES.map((known) => known.rule).filter((known) =>
        known === rule ? on : chosen.includes(known),
      ),
    });
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const companyId = this.current.id();
    if (!companyId || !this.dirty() || this.saving()) return;
    const checks = this.checks();
    if (checks.checked !== 'OFF' && checks.rules.length === 0 && !checks.everyCallModel) {
      this.error.set('Choose a rule, or a model that looks at every call. Or turn the checks off.');
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    try {
      const saved = await this.api.invoke(putRunReviewSettings, {
        companyId,
        body: {
          ...checks,
          rules: [...checks.rules],
          everyCallModel: checks.everyCallModel || null,
          flaggedCallModel: checks.flaggedCallModel || null,
        },
      });
      this.settings.set(saved);
      this.notify.success('Saved', this.time().saved);
    } catch (error) {
      this.error.set(
        problemMessage(error, {
          MODEL_NOT_ALLOWED: COMPANY_KEY_MODEL_REFUSED,
          'status:403': 'Only owners and admins can change this.',
        }),
      );
    } finally {
      this.saving.set(false);
    }
  }
}

/** The choices with the current model first when it is not among them. */
function withCurrent(
  choices: { value: string; label: string }[],
  current: string,
): { value: string; label: string }[] {
  return !current || choices.some((m) => m.value === current)
    ? choices
    : [{ value: current, label: `${current} (not offered now)` }, ...choices];
}
