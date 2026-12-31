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
import { problemMessage } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { COMPANY_KEY_MODEL_REFUSED, companyKeyModels } from '../../../shared/company-key-models';
import { ErrorState } from '../../../shared/error-state';
import { formatAbsolute } from '../../../shared/time';

/**
 * The check of unusual tool calls by a model (ADR-0142), on the Findings page: which model does it, among those the
 * company key allows, or none; and why the latest check gave no answer. Shown to whoever reads the findings; they may
 * set the key's budget too, so they choose the model here.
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
        <h2 class="text-base font-bold" id="call-checks-title">
          Check unusual calls before they run
        </h2>
        <p class="text-muted-foreground mt-0.5 max-w-3xl text-sm text-pretty">
          A model reads a tool call that may change something, that nobody approves, and whose tool
          the agent has not used in the last 90 days. A call it finds suspicious waits for a
          person’s approval, with the reason. After a run that asked for a lot of access, it judges
          whether that was ordinary.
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
          class="flex flex-col gap-3 border-t px-4 py-4 sm:px-5"
          novalidate
          (submit)="save($event)"
        >
          <div class="flex flex-wrap items-end gap-3">
            <div class="flex min-w-0 flex-col gap-1.5 text-sm max-sm:w-full">
              <label class="font-medium" for="check-model">Model</label>
              <hlm-native-select
                class="w-full sm:w-80"
                selectId="check-model"
                [value]="model()"
                [disabled]="saving() || !ready()"
                (valueChange)="model.set($event ?? '')"
              >
                <option hlmNativeSelectOption value="" [selected]="model() === ''">
                  None: no call is checked
                </option>
                @for (m of models.choices(); track m.value) {
                  <option hlmNativeSelectOption [value]="m.value" [selected]="m.value === model()">
                    {{ m.label }}
                  </option>
                }
              </hlm-native-select>
            </div>
            @if (dirty()) {
              <button
                hlmBtn
                type="submit"
                class="max-sm:h-11 max-sm:w-full"
                data-testid="save-check-model"
                [disabled]="saving()"
              >
                @if (saving()) {
                  <hlm-spinner aria-hidden="true" />
                }
                Save
              </button>
            }
          </div>
          <p class="text-muted-foreground m-0 max-w-3xl text-[0.8125rem] text-pretty">
            It reads the conversation’s messages, the agent’s instructions and the whole call, and
            the call waits for its answer. A decision model, such as Jev or Clef, answers in a
            fraction of a second and names the risk it saw. Any other model takes a few seconds and
            writes a sentence. The company key pays; its budget and models are under
            <a
              class="text-primary font-semibold underline underline-offset-4"
              [routerLink]="['/c', companyId(), 'model-access']"
              [queryParams]="{ tab: 'budgets' }"
              >Model access</a
            >.
          </p>
          @if (models.note(); as note) {
            <p class="text-muted-foreground m-0 text-[0.8125rem]" data-testid="check-model-note">
              {{ note }}
            </p>
          }
          @if (warning(); as text) {
            <p
              class="text-warning m-0 flex max-w-3xl items-start gap-1.5 text-[0.8125rem] text-pretty"
              data-testid="check-warning"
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
            <div hlmAlert variant="destructive" role="alert" data-testid="check-error">
              <ng-icon name="lucideCircleAlert" aria-hidden="true" />
              <p hlmAlertDescription>{{ message }}</p>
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

  protected readonly companyId = computed(() => this.current.id() ?? '');

  protected readonly settings = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) => this.api.invoke(getRunReviewSettings, { companyId }),
  });
  private readonly saved = computed(() =>
    this.settings.hasValue() ? this.settings.value() : undefined,
  );
  protected readonly model = linkedSignal(() => this.saved()?.checkModel ?? '');
  protected readonly dirty = computed(() => this.model() !== (this.saved()?.checkModel ?? ''));

  protected readonly models = companyKeyModels(
    () => this.current.id(),
    () => this.model(),
    'Set up the model gateway under Model access first.',
  );
  /** Without a gateway no model can be chosen, but one chosen before can be taken away. */
  protected readonly ready = computed(
    () => !!this.models.key()?.gatewayConfigured || !!this.saved()?.checkModel,
  );
  protected readonly loading = computed(
    () => (this.settings.isLoading() && !this.settings.hasValue()) || this.models.loading(),
  );

  /** Why calls run unchecked now although a model is chosen. */
  protected readonly warning = computed(() => {
    const saved = this.saved();
    if (!saved?.checkModel || this.dirty()) return null;
    if (!saved.checkModelAllowed) {
      return `The company key no longer allows ${saved.checkModel}: calls run unchecked until you choose another model or widen the key’s models.`;
    }
    const failure = saved.lastFailure;
    return failure
      ? `The latest check, ${formatAbsolute(failure.at)}, gave no answer, and its call ran unchecked. ${failure.detail}`
      : null;
  });

  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const companyId = this.current.id();
    if (!companyId || !this.dirty() || this.saving()) return;
    this.saving.set(true);
    this.error.set(null);
    try {
      const saved = await this.api.invoke(putRunReviewSettings, {
        companyId,
        body: { checkModel: this.model() || null },
      });
      this.settings.set(saved);
      this.notify.success(
        'Saved',
        saved.checkModel
          ? `${saved.checkModel} checks unusual calls before they run.`
          : 'No call is checked before it runs.',
      );
    } catch (error) {
      this.error.set(
        problemMessage(error, {
          MODEL_NOT_ALLOWED: COMPANY_KEY_MODEL_REFUSED,
          'status:403': 'Only owners and admins can choose the model.',
        }),
      );
    } finally {
      this.saving.set(false);
    }
  }
}
