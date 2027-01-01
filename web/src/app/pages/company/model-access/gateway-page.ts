import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import type { ModelSettings } from '../../../api/generated/models';
import { CurrentCompany } from '../../../core/current-company';
import { mediaQuery, THREE_COLUMNS } from '../../../core/media-query';
import { ErrorAlert } from '../../../shared/error-alert';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { CopyField } from '../../../shared/place/field';
import { Notice } from '../../../shared/place/notice';
import { THING } from '../../../shared/place/thing-page';
import { Time } from '../../../shared/time';
import { plural } from '../../../shared/words';
import { GatewayForm } from './gateway-form';
import {
  failedText,
  GATEWAY_FIELDS,
  settingsChanges,
  settingsErrors,
  type SettingsForm,
  settingsForm,
} from './model-access-view';
import { MODELS_FORBIDDEN, ModelSettingsStore } from './model-settings-store';

/**
 * Models › Model gateway: where the models come from. It says whether the gateway answers and tests
 * it, gives the address runner hosts use, and changes the gateway, which is saved and tested in one
 * step: a gateway that was never tested pays for nothing.
 */
@Component({
  selector: 'app-gateway-page',
  imports: [
    CopyField,
    ErrorAlert,
    ErrorState,
    GatewayForm,
    HlmButton,
    HlmSpinner,
    ListSkeleton,
    Notice,
    THING,
    Time,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-thing-page
      heading="Model gateway"
      backLabel="models"
      [back]="['/c', current.id(), 'models']"
      [beside]="beside()"
    >
      <span thingState>{{ changed() ? 'Changes not saved' : 'Where the models come from' }}</span>
      @if (store.loaded(); as s) {
        @let st = store.status()!;
        <div class="flex max-w-2xl flex-col gap-5 p-4 md:p-5">
          <app-error-alert [message]="store.saveError()" testId="save-error" />
          @if (!changed()) {
            <app-notice
              aria-live="polite"
              data-testid="gateway-status"
              [tone]="st.tone"
              [brief]="st.state === 'READY'"
              [heading]="st.title"
              [attr.data-state]="st.state"
            >
              <p [attr.data-testid]="store.testResult() ? 'test-result' : 'gateway-status-text'">
                @if (st.state === 'READY') {
                  @if (store.testResult(); as result) {
                    {{ result.text }}
                  } @else {
                    @if (store.models().length; as count) {
                      {{ plural(count, 'model') }} ·
                    }
                    @if (s.testedAt; as at) {
                      tested <app-time [value]="at" />
                    }
                  }
                } @else {
                  {{ failure() ?? st.text }}
                }
              </p>
              @if (s.configured) {
                <button
                  noticeAction
                  hlmBtn
                  type="button"
                  data-testid="test-gateway"
                  [variant]="st.state === 'READY' ? 'outline' : 'default'"
                  [disabled]="store.testing() || store.saving()"
                  (click)="store.test()"
                >
                  @if (store.testing()) {
                    <hlm-spinner aria-hidden="true" />
                    Testing
                  } @else {
                    {{ s.testedAt ? 'Test again' : 'Test' }}
                  }
                </button>
              }
            </app-notice>
            <app-copy-field
              label="Relay address"
              hint="Runner hosts reach the models here and never see a key."
              testId="relay-url"
              [value]="s.relayBaseUrl"
            />
          }
          <form
            id="gateway-form"
            class="flex flex-col gap-2.5"
            novalidate
            (submit)="$event.preventDefault(); save()"
          >
            <h2 class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] font-semibold">
              Where the keys come from
            </h2>
            <app-gateway-form
              [form]="form()!"
              [settings]="s"
              [errors]="shown()"
              (changed)="patch($event)"
            />
          </form>
        </div>
      } @else if (store.settings.error()) {
        <app-error-state
          class="block p-4"
          [error]="store.settings.error()"
          heading="Couldn't load the model gateway"
          [messages]="forbidden"
          (retry)="store.settings.reload()"
        />
      } @else {
        <app-list-skeleton class="block p-4" [rows]="3" />
      }
      @if (changed()) {
        <div thingFoot class="contents">
          <button
            hlmBtn
            variant="outline"
            type="button"
            data-testid="discard-gateway"
            [disabled]="busy()"
            (click)="discard()"
          >
            Discard
          </button>
          <button
            hlmBtn
            type="submit"
            form="gateway-form"
            class="max-md:flex-1"
            data-testid="save-gateway"
            [disabled]="busy()"
          >
            @if (busy()) {
              <hlm-spinner aria-hidden="true" />
            }
            Save and test
          </button>
        </div>
      }
    </app-thing-page>
  `,
})
export class GatewayPage {
  protected readonly current = inject(CurrentCompany);
  protected readonly store = inject(ModelSettingsStore);
  protected readonly beside = mediaQuery(THREE_COLUMNS);
  protected readonly forbidden = MODELS_FORBIDDEN;
  protected readonly plural = plural;

  /**
   * Follows the stored settings. A read that stores the same (a test reads them again) keeps what
   * was typed.
   */
  protected readonly form = linkedSignal<ModelSettings | null, SettingsForm | null>({
    source: this.store.loaded,
    computation: (settings, previous) => {
      if (!settings) return null;
      const fresh = settingsForm(settings);
      const before = previous?.source ? JSON.stringify(settingsForm(previous.source)) : null;
      return previous?.value && before === JSON.stringify(fresh) ? previous.value : fresh;
    },
  });
  protected readonly changed = computed(() => {
    const settings = this.store.loaded();
    const form = this.form();
    if (!settings || !form) return false;
    return (
      !settings.configured ||
      settingsChanges(form, settings).some((c) => GATEWAY_FIELDS.includes(c))
    );
  });
  private readonly tried = signal(false);
  private readonly errors = computed(() => {
    const settings = this.store.loaded();
    const form = this.form();
    return settings && form ? settingsErrors(form, settings) : {};
  });
  protected readonly shown = computed(() => (this.tried() ? this.errors() : {}));
  protected readonly busy = computed(() => this.store.saving() || this.store.testing());

  /** What the last test of this visit said, where it is why the gateway is not ready. */
  protected readonly failure = computed(() => {
    const result = this.store.testResult();
    return result && !result.ok ? failedText(result.text) : null;
  });

  protected patch(change: Partial<SettingsForm>): void {
    this.form.update((form) => form && { ...form, ...change });
  }

  protected discard(): void {
    const settings = this.store.loaded();
    if (settings) this.form.set(settingsForm(settings));
    this.tried.set(false);
    this.store.saveError.set(null);
  }

  protected async save(): Promise<void> {
    const form = this.form();
    if (!form || !this.changed()) return;
    this.tried.set(true);
    if (Object.keys(this.errors()).length > 0) return;
    const saved = await this.store.save(form, '');
    if (!saved) return;
    this.form.set(settingsForm(saved));
    this.tried.set(false);
    await this.store.test();
  }
}
