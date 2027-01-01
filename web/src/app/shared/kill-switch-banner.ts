import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideOctagonPause } from '@ng-icons/lucide';
import type { KillSwitch, RunsStop } from '../api/generated/models';
import { suspensionCause } from './governance-labels';
import { ended, pulledSentence, stoppedBy } from './kill-switch-words';
import { LiftStop } from './lift-stop';
import { Notice } from './place/notice';

/**
 * What every page of a company says while its agents are stopped: one red line from edge to edge,
 * with who stopped them, when and why (the package 6 contract, §5.4), which an Owner or Admin lifts
 * from there. And the caller's own suspension.
 */
@Component({
  selector: 'app-kill-switch-banner',
  imports: [LiftStop, NgIcon, Notice],
  providers: [provideIcons({ lucideOctagonPause })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block shrink-0 empty:hidden' },
  template: `
    @if (stop(); as st) {
      <!-- The tint stands on white, not on the page's ground. -->
      <div
        class="bg-card from-destructive/10 to-destructive/10 flex items-center gap-3 bg-linear-to-r px-4 py-2.5 text-sm leading-5 not-in-data-screen:mb-5 not-in-data-screen:rounded-[14px] md:px-5 md:py-2"
        role="status"
        data-testid="runs-stopped-banner"
      >
        <ng-icon
          name="lucideOctagonPause"
          class="text-destructive shrink-0 text-xl"
          aria-hidden="true"
        />
        <!-- The whole of a long reason is on the kill switches' page. -->
        <p class="line-clamp-3 min-w-0 flex-1 wrap-anywhere md:line-clamp-2">
          <strong class="font-semibold">Every agent is stopped.</strong>
          {{ by(st) }}
          @if (!manages()) {
            You can write, and get an answer once an admin lifts the stop.
          }
        </p>
        @if (manages()) {
          <app-lift-stop line />
        }
      </div>
    }
    @if (suspension(); as s) {
      <app-notice
        class="not-in-data-screen:mb-5 in-data-screen:mx-4 in-data-screen:mt-3"
        role="status"
        heading="You are suspended in this company"
        data-testid="my-suspension"
      >
        <p>
          Nothing acts as you, with your accounts or on your budget here, and you can open nothing
          but this until the suspension is lifted.
        </p>
        <p class="wrap-anywhere">{{ suspendedText() }} {{ cause() }}</p>
      </app-notice>
    }
  `,
})
export class KillSwitchBanner {
  readonly stop = input<RunsStop | null>(null);
  readonly suspension = input<KillSwitch | null>(null);
  /** OWNER or ADMIN: they lift the stop. */
  readonly manages = input(false);

  protected readonly by = stoppedBy;
  protected readonly cause = computed(() => suspensionCause(this.suspension()?.cause, 'you'));
  protected readonly suspendedText = computed(() => {
    const s = this.suspension();
    return s ? ended(pulledSentence('Suspended', s.since, s.byName, s.reason)) : '';
  });
}
