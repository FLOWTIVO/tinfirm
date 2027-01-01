import { ChangeDetectionStrategy, Component, computed, input, linkedSignal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideBookOpen,
  lucideChevronDown,
  lucideCircleCheck,
  lucideCircleX,
  lucideClock,
  lucideGitCommitHorizontal,
  lucideGlobe,
  lucideInfo,
  lucideLightbulb,
  lucideListChecks,
  lucideLoaderCircle,
  lucideMessageSquareText,
  lucidePencilLine,
  lucideScrollText,
  lucideSearch,
  lucideSquareTerminal,
  lucideUpload,
  lucideWrench,
} from '@ng-icons/lucide';
import type { ToolCallKind } from '../../../api/run-events';
import { Markdown } from '../../../shared/markdown';
import { type Tone, TONE_TEXT } from '../../../shared/place/state-text';
import { failureClassLabel, shortSha } from '../../../shared/run-status';
import { plural } from '../../../shared/words';
import { unifiedDiff } from './diff';
import { clockBetween, lastLines, placesOf } from './run-step-words';
import { TranscriptCall } from './transcript-call';
import {
  gitText,
  groupSummary,
  nowVerb,
  phaseLabel,
  PlanSteps,
  rateLimitText,
  rowTarget,
  rowVerb,
  TranscriptCalls,
} from './transcript-items';
import type { LogsItem, ToolItem, TranscriptRowItem } from './transcript-model';

/** Lines of a failed command's output that show before it is opened. */
const FAILED_LINES = 6;
/** A thought longer than this is cut to two lines until it is opened. */
const LONG_THOUGHT = 160;

const CALL_ICONS: Partial<Record<ToolCallKind, string>> = {
  execute: 'lucideSquareTerminal',
  read: 'lucideBookOpen',
  search: 'lucideSearch',
  fetch: 'lucideGlobe',
  edit: 'lucidePencilLine',
  delete: 'lucidePencilLine',
  move: 'lucidePencilLine',
};

interface StepHead {
  readonly icon: string;
  readonly tone: Tone;
}

/** What a stretch of calls of one kind, or of log lines, says while it is closed. */
interface CallsHead extends StepHead {
  /** "Ran", before the one thing it worked on; else the whole sentence. */
  readonly title: string;
  readonly target: string | null;
  readonly running: boolean;
  readonly note: string | null;
  readonly failed: string | null;
  readonly lines: { readonly added: number; readonly removed: number } | null;
  /** The end of a failed command's output. */
  readonly output: string | null;
}

/**
 * One step of a run (ADR-0146): what the agent did or said, in a line with its time since the
 * start, and under it what came of it. Calls of one kind in a row are one step ("Read 9 files");
 * it opens into each call, its input, its output and its changes.
 */
@Component({
  // A row of the steps' list.
  // eslint-disable-next-line @angular-eslint/component-selector
  selector: 'li[app-run-step]',
  imports: [Markdown, NgIcon, PlanSteps, TranscriptCall, TranscriptCalls],
  providers: [
    provideIcons({
      lucideBookOpen,
      lucideChevronDown,
      lucideCircleCheck,
      lucideCircleX,
      lucideClock,
      lucideGitCommitHorizontal,
      lucideGlobe,
      lucideInfo,
      lucideLightbulb,
      lucideListChecks,
      lucideLoaderCircle,
      lucideMessageSquareText,
      lucidePencilLine,
      lucideScrollText,
      lucideSearch,
      lucideSquareTerminal,
      lucideUpload,
      lucideWrench,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'grid min-w-0 grid-cols-[1.25rem_minmax(0,1fr)_auto] gap-x-3 py-2 text-sm leading-5',
    '[attr.data-kind]': 'item().kind',
  },
  template: `
    @let row = item();
    @let h = head();
    <ng-icon
      class="justify-self-center pt-px text-[1.0625rem]"
      aria-hidden="true"
      [class]="tones[h.tone]"
      [class.animate-spin]="h.icon === 'lucideLoaderCircle'"
      [class.motion-reduce:animate-none]="h.icon === 'lucideLoaderCircle'"
      [name]="h.icon"
    />
    <div class="flex min-w-0 flex-col gap-0.5">
      @switch (row.kind) {
        @case ('activity') {
          @let c = calls()!;
          <button
            type="button"
            class="group focus-visible:ring-ring/50 -my-1 flex w-full min-w-0 items-start gap-1.5 rounded-sm py-1 text-start outline-none focus-visible:ring-3"
            data-testid="run-step"
            [attr.aria-expanded]="open()"
            (click)="open.set(!open())"
          >
            <span class="min-w-0" [class.font-semibold]="c.running"
              >{{ c.title }}
              @if (c.target; as target) {
                <code
                  class="line-clamp-2 inline font-mono text-[0.8125rem] wrap-anywhere"
                  [title]="target"
                  >{{ target }}</code
                >
              }
            </span>
            <ng-icon
              name="lucideChevronDown"
              class="text-muted-foreground mt-0.5 shrink-0 transition-transform group-aria-expanded:rotate-180"
              aria-hidden="true"
            />
          </button>
          @if (c.lines; as n) {
            <p class="flex gap-2 text-[0.8125rem] leading-[1.1875rem] tabular-nums">
              <span class="text-success"
                >+{{ n.added }}<span class="sr-only"> lines added</span></span
              >
              <span class="text-destructive"
                >−{{ n.removed }}<span class="sr-only"> lines removed</span></span
              >
            </p>
          }
          @if (c.failed; as failed) {
            <p class="text-destructive text-[0.8125rem] leading-[1.1875rem]">{{ failed }}</p>
          }
          @if (open()) {
            <div class="pt-1 [--call-indent:0px]" data-testid="run-step-calls">
              @if (lone(); as call) {
                <app-transcript-call [item]="call" />
              } @else {
                <app-transcript-calls [items]="row.items" [live]="live()" />
              }
            </div>
          } @else {
            @if (c.note; as note) {
              <p
                class="text-muted-foreground truncate text-[0.8125rem] leading-[1.1875rem]"
                [title]="note"
              >
                {{ note }}
              </p>
            }
            @if (c.output; as output) {
              <pre
                class="bg-code text-muted-foreground mt-1 overflow-x-auto rounded-[10px] px-3.5 py-2.5 font-mono text-xs leading-[1.65]"
                >{{ output }}</pre>
            }
          }
        }
        @case ('message') {
          <app-markdown class="leading-normal" [text]="row.text" />
        }
        @case ('thought') {
          @let thought = row.text.trim();
          <p
            class="text-muted-foreground break-words whitespace-pre-line italic"
            [class.line-clamp-2]="thought.length > long && !open()"
          >
            <span class="sr-only">Thinking: </span>{{ thought }}
          </p>
          @if (thought.length > long) {
            <button
              type="button"
              class="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 w-fit rounded-sm text-[0.8125rem] font-semibold outline-none focus-visible:ring-3 max-md:py-1"
              [attr.aria-expanded]="open()"
              (click)="open.set(!open())"
            >
              {{ open() ? 'Show less' : 'Show all of it' }}
            </button>
          }
        }
        @case ('plan') {
          <button
            type="button"
            class="group focus-visible:ring-ring/50 -my-1 flex w-fit items-center gap-1.5 rounded-sm py-1 text-start outline-none focus-visible:ring-3"
            [attr.aria-expanded]="open()"
            (click)="open.set(!open())"
          >
            Plan, {{ done(row.entries) }} of {{ row.entries.length }} done
            <ng-icon
              name="lucideChevronDown"
              class="text-muted-foreground shrink-0 transition-transform group-aria-expanded:rotate-180"
              aria-hidden="true"
            />
          </button>
          @if (open()) {
            <app-plan-steps
              class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] [--call-indent:0px]"
              [entries]="row.entries"
              [live]="live()"
            />
          }
        }
        @case ('git') {
          <p class="break-words">{{ git(row) }}</p>
          @if (row.dir || row.headSha) {
            <p class="text-muted-foreground flex gap-2 text-[0.8125rem] leading-[1.1875rem]">
              @if (row.dir) {
                <span data-testid="git-dir" [title]="'/workspace/' + row.dir"
                  >in <code class="font-mono text-xs">{{ row.dir }}</code></span
                >
              }
              @if (row.headSha) {
                <code class="font-mono text-xs" [title]="row.headSha">{{ sha(row.headSha) }}</code>
              }
            </p>
          }
        }
        @case ('status') {
          <p [attr.data-phase]="row.phase">{{ phase(row.phase) }}</p>
          @if (row.message; as message) {
            <p class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] break-words">
              {{ message }}
            </p>
          }
        }
        @case ('rate-limit') {
          <p class="text-warning" role="note">{{ rateLimit(row.limit) }}</p>
        }
        @case ('error') {
          <p class="text-destructive" role="note">
            <span class="font-semibold">{{ failure(row.failureClass) ?? 'It failed' }}</span>
            <span class="block text-[0.8125rem] leading-[1.1875rem] break-words whitespace-pre-line"
              ><span class="sr-only">: </span>{{ row.message }}</span
            >
          </p>
        }
      }
    </div>
    @if (time(); as at) {
      <span class="text-muted-foreground text-xs leading-5 tabular-nums" [title]="row.at">
        <span class="sr-only">at </span>{{ at }}
      </span>
    }
  `,
})
export class RunStep {
  readonly item = input.required<TranscriptRowItem>();
  /** When the run started, in ms: the step's time counts from it. */
  readonly start = input<number | null>(null);
  /** The run is still going: a call that has not finished runs now. */
  readonly live = input(false);
  /** The clock, for how long a call runs; it ticks only while the run is live. */
  readonly now = input(0);
  /** The plan in force, which shows its steps without being opened. */
  readonly latestPlan = input(false);

  protected readonly tones = TONE_TEXT;
  protected readonly long = LONG_THOUGHT;
  protected readonly sha = shortSha;
  protected readonly phase = phaseLabel;
  protected readonly rateLimit = rateLimitText;
  protected readonly git = gitText;
  protected readonly failure = failureClassLabel;

  protected readonly open = linkedSignal(() => this.latestPlan());

  protected readonly time = computed(() => {
    const start = this.start();
    return start === null ? null : clockBetween(start, Date.parse(this.item().at));
  });

  private readonly tools = computed<readonly ToolItem[]>(() => {
    const row = this.item();
    return row.kind === 'activity' ? row.items.filter((i): i is ToolItem => i.kind === 'tool') : [];
  });
  /** The only call of a step, which opens into itself. */
  protected readonly lone = computed(() => {
    const row = this.item();
    const tools = this.tools();
    return row.kind === 'activity' && tools.length === 1 && row.items.length === 1
      ? tools[0]
      : null;
  });

  protected readonly calls = computed<CallsHead | null>(() => {
    const row = this.item();
    if (row.kind !== 'activity') return null;
    const tools = this.tools();
    const nothing = { target: null, running: false, failed: null, lines: null, output: null };
    if (tools.length === 0) {
      const lines = (row.items as readonly LogsItem[]).flatMap((i) => i.lines);
      const bad = lines.filter((l) => l.level === 'error').length;
      return {
        ...nothing,
        icon: 'lucideScrollText',
        tone: 'muted',
        title: plural(lines.length, 'log line'),
        note: lines.at(-1)?.message ?? null,
        failed: bad > 0 ? plural(bad, 'error') : null,
      };
    }
    const going = tools.filter((t) => t.status === 'in_progress' || t.status === 'pending');
    const failed = tools.filter((t) => t.status === 'failed');
    const icon = CALL_ICONS[tools[0].toolKind] ?? 'lucideWrench';
    const running = this.live() ? going.at(-1) : undefined;
    if (running) {
      const since = Math.max(0, Math.round((this.now() - Date.parse(running.at)) / 1000));
      const before = tools.length - going.length;
      return {
        ...nothing,
        icon: 'lucideLoaderCircle',
        tone: 'agent',
        running: true,
        title: nowVerb(running),
        target: rowTarget(running),
        note: [
          since > 0 ? `for ${since < 60 ? `${since} s` : `${Math.floor(since / 60)} min`}` : '',
          before > 0 ? `${groupSummary(tools.slice(0, before)).toLowerCase()} before` : '',
        ]
          .filter(Boolean)
          .join(', '),
      };
    }
    const one = tools.length === 1 ? tools[0] : null;
    return {
      icon: one && failed.length > 0 ? 'lucideCircleX' : icon,
      tone: one && failed.length > 0 ? 'fail' : 'muted',
      running: false,
      title: one ? rowVerb(one) : groupSummary(tools),
      target: one ? rowTarget(one) : null,
      note: one
        ? going.length > 0
          ? 'Stopped before it ended'
          : one.toolKind === 'execute' && failed.length === 0
            ? lastLines(one.output, 1)
            : null
        : placesOf(tools),
      failed:
        failed.length === 0
          ? null
          : one
            ? lastLines(one.output, 1)
              ? null
              : 'It failed'
            : `${failed.length} failed`,
      lines: changedLines(tools),
      output: one && failed.length > 0 ? lastLines(one.output, FAILED_LINES) : null,
    };
  });

  protected readonly head = computed<StepHead>(() => {
    const row = this.item();
    switch (row.kind) {
      case 'message':
        return { icon: 'lucideMessageSquareText', tone: 'muted' };
      case 'thought':
        return { icon: 'lucideLightbulb', tone: 'muted' };
      case 'plan':
        return { icon: 'lucideListChecks', tone: 'muted' };
      case 'git':
        return row.action === 'cloned'
          ? { icon: 'lucideCircleCheck', tone: 'good' }
          : row.action === 'pushed'
            ? { icon: 'lucideUpload', tone: 'good' }
            : { icon: 'lucideGitCommitHorizontal', tone: 'muted' };
      case 'rate-limit':
        return { icon: 'lucideClock', tone: 'warn' };
      case 'error':
        return { icon: 'lucideCircleX', tone: 'fail' };
      default:
        return this.calls() ?? { icon: 'lucideInfo', tone: 'muted' };
    }
  });

  protected done(entries: readonly { readonly status: string }[]): number {
    return entries.filter((e) => e.status === 'completed').length;
  }
}

/** The lines a step added and removed, when its calls report their changes. */
function changedLines(tools: readonly ToolItem[]): CallsHead['lines'] {
  const diffs = tools.flatMap((t) => t.diffs);
  if (diffs.length === 0) return null;
  let added = 0;
  let removed = 0;
  for (const diff of diffs) {
    const { stats } = unifiedDiff(diff.oldText ?? null, diff.newText);
    added += stats.added;
    removed += stats.removed;
  }
  return { added, removed };
}
