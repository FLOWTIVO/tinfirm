import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { Api } from '../../../api/generated/api';
import { putAssistant } from '../../../api/generated/functions';
import type { AssistantSettings } from '../../../api/generated/models';
import { problemMessage, validationMessage } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { COMPANY_KEY_MODEL_REFUSED, companyKeyModels } from '../../../shared/company-key-models';
import { ErrorAlert } from '../../../shared/error-alert';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { Field } from '../../../shared/place/field';
import { NumberRow } from '../../../shared/place/number-row';
import { Setting, Sheet } from '../../../shared/place/rows';
import { SaveFoot } from '../../../shared/place/save-foot';
import { SwitchRow } from '../../../shared/place/switch-row';
import { THING } from '../../../shared/place/thing-page';
import { SettingsData } from './settings-data';
import { assistantStanding, dollars } from './settings-view';

/** A cap as typed: a number of 0 to 1000 with at most two decimals, else null. */
export function parseCap(text: string): number | null {
  const trimmed = text.trim().replace(',', '.');
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= 0 && value <= 1000 ? value : null;
}

/** The saved cap as its field shows it: "5", "2.50". */
function capOf(saved: AssistantSettings | undefined): string {
  return dollars(saved?.dailyCapUsd ?? 2).slice(1);
}

/**
 * Settings › Setup assistant (ADR-0127): whether the company offers the built-in Setup assistant to
 * its members, what each may spend on it a day (UTC), and the model its turns use, among those the
 * company key allows; without one each member's own settings choose. Each member pays for their own
 * turns. The switch saves at once; the cap and the model wait in the foot.
 */
@Component({
  selector: 'app-assistant-settings',
  imports: [
    ErrorAlert,
    ErrorState,
    Field,
    HlmNativeSelectImports,
    ListSkeleton,
    NumberRow,
    RouterLink,
    SaveFoot,
    Setting,
    Sheet,
    SwitchRow,
    THING,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-thing-page
      heading="Setup assistant"
      backLabel="settings"
      leaves="none"
      [back]="data.home()"
      [beside]="data.at.beside()"
    >
      <span thingState class="truncate">Drafts agents and triggers for members</span>
      <div class="flex max-w-2xl flex-col md:gap-4 md:p-5">
        @if (loading()) {
          <app-list-skeleton [rows]="3" />
        } @else if (data.assistant.error()) {
          <app-error-state
            class="block max-md:p-4"
            heading="Couldn’t load the Setup assistant’s settings"
            [error]="data.assistant.error()"
            (retry)="data.assistant.reload()"
          />
        } @else {
          @if (error(); as message) {
            <div class="max-md:p-4">
              <app-error-alert testId="assistant-error" [message]="message" />
            </div>
          }
          <form id="assistant-settings-form" novalidate (submit)="save($event)">
            <app-sheet>
              <div class="divide-y">
                <app-switch-row
                  inputId="assistant-enabled"
                  name="Offer it to members"
                  label="Offer the Setup assistant to members"
                  note="It sees what the member sees, and only drafts. Its conversations stay readable when it is off"
                  [on]="enabled()"
                  [disabled]="saving()"
                  (turned)="toggle($event)"
                />
                <app-number-row
                  decimal
                  inputId="assistant-cap"
                  name="At most, each member a day"
                  note="From their own budget, from midnight UTC. 0 offers it to nobody"
                  before="$"
                  [was]="capWas()"
                  [error]="
                    capInvalid() ? 'A number from 0 to 1000, with at most two decimals.' : null
                  "
                  [(value)]="capText"
                />
                <app-field
                  class="px-4 py-3 @2xl:px-4.5"
                  for="assistant-model"
                  label="Model"
                  [hint]="
                    models.note() ??
                    'Among those the company key allows. “Each member’s choice” leaves it to their own settings, as for any agent.'
                  "
                >
                  <hlm-native-select
                    selectId="assistant-model"
                    [value]="model()"
                    [disabled]="saving()"
                    (valueChange)="model.set($event ?? '')"
                  >
                    <option hlmNativeSelectOption value="" [selected]="model() === ''">
                      Each member’s choice
                    </option>
                    @for (m of models.choices(); track m.value) {
                      <option
                        hlmNativeSelectOption
                        [value]="m.value"
                        [selected]="m.value === model()"
                      >
                        {{ m.label }}
                      </option>
                    }
                  </hlm-native-select>
                </app-field>
                @if (agentId(); as id) {
                  <a
                    app-setting
                    name="What it is told"
                    value="Its page among the agents"
                    data-testid="assistant-agent"
                    [routerLink]="['/c', companyId(), 'agents', id]"
                  ></a>
                }
              </div>
            </app-sheet>
          </form>
          @if (state() === 'NO_AGENT') {
            <p
              class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] max-md:border-t max-md:px-4 max-md:py-3"
              role="status"
            >
              Tinfirm is still making the assistant for this company. It is ready within minutes.
            </p>
          }
        }
      </div>
      @if (dirty()) {
        <app-save-foot
          thingFoot
          form="assistant-settings-form"
          saveTestId="assistant-save"
          [changes]="changes()"
          [saving]="saving()"
          [blocked]="capInvalid() ? 'Correct the marked amount first' : null"
          (discard)="discard()"
        />
      }
    </app-thing-page>
  `,
})
export class AssistantSettingsSection {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);
  protected readonly data = inject(SettingsData);

  protected readonly companyId = computed(() => this.current.id() ?? '');

  protected readonly loading = computed(
    () => this.data.assistant.isLoading() && !this.data.assistant.hasValue(),
  );
  private readonly saved = computed(() =>
    this.data.assistant.hasValue() ? this.data.assistant.value() : undefined,
  );
  protected readonly enabled = linkedSignal(() => this.saved()?.enabled ?? true);
  protected readonly model = linkedSignal(() => this.saved()?.model ?? '');
  /** The company key's models, which the assistant's model is chosen among. */
  protected readonly models = companyKeyModels(
    () => this.current.id(),
    () => this.model(),
    'Set up the model gateway under Models to choose a model.',
  );
  protected readonly capText = linkedSignal(() => capOf(this.saved()));
  protected readonly agentId = computed(() => this.saved()?.agentId ?? null);
  protected readonly state = computed(() => this.saved()?.state ?? null);

  private readonly cap = computed(() => parseCap(this.capText()));
  protected readonly capInvalid = computed(() => this.cap() === null);
  /** The saved cap, while another one is typed. */
  protected readonly capWas = computed(() => {
    const saved = this.saved();
    return saved && this.cap() !== saved.dailyCapUsd ? `$${capOf(saved)}` : null;
  });

  protected readonly changes = computed(() => {
    const saved = this.saved();
    if (!saved) return [];
    const changed: string[] = [];
    if (this.cap() !== saved.dailyCapUsd) changed.push('the daily cap');
    if (this.model() !== (saved.model ?? '')) changed.push('the model');
    return changed;
  });
  protected readonly dirty = computed(() => this.changes().length > 0);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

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
        assistantStanding(next).text,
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
    this.capText.set(capOf(saved));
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
      this.notify.success('Saved', assistantStanding(saved).text);
    } catch (error) {
      this.error.set(validationMessage(error, { MODEL_NOT_ALLOWED: COMPANY_KEY_MODEL_REFUSED }));
    } finally {
      this.saving.set(false);
    }
  }
}
