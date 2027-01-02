import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideCircleCheck,
  lucideCircleX,
  lucideFileText,
  lucideGitPullRequest,
  lucideLink,
  lucideOctagonPause,
  lucideTimerOff,
  lucideTriangleAlert,
} from '@ng-icons/lucide';
import type {
  Attachment,
  Conversation,
  ConversationMessage,
  Decision,
  Output,
  Run,
} from '../../../api/generated/models';
import { DecisionCard } from '../../../shared/decision-card';
import { ResultReviewCard } from '../../../shared/result-review-card';
import { AttachmentPreview } from '../../../shared/files/attachment-preview';
import { fileSize } from '../../../shared/files/file-labels';
import { initials } from '../../../shared/forms';
import { bindingTextFor } from '../../../shared/pinned-cards';
import { Markdown } from '../../../shared/markdown';
import { failureClassLabel, stoppedAtTimeLimit } from '../../../shared/run-status';
import { Time } from '../../../shared/time';
import { CHANGE_REQUEST_STATES } from './conversation-outputs';
import {
  changeRequestText,
  type LineTone,
  saidByCard,
  turnLine,
  turnMeta,
} from './conversation-view';
import { TurnWork } from './turn-work';

const TONES: Record<LineTone, string> = {
  success: 'text-success',
  human: 'text-human',
  destructive: 'text-destructive',
  warning: 'text-warning',
  muted: 'text-foreground',
};

/** An answer longer than this (characters) is cut in an earlier turn. */
const LONG_ANSWER = 1200;

/** Something a turn made, as the chip under its answer. */
interface MadeChip {
  readonly id: string;
  readonly icon: string;
  readonly name: string;
  /** "Document, 12 KB", "Change request, open". */
  readonly note: string;
  readonly url: string | null;
  readonly file: Attachment | null;
}

function madeChip(o: Output, file: Attachment | null): MadeChip {
  const base = { id: o.id, url: o.url ?? null, file };
  switch (o.kind) {
    case 'DOCUMENT':
      return {
        ...base,
        icon: 'lucideFileText',
        name: file?.fileName ?? o.title,
        note: file ? `Document, ${fileSize(file.sizeBytes)}` : 'Document',
      };
    case 'CHANGE_REQUEST': {
      const state = o.changeRequestState
        ? CHANGE_REQUEST_STATES[o.changeRequestState].label.toLowerCase()
        : null;
      return {
        ...base,
        icon: 'lucideGitPullRequest',
        name: changeRequestText(o),
        note: `Change request${state ? `, ${state}` : ''}`,
      };
    }
    default:
      return { ...base, icon: 'lucideLink', name: o.title || o.url || 'Link', note: 'Link' };
  }
}

/**
 * One finished turn of the conversation (DESIGN.md, The Thread: the agent speaking): its name line
 * (the agent and when it answered), its work folded into one row (`TurnWork`), the person's
 * messages it took while it worked (projected as `[turnSteered]`), its answer in Markdown (or,
 * without one, its failure in words or its summary), what it made as chips, and the decisions it
 * raised (W4b's `app-decision-card`, answerable in place). The status line (the outcome, which
 * turn it was and where it ran, the push and its change requests, the commit and the cost, and
 * "View run") is with the work of a turn that simply completed, and under any other. A long answer
 * of an earlier turn starts cut, so that the thread stays short to scroll.
 */
@Component({
  selector: 'app-conversation-turn',
  imports: [
    NgTemplateOutlet,
    RouterLink,
    NgIcon,
    AttachmentPreview,
    DecisionCard,
    ResultReviewCard,
    Markdown,
    Time,
    TurnWork,
  ],
  providers: [
    provideIcons({
      lucideCircleCheck,
      lucideCircleX,
      lucideFileText,
      lucideGitPullRequest,
      lucideLink,
      lucideOctagonPause,
      lucideTimerOff,
      lucideTriangleAlert,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex min-w-0 flex-col gap-2.5',
    'data-author': 'AGENT',
    'data-testid': 'turn',
    '[attr.data-run-id]': 'run().id',
    '[attr.data-status]': 'run().status',
  },
  template: `
    @let r = run();
    <p class="text-muted-foreground flex min-w-0 items-center gap-2 text-[0.8125rem]">
      <span
        class="bg-primary text-primary-foreground inline-flex size-5 shrink-0 items-center justify-center rounded-md text-[0.5625rem] font-bold"
        aria-hidden="true"
        >{{ agentInitials() }}</span
      >
      <span class="text-foreground min-w-0 truncate font-semibold">{{ agentName() }}</span>
      <app-time
        class="shrink-0"
        mode="clock"
        [value]="r.finishedAt ?? r.startedAt ?? r.createdAt"
      />
    </p>
    @if (r.startedAt) {
      <app-turn-work
        [companyId]="companyId()"
        [run]="r"
        [answered]="answered()"
        [earlier]="earlier()"
        [status]="plain() ? statusTpl : null"
      />
    }
    <!-- The person's messages the turn took while it worked (steering), before what it answered. -->
    <ng-content select="[turnSteered]" />
    @for (m of said(); track m.id) {
      <ng-container
        [ngTemplateOutlet]="answerTpl"
        [ngTemplateOutletContext]="{ $implicit: m.body }"
      />
    } @empty {
      @if (r.status === 'FAILED' || r.status === 'LOST') {
        @let stopped = r.status === 'FAILED' && stoppedAtTimeLimit(r.failureClass);
        <div class="flex max-w-[66ch] flex-col gap-1" role="note" data-testid="turn-failure">
          <p
            class="flex flex-wrap items-center gap-x-2 font-semibold"
            [class]="stopped ? 'text-warning' : 'text-destructive'"
          >
            <ng-icon
              [name]="stopped ? 'lucideTimerOff' : 'lucideCircleX'"
              class="shrink-0 text-[15px]"
              aria-hidden="true"
            />
            {{ stopped ? 'Turn stopped' : r.status === 'FAILED' ? 'Turn failed' : 'Turn lost' }}
            @if (r.failureClass) {
              <code class="font-mono text-xs font-normal" [title]="failureLabel(r.failureClass)">{{
                r.failureClass
              }}</code>
            }
          </p>
          @if (failureLabel(r.failureClass); as label) {
            <p class="text-[0.9375rem]">{{ label }}.</p>
          }
          @if (r.failureMessage) {
            <p class="text-[0.9375rem] break-words whitespace-pre-line text-pretty">
              {{ r.failureMessage }}
            </p>
          }
        </div>
      } @else if (summed() && r.summary) {
        <ng-container
          [ngTemplateOutlet]="answerTpl"
          [ngTemplateOutletContext]="{ $implicit: r.summary }"
        />
      }
    }
    @if (cut()) {
      <button
        type="button"
        class="text-primary focus-visible:ring-ring/50 min-h-8 w-fit rounded-sm text-start text-sm font-semibold outline-none hover:underline focus-visible:ring-3 max-md:min-h-11"
        data-testid="turn-show-all"
        aria-expanded="false"
        (click)="cut.set(false)"
      >
        Show all of this answer
      </button>
    }
    @if (made().length > 0) {
      <ul class="flex flex-wrap gap-2" aria-label="Made in this turn" data-testid="turn-outputs">
        @for (o of made(); track o.id) {
          <li class="flex max-w-full min-w-0">
            @if (o.file; as file) {
              <button
                type="button"
                [class]="chip"
                [title]="'Preview ' + o.name"
                (click)="previewing.set(file)"
              >
                <ng-container
                  [ngTemplateOutlet]="chipTpl"
                  [ngTemplateOutletContext]="{ $implicit: o }"
                />
              </button>
            } @else {
              <a [class]="chip" target="_blank" rel="noopener noreferrer" [href]="o.url">
                <ng-container
                  [ngTemplateOutlet]="chipTpl"
                  [ngTemplateOutletContext]="{ $implicit: o }"
                />
                <span class="sr-only">(opens in a new tab)</span>
              </a>
            }
          </li>
        }
      </ul>
      <app-attachment-preview
        class="absolute"
        [companyId]="companyId()"
        [conversationId]="conversation().id"
        [file]="previewing()"
        [siblings]="conversation().attachments"
        (closed)="previewing.set(null)"
      />
    }
    @for (d of decisions(); track d.id) {
      @if (d.subject?.type === 'RESULT') {
        <app-result-review-card
          [attr.data-decision-id]="d.id"
          [attr.data-open-card]="d.status === 'OPEN' && d.mayDecide ? '' : null"
          [decision]="d"
          [companyId]="companyId()"
          (decided)="decided.emit($event)"
          (outdated)="outdated.emit()"
        />
      } @else {
        <app-decision-card
          [attr.data-decision-id]="d.id"
          [attr.data-open-card]="d.status === 'OPEN' && d.mayDecide ? '' : null"
          [decision]="d"
          [companyId]="companyId()"
          [agentEditable]="agentEditable()"
          [bindingText]="bindingText(d)"
          (decided)="decided.emit($event)"
          (outdated)="outdated.emit()"
        />
      }
    }
    @if (!plain()) {
      <ng-container [ngTemplateOutlet]="statusTpl" />
    }

    <ng-template #statusTpl>
      @let s = line();
      <p
        class="text-muted-foreground flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs"
        data-testid="turn-status"
      >
        <span class="inline-flex items-center gap-1.5 font-semibold" [class]="tones[s.tone]">
          @if (s.icon) {
            <ng-icon [name]="s.icon" class="text-[13px]" aria-hidden="true" />
          }
          {{ s.label }}
        </span>
        <span data-testid="turn-meta">{{ meta() }}</span>
        @if (s.failureClass) {
          <code class="font-mono" [title]="failureLabel(s.failureClass)">{{ s.failureClass }}</code>
        }
        @if (s.push; as p) {
          <span data-testid="turn-push"
            >{{ p.text }}
            @if (p.branch) {
              <code class="font-mono">{{ p.branch }}</code>
            }
          </span>
        }
        @for (cr of s.changeRequests; track cr.url) {
          <a
            class="hover:text-foreground underline underline-offset-2"
            target="_blank"
            rel="noopener noreferrer"
            [href]="cr.url"
            >{{ cr.label }}<span class="sr-only"> (opens in a new tab)</span></a
          >
        }
        @if (s.shaAndCost) {
          <span
            class="text-muted-foreground font-mono"
            data-testid="turn-cost"
            [title]="s.usageTitle ?? ''"
            >{{ s.shaAndCost }}</span
          >
        }
        <a
          class="hover:text-foreground focus-visible:ring-ring/50 rounded-sm underline underline-offset-2 outline-none focus-visible:ring-3"
          data-testid="turn-run"
          [routerLink]="['/c', companyId(), 'conversations', conversation().id, 'runs', r.id]"
          >View run</a
        >
      </p>
    </ng-template>

    <ng-template #answerTpl let-text>
      <app-markdown
        class="max-w-[66ch] text-[0.9375rem] leading-normal"
        data-testid="turn-answer"
        [class]="cut() ? 'max-h-72 overflow-hidden mask-b-from-60%' : ''"
        [text]="text"
      />
    </ng-template>

    <ng-template #chipTpl let-o>
      <ng-icon class="text-primary shrink-0 text-lg" [name]="o.icon" aria-hidden="true" />
      <span class="flex min-w-0 flex-col text-start">
        <span class="truncate font-mono text-[0.8125rem] leading-[1.125rem] font-medium">{{
          o.name
        }}</span>
        <span class="text-muted-foreground truncate text-xs">{{ o.note }}</span>
      </span>
    </ng-template>
  `,
})
export class ConversationTurn {
  readonly run = input.required<Run>();
  readonly messages = input<readonly ConversationMessage[]>([]);
  readonly decisions = input<readonly Decision[]>([]);
  readonly conversation = input.required<Conversation>();
  readonly companyId = input.required<string>();
  readonly agentEditable = input(false);
  /** Not the newest turn: a long answer starts cut, to be unfolded. */
  readonly earlier = input(false);
  /** A decision as the server answered it once decided here. */
  readonly decided = output<Decision>();
  /** Someone decided it first, or it was cancelled: the page reads the conversation again. */
  readonly outdated = output<void>();

  protected readonly tones = TONES;
  protected readonly stoppedAtTimeLimit = stoppedAtTimeLimit;
  protected readonly agentName = computed(() => this.conversation().agentName);
  protected readonly agentInitials = computed(() => initials(this.agentName()));
  protected readonly meta = computed(() => turnMeta(this.run()));
  protected readonly chip =
    'hover:bg-accent focus-visible:ring-ring/50 inline-flex min-h-11 max-w-full min-w-0 items-center gap-2.5 rounded-xl border px-3 py-1.5 outline-none focus-visible:ring-3';
  /** What it made, as chips under the answer; what retention removed is told in the files. */
  protected readonly made = computed(() => {
    const c = this.conversation();
    const files = new Map(c.attachments.map((a) => [a.id, a]));
    return c.outputs
      .filter((o) => o.runId === this.run().id && !o.purgedAt)
      .map((o) => {
        const file = o.attachmentId ? files.get(o.attachmentId) : undefined;
        return madeChip(o, file && !file.contentPurgedAt ? file : null);
      })
      .filter((o) => !!o.file || !!o.url);
  });
  protected readonly previewing = signal<Attachment | null>(null);
  /**
   * Whether the answer is cut: a long one of an earlier turn, as it was when the thread drew it.
   * The newest answer is never cut under the reader when another turn follows.
   */
  protected readonly cut = linkedSignal({
    source: () => this.run().id,
    computation: () =>
      untracked(
        () =>
          this.earlier() &&
          this.said().reduce(
            (n, m) => n + m.body.length,
            this.summed() ? this.run().summary!.length : 0,
          ) > LONG_ANSWER,
      ),
  });
  /** It simply completed: how, where and for how much is told with its work. */
  protected readonly plain = computed(
    () => !!this.run().startedAt && this.line().tone === 'success',
  );
  protected readonly line = computed(() => {
    const c = this.conversation();
    return turnLine(this.run(), c.outputs, c.cost);
  });
  /** What it said in its own words: a question or a request it raised is told by its card below. */
  protected readonly said = computed(() =>
    this.messages().filter((m) => !saidByCard(m, this.decisions())),
  );
  /** Its summary stands for an answer it did not give; a turn that ended on its questions gave none. */
  protected readonly summed = computed(
    () => this.run().status === 'SUCCEEDED' && !!this.run().summary && this.messages().length === 0,
  );
  /** What the agent said shows under its work, so the work leaves its last message out. */
  protected readonly answered = computed(() => this.said().length > 0 || this.summed());

  /** The account a tool call runs as: its system's binding, in the server's words. */
  protected bindingText(decision: Decision): string | null {
    return bindingTextFor(decision, this.conversation().bindings);
  }

  protected failureLabel(failureClass: string | null | undefined): string {
    return failureClassLabel(failureClass) ?? '';
  }
}
