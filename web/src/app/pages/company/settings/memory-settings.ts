import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { Api } from '../../../api/generated/api';
import { putMemorySettings } from '../../../api/generated/functions';
import type { ModelAccessView } from '../../../api/generated/models';
import { validationMessage } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { COMPANY_KEY_MODEL_REFUSED, companyKeyModels } from '../../../shared/company-key-models';
import { ErrorAlert } from '../../../shared/error-alert';
import { ErrorState } from '../../../shared/error-state';
import { Field } from '../../../shared/place/field';
import { Notice } from '../../../shared/place/notice';
import { SaveFoot } from '../../../shared/place/save-foot';
import { THING } from '../../../shared/place/thing-page';
import { SettingsData } from './settings-data';

const KEY_NOTES: Record<NonNullable<ModelAccessView['keyStatus']>, string | null> = {
  OK: null,
  BUDGET_SPENT:
    'The company key’s budget is spent: memories are only cleared of duplicates until it resets.',
  BLOCKED: 'The company key is blocked: memories are only cleared of duplicates.',
  ERROR: 'The gateway refuses the company key, or cannot be reached.',
};

const SAVE_ERRORS = { MODEL_NOT_ALLOWED: COMPANY_KEY_MODEL_REFUSED };

/**
 * Settings › Memory (ADR-0063, ADR-0065): the model that tidies agents' memories once every 30
 * days, among those the company key allows. The company key pays for it, never a person or a
 * trigger. Without a model, only duplicates are removed. A change waits in the foot.
 */
@Component({
  selector: 'app-memory-settings',
  imports: [
    ErrorAlert,
    ErrorState,
    Field,
    HlmButton,
    HlmNativeSelectImports,
    HlmSkeleton,
    Notice,
    RouterLink,
    SaveFoot,
    THING,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-thing-page
      heading="Memory"
      backLabel="settings"
      leaves="none"
      [back]="data.home()"
      [beside]="data.at.beside()"
    >
      <span thingState class="truncate">Every 30 days, a model tidies the notes</span>
      <div class="flex max-w-2xl flex-col gap-4 p-4 md:p-5" data-testid="memory-settings">
        @if (data.memory.error()) {
          <app-error-state
            heading="Couldn’t load the memory settings"
            [error]="data.memory.error()"
            (retry)="data.memory.reload()"
          />
        } @else if (loading()) {
          <hlm-skeleton class="h-20 w-full" aria-busy="true" />
        } @else {
          <app-error-alert testId="memory-error" [message]="error()" />
          <form id="memory-settings-form" novalidate (submit)="save($event)">
            <app-field
              for="memory-model"
              label="Model that tidies"
              hint="It merges related notes and settles contradictions, and its answer is applied only when it passes every check. “None” only removes duplicates."
            >
              <hlm-native-select
                selectId="memory-model"
                [value]="model()"
                [disabled]="saving() || !gatewayReady()"
                (valueChange)="model.set($event ?? '')"
              >
                <option hlmNativeSelectOption value="" [selected]="model() === ''">None</option>
                @for (m of models.choices(); track m.value) {
                  <option hlmNativeSelectOption [value]="m.value" [selected]="m.value === model()">
                    {{ m.label }}
                  </option>
                }
              </hlm-native-select>
            </app-field>
          </form>
          @for (note of warnings(); track note) {
            <app-notice tone="warn" data-testid="memory-warning">{{ note }}</app-notice>
          }
          @if (models.note(); as note) {
            <app-notice data-testid="memory-served-note">{{ note }}</app-notice>
          }
          <app-notice brief>
            The company key pays, about 5,000 tokens a month for a busy memory. A small model is
            enough.
            <a
              noticeAction
              hlmBtn
              variant="outline"
              size="sm"
              data-testid="company-budget"
              [routerLink]="['/c', companyId(), 'budgets']"
              [queryParams]="{ open: 'company' }"
              >Its budget</a
            >
          </app-notice>
        }
      </div>
      @if (dirty()) {
        <app-save-foot
          thingFoot
          form="memory-settings-form"
          saveTestId="memory-save"
          [changes]="['the model']"
          [saving]="saving()"
          (discard)="discard()"
        />
      }
    </app-thing-page>
  `,
})
export class MemorySettingsSection {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);
  protected readonly data = inject(SettingsData);

  protected readonly companyId = computed(() => this.current.id() ?? '');

  protected readonly loading = computed(
    () => (this.data.memory.isLoading() && !this.data.memory.hasValue()) || this.models.loading(),
  );
  private readonly saved = computed(() =>
    this.data.memory.hasValue() ? (this.data.memory.value()?.compactionModel ?? '') : '',
  );
  protected readonly model = linkedSignal(() => this.saved());
  /** The company key's models, which the setting's model is chosen among. */
  protected readonly models = companyKeyModels(
    () => this.current.id(),
    () => this.model(),
    'Set up the model gateway under Models first.',
  );
  protected readonly dirty = computed(() => this.model() !== this.saved());
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly gatewayReady = computed(() => !!this.models.key()?.gatewayConfigured);
  /** Why memories are only cleared of duplicates now, though a model is chosen. */
  protected readonly warnings = computed(() => {
    const settings = this.data.memory.hasValue() ? this.data.memory.value() : null;
    const key = this.models.key();
    const notes: string[] = [];
    if (settings?.compactionModel && !settings.compactionModelAllowed && !this.dirty()) {
      notes.push(
        `The company key no longer allows ${settings.compactionModel}: memories are only cleared of duplicates until you choose another model or widen the key’s models.`,
      );
    }
    const keyNote = key?.keyStatus ? KEY_NOTES[key.keyStatus] : null;
    if (this.model() && keyNote) notes.push(keyNote);
    return notes;
  });

  protected discard(): void {
    this.model.set(this.saved());
    this.error.set(null);
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const companyId = this.current.id();
    if (!companyId || !this.dirty() || this.saving()) return;
    this.saving.set(true);
    this.error.set(null);
    try {
      const saved = await this.api.invoke(putMemorySettings, {
        companyId,
        body: { compactionModel: this.model() || null },
      });
      this.data.memory.set(saved);
      this.notify.success(
        'Saved',
        saved.compactionModel
          ? `${saved.compactionModel} tidies agents’ memories.`
          : 'Agents’ memories are only cleared of duplicates.',
      );
    } catch (error) {
      this.error.set(validationMessage(error, SAVE_ERRORS));
    } finally {
      this.saving.set(false);
    }
  }
}
