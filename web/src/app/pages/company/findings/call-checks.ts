import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  Injector,
  linkedSignal,
  resource,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { provideIcons } from '@ng-icons/core';
import { lucideBrainCircuit, lucideScale, lucideUser } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { HlmSwitch } from '@spartan-ng/helm/switch';
import { Api } from '../../../api/generated/api';
import { getRunReviewSettings, putRunReviewSettings } from '../../../api/generated/functions';
import type { RunReviewCallRule, RunReviewSettings } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { COMPANY_KEY_MODEL_REFUSED, companyKeyModels } from '../../../shared/company-key-models';
import { ErrorAlert } from '../../../shared/error-alert';
import { ErrorState } from '../../../shared/error-state';
import { Choice } from '../../../shared/place/choice';
import { Field } from '../../../shared/place/field';
import { Notice } from '../../../shared/place/notice';
import { PANEL } from '../../../shared/place/panel';
import { ROWS } from '../../../shared/place/rows';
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
    label: 'A tool not used for 90 days',
    about: 'If the call may change something',
  },
  {
    rule: 'SECRET',
    label: 'Keys and passwords',
    about: 'A person always decides, and no model sees them',
  },
  { rule: 'HIDDEN_TEXT', label: 'Hidden text', about: 'Characters that nobody can see' },
];

/** Whose model a panel chooses. */
type Part = 'decision' | 'before' | 'after';

const PARTS: Record<Part, { heading: string; text: string }> = {
  decision: {
    heading: 'A decision model',
    text: 'It answers yes or no in a fraction of a second, so it can look at every call.',
  },
  before: {
    heading: 'An AI model',
    text: 'It compares a call with what the agent was told, before the call runs.',
  },
  after: {
    heading: 'A model looks at each call',
    text: 'It looks at every call that ran without a person’s approval. Nothing waits for it. A suspicious call becomes a finding, and shows in the inbox of the owners and admins.',
  },
};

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
 * How tool calls that nobody approves are checked (ADR-0142), in the page "What is checked": before a
 * call the static checks, each a switch that saves at once, then a decision model and another model,
 * which looks first when it is alone and else again at what the decision model flags; after it, one
 * model. Each model is chosen in a panel among those the company key allows; the page says too why
 * one gave no answer. Shown to whoever reads the findings; they may set the key's budget too, so they
 * choose here.
 */
@Component({
  selector: 'app-call-checks',
  imports: [
    RouterLink,
    HlmButton,
    HlmNativeSelectImports,
    HlmSkeleton,
    HlmSpinner,
    HlmSwitch,
    Choice,
    ErrorAlert,
    ErrorState,
    Field,
    Notice,
    PANEL,
    ROWS,
  ],
  providers: [provideIcons({ lucideBrainCircuit, lucideScale, lucideUser })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-5.5', 'data-testid': 'call-checks' },
  template: `
    @if (loading()) {
      <hlm-skeleton class="h-44 w-full rounded-[14px]" aria-busy="true" />
      <hlm-skeleton class="h-40 w-full rounded-[14px]" />
    } @else if (settings.error()) {
      <app-error-state
        [error]="settings.error()"
        heading="Couldn’t load what is checked"
        (retry)="settings.reload()"
      />
    } @else {
      @if (warning(); as text) {
        <app-notice tone="warn" data-testid="checks-warning">
          <span class="wrap-anywhere">{{ text }}</span>
        </app-notice>
      }
      <app-error-alert [message]="error()" testId="checks-error" />
      <section class="flex flex-col gap-2" aria-labelledby="checks-before-title">
        <h2 id="checks-before-title" [class]="sectionTitle">Before a tool call</h2>
        <app-sheet card>
          <ul class="divide-y">
            @for (rule of rules; track rule.rule) {
              <li>
                <div
                  app-setting
                  wrap
                  [name]="rule.label"
                  [value]="rule.about"
                  [opens]="false"
                  [attr.data-rule]="rule.rule"
                >
                  <hlm-switch
                    settingEnd
                    [aria-label]="rule.label"
                    [checked]="checks().rules.includes(rule.rule)"
                    [disabled]="saving()"
                    (checkedChange)="toggle(rule.rule, $event)"
                  />
                </div>
              </li>
            }
          </ul>
        </app-sheet>
      </section>

      <section class="flex flex-col gap-2" aria-labelledby="checks-who-title">
        <h2 id="checks-who-title" [class]="sectionTitle">Who looks at a suspicious call</h2>
        <app-sheet card>
          <ul class="divide-y">
            <li>
              <button
                app-setting
                type="button"
                icon="lucideScale"
                name="A decision model"
                data-testid="open-decision"
                [value]="decisionValue()"
                (click)="open('decision')"
              ></button>
            </li>
            <li>
              <button
                app-setting
                type="button"
                icon="lucideBrainCircuit"
                name="An AI model"
                data-testid="open-before"
                [value]="beforeValue()"
                (click)="open('before')"
              ></button>
            </li>
            <li>
              <div
                app-setting
                wrap
                icon="lucideUser"
                name="Then a person"
                value="Whoever decides for the agent reads why in the inbox"
                [opens]="false"
              ></div>
            </li>
          </ul>
        </app-sheet>
      </section>

      <section class="flex flex-col gap-2" aria-labelledby="checks-after-title">
        <h2 id="checks-after-title" [class]="sectionTitle">After a tool call</h2>
        <app-sheet card>
          <button
            app-setting
            type="button"
            icon="lucideBrainCircuit"
            name="A model looks at each call"
            data-testid="open-after"
            [value]="checks().afterModel || 'None'"
            (click)="open('after')"
          ></button>
        </app-sheet>
        <p class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty">
          A model reads the conversation, what the agent was told and the whole call. The company
          pays, from its
          <a
            class="text-primary font-semibold underline underline-offset-4"
            [routerLink]="['/c', companyId(), 'model-access']"
            [queryParams]="{ tab: 'budgets' }"
            >own budget</a
          >.
        </p>
      </section>
    }

    <app-panel
      testId="choose-model"
      width="narrow"
      [open]="part() !== null"
      [heading]="words().heading"
      [description]="words().text"
      (closed)="part.set(null)"
    >
      <form
        id="choose-model-form"
        class="flex flex-col gap-4"
        novalidate
        (submit)="$event.preventDefault(); saveModel()"
      >
        <app-field for="checks-model" label="Model" [hint]="models.note()">
          <hlm-native-select
            selectId="checks-model"
            selectClass="max-md:h-11"
            [value]="chosen()"
            [disabled]="saving() || !selectable()"
            (valueChange)="choose($event ?? '')"
          >
            <option hlmNativeSelectOption value="" [selected]="chosen() === ''">None</option>
            @for (m of choices(); track m.value) {
              <option hlmNativeSelectOption [value]="m.value" [selected]="m.value === chosen()">
                {{ m.label }}
              </option>
            }
          </hlm-native-select>
        </app-field>
        @if (asksHowMany()) {
          <fieldset class="flex min-w-0 flex-col gap-2.5">
            <legend class="sr-only">Which calls it looks at</legend>
            <label app-choice heading="Only calls that fail a check" [note]="pace().some">
              <input
                type="radio"
                name="every-call"
                data-testid="checks-some-calls"
                [checked]="!draft().everyCall"
                (change)="patch({ everyCall: false })"
              />
            </label>
            <label app-choice heading="Every call" [note]="pace().every">
              <input
                type="radio"
                name="every-call"
                data-testid="checks-every-call"
                [checked]="draft().everyCall"
                (change)="patch({ everyCall: true })"
              />
            </label>
          </fieldset>
        }
        @if (help(); as text) {
          <p
            class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty"
            data-testid="checks-help"
          >
            {{ text }}
            @if (part() === 'decision' && choices().length === 0) {
              <a
                class="text-primary font-semibold underline underline-offset-4"
                href="https://docs.tinfirm.com/operator-guide/model-gateway/#decision-models"
                target="_blank"
                rel="noopener"
                >How to add one</a
              >
            }
          </p>
        }
        <app-error-alert [message]="modelError()" testId="checks-model-error" />
      </form>
      <ng-container panelFoot>
        <button
          hlmBtn
          variant="outline"
          type="button"
          class="max-md:flex-1"
          (click)="part.set(null)"
        >
          Cancel
        </button>
        <button
          hlmBtn
          type="submit"
          form="choose-model-form"
          class="max-md:flex-1"
          data-testid="save-model"
          [disabled]="saving() || !changed()"
        >
          @if (saving()) {
            <hlm-spinner aria-hidden="true" />
          }
          Save
        </button>
      </ng-container>
    </app-panel>
  `,
})
export class CallChecks {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);
  private readonly injector = inject(Injector);

  protected readonly rules = RULES;
  protected readonly sectionTitle =
    'text-muted-foreground text-[0.8125rem] leading-[1.125rem] font-semibold';

  protected readonly companyId = computed(() => this.current.id() ?? '');

  protected readonly settings = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) => this.api.invoke(getRunReviewSettings, { companyId }),
  });
  private readonly saved = computed(() =>
    this.settings.hasValue() ? this.settings.value() : undefined,
  );
  /** What the page shows: what is saved, and a switch that is being saved. */
  protected readonly checks = linkedSignal(() => checksOf(this.saved()));
  protected readonly models = companyKeyModels(
    () => this.current.id(),
    () => '',
    'Set up the model gateway under Models and spend to choose a model.',
  );
  protected readonly loading = computed(
    () => (this.settings.isLoading() && !this.settings.hasValue()) || this.models.loading(),
  );

  protected readonly decisionValue = computed(() => {
    const { decisionModel, everyCall } = this.checks();
    return decisionModel ? `${decisionModel}, ${howMany(everyCall)}` : 'None';
  });
  protected readonly beforeValue = computed(() => {
    const { beforeModel, decisionModel, everyCall } = this.checks();
    if (!beforeModel) return 'None';
    return `${beforeModel}, ${decisionModel ? 'a second look' : howMany(everyCall)}`;
  });

  /** Why a model chosen is not asked, or gave no answer the last time. */
  protected readonly warning = computed(() => {
    const saved = this.saved();
    if (!saved) return null;
    if (saved.modelsNotAllowed.length > 0) {
      return `The company key no longer allows ${saved.modelsNotAllowed.join(' and ')}, so nobody asks it. Choose another model, or widen the key’s models.`;
    }
    const failure = saved.lastFailure;
    return failure
      ? `${failure.model} gave no answer on ${formatAbsolute(failure.at)}. ${failure.detail}`
      : null;
  });

  // --- The panel of one model -----------------------------------------------------------------------

  protected readonly part = signal<Part | null>(null);
  private readonly lastPart = linkedSignal<Part | null, Part>({
    source: this.part,
    computation: (part, before) => part ?? before?.value ?? 'before',
  });
  protected readonly words = computed(() => PARTS[this.lastPart()]);
  /** The settings with the choice of the open panel. */
  protected readonly draft = linkedSignal<Checks>(() => this.checks());
  protected readonly changed = computed(
    () => JSON.stringify(this.draft()) !== JSON.stringify(this.checks()),
  );
  protected readonly modelError = signal<string | null>(null);

  protected readonly chosen = computed(() => this.draft()[MODEL_OF[this.lastPart()]]);
  protected readonly choices = computed(() => {
    const decisions = this.models.decisions();
    const writing = this.models.choices();
    const offered = {
      decision: decisions,
      before: writing,
      after: [
        ...writing,
        ...decisions.map((m) => ({ ...m, label: `${m.label} (decision model)` })),
      ],
    }[this.lastPart()];
    return withCurrent(offered, this.chosen());
  });
  /** Without a gateway no model can be chosen, but one chosen before can be taken away. */
  protected readonly selectable = computed(
    () => this.choices().length > 0 && (!!this.models.key()?.gatewayConfigured || !!this.chosen()),
  );
  /** Whether the model of this panel is the first to look at a call. */
  protected readonly asksHowMany = computed(() => {
    const part = this.lastPart();
    const { decisionModel, beforeModel } = this.draft();
    return part === 'decision'
      ? !!decisionModel
      : part === 'before' && !!beforeModel && !decisionModel;
  });
  protected readonly pace = computed(() =>
    this.lastPart() === 'decision'
      ? { some: 'A fraction of a second each', every: 'Each waits a fraction of a second for it' }
      : { some: 'A few seconds each', every: 'Each waits a few seconds for it' },
  );
  /** What follows when the model finds a call suspicious, or why there is none to choose. */
  protected readonly help = computed(() => {
    const part = this.lastPart();
    const { decisionModel, beforeModel, everyCall, rules } = this.draft();
    if (part === 'after') return null;
    if (part === 'decision') {
      if (this.choices().length === 0) return 'The company key allows none yet.';
      if (!decisionModel) return null;
      return beforeModel
        ? 'The AI model looks again at what it finds suspicious.'
        : 'A person is asked about every call it finds suspicious.';
    }
    if (!beforeModel) {
      return decisionModel
        ? 'Without one, a person is asked about every call the decision model finds suspicious.'
        : null;
    }
    if (!decisionModel) return 'A person is asked only if it finds the call suspicious too.';
    const which =
      everyCall && rules.length > 0
        ? 'a call that fails a check or that the decision model finds suspicious'
        : 'a call that the decision model finds suspicious';
    return `It looks again at ${which}. A person is asked only if it finds the call suspicious too.`;
  });

  protected open(part: Part): void {
    this.draft.set(this.checks());
    this.modelError.set(null);
    this.part.set(part);
  }

  protected patch(change: Partial<Checks>): void {
    this.draft.update((checks) => ({ ...checks, ...change }));
    this.modelError.set(null);
  }

  protected choose(model: string): void {
    const part = this.lastPart();
    if (part !== 'decision') {
      this.patch({ [MODEL_OF[part]]: model });
      return;
    }
    // A decision model is made for every call, and any other is too slow for that: both can be changed.
    const changed = !model !== !this.draft().decisionModel;
    this.patch({
      decisionModel: model,
      everyCall: changed ? !!model : this.draft().everyCall,
    });
  }

  protected async saveModel(): Promise<void> {
    if (!this.changed() || this.saving()) return;
    const error = await this.save(this.draft());
    this.modelError.set(error);
    if (!error) this.part.set(null);
  }

  // --- The switches, and saving ----------------------------------------------------------------------

  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected async toggle(rule: RunReviewCallRule, on: boolean): Promise<void> {
    if (this.saving()) return;
    const before = this.checks();
    const next = {
      ...before,
      rules: RULES.map((known) => known.rule).filter((known) =>
        known === rule ? on : before.rules.includes(known),
      ),
    };
    this.checks.set(next);
    this.error.set(null);
    const error = await this.save(next);
    if (!error) return;
    this.error.set(error);
    // The switch has moved already: it goes back once that shows.
    afterNextRender(() => this.checks.set(before), { injector: this.injector });
  }

  /** Saves the settings; answers why not. */
  private async save(checks: Checks): Promise<string | null> {
    const companyId = this.current.id();
    if (!companyId) return null;
    const model = !!checks.decisionModel || !!checks.beforeModel;
    if (model && !checks.everyCall && checks.rules.length === 0) {
      return 'The model before a call would never be asked. Keep a check on, or let the model look at every call.';
    }
    this.saving.set(true);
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
      return null;
    } catch (error) {
      return problemMessage(error, {
        MODEL_NOT_ALLOWED: COMPANY_KEY_MODEL_REFUSED,
        'status:403': 'Only owners and admins can change this.',
      });
    } finally {
      this.saving.set(false);
    }
  }
}

const MODEL_OF = {
  decision: 'decisionModel',
  before: 'beforeModel',
  after: 'afterModel',
} as const satisfies Record<Part, keyof Checks>;

function howMany(everyCall: boolean): string {
  return everyCall ? 'every call' : 'only calls that fail a check';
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
