import {
  afterNextRender,
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  type ElementRef,
  inject,
  Injector,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowDown, lucideRotateCw } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import type { Run } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { Notice } from '../../../shared/place/notice';
import { queueReasonText } from '../../../shared/queue-reason';
import { isRunActive } from '../../../shared/run-status';
import { RunStep } from './run-step';
import { runStages, runSteps } from './run-step-words';
import { RunStream } from './run-stream';
import { rateLimitText } from './transcript-items';
import { findLast, type TranscriptRowItem } from './transcript-model';

/** Steps rendered at first; "Show earlier" adds this many more. */
const WINDOW = 300;
/** Distance from the bottom (px) that still counts as "following the output". */
const STICK_THRESHOLD = 48;

/**
 * What a run did, step by step (ADR-0146), from the page's `RunStream`: where it is now as three
 * bars, then a row for each thing it did or said. While the run goes on, the list follows the
 * newest step like a terminal until the reader scrolls up; once it is over, it starts at the top,
 * with what the page puts before the steps, such as the result. Only the newest steps are rendered
 * (older ones on demand), and those off the screen skip layout, so long runs stay smooth.
 */
@Component({
  selector: 'app-run-steps',
  imports: [HlmButton, NgIcon, Notice, RunStep],
  providers: [provideIcons({ lucideArrowDown, lucideRotateCw })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'relative flex h-full min-h-0 flex-col' },
  template: `
    <div
      #scroller
      class="focus-visible:ring-ring/50 min-h-0 flex-1 overflow-y-auto overscroll-contain outline-none focus-visible:ring-3 focus-visible:ring-inset"
      tabindex="0"
      role="region"
      aria-label="Steps of the run"
      (scroll)="onScroll()"
      (wheel)="onUserScroll()"
      (touchmove)="onUserScroll()"
      (pointerdown)="onUserScroll()"
      (keydown)="onUserScroll()"
    >
      <div
        #content
        class="mx-auto flex w-full max-w-[40rem] flex-col gap-3.5 px-4 pt-4 pb-6 md:px-5 md:pt-5"
      >
        <ng-content />
        @if (stages().length > 0) {
          <ol class="flex gap-1.5" aria-label="Where the run is" data-testid="run-stages">
            @for (stage of stages(); track stage.label) {
              <li
                class="flex flex-1 flex-col gap-1.5 text-xs leading-4 font-semibold"
                [attr.aria-current]="stage.state === 'current' ? 'step' : null"
                [class]="stage.state === 'current' ? 'text-primary' : 'text-muted-foreground'"
              >
                <span
                  class="h-1 rounded-full"
                  aria-hidden="true"
                  [class]="bars[stage.state]"
                ></span>
                {{ stage.label
                }}<span class="sr-only">{{ stage.state === 'done' ? ', done' : '' }}</span>
              </li>
            }
          </ol>
        }
        @if (connection(); as c) {
          <p
            class="text-muted-foreground flex min-h-8 items-center gap-2 text-[0.8125rem]"
            data-testid="stream-state"
            [class.text-destructive]="c.failed"
            [class.text-warning]="c.again"
          >
            {{ c.text }}
            @if (c.failed) {
              <button hlmBtn variant="outline" size="sm" type="button" (click)="restart()">
                <ng-icon name="lucideRotateCw" aria-hidden="true" />
                Try again
              </button>
            }
          </p>
        }
        @if (rateLimit(); as text) {
          <app-notice tone="warn" role="alert">{{ text }}</app-notice>
        }
        <div role="log" aria-live="off" aria-label="Run events">
          @if (hiddenCount() > 0) {
            <div class="flex justify-center pb-2">
              <button hlmBtn variant="outline" size="sm" type="button" (click)="showEarlier()">
                Show {{ hiddenCount() }} earlier {{ hiddenCount() === 1 ? 'step' : 'steps' }}
              </button>
            </div>
          }
          @if (visible().length === 0) {
            <p
              class="text-muted-foreground px-3 py-8 text-center text-sm text-pretty"
              data-testid="transcript-empty"
            >
              {{ emptyText() }}
            </p>
          } @else {
            <ol class="-my-2 flex flex-col">
              @for (item of visible(); track item.id) {
                <li
                  app-run-step
                  class="[contain-intrinsic-size:auto_2.25rem] [content-visibility:auto]"
                  [item]="item"
                  [start]="start()"
                  [live]="!finished()"
                  [now]="$last ? now() : 0"
                  [latestPlan]="item === latestPlan()"
                ></li>
              }
              @if (!finished() && stream.state() === 'live' && !calling()) {
                <li class="flex items-center gap-3 py-3 ps-1" data-testid="agent-working">
                  <span class="inline-flex items-center gap-1" aria-hidden="true">
                    <span class="thread-dot"></span><span class="thread-dot"></span
                    ><span class="thread-dot"></span>
                  </span>
                  <span class="sr-only">It is at work</span>
                </li>
              }
            </ol>
          }
        </div>
      </div>
    </div>
    @if (away() && !footed()) {
      <button
        hlmBtn
        variant="outline"
        size="sm"
        type="button"
        class="absolute end-4 bottom-4 shadow-[0_6px_16px_-4px_rgb(0_0_0/0.2)]"
        data-testid="run-newest"
        (click)="toNewest()"
      >
        <ng-icon name="lucideArrowDown" aria-hidden="true" />
        Newest
      </button>
    }
    <p class="sr-only" aria-live="polite">{{ announcement() }}</p>
  `,
})
export class RunSteps {
  protected readonly stream = inject(RunStream);
  private readonly injector = inject(Injector);

  readonly companyId = input.required<string>();
  readonly runId = input.required<string>();
  /** The run as the caller knows it; shown until the stream reports its own. */
  readonly run = input<Run | null>(null);
  /** The page has the way to the newest step at its foot. */
  readonly footed = input(false);
  /** Every run update from the stream (status changes, the final status). */
  readonly runChange = output<Run>();

  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  private readonly content = viewChild<ElementRef<HTMLElement>>('content');
  /** Keeps following when rows change height (collapsibles, rows laid out late). */
  private readonly resizes =
    typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.follow()) : null;

  protected readonly bars = {
    done: 'bg-primary',
    current: 'bg-primary/55',
    todo: 'bg-secondary',
  } as const;

  protected readonly stick = signal(true);
  private readonly windowSize = signal(WINDOW);

  /** The last steps, so unchanged ones keep their object. */
  private lastSteps: readonly TranscriptRowItem[] = [];
  private readonly steps = computed(
    () => (this.lastSteps = runSteps(this.stream.items(), this.lastSteps)),
  );
  protected readonly visible = computed(() => this.steps().slice(-this.windowSize()));
  protected readonly hiddenCount = computed(() => this.steps().length - this.visible().length);
  /** The plan in force while the run goes on: its steps show without being opened. */
  protected readonly latestPlan = computed(() =>
    this.finished() ? null : (findLast(this.steps(), (step) => step.kind === 'plan') ?? null),
  );
  /** A call runs now, which its step says. */
  protected readonly calling = computed(() => {
    const last = this.steps().at(-1);
    return (
      last?.kind === 'activity' &&
      last.items.some(
        (i) => i.kind === 'tool' && (i.status === 'in_progress' || i.status === 'pending'),
      )
    );
  });

  private readonly currentRun = computed(() => this.stream.run() ?? this.run());
  protected readonly active = computed(() => isRunActive(this.currentRun()?.status));
  /** The run is known to be over (an unknown run counts as still going). */
  protected readonly finished = computed(() => {
    const status = this.currentRun()?.status;
    return (status !== undefined && !isRunActive(status)) || this.stream.state() === 'ended';
  });

  /** When it started, as the run or its first event says: the steps' times count from it. */
  protected readonly start = computed(() => {
    const at = this.currentRun()?.startedAt ?? this.stream.items()[0]?.at;
    return at ? Date.parse(at) : null;
  });
  /** Ticks each second while the run is live, for how long a call runs. */
  protected readonly now = signal(Date.now());

  /** How the page hears of the run, while that is not simply live. */
  protected readonly connection = computed(() => {
    switch (this.stream.state()) {
      case 'connecting':
        return { text: 'Connecting…', failed: false, again: false };
      case 'reconnecting':
        return { text: 'Reconnecting…', failed: false, again: true };
      case 'polling':
        return {
          text: this.active() ? 'Refreshing every few seconds' : 'Loading…',
          failed: false,
          again: false,
        };
      case 'failed':
        return { text: 'Updates stopped', failed: true, again: false };
      default:
        return null;
    }
  });

  /** Where the run is now; nothing once it is over. */
  protected readonly stages = computed(() =>
    this.finished() ? [] : runStages(this.stream.summary().phase),
  );

  /**
   * Said in place of the steps. Why a queued run waits is said above them (by the page) and
   * announced below.
   */
  protected readonly emptyText = computed(() => {
    const state = this.stream.state();
    if (state === 'failed') return problemMessage(this.stream.error());
    if (state === 'ended') return 'This run recorded no events.';
    if (this.currentRun()?.status === 'QUEUED') {
      return 'Waiting in the queue: the events start when a runner host takes the run.';
    }
    return 'Waiting for events…';
  });

  /** The current rate-limit state; a warning stops mattering once the run is over. */
  protected readonly rateLimit = computed(() => {
    const limit = this.stream.summary().rateLimit;
    if (!limit || limit.status === 'allowed') return null;
    if (limit.status === 'allowed_warning' && !this.active()) return null;
    return rateLimitText(limit);
  });

  /** Said once per change of the run: its status, or why a queued run still waits. */
  protected readonly announcement = computed(() => {
    const run = this.stream.run();
    if (!run) return '';
    if (run.status === 'QUEUED' && run.queueReason) {
      // A snapshot taken when the run changes, so a counting relative time is not re-announced.
      return queueReasonText(run, Date.now());
    }
    return `Run ${run.status.toLowerCase()}`;
  });

  constructor() {
    effect(() => {
      const companyId = this.companyId();
      const runId = this.runId();
      untracked(() => {
        const run = this.run();
        // A run that is over is read from its result on.
        this.stick.set(!run || isRunActive(run.status));
        this.windowSize.set(WINDOW);
        this.stream.start(companyId, runId, run);
      });
    });

    effect(() => {
      const run = this.stream.run();
      if (run && run !== untracked(this.run)) untracked(() => this.runChange.emit(run));
    });

    // The server can resume a run it marked lost when its runner host reports it again (as v1
    // did). The stream ended on LOST; follow the run again once the caller sees it active.
    effect(() => {
      const run = this.run();
      if (!run || !isRunActive(run.status)) return;
      untracked(() => {
        const streamed = this.stream.run();
        if (
          this.stream.state() === 'ended' &&
          streamed?.id === run.id &&
          !isRunActive(streamed.status)
        ) {
          this.stream.start(this.companyId(), this.runId(), run);
        }
      });
    });

    // It ended while the reader followed it: the page's top says how.
    let followed = false;
    effect(() => {
      const finished = this.finished();
      untracked(() => {
        if (!finished) followed = true;
        else if (followed && this.stick()) {
          followed = false;
          this.stick.set(false);
          afterNextRender(() => this.scroller()?.nativeElement.scrollTo?.({ top: 0 }), {
            injector: this.injector,
          });
        }
      });
    });

    effect((onCleanup) => {
      if (this.finished()) return;
      const clock = setInterval(() => this.now.set(Date.now()), 1000);
      onCleanup(() => clearInterval(clock));
    });

    // Follow the newest step while the reader is at it.
    afterRenderEffect({
      write: () => {
        this.visible();
        const el = this.scroller()?.nativeElement;
        if (el && this.stick()) el.scrollTop = el.scrollHeight;
      },
    });

    effect((onCleanup) => {
      const scroller = this.scroller()?.nativeElement;
      const content = this.content()?.nativeElement;
      if (!this.resizes) return;
      if (scroller) this.resizes.observe(scroller);
      if (content) this.resizes.observe(content);
      onCleanup(() => this.resizes?.disconnect());
    });
    inject(DestroyRef).onDestroy(() => this.resizes?.disconnect());
  }

  private follow(): void {
    // A row the user just expanded stays where it is.
    if (Date.now() - this.lastUserInput < 1000) return;
    const el = this.scroller()?.nativeElement;
    if (el && untracked(this.stick)) el.scrollTop = el.scrollHeight;
  }

  protected restart(): void {
    this.stream.start(this.companyId(), this.runId(), this.currentRun());
  }

  /** Last wheel, touch, pointer or key input on the log: only the user unpins it. */
  private lastUserInput = 0;

  protected onUserScroll(): void {
    this.lastUserInput = Date.now();
  }

  protected onScroll(): void {
    const el = this.scroller()?.nativeElement;
    if (!el) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < STICK_THRESHOLD) {
      // A run that is over has nothing to follow.
      if (!this.finished()) this.stick.set(true);
    } else if (Date.now() - this.lastUserInput < 1000) {
      this.stick.set(false);
    } else if (this.stick()) {
      // Rows were laid out after the last jump (or scroll anchoring moved us): stay pinned.
      el.scrollTop = el.scrollHeight;
    }
  }

  /** The newest step is out of view, in a run that goes on. */
  readonly away = computed(() => !this.stick() && !this.finished() && this.visible().length > 0);

  toNewest(): void {
    this.stick.set(true);
  }

  /** Renders older rows above, keeping what the user is looking at in place. */
  protected showEarlier(): void {
    const el = this.scroller()?.nativeElement;
    const before = el ? el.scrollHeight - el.scrollTop : 0;
    this.stick.set(false);
    this.windowSize.update((n) => n + WINDOW);
    afterNextRender(
      () => {
        if (el) el.scrollTop = el.scrollHeight - before;
      },
      { injector: this.injector },
    );
  }
}
