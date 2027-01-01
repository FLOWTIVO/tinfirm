import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
} from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { Api } from '../api/generated/api';
import { liftRunsStop } from '../api/generated/functions';
import { CurrentCompany } from '../core/current-company';
import { KillSwitchState } from '../core/kill-switch-state';
import { Notify } from '../core/notify';
import { ConfirmDialog, Confirmation } from './confirm-dialog';
import { stillOnPhrase } from './governance-labels';
import { plural } from './words';

/**
 * The button that lifts the company's stop, on the line over every page and on the kill switches'
 * page: it asks first, and then says what goes on again and what stays switched off.
 */
@Component({
  selector: 'app-lift-stop',
  imports: [ConfirmDialog, HlmButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    <button
      hlmBtn
      type="button"
      class="shrink-0"
      [size]="line() ? 'sm' : 'default'"
      [variant]="line() ? 'outline' : 'default'"
      [attr.data-testid]="line() ? 'lift-runs-line' : 'lift-runs'"
      (click)="question.ask(true)"
    >
      {{ line() ? 'Lift' : 'Lift the stop' }}
    </button>
    <app-confirm-dialog
      [open]="question.open()"
      heading="Let every agent work again?"
      confirmLabel="Lift the stop"
      [destructive]="false"
      [busy]="question.busy()"
      [error]="question.error()"
      testId="lift-dialog"
      confirmTestId="confirm-lift"
      (confirm)="lift()"
      (closed)="question.close()"
    >
      What people wrote meanwhile is answered, results that were held are sent, and every trigger
      fires again. What happened during the stop fires nothing.
      {{ stayingOn() ?? 'No other switch is on.' }}
    </app-confirm-dialog>
  `,
})
export class LiftStop {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);
  private readonly kills = inject(KillSwitchState);

  /** Small, on the line over a page. */
  readonly line = input(false, { transform: booleanAttribute });

  protected readonly question = new Confirmation<true>();
  /** The other switches that stay on. */
  protected readonly stayingOn = computed(() => stillOnPhrase(this.kills.loaded()?.counts ?? []));

  protected async lift(): Promise<void> {
    const companyId = this.current.id();
    if (!companyId) return;
    await this.question.run(
      async () => {
        const result = await this.api.invoke(liftRunsStop, { companyId });
        this.notify.success(
          'Every agent works again',
          [
            result.triggersArmed
              ? `${plural(result.triggersArmed, 'trigger')} ${result.triggersArmed === 1 ? 'fires' : 'fire'} again.`
              : '',
            result.heldRowsReleased
              ? `${plural(result.heldRowsReleased, 'held result')} ${result.heldRowsReleased === 1 ? 'is' : 'are'} sent.`
              : '',
            stillOnPhrase(result.stillOn) ?? '',
          ]
            .filter(Boolean)
            .join(' ') || undefined,
        );
      },
      { 'status:403': 'Only owners and admins pull and undo these switches.' },
    );
    this.kills.reload();
  }
}
