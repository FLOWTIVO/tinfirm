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
import { lucideCircleAlert } from '@ng-icons/lucide';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { HlmSwitchImports } from '@spartan-ng/helm/switch';
import { Api } from '../../../api/generated/api';
import {
  getCompanyKeyModelAccess,
  listGatewayModels,
  putAssistant,
} from '../../../api/generated/functions';
import type { AssistantSettings } from '../../../api/generated/models';
import { isStatus, problemMessage, toProblem } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { ALL_PRICED, modelChoices, withoutPriceOf } from '../../../shared/agent-settings-model';
import { ErrorState } from '../../../shared/error-state';
import { SettingRow } from './setting-row';
import { SettingsData } from './settings-data';
import { UnsavedChangesBar } from './unsaved-changes-bar';

/** The settings' own words for the assistant's state, as the index and the section say it. */
export function assistantDetail(settings: AssistantSettings | null | undefined): string {
  if (!settings) return '';
  if (!settings.enabled) return 'Off';
  if (settings.dailyCapUsd === 0) return 'Cap of 0: offered to nobody';
  return `On · ${formatUsd(settings.dailyCapUsd)} a day per member`;
}

export function formatUsd(value: number): string {
  return `${value.toFixed(2)} USD`;
}

/** A cap as typed: a number of 0 to 1000 with at most two decimals, else null. */
export function parseCap(text: string): number | null {
  const trimmed = text.trim().replace(',', '.');
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= 0 && value <= 1000 ? value : null;
}

/**
 * The settings' Setup assistant section (ADR-0127): whether the company offers the built-in Setup
 * assistant to its members, the model every member's turns with it use (among those the company
 * key allows; none: each member's own settings choose), and what each member may spend on it a day
 * (UTC). Each member pays for their own turns with it. A change waits in the unsaved-changes bar.
 */
@Component({
  selector: 'app-assistant-settings',
  imports: [
    RouterLink,
    NgIcon,
    HlmAlertImports,
    HlmInput,
    HlmNativeSelectImports,
    HlmSkeleton,
    HlmSwitchImports,
    ErrorState,
    SettingRow,
    UnsavedChangesBar,
  ],
  providers: [provideIcons({ lucideCircleAlert })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex flex-col gap-5" data-testid="assistant-settings">
      <p class="text-muted-foreground max-w-3xl px-1 text-sm text-pretty">
        Every member can ask the Setup assistant to help them set Tinfirm up: make an agent, write a
        trigger, connect an account. It sees only what the member sees, and it changes nothing
        itself: it drafts each change, and the member applies it as themselves.
      </p>
      @if (loading()) {
        <hlm-skeleton class="h-56 w-full rounded-xl" aria-busy="true" />
      } @else if (data.assistant.error()) {
        <app-error-state
          [error]="data.assistant.error()"
          heading="Couldn’t load the Setup assistant’s settings"
          (retry)="data.assistant.reload()"
        />
      } @else {
        <section class="bg-card rounded-xl border" aria-labelledby="assistant-title">
          <div class="px-4 pt-4 pb-3.5 sm:px-5">
            <h2 id="assistant-title" class="text-base font-bold">Setup assistant</h2>
            <p class="text-muted-foreground mt-0.5 text-sm">
              Each member pays for their own turns with it, from their own budget or subscription,
              as with any agent.
              @if (agentId(); as id) {
                <a
                  class="text-primary font-semibold underline underline-offset-4"
                  data-testid="assistant-agent"
                  [routerLink]="['/c', companyId(), 'agents', id]"
                  >Its agent page</a
                >
                shows what it is told.
              }
            </p>
          </div>
          <form id="assistant-settings-form" novalidate (submit)="save($event)">
            <app-setting-row rowId="assistant-enabled" kind="switch" label="Offer it to members">
              <span help
                >Off: nobody can talk to it, and it is hidden. Its conversations stay
                readable.</span
              >
              <span
                class="text-muted-foreground text-[0.8125rem] font-semibold"
                aria-hidden="true"
                data-testid="assistant-enabled-state"
                >{{ enabled() ? 'On' : 'Off' }}</span
              >
              <hlm-switch
                inputId="assistant-enabled"
                aria-label="Offer the Setup assistant to members"
                aria-describedby="assistant-enabled-help"
                [checked]="enabled()"
                [disabled]="saving()"
                (checkedChange)="toggle($event)"
              />
            </app-setting-row>
            <app-setting-row rowId="assistant-cap" label="Daily cap per member" for="assistant-cap">
              <span help
                >What each member’s conversations with it may cost a day, counted from midnight UTC.
                A turn under way is never cut. 0 offers it to nobody.</span
              >
              <div class="flex items-center gap-2">
                <input
                  hlmInput
                  id="assistant-cap"
                  inputmode="decimal"
                  class="w-28 text-right font-mono tabular-nums"
                  data-testid="assistant-cap"
                  [value]="capText()"
                  [disabled]="saving()"
                  [attr.aria-invalid]="capInvalid()"
                  aria-describedby="assistant-cap-help"
                  (input)="capText.set($any($event.target).value)"
                />
                <span class="text-muted-foreground text-sm">USD</span>
              </div>
              @if (capInvalid()) {
                <p class="text-destructive text-xs" data-testid="assistant-cap-invalid">
                  A number from 0 to 1000, with at most two decimals.
                </p>
              }
            </app-setting-row>
            <app-setting-row rowId="assistant-model" label="Model" for="assistant-model">
              <span help
                >Among the models the company key allows. None: each member’s own settings of the
                assistant choose, as for any agent, so a member who pays with their budget picks one
                before their first message.</span
              >
              <hlm-native-select
                class="w-full sm:max-w-sm"
                selectId="assistant-model"
                [value]="model()"
                [disabled]="saving()"
                (valueChange)="model.set($event ?? '')"
              >
                <option hlmNativeSelectOption value="" [selected]="model() === ''">
                  None: each member’s choice
                </option>
                @for (m of choices(); track m.value) {
                  <option hlmNativeSelectOption [value]="m.value" [selected]="m.value === model()">
                    {{ m.label }}
                  </option>
                }
              </hlm-native-select>
              @if (servedNote(); as note) {
                <p class="text-muted-foreground text-xs" data-testid="assistant-served-note">
                  {{ note }}
                </p>
              }
            </app-setting-row>
          </form>
          @if (state() === 'NO_AGENT') {
            <p class="text-muted-foreground border-t px-4 py-3 text-xs sm:px-5" role="status">
              Tinfirm is still making the assistant for this company. It is ready within minutes.
            </p>
          }
        </section>
        @if (error(); as message) {
          <div hlmAlert variant="destructive" data-testid="assistant-error">
            <ng-icon name="lucideCircleAlert" aria-hidden="true" />
            <p hlmAlertDescription>{{ message }}</p>
          </div>
        }
        @if (dirty()) {
          <app-unsaved-changes-bar
            form="assistant-settings-form"
            saveTestId="assistant-save"
            [changes]="changes()"
            [saving]="saving()"
            (discard)="discard()"
          />
        }
      }
    </div>
  `,
})
export class AssistantSettingsSection {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);
  protected readonly data = inject(SettingsData);

  protected readonly companyId = computed(() => this.current.id() ?? '');

  /** The company key's models, which the assistant's model is chosen among. */
  private readonly key = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) => this.api.invoke(getCompanyKeyModelAccess, { companyId }),
  });
  private readonly served = resource({
    params: () => this.current.id(),
    loader: async ({ params: companyId }) => {
      try {
        const list = await this.api.invoke(listGatewayModels, { companyId });
        return { models: list.models, withoutPrice: withoutPriceOf(list), note: null };
      } catch (error) {
        if (isStatus(error, 409)) {
          return {
            models: [] as string[],
            withoutPrice: ALL_PRICED,
            note: 'Set up the model gateway under Model access to choose a model.',
          };
        }
        return {
          models: [] as string[],
          withoutPrice: ALL_PRICED,
          note: problemMessage(error),
        };
      }
    },
  });

  protected readonly loading = computed(
    () => this.data.assistant.isLoading() && !this.data.assistant.hasValue(),
  );
  private readonly saved = computed(() =>
    this.data.assistant.hasValue() ? this.data.assistant.value() : undefined,
  );
  protected readonly enabled = linkedSignal(() => this.saved()?.enabled ?? true);
  protected readonly model = linkedSignal(() => this.saved()?.model ?? '');
  protected readonly capText = linkedSignal(() => (this.saved()?.dailyCapUsd ?? 2).toFixed(2));
  protected readonly agentId = computed(() => this.saved()?.agentId ?? null);
  protected readonly state = computed(() => this.saved()?.state ?? null);

  private readonly cap = computed(() => parseCap(this.capText()));
  protected readonly capInvalid = computed(() => this.cap() === null);

  protected readonly changes = computed(() => {
    const saved = this.saved();
    if (!saved) return [];
    const changed: string[] = [];
    if (this.cap() !== saved.dailyCapUsd) changed.push('Daily cap');
    if (this.model() !== (saved.model ?? '')) changed.push('Model');
    return changed;
  });
  protected readonly dirty = computed(() => this.changes().length > 0);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly servedNote = computed(() =>
    this.served.hasValue() ? (this.served.value()?.note ?? null) : null,
  );
  protected readonly choices = computed(() =>
    modelChoices(
      this.served.hasValue() ? (this.served.value()?.models ?? []) : [],
      this.key.hasValue() ? (this.key.value()?.models ?? []) : [],
      this.model(),
      {},
      'STANDARD',
      this.served.hasValue() ? (this.served.value()?.withoutPrice ?? ALL_PRICED) : ALL_PRICED,
    ),
  );

  /** The switch saves at once, with the saved cap and model; a change to those still waits. */
  protected async toggle(value: boolean): Promise<void> {
    const companyId = this.current.id();
    const saved = this.saved();
    if (!companyId || !saved || this.saving() || value === saved.enabled) return;
    this.enabled.set(value);
    this.saving.set(true);
    this.error.set(null);
    try {
      const next = await this.api.invoke(putAssistant, {
        companyId,
        body: { enabled: value, model: saved.model ?? null, dailyCapUsd: saved.dailyCapUsd },
      });
      this.keepDrafts(() => this.data.assistant.set(next));
      this.notify.success(
        value ? 'Setup assistant on' : 'Setup assistant off',
        assistantDetail(next),
      );
    } catch (error) {
      this.enabled.set(saved.enabled);
      this.error.set(problemMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  /** Runs the change of the saved settings, keeping the cap and model typed but not saved. */
  private keepDrafts(change: () => void): void {
    const model = this.model();
    const cap = this.capText();
    const dirtyModel = model !== (this.saved()?.model ?? '');
    const dirtyCap = this.cap() !== this.saved()?.dailyCapUsd;
    change();
    if (dirtyModel) this.model.set(model);
    if (dirtyCap) this.capText.set(cap);
  }

  protected discard(): void {
    const saved = this.saved();
    this.model.set(saved?.model ?? '');
    this.capText.set((saved?.dailyCapUsd ?? 2).toFixed(2));
    this.error.set(null);
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const companyId = this.current.id();
    const cap = this.cap();
    if (!companyId || !this.dirty() || this.saving() || cap === null) return;
    this.saving.set(true);
    this.error.set(null);
    try {
      const saved = await this.api.invoke(putAssistant, {
        companyId,
        body: {
          enabled: this.saved()?.enabled ?? true,
          model: this.model() || null,
          dailyCapUsd: cap,
        },
      });
      this.data.assistant.set(saved);
      this.notify.success('Saved', assistantDetail(saved));
    } catch (error) {
      const problem = toProblem(error);
      this.error.set(
        problem.code === 'VALIDATION_FAILED' && problem.detail
          ? problem.detail
          : problemMessage(error, {
              MODEL_NOT_ALLOWED:
                'The company key does not allow this model. Widen its models first.',
            }),
      );
    } finally {
      this.saving.set(false);
    }
  }
}
