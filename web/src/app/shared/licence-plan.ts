import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { Licence } from '../api/generated/models';
import {
  EDITION_LABELS,
  LICENCE_STATE_LABELS,
  LICENCE_STATE_TONES,
  seatsFull,
  seatsLine,
} from './licence-labels';
import { Bar } from './place/measure';

/** What the instance runs as: its edition, the licence's state, and how many of its seats are taken. */
@Component({
  selector: 'app-licence-plan',
  imports: [Bar],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-4' },
  template: `
    @let l = licence();
    <h2 class="flex items-center gap-2.5 text-xl font-bold tracking-tight">
      <span data-testid="licence-edition">{{ editions[l.edition] }}</span>
      <span
        class="inline-flex h-5.5 items-center rounded-full border px-2.5 text-xs font-semibold tracking-normal"
        data-testid="licence-state"
        [class]="tones[l.state]"
        >{{ states[l.state] }}</span
      >
    </h2>
    <div class="flex flex-col gap-2">
      <p class="flex flex-wrap items-baseline justify-between gap-x-3 text-[0.9375rem]">
        <span data-testid="licence-seats">{{ seats() }}</span>
        <span class="text-muted-foreground text-sm">Viewers hold none</span>
      </p>
      @if (l.seats.licensed; as licensed) {
        <app-bar
          meter="Seats"
          [share]="l.seats.used / licensed"
          [tone]="full() ? 'warn' : 'muted'"
          [text]="seats()"
        />
      }
    </div>
  `,
})
export class LicencePlan {
  readonly licence = input.required<Licence>();

  protected readonly editions = EDITION_LABELS;
  protected readonly states = LICENCE_STATE_LABELS;
  protected readonly tones = LICENCE_STATE_TONES;
  protected readonly seats = computed(() => seatsLine(this.licence().seats));
  protected readonly full = computed(() => seatsFull(this.licence().seats));
}
