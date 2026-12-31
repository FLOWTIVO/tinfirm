import { NgTemplateOutlet } from '@angular/common';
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
import type { RunReviewCallRule, RunReviewSettings } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { COMPANY_KEY_MODEL_REFUSED, companyKeyModels } from '../../../shared/company-key-models';
import { ErrorState } from '../../../shared/error-state';
import { formatAbsolute } from '../../../shared/time';

/** The settings as the form holds them; '' for no model. */
interface Checks {
  readonly rules: readonly RunReviewCallRule[];
  readonly decisionModel: string;
  readonly beforeModel: string;
  readonly everyCall: boolean;
  readonly afterModel: string;
}

const RULES: readonly { rule: RunReviewCallRule; label: string; about: string }[] = [
  {
    rule: 'NEW_TOOL',
    label: 'New tool',
    about: 'The call may change something, and the agent has not used this tool for 90 days.',
  },
  {
    rule: 'SECRET',
    label: 'Secret',
    about:
      'The call carries a secret of the vault, or what looks like a key or token. A person always decides, and no model sees it.',
  },
  {
    rule: 'HIDDEN_TEXT',
    label: 'Hidden text',
    about: 'The call carries characters that nobody can see.',
  },
];

function checksOf(saved: RunReviewSettings | undefined): Checks {
  return {
    rules: saved?.before.rules ?? [],
    decisionModel: saved?.before.decisionModel ?? '',
    beforeModel: saved?.before.model ?? '',
    everyCall: saved?.before.everyCall ?? false,
    afterModel: saved?.after.model ?? '',
  };
}

/**
 * How tool calls that nobody approves are checked (ADR-0142), on the Findings page, in two parts:
 * before a call, the static checks, a decision model and another model, which looks first when it is
 * alone and else again at what the decision model flags; after it, one model. The models are those the
 * company key allows; it says too why one gave no answer. Shown to whoever reads the findings; they may
 * set the key's budget too, so they choose here.
 */
@Component({
  selector: 'app-call-checks',
  imports: [
    NgTemplateOutlet,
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
          Static checks and AI models can look at each tool call that nobody approves, and compare
          it with what the agent was told.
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
        <form novalidate (submit)="save($event)">
          <section
            class="flex flex-col gap-4 border-t px-4 py-4 sm:px-5"
            aria-labelledby="checks-before-title"
          >
            <div>
              <h3 class="m-0 text-sm font-bold" id="checks-before-title">Before a tool call</h3>
              <p class="text-muted-foreground m-0 mt-0.5 max-w-3xl text-sm text-pretty">
                The call waits for these checks. One that does not pass waits for a person, who
                reads why.
              </p>
            </div>
            <fieldset class="m-0 flex min-w-0 flex-col gap-2.5 border-0 p-0 text-sm">
              <legend class="mb-1.5 p-0 font-semibold">Static checks</legend>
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
                    <span class="text-muted-foreground max-w-3xl text-[0.8125rem] text-pretty">{{
                      rule.about
                    }}</span>
                  </span>
                </label>
              }
            </fieldset>
            <div class="flex min-w-0 flex-col gap-1.5 text-sm">
              <label class="font-semibold" for="checks-decision">Decision model (optional)</label>
              <hlm-native-select
                class="w-full sm:w-96"
                selectId="checks-decision"
                [value]="checks().decisionModel"
                [disabled]="saving() || decisionChoices().length === 0"
                (valueChange)="chooseDecision($event ?? '')"
              >
                <option hlmNativeSelectOption value="" [selected]="checks().decisionModel === ''">
                  None
                </option>
                @for (m of decisionChoices(); track m.value) {
                  <option
                    hlmNativeSelectOption
                    [value]="m.value"
                    [selected]="m.value === checks().decisionModel"
                  >
                    {{ m.label }}
                  </option>
                }
              </hlm-native-select>
              @if (checks().decisionModel) {
                <ng-container [ngTemplateOutlet]="everyCall" />
              }
              <p
                class="text-muted-foreground m-0 max-w-3xl text-[0.8125rem] text-pretty"
                data-testid="checks-decision-help"
              >
                {{ decisionHelp() }}
                @if (decisionChoices().length === 0) {
                  <a
                    class="text-primary font-semibold underline underline-offset-4"
                    href="https://docs.tinfirm.com/operator-guide/model-gateway/#decision-models"
                    target="_blank"
                    rel="noopener"
                    >How to add one</a
                  >
                }
              </p>
            </div>
            <div class="flex min-w-0 flex-col gap-1.5 text-sm">
              <label class="font-semibold" for="checks-before">AI model (optional)</label>
              <hlm-native-select
                class="w-full sm:w-96"
                selectId="checks-before"
                [value]="checks().beforeModel"
                [disabled]="saving() || !ready()"
                (valueChange)="patch({ beforeModel: $event ?? '' })"
              >
                <option hlmNativeSelectOption value="" [selected]="checks().beforeModel === ''">
                  None
                </option>
                @for (m of beforeChoices(); track m.value) {
                  <option
                    hlmNativeSelectOption
                    [value]="m.value"
                    [selected]="m.value === checks().beforeModel"
                  >
                    {{ m.label }}
                  </option>
                }
              </hlm-native-select>
              @if (checks().beforeModel && !checks().decisionModel) {
                <ng-container [ngTemplateOutlet]="everyCall" />
              }
              <p
                class="text-muted-foreground m-0 max-w-3xl text-[0.8125rem] text-pretty"
                data-testid="checks-before-help"
              >
                {{ beforeHelp() }}
              </p>
            </div>
            <ng-template #everyCall>
              <label class="mt-1 flex items-start gap-2.5">
                <input
                  type="checkbox"
                  class="accent-primary mt-0.5 size-4 shrink-0"
                  data-testid="checks-every-call"
                  [checked]="checks().everyCall"
                  [disabled]="saving()"
                  (change)="patch({ everyCall: $any($event.target).checked })"
                />
                <span class="min-w-0 font-medium">Check every call with this model</span>
              </label>
            </ng-template>
          </section>

          <section
            class="flex flex-col gap-4 border-t px-4 py-4 sm:px-5"
            aria-labelledby="checks-after-title"
          >
            <div>
              <h3 class="m-0 text-sm font-bold" id="checks-after-title">After a tool call</h3>
              <p class="text-muted-foreground m-0 mt-0.5 max-w-3xl text-sm text-pretty">
                Nothing waits: the call has run. A suspicious one becomes a finding, and Owners and
                Admins see it in their inbox.
              </p>
            </div>
            <div class="flex min-w-0 flex-col gap-1.5 text-sm">
              <label class="font-semibold" for="checks-after">Model</label>
              <hlm-native-select
                class="w-full sm:w-96"
                selectId="checks-after"
                [value]="checks().afterModel"
                [disabled]="saving() || !ready()"
                (valueChange)="patch({ afterModel: $event ?? '' })"
              >
                <option hlmNativeSelectOption value="" [selected]="checks().afterModel === ''">
                  None
                </option>
                @for (m of afterChoices(); track m.value) {
                  <option
                    hlmNativeSelectOption
                    [value]="m.value"
                    [selected]="m.value === checks().afterModel"
                  >
                    {{ m.label }}
                  </option>
                }
              </hlm-native-select>
              @if (checks().afterModel) {
                <p class="text-muted-foreground m-0 max-w-3xl text-[0.8125rem] text-pretty">
                  It checks every call that ran without a person’s approval.
                </p>
              }
            </div>
          </section>

          <div class="flex flex-col gap-3 border-t px-4 py-4 sm:px-5">
            <p class="text-muted-foreground m-0 max-w-3xl text-[0.8125rem] text-pretty">
              A model reads the conversation’s messages, the agent’s instructions and the whole
              call. The company key pays; its budget and models are under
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
          </div>
        </form>
      }
    </section>
  `,
})
export class CallChecks {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);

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
  protected readonly models = companyKeyModels(
    () => this.current.id(),
    () => '',
    'Set up the model gateway under Model access to choose a model.',
  );
  protected readonly decisionChoices = computed(() =>
    withCurrent(this.models.decisions(), this.checks().decisionModel),
  );
  protected readonly beforeChoices = computed(() =>
    withCurrent(this.models.choices(), this.checks().beforeModel),
  );
  protected readonly afterChoices = computed(() =>
    withCurrent(
      [
        ...this.models.choices(),
        ...this.models.decisions().map((m) => ({ ...m, label: `${m.label} (decision model)` })),
      ],
      this.checks().afterModel,
    ),
  );
  /** What the decision model looks at, and what that costs in time. */
  protected readonly decisionHelp = computed(() => {
    const { decisionModel, everyCall } = this.checks();
    if (decisionModel) {
      return everyCall
        ? 'Every call waits for it, a fraction of a second each time.'
        : 'It looks only at calls that fail a static check, a fraction of a second each, and lets an ordinary one run.';
    }
    return this.decisionChoices().length > 0
      ? 'It answers yes or no in a fraction of a second, so it can check every call.'
      : 'It answers yes or no in a fraction of a second. The company key allows none yet.';
  });
  /** What the other model looks at: the calls themselves, or what the decision model does not pass. */
  protected readonly beforeHelp = computed(() => {
    const { decisionModel, beforeModel, everyCall, rules } = this.checks();
    if (decisionModel) {
      if (!beforeModel) {
        return 'Without one, a person is asked about every call the decision model finds suspicious.';
      }
      const which =
        everyCall && rules.length > 0
          ? 'a call that fails a static check or that the decision model finds suspicious'
          : 'a call that the decision model finds suspicious';
      return `It looks again at ${which}. A person is asked only if it finds the call suspicious too.`;
    }
    if (!beforeModel) return 'It can check every call, or only those that fail a static check.';
    return everyCall
      ? 'Every call waits for it, a few seconds each time.'
      : 'It looks only at calls that fail a static check, a few seconds each, and lets an ordinary one run.';
  });
  /** Without a gateway no model can be chosen, but one chosen before can be taken away. */
  protected readonly ready = computed(
    () =>
      !!this.models.key()?.gatewayConfigured ||
      !!this.saved()?.before.model ||
      !!this.saved()?.after.model,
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

  /** A decision model is made for every call, and any other is too slow for that: both can be changed. */
  protected chooseDecision(model: string): void {
    const changed = !model !== !this.checks().decisionModel;
    this.patch({
      decisionModel: model,
      everyCall: changed ? !!model : this.checks().everyCall,
    });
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
    const model = !!checks.decisionModel || !!checks.beforeModel;
    if (model && !checks.everyCall && checks.rules.length === 0) {
      this.error.set(
        'The model before a call would never be asked. Choose a static check, or let it check every call.',
      );
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    try {
      const saved = await this.api.invoke(putRunReviewSettings, {
        companyId,
        body: {
          before: {
            rules: [...checks.rules],
            decisionModel: checks.decisionModel || null,
            model: checks.beforeModel || null,
            everyCall: checks.everyCall && model,
          },
          after: { model: checks.afterModel || null },
        },
      });
      this.settings.set(saved);
      this.notify.success('Saved', savedAs(checks));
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

/** What the settings do from now on, in one sentence. */
function savedAs(checks: Checks): string {
  const before = checks.rules.length > 0 || !!checks.decisionModel || !!checks.beforeModel;
  if (!before && !checks.afterModel) return 'No tool call is checked.';
  if (before && checks.afterModel) return 'Tool calls are checked before they run and after.';
  return before
    ? 'Tool calls are checked before they run.'
    : 'Tool calls are checked after they ran.';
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
