import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  resource,
  signal,
} from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { acceptTriggerWidening, getTrigger } from '../../../api/generated/functions';
import type { Trigger } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { CallerPrincipal } from '../../../core/caller-principal';

/**
 * A new version of its agent that a trigger of the reader's waits for (package 4, §5.13): which
 * version it runs, which one may do more, and "Accept version N" to its author alone (an admin
 * never accepts on the author's behalf, the security review of 2026-10-27, H2), never for a trigger
 * reassigned and not accepted yet, which its own page accepts whole. The inbox's item names neither
 * version nor author, so the trigger is read.
 */
@Component({
  selector: 'app-trigger-version',
  imports: [HlmButton, HlmSpinner],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col items-start gap-3', 'data-testid': 'inbox-trigger' },
  template: `
    <p class="text-pretty" data-testid="inbox-open-text">{{ text() }}</p>
    @if (widening(); as w) {
      @if (accepted()) {
        <p class="text-success font-semibold" role="status">Runs version {{ w.currentVersion }}</p>
      } @else if (mayAccept()) {
        <button
          hlmBtn
          type="button"
          data-testid="inbox-trigger-accept"
          [disabled]="busy()"
          (click)="accept(w)"
        >
          @if (busy()) {
            <hlm-spinner class="size-3.5" aria-hidden="true" />
          }
          Accept version {{ w.currentVersion }}
        </button>
      }
    }
    @if (error(); as message) {
      <p class="text-destructive text-sm" role="alert">{{ message }}</p>
    }
  `,
})
export class TriggerVersion {
  private readonly api = inject(Api);
  private readonly caller = inject(CallerPrincipal);

  readonly triggerId = input.required<string>();
  readonly companyId = input.required<string>();
  /** What the notice says, until the trigger is read. */
  readonly words = input('');
  /** A version was accepted: the inbox reads itself again. */
  readonly changed = output<void>();

  protected readonly busy = signal(false);
  protected readonly accepted = signal(false);
  protected readonly error = signal<string | null>(null);

  private readonly trigger = resource({
    params: () => ({ companyId: this.companyId(), triggerId: this.triggerId() }),
    loader: ({ params }) => this.api.invoke(getTrigger, params),
  });
  protected readonly widening = computed(() => {
    const t = this.trigger.hasValue() ? this.trigger.value() : undefined;
    return t && t.wideningPending ? t : null;
  });
  /** Only the author accepts, and a reassigned trigger only on its page, whole (H2). */
  protected readonly mayAccept = computed(() => {
    const t = this.widening();
    const me = this.caller.id();
    return !!t && me !== null && me === t.authorPrincipalId && t.pausedReason !== 'TO_ACCEPT';
  });

  protected readonly text = computed(() => {
    const t = this.widening();
    return t
      ? `Runs version ${t.acceptedVersion} of ${t.agentName ?? 'its agent'}; version ${t.currentVersion} may do more.`
      : this.words();
  });

  protected async accept(trigger: Trigger): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.api.invoke(acceptTriggerWidening, {
        companyId: this.companyId(),
        triggerId: trigger.id,
        body: { version: trigger.currentVersion },
      });
      this.accepted.set(true);
      this.changed.emit();
    } catch (error) {
      this.error.set(problemMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}
