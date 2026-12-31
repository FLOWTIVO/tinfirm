import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  type ResourceRef,
  signal,
} from '@angular/core';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { HlmSwitchImports } from '@spartan-ng/helm/switch';
import { problemMessage } from '../../../api/problem';
import { ConfirmDialog } from '../../../shared/confirm-dialog';
import { ErrorAlert } from '../../../shared/error-alert';
import { ErrorState } from '../../../shared/error-state';
import { SettingRow } from './setting-row';

/**
 * A settings card with one switch that saves at once, but asks first when it goes to `asksFor`. The
 * `[help]` content says what the setting does; the rest is the question's text.
 */
@Component({
  selector: 'app-confirmed-switch',
  imports: [ConfirmDialog, HlmSkeleton, HlmSwitchImports, ErrorAlert, ErrorState, SettingRow],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section
      class="bg-card rounded-xl border"
      [attr.aria-labelledby]="titleId()"
      [attr.data-testid]="name()"
    >
      <div class="px-4 pt-4 pb-3.5 sm:px-5">
        <h2 [id]="titleId()" class="text-base font-bold">{{ heading() }}</h2>
        <p class="text-muted-foreground mt-0.5 text-sm">{{ description() }}</p>
      </div>
      @if (settings().isLoading() && !settings().hasValue()) {
        <div class="border-t px-4 py-4 sm:px-5" aria-busy="true">
          <hlm-skeleton class="h-10 w-full max-w-xl" />
        </div>
      } @else if (settings().error()) {
        <div class="border-t px-4 py-4 sm:px-5">
          <app-error-state
            [error]="settings().error()"
            heading="Couldn’t load the setting"
            (retry)="settings().reload()"
          />
        </div>
      } @else {
        <app-setting-row [rowId]="name()" kind="switch" [label]="label()">
          <ng-content select="[help]" ngProjectAs="[help]" />
          <span
            class="text-muted-foreground text-[0.8125rem] font-semibold"
            aria-hidden="true"
            [attr.data-testid]="name() + '-state'"
            >{{ on() ? 'On' : 'Off' }}</span
          >
          <hlm-switch
            [inputId]="inputId()"
            [aria-label]="switchLabel()"
            [aria-describedby]="name() + '-help'"
            [checked]="on()"
            [disabled]="saving() || !canChange()"
            (checkedChange)="request($event)"
          />
        </app-setting-row>
        @if (error(); as message) {
          <div class="px-4 pb-4 sm:px-5">
            <app-error-alert [message]="message" [testId]="name() + '-error'" />
          </div>
        }
      }
    </section>

    <app-confirm-dialog
      [open]="asking()"
      [heading]="question()"
      [confirmLabel]="asksFor() ? 'Turn on' : 'Turn off'"
      [destructive]="false"
      (confirm)="change(asksFor())"
      (closed)="cancel()"
    >
      <ng-content />
    </app-confirm-dialog>
  `,
})
export class ConfirmedSwitch {
  /** Names the card, its state and its error for the tests, and its help for the switch. */
  readonly name = input.required<string>();
  readonly titleId = input.required<string>();
  readonly heading = input.required<string>();
  readonly description = input.required<string>();
  readonly label = input.required<string>();
  readonly inputId = input.required<string>();
  readonly switchLabel = input.required<string>();
  readonly settings = input.required<ResourceRef<unknown>>();
  /** The value the server holds. */
  readonly value = input.required<boolean>();
  readonly canChange = input.required<boolean>();
  /** The value that is asked about before it saves. */
  readonly asksFor = input.required<boolean>();
  readonly question = input.required<string>();
  readonly save = input.required<(value: boolean) => Promise<void>>();

  /** The value picked while it is asked about or saves, else the server's. */
  private readonly draft = signal<boolean | null>(null);
  protected readonly on = computed(() => this.draft() ?? this.value());
  protected readonly saving = signal(false);
  protected readonly asking = signal(false);
  protected readonly error = signal<string | null>(null);

  protected request(value: boolean): void {
    if (this.saving() || value === this.on()) return;
    if (value !== this.asksFor()) {
      void this.change(value);
      return;
    }
    this.draft.set(value);
    this.asking.set(true);
  }

  /** Closed without confirming: the switch goes back. */
  protected cancel(): void {
    this.asking.set(false);
    if (!this.saving()) this.draft.set(null);
  }

  protected async change(value: boolean): Promise<void> {
    this.draft.set(value);
    this.saving.set(true);
    this.asking.set(false);
    this.error.set(null);
    try {
      await this.save()(value);
    } catch (error) {
      this.error.set(
        problemMessage(error, { 'status:403': 'Only owners and admins change this setting.' }),
      );
    } finally {
      this.draft.set(null);
      this.saving.set(false);
    }
  }
}
