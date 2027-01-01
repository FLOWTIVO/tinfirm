import { ChangeDetectionStrategy, Component, computed, model, signal } from '@angular/core';
import { HlmInput } from '@spartan-ng/helm/input';
import { knownTimeZone, nextFirings, parseCron, timeZones, tooOften } from '../../../shared/cron';
import { Field } from '../../../shared/place/fields';
import {
  cronOf,
  type ScheduleEvery,
  type ScheduleTimes,
  timesOf,
  WEEK,
} from '../../../shared/schedule-times';
import { Segmented, type SegmentedOption } from '../../../shared/segmented';
import type { DraftSchedule } from './trigger-draft';

const EVERY: readonly SegmentedOption[] = [
  { value: 'DAY', label: 'Day' },
  { value: 'WEEK', label: 'Week' },
  { value: 'MONTH', label: 'Month' },
  { value: 'CUSTOM', label: 'Custom' },
];

const OVERLAP: readonly SegmentedOption[] = [
  { value: 'SKIP', label: 'Skip this one' },
  { value: 'CREATE', label: 'Start one anyway' },
];

const CATCH_UP: readonly SegmentedOption[] = [
  { value: 'NONE', label: 'Skip it' },
  { value: 'ONE', label: 'Catch up once' },
];

const START: ScheduleTimes = { every: 'DAY', time: '09:00', weekdays: [1, 2, 3, 4, 5], day: 1 };

/**
 * The next firings of a cron in a zone, in words: "Mon 4 Jan at 09:00, then Mon 1 Feb at 09:00";
 * empty while it cannot fire.
 */
export function nextWords(cron: string, zone: string, now = new Date()): string {
  const parsed = parseCron(cron);
  if ('error' in parsed || tooOften(parsed.cron) || !knownTimeZone(zone)) return '';
  const at = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-GB', { timeZone: zone.trim(), ...options });
  const day = at({ weekday: 'short', day: 'numeric', month: 'short' });
  const time = at({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return nextFirings(parsed.cron, zone.trim(), now, 3)
    .map((date) => `${day.format(date).replace(',', '')} at ${time.format(date)}`)
    .join(', then ');
}

/**
 * When a schedule fires (plan §4.5, step 1): every day, on days of the week or on a day of the month
 * at a time, or a cron of one's own; its time zone; its next firings; and what it does while the last
 * one is busy, and after Tinfirm was down.
 */
@Component({
  selector: 'app-trigger-schedule-fields',
  imports: [HlmInput, Field, Segmented],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-5' },
  template: `
    @let s = schedule();
    @let t = times();
    <app-field name="How often" labelId="trigger-every-label">
      <app-segmented
        class="self-start"
        inputId="trigger-every"
        labelledBy="trigger-every-label"
        [options]="everyOptions"
        [value]="every()"
        (valueChange)="setEvery($any($event))"
      />
    </app-field>

    @if (every() === 'WEEK') {
      <app-field name="On" labelId="trigger-weekdays-label">
        <div class="flex flex-wrap gap-1.5" role="group" aria-labelledby="trigger-weekdays-label">
          @for (d of week; track d.day) {
            <button
              type="button"
              class="aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:border-primary hover:bg-accent focus-visible:ring-ring/50 flex size-11 items-center justify-center rounded-full border text-sm font-semibold outline-none focus-visible:ring-3 md:size-9"
              [id]="'trigger-weekday-' + d.day"
              [attr.aria-label]="d.name"
              [attr.aria-pressed]="t.weekdays.includes(d.day)"
              (click)="toggleDay(d.day)"
            >
              {{ d.short }}
            </button>
          }
        </div>
      </app-field>
    }

    <div class="grid min-w-0 grid-cols-2 items-start gap-3">
      @switch (every()) {
        @case ('CUSTOM') {
          <app-field
            class="col-span-2"
            for="trigger-cron"
            name="Cron"
            hintId="trigger-cron-hint"
            hint="Minute, hour, day, month, weekday. At most every 15 minutes."
          >
            <input
              hlmInput
              id="trigger-cron"
              class="font-mono"
              autocomplete="off"
              spellcheck="false"
              placeholder="0 9 1 * *"
              aria-describedby="trigger-cron-hint"
              [value]="s.cron"
              (input)="patch({ cron: $any($event.target).value })"
            />
          </app-field>
        }
        @case ('MONTH') {
          <app-field for="trigger-month-day" name="On day">
            <input
              hlmInput
              id="trigger-month-day"
              type="number"
              inputmode="numeric"
              min="1"
              max="31"
              [value]="t.day"
              (change)="setDay($any($event.target))"
            />
          </app-field>
        }
      }
      @if (every() !== 'CUSTOM') {
        <app-field for="trigger-time" name="At">
          <input
            hlmInput
            id="trigger-time"
            type="time"
            required
            [value]="t.time"
            (change)="setTime($any($event.target))"
          />
        </app-field>
      }
      <app-field
        for="trigger-zone"
        name="Time zone"
        [class.col-span-2]="every() === 'MONTH' || every() === 'CUSTOM'"
      >
        <input
          hlmInput
          id="trigger-zone"
          autocomplete="off"
          spellcheck="false"
          list="trigger-zones"
          [value]="s.zone"
          (input)="patch({ zone: $any($event.target).value })"
        />
        <datalist id="trigger-zones">
          @for (zone of zones; track zone) {
            <option [value]="zone"></option>
          }
        </datalist>
      </app-field>
    </div>
    @if (next(); as text) {
      <p
        class="bg-muted rounded-[12px] px-3.5 py-2.5 text-sm text-pretty"
        data-testid="schedule-preview"
      >
        <span class="text-muted-foreground">Next:</span> {{ text }}
      </p>
    }

    <app-field name="When the last one is still busy" labelId="trigger-overlap-label">
      <app-segmented
        class="self-start"
        inputId="trigger-overlap"
        labelledBy="trigger-overlap-label"
        [options]="overlapOptions"
        [value]="s.overlap"
        (valueChange)="patch({ overlap: $any($event) })"
      />
    </app-field>
    <app-field name="When Tinfirm was down" labelId="trigger-catch-up-label">
      <app-segmented
        class="self-start"
        inputId="trigger-catch-up"
        labelledBy="trigger-catch-up-label"
        [options]="catchUpOptions"
        [value]="s.catchUp"
        (valueChange)="patch({ catchUp: $any($event) })"
      />
    </app-field>
  `,
})
export class TriggerScheduleFields {
  readonly schedule = model.required<DraftSchedule>();

  protected readonly everyOptions = EVERY;
  protected readonly overlapOptions = OVERLAP;
  protected readonly catchUpOptions = CATCH_UP;
  protected readonly week = WEEK;
  protected readonly zones = timeZones();

  /** Custom was picked: a cron that words can say stays a cron. */
  private readonly custom = signal(false);
  private readonly said = computed(() => timesOf(this.schedule().cron));
  protected readonly times = computed(() => this.said() ?? START);
  protected readonly every = computed<ScheduleEvery>(() =>
    this.custom() ? 'CUSTOM' : (this.said()?.every ?? 'CUSTOM'),
  );
  protected readonly next = computed(() => nextWords(this.schedule().cron, this.schedule().zone));

  protected patch(change: Partial<DraftSchedule>): void {
    this.schedule.update((s) => ({ ...s, ...change }));
    // A cron being typed stays a cron, also while it reads as "every day".
    if (change.cron !== undefined && this.every() !== 'CUSTOM') this.custom.set(true);
  }

  protected setEvery(every: ScheduleEvery): void {
    this.custom.set(every === 'CUSTOM');
    if (every !== 'CUSTOM') this.write({ every });
  }

  /** The last day stays: a week without a day never fires. */
  protected toggleDay(day: number): void {
    const days = this.times().weekdays;
    const weekdays = days.includes(day) ? days.filter((d) => d !== day) : [...days, day];
    if (weekdays.length) this.write({ weekdays });
  }

  protected setDay(field: HTMLInputElement): void {
    const day = Math.round(Number(field.value));
    if (day >= 1 && day <= 31) this.write({ day });
    else field.value = String(this.times().day);
  }

  protected setTime(field: HTMLInputElement): void {
    if (field.value) this.write({ time: field.value });
    else field.value = this.times().time;
  }

  private write(change: Partial<ScheduleTimes>): void {
    this.schedule.update((s) => ({ ...s, cron: cronOf({ ...this.times(), ...change }) }));
  }
}
