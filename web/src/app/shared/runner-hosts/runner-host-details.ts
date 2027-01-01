import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideBadgeDollarSign,
  lucideCircleAlert,
  lucideClock,
  lucideServer,
  lucideShieldCheck,
  lucideTimer,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import type { RunnerCredential, RunnerHost } from '../../api/generated/models';
import { LicenceState } from '../../core/licence';
import { browserTimeZone } from '../cron';
import { EditionBadge } from '../edition-badge';
import {
  RUNTIME_LABELS,
  SUBSCRIPTION_KIND_LABELS,
  SUBSCRIPTION_STATUS_LABELS,
  SUBSCRIPTION_STATUS_TONES,
} from '../labels';
import { Fold } from '../place/fold';
import { Notice } from '../place/notice';
import { ROWS } from '../place/rows';
import { Time } from '../time';
import { joinWords } from '../words';
import { CapacitySelect } from './capacity-select';
import { isolationLines } from './isolation-view';
import {
  coldStart,
  poolCeilingNote,
  poolCounts,
  poolDay,
  type PoolHour,
  poolNow,
  poolSegments,
  poolServed,
  poolZone,
  zoneCity,
} from './pool-view';
import { HOST_PROBLEM_LABELS, hostMachine, hostRuns } from './runner-host-view';

/**
 * One runner host (package 2), on its page and in the panel of a person's own: why it takes no runs
 * (ADR-0117), in its own words as text; its runs now and how many it takes at a time, and whether
 * it confirmed a change; for a company host that keeps ready sandboxes (ADR-0099) the count now and
 * next, today hour by hour and the host's last report; what it reports about its isolation
 * (ADR-0113), nothing before its first hello to a server of this release; for a personal host the
 * subscriptions on it; and the machine. Its page saves a capacity and edits the schedule; this only
 * asks.
 */
@Component({
  selector: 'app-runner-host-details',
  imports: [CapacitySelect, EditionBadge, Fold, HlmButton, NgIcon, Notice, Time, ...ROWS],
  providers: [
    provideIcons({
      lucideBadgeDollarSign,
      lucideCircleAlert,
      lucideClock,
      lucideServer,
      lucideShieldCheck,
      lucideTimer,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: '@container block min-w-0',
    'data-testid': 'runner-host',
    '[attr.data-online]': 'host().online',
  },
  template: `
    @let h = host();
    @if (h.problems?.length) {
      <div class="flex flex-col gap-3 border-b p-4 @2xl:px-4.5" data-testid="host-problems">
        @for (p of h.problems; track $index) {
          <app-notice
            tone="human"
            data-testid="host-problem"
            [heading]="problemLabels[p.code] ?? p.code"
          >
            <p
              class="text-muted-foreground mt-1 font-mono text-xs leading-[1.125rem] wrap-anywhere"
            >
              {{ p.message }}
            </p>
            <p class="mt-1" data-testid="host-problems-since">
              @if (h.problemsSince; as at) {
                Since <app-time [value]="at" />, as the host reports.
              }
              Turns that only this host may run wait until it reports that it takes runs again.
            </p>
          </app-notice>
        }
      </div>
    }

    @if (h.online || h.activeRuns > 0) {
      <div class="flex flex-col gap-2.5 border-b p-4 @2xl:px-4.5" data-testid="host-slots">
        <p class="flex items-baseline gap-2">
          @if (h.draining) {
            <span class="text-[1.375rem] leading-7 font-bold tabular-nums">{{ h.activeRuns }}</span>
            <span class="text-muted-foreground text-sm"
              >{{ h.activeRuns === 1 ? 'run' : 'runs' }} to finish before it stops; it takes no new
              ones</span
            >
          } @else {
            <span class="text-[1.375rem] leading-7 font-bold tabular-nums">{{ runs() }}</span>
            <span class="text-muted-foreground text-sm">runs at work now</span>
          }
        </p>
        <span class="bg-accent block h-1.5 overflow-hidden rounded-full" aria-hidden="true">
          <span class="bg-primary block h-full rounded-full" [style.width.%]="share()"></span>
        </span>
      </div>
    }

    <div data-testid="host-capacity">
      <div
        app-setting
        wrap
        name="Runs at a time"
        [opens]="false"
        [value]="'Up to ' + h.maxConcurrentRunsCeiling + ' on this machine'"
      >
        @if (editable()) {
          <app-capacity-select
            settingEnd
            [label]="'Runs at a time on ' + h.name"
            [selectId]="'host-capacity-' + h.id"
            [ceiling]="h.maxConcurrentRunsCeiling"
            [value]="desired()"
            (valueChange)="capacityChange.emit($event)"
          />
        }
      </div>
      @if (capacityError(); as message) {
        <p
          class="text-destructive flex items-start gap-1.5 px-4 pb-3 text-[0.8125rem] @2xl:px-4.5"
          role="alert"
          data-testid="host-capacity-error"
        >
          <ng-icon name="lucideCircleAlert" class="mt-0.5 shrink-0" aria-hidden="true" />
          {{ message }}
        </p>
      } @else if (h.configPending) {
        <p
          class="text-muted-foreground flex items-start gap-1.5 px-4 pb-3 text-[0.8125rem] @2xl:px-4.5"
          data-testid="host-pending"
        >
          <ng-icon name="lucideClock" class="mt-0.5 shrink-0" aria-hidden="true" />
          @if (h.online) {
            Waiting for {{ h.name }} to apply the change.
          } @else {
            {{ h.name }} applies the change when it connects.
          }
        </p>
      }
    </div>

    @if (h.pool; as pool) {
      @if (pool.settings || !editable() || !poolLicensed()) {
        <section
          class="flex flex-col gap-2.5 border-t px-4 py-3 @2xl:px-4.5"
          data-testid="host-pool"
          aria-labelledby="host-pool-title"
        >
          <div class="flex items-center gap-3">
            <div class="flex min-w-0 flex-1 flex-col">
              <h2 class="text-[0.9375rem] leading-5 font-semibold" id="host-pool-title">
                Ready sandboxes
              </h2>
              <p
                class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] text-pretty"
                data-testid="pool-now"
              >
                {{ now() }}
                @if (pool.readyTarget > 0) {
                  A run starts at once in one.
                }
              </p>
            </div>
            @if (editable() && !poolLicensed()) {
              <app-edition-badge feature="ELASTIC_RUNNERS" class="shrink-0" />
            } @else if (editable()) {
              <button
                hlmBtn
                variant="ghost"
                size="sm"
                type="button"
                class="text-primary -me-2 shrink-0"
                data-testid="pool-edit"
                (click)="poolEdit.emit()"
              >
                Change<span class="sr-only"> the ready sandboxes of {{ h.name }}</span>
              </button>
            }
          </div>
          @if (ceilingNote(); as note) {
            <p
              class="text-muted-foreground flex items-start gap-1.5 text-[0.8125rem]"
              data-testid="pool-ceiling"
            >
              <ng-icon name="lucideCircleAlert" class="mt-0.5 shrink-0" aria-hidden="true" />
              <span>{{ note }}</span>
            </p>
          }
          @if (pool.settings && hours().length) {
            <div aria-hidden="true" data-testid="pool-day">
              <div class="flex h-9 items-end gap-[3px]">
                @for (hour of hours(); track hour.at.getTime()) {
                  <span
                    class="min-w-0 flex-1 rounded"
                    [class]="ground(hour)"
                    [style.height.%]="height(hour.count)"
                    [title]="hour.label"
                  ></span>
                }
              </div>
              <div class="text-muted-foreground flex justify-between pt-1 text-xs">
                <span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span
                ><span>24:00</span>
              </div>
            </div>
            <ul class="sr-only" [attr.aria-label]="'The week ahead on ' + h.name">
              @for (s of segments(); track s.from.getTime()) {
                <li>{{ s.label }}</li>
              }
            </ul>
          }
          @if (pool.status; as status) {
            <p class="text-muted-foreground text-[0.8125rem] text-pretty" data-testid="pool-served">
              {{ served(status) }}
              @if (coldStart(status); as cold) {
                Cold starts take up to {{ cold }} (9 in 10).
              }
              <span data-testid="pool-status"
                >Now {{ counts(status) }}, reported <app-time [value]="status.reportedAt" />.</span
              >
              @if (pool.settings && zone() !== readerZone) {
                Times in {{ city() }}.
              }
            </p>
          }
        </section>
      } @else {
        <div class="border-t" data-testid="host-pool">
          <button
            app-setting
            type="button"
            icon="lucideTimer"
            name="Ready sandboxes"
            data-testid="pool-edit"
            [value]="now()"
            (click)="poolEdit.emit()"
          ></button>
        </div>
      }
    }

    @if (isolation(); as iso) {
      <app-fold
        class="block border-t"
        icon="lucideShieldCheck"
        name="Isolation"
        data-testid="host-isolation"
        [value]="iso.short"
      >
        <div class="text-muted-foreground flex flex-col gap-1.5 text-sm text-pretty">
          <p class="text-foreground" data-testid="isolation-reports">{{ iso.reports }}.</p>
          <p data-testid="isolation-hardening">{{ iso.hardening }}</p>
          <p data-testid="isolation-reaches">{{ iso.reaches }}</p>
        </div>
      </app-fold>
    }

    @if (h.scope === 'PERSONAL') {
      @for (c of h.credentials; track c.label) {
        <div
          app-setting
          wrap
          class="border-t"
          icon="lucideBadgeDollarSign"
          data-testid="host-subscription"
          [attr.data-status]="c.status"
          [name]="c.label"
          [opens]="false"
          [value]="subscriptionLine(c)"
        >
          @if (c.status === 'COOLDOWN' && c.cooldownUntil) {
            <ng-container settingValue
              >, usable again <app-time [value]="c.cooldownUntil"
            /></ng-container>
          }
          <span
            settingEnd
            class="inline-flex h-6 shrink-0 items-center rounded-full border px-2.5 text-xs font-semibold whitespace-nowrap"
            [class]="statusTones[c.status]"
            >{{ statusLabels[c.status] }}</span
          >
        </div>
      } @empty {
        <p
          class="text-muted-foreground border-t px-4 py-3 text-[0.8125rem] text-pretty @2xl:px-4.5"
          data-testid="host-no-subscription"
        >
          No subscription on it yet.
          @if (h.lastSeenAt) {
            Add one on the machine with
            <code class="font-mono">tinfirm-runner-host credential add claude</code>, then restart
            the host.
          } @else {
            The host reports its subscriptions when it connects.
          }
        </p>
      }
    }

    @if (machine(); as value) {
      <div
        app-setting
        wrap
        class="border-t"
        icon="lucideServer"
        name="Machine"
        data-testid="host-machine"
        [opens]="false"
        [value]="value"
      ></div>
    }
  `,
})
export class RunnerHostDetails {
  readonly host = input.required<RunnerHost>();
  /** Whether the reader may set its capacity (its owner; an admin for a company one). */
  readonly editable = input(false);
  /** The desired value to show: a value picked and not saved yet, else the host's. */
  readonly desired = input<number | null>(null);
  readonly capacityError = input<string | null>(null);

  readonly capacityChange = output<number | null>();
  readonly poolEdit = output<void>();

  protected readonly problemLabels = HOST_PROBLEM_LABELS;
  protected readonly runs = computed(() => hostRuns(this.host()));
  protected readonly machine = computed(() => hostMachine(this.host()));
  /** The share of its runs that are at work, in percent. */
  protected readonly share = computed(() => {
    const { activeRuns, maxConcurrentRuns } = this.host();
    return maxConcurrentRuns > 0 ? Math.min(100, (100 * activeRuns) / maxConcurrentRuns) : 0;
  });

  // --- Ready sandboxes (ADR-0099) ---------------------------------------------------------------

  private readonly licence = inject(LicenceState);
  /** Whether the licence holds elastic runners, whose schedule the server sets (ADR-0100). */
  protected readonly poolLicensed = computed(() => this.licence.has('ELASTIC_RUNNERS'));
  /** The reader's zone, for their own time next to the pool's. */
  protected readonly readerZone = browserTimeZone();
  /** The pool's zone: its times show in it. */
  protected readonly zone = computed(() => {
    const pool = this.host().pool;
    return pool ? poolZone(pool, this.readerZone) : this.readerZone;
  });
  protected readonly city = computed(() => zoneCity(this.zone()));
  protected readonly counts = poolCounts;
  protected readonly served = poolServed;
  protected readonly coldStart = coldStart;
  protected readonly now = computed(() => {
    const pool = this.host().pool;
    return pool ? poolNow(pool, this.readerZone) : '';
  });
  protected readonly ceilingNote = computed(() => {
    const pool = this.host().pool;
    return pool ? poolCeilingNote(pool) : null;
  });
  protected readonly hours = computed(() => poolDay(this.host().pool?.week ?? [], this.zone()));
  protected readonly segments = computed(() =>
    poolSegments(this.host().pool?.week ?? [], this.zone()),
  );
  private readonly highest = computed(() => Math.max(1, ...this.hours().map((h) => h.count)));

  protected ground(hour: PoolHour): string {
    if (hour.count === 0) return 'bg-input';
    if (hour.now) return 'bg-primary';
    return hour.count === this.highest() ? 'bg-logo-stem' : 'bg-logo-stem/50';
  }

  /** An hour's height in the strip, in percent: one with none ready is a line on its ground. */
  protected height(count: number): number {
    return count === 0 ? 10 : Math.max(25, (100 * count) / this.highest());
  }

  /** What the host reports about its isolation (ADR-0113), as reported; null before its first report. */
  protected readonly isolation = computed(() => isolationLines(this.host().isolation));

  // --- The subscriptions on a personal host ------------------------------------------------------

  protected readonly statusLabels = SUBSCRIPTION_STATUS_LABELS;
  protected readonly statusTones = SUBSCRIPTION_STATUS_TONES;

  /** "Claude subscription, for Claude Code". */
  protected subscriptionLine(credential: RunnerCredential): string {
    const runtimes = joinWords(credential.runtimes.map((r) => RUNTIME_LABELS[r]));
    const gone = credential.reported ? '' : ', not reported when the host last connected';
    return `${SUBSCRIPTION_KIND_LABELS[credential.kind]}, for ${runtimes}${gone}`;
  }
}
