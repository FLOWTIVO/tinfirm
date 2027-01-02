import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  resource,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowDown, lucideWandSparkles } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import {
  cancelRun,
  getConversation,
  getRun,
  retryConversation,
} from '../../../api/generated/functions';
import type { Run, RunStatus } from '../../../api/generated/models';
import { toProblem } from '../../../api/problem';
import { CallerPrincipal } from '../../../core/caller-principal';
import { CurrentCompany } from '../../../core/current-company';
import { mediaQuery, PHONE_SCREEN, THREE_COLUMNS, WIDE_SCREEN } from '../../../core/media-query';
import { Notify } from '../../../core/notify';
import { sameParams } from '../../../core/paged-resource';
import { managesCompany, mayWork } from '../../../core/permissions';
import { SubmissionKey, submitWithKey } from '../../../core/submission-key';
import { ErrorState } from '../../../shared/error-state';
import { ActionsMenu, type MenuAction } from '../../../shared/place/actions-menu';
import { Notice } from '../../../shared/place/notice';
import { StateText, type Tone } from '../../../shared/place/state-text';
import { THING, type ThingTab } from '../../../shared/place/thing-page';
import { QueueReasonText } from '../../../shared/queue-reason';
import {
  failureClassLabel,
  isRunActive,
  runCostText,
  stoppedAtTimeLimit,
} from '../../../shared/run-status';
import { formatDay } from '../../../shared/time';
import { plural } from '../../../shared/words';
import { retryable } from '../conversations/conversation-view';
import { RunFacts } from './run-facts';
import { RunResult } from './run-result';
import { shortDuration } from './run-step-words';
import { RunSteps } from './run-steps';
import { RunStream } from './run-stream';

/** Where a run is, in the words of its conversation's turns. */
export const RUN_STATES: Record<RunStatus, { readonly text: string; readonly tone: Tone }> = {
  QUEUED: { text: 'Waiting', tone: 'muted' },
  RUNNING: { text: 'Working', tone: 'agent' },
  SUCCEEDED: { text: 'Completed', tone: 'good' },
  FAILED: { text: 'Failed', tone: 'fail' },
  CANCELLED: { text: 'Cancelled', tone: 'muted' },
  LOST: { text: 'Lost', tone: 'warn' },
};

/** How often a live run's time in the header is told anew. */
const CLOCK_MS = 10_000;

const TABS: readonly ThingTab[] = [
  { id: 'steps', label: 'Steps' },
  { id: 'details', label: 'Details' },
];

/**
 * A run on its own page (plan §5, ADR-0146): a turn of a conversation, opened from it, with the
 * list of conversations beside it from 90rem. Under the conversation's title is where the run is,
 * then what it did step by step, live while it goes on, headed by what came of it once it is over.
 * For whom it runs, who pays, where and its repositories are at the side from `lg`, else a tab.
 *
 * Whoever sees the run (its person, the Owner) cancels it while it waits or works, and tries the
 * conversation's last one again when it failed; the Setup assistant explains a finished one
 * (ADR-0130). Its address is `conversations/:conversationId/runs/:runId`; `runs/:runId`, as in
 * links from mails and chats, leads there.
 */
@Component({
  selector: 'app-run-page',
  imports: [
    ActionsMenu,
    ErrorState,
    HlmButton,
    HlmSkeleton,
    HlmSpinner,
    NgIcon,
    NgTemplateOutlet,
    Notice,
    QueueReasonText,
    RouterLink,
    RunFacts,
    RunResult,
    RunSteps,
    StateText,
    THING,
  ],
  providers: [RunStream, provideIcons({ lucideArrowDown, lucideWandSparkles })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    @let r = run();
    <app-thing-page
      leaves="back"
      backLabel="the conversation"
      [back]="back()"
      [beside]="beside()"
      [heading]="title()"
      [tabs]="r && !wide() ? tabs : []"
      [(tab)]="tab"
    >
      @if (r) {
        <ng-container thingState>
          <app-state data-testid="run-state" [attr.data-status]="r.status" [tone]="state().tone">{{
            state().text
          }}</app-state>
          <span class="truncate" data-testid="run-summary">{{ summary() }}</span>
        </ng-container>
      }
      @if (r && !phone()) {
        <ng-container thingActions>
          @if (canAsk()) {
            <a
              hlmBtn
              variant="outline"
              size="sm"
              data-testid="run-ask-assistant"
              title="It reads this run as you may, and drafts changes you apply yourself"
              [routerLink]="['/c', companyId(), 'assistant']"
              [queryParams]="{ review: r.id }"
            >
              <ng-icon name="lucideWandSparkles" aria-hidden="true" />
              {{ failed() ? 'Ask why' : 'Ask about this run' }}
            </a>
          }
          @if (active()) {
            <button
              hlmBtn
              variant="destructive"
              size="sm"
              type="button"
              data-testid="cancel-run"
              [disabled]="busy()"
              (click)="cancel()"
            >
              @if (busy()) {
                <hlm-spinner aria-hidden="true" />
              }
              Cancel
            </button>
          } @else if (canRetry()) {
            <button
              hlmBtn
              size="sm"
              type="button"
              data-testid="retry-run"
              [disabled]="busy()"
              (click)="retry()"
            >
              @if (busy()) {
                <hlm-spinner aria-hidden="true" />
              }
              {{ retryLabel() }}
            </button>
          }
        </ng-container>
      } @else if (r) {
        <app-actions-menu
          thingActions
          heading="This run"
          [actions]="menu()"
          (picked)="askAssistant()"
        />
      }

      @if (runRes.error() && !r) {
        <app-error-state
          class="block p-4"
          [error]="runRes.error()"
          [heading]="notFound() ? 'Run not found' : 'Could not open this run'"
          [messages]="{
            'status:404': 'This run does not exist, or it belongs to another company.',
          }"
          (retry)="runRes.reload()"
        />
      } @else if (r) {
        <ng-template #top>
          @if (r.status === 'QUEUED') {
            <app-notice data-testid="run-queue-reason"
              ><app-queue-reason [run]="r" [companyId]="companyId()" [reader]="reader()"
            /></app-notice>
          }
          @if (r.failureClass || r.failureMessage) {
            <app-notice tone="fail" data-testid="run-failure">
              @if (failureLabel(); as label) {
                <strong class="font-semibold" [title]="r.failureClass ?? ''">{{ label }}.</strong>
              }
              {{ r.failureMessage }}
              @if (nothingPushed()) {
                Nothing was pushed.
              }
            </app-notice>
          }
          @if (r.status === 'CANCELLED') {
            <app-notice data-testid="run-cancelled">
              This turn was cancelled{{ r.startedAt ? '' : ' before a runner host took it' }}.
              Messages that waited for it stay unanswered until the conversation goes on.
            </app-notice>
          }
          @if (r.textsPurgedAt; as at) {
            <app-notice data-testid="run-texts-purged">
              Its summary, result and failure message were removed on {{ day(at) }} under the
              company’s retention.
            </app-notice>
          }
          <app-run-result
            [run]="r"
            [companyId]="companyId()"
            [outputs]="conversation()?.outputs ?? []"
          />
        </ng-template>
        @if (r.eventsPurgedAt; as at) {
          <div
            class="mx-auto flex w-full max-w-[40rem] flex-col gap-3.5 px-4 py-4 md:px-5 md:py-5"
            [hidden]="detailsOpen()"
          >
            <ng-container [ngTemplateOutlet]="top" />
            <section
              class="text-muted-foreground flex flex-col items-center gap-1 rounded-[14px] border border-dashed px-4 py-10 text-center text-sm"
              aria-label="Run events"
              data-testid="run-events-purged"
            >
              <p class="text-foreground font-semibold">
                Its steps were removed on {{ day(at) }} under the company’s retention.
              </p>
              @if (r.counts; as c) {
                <p>
                  They held {{ count(c.messages, 'message') }},
                  {{ count(c.toolCalls, 'tool call') }} and {{ count(c.thoughts, 'thought') }}.
                </p>
              }
            </section>
          </div>
        } @else {
          <app-run-steps
            [companyId]="companyId()"
            [runId]="runId()"
            [run]="r"
            [footed]="phone()"
            [hidden]="detailsOpen()"
            (runChange)="runRes.set($event)"
          >
            <ng-container [ngTemplateOutlet]="top" />
          </app-run-steps>
        }
        @if (detailsOpen()) {
          <app-run-facts
            [run]="r"
            [companyId]="companyId()"
            [conversation]="conversation()"
            [principalId]="caller.id()"
          />
        }
      } @else {
        <div class="flex flex-col gap-3 p-4" aria-busy="true">
          <span class="sr-only" role="status">Loading…</span>
          <hlm-skeleton class="h-4 w-2/3" />
          <hlm-skeleton class="h-4 w-1/2" />
          <hlm-skeleton class="h-40 w-full" />
        </div>
      }
      @if (r && wide()) {
        <app-run-facts
          thingAside
          [run]="r"
          [companyId]="companyId()"
          [conversation]="conversation()"
          [principalId]="caller.id()"
        />
      }
      @if (phone() && (active() || canRetry() || (failed() && canAsk()))) {
        <div thingFoot class="flex flex-1 items-center gap-2.5">
          @if (active()) {
            <button
              hlmBtn
              variant="destructive"
              type="button"
              class="h-[46px] flex-1"
              data-testid="cancel-run"
              [disabled]="busy()"
              (click)="cancel()"
            >
              @if (busy()) {
                <hlm-spinner aria-hidden="true" />
              }
              Cancel the run
            </button>
            @if (steps()?.away() && !detailsOpen()) {
              <button
                hlmBtn
                variant="outline"
                type="button"
                class="h-[46px]"
                data-testid="run-newest"
                (click)="steps()?.toNewest()"
              >
                <ng-icon name="lucideArrowDown" aria-hidden="true" />
                Newest
              </button>
            }
          } @else {
            @if (failed() && canAsk()) {
              <a
                hlmBtn
                variant="outline"
                class="h-[46px]"
                data-testid="run-ask-assistant"
                [class.flex-1]="!canRetry()"
                [routerLink]="['/c', companyId(), 'assistant']"
                [queryParams]="{ review: runId() }"
              >
                <ng-icon name="lucideWandSparkles" aria-hidden="true" />
                Ask why
              </a>
            }
            @if (canRetry()) {
              <button
                hlmBtn
                type="button"
                class="h-[46px] flex-1"
                data-testid="retry-run"
                [disabled]="busy()"
                (click)="retry()"
              >
                @if (busy()) {
                  <hlm-spinner aria-hidden="true" />
                }
                {{ retryLabel() }}
              </button>
            }
          }
        </div>
      }
    </app-thing-page>
  `,
})
export class RunPage {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly router = inject(Router);
  protected readonly current = inject(CurrentCompany);
  protected readonly caller = inject(CallerPrincipal);

  /** From the route. */
  readonly runId = input.required<string>();
  /** From the route under its conversation; none at `runs/:runId`, which leads there. */
  readonly conversationId = input<string>();

  protected readonly steps = viewChild(RunSteps);
  protected readonly phone = mediaQuery(PHONE_SCREEN);
  protected readonly wide = mediaQuery(WIDE_SCREEN, true);
  protected readonly beside = mediaQuery(THREE_COLUMNS);
  protected readonly tabs = TABS;
  protected readonly tab = signal('steps');
  /** The details take the place of the steps, on a screen without room for both. */
  protected readonly detailsOpen = computed(() => !this.wide() && this.tab() === 'details');

  protected readonly companyId = computed(() => this.current.id() ?? '');

  protected readonly runRes = resource({
    params: () => {
      const companyId = this.current.id();
      return companyId ? { companyId, runId: this.runId() } : undefined;
    },
    loader: ({ params }) => this.api.invoke(getRun, params),
  });
  protected readonly run = computed<Run | undefined>(() => {
    const value = this.runRes.hasValue() ? this.runRes.value() : undefined;
    return value?.id === this.runId() ? value : undefined;
  });

  /** The conversation, for its title, its agent's name and what it produced. */
  private readonly conversationKey = computed(
    () => {
      const companyId = this.current.id();
      const conversationId = this.run()?.conversationId;
      return companyId && conversationId ? { companyId, conversationId } : undefined;
    },
    { equal: sameParams },
  );
  private readonly conversationRes = resource({
    params: () => this.conversationKey(),
    loader: ({ params }) => this.api.invoke(getConversation, params),
  });
  protected readonly conversation = computed(() =>
    this.conversationRes.hasValue() ? (this.conversationRes.value() ?? null) : null,
  );
  protected readonly title = computed(() => {
    const run = this.run();
    return this.conversation()?.title || (run ? `Turn ${run.turnNumber}` : 'Run');
  });
  protected readonly back = computed(() => {
    const conversationId = this.run()?.conversationId ?? this.conversationId();
    return ['/c', this.companyId(), 'conversations', ...(conversationId ? [conversationId] : [])];
  });

  /** Who reads the queue reason: a member is sent to their Accounts, an admin to the hosts. */
  protected readonly reader = computed(() => {
    const access = this.current.access();
    return { member: access.role !== null, admin: managesCompany(access) };
  });

  protected readonly notFound = computed(() => toProblem(this.runRes.error()).status === 404);
  /** Whoever sees a run may cancel it while it is active (CONVENTIONS §6: `mayCancel` is `maySee`). */
  protected readonly active = computed(() => isRunActive(this.run()?.status));
  protected readonly failed = computed(() => this.run()?.status === 'FAILED');
  protected readonly state = computed(() => RUN_STATES[this.run()!.status]);

  private readonly now = signal(Date.now());
  /** "turn 2 · 3 min · $0.18". */
  protected readonly summary = computed(() => {
    const run = this.run();
    if (!run) return '';
    const time = run.startedAt
      ? shortDuration(
          (run.finishedAt ? Date.parse(run.finishedAt) : this.now()) - Date.parse(run.startedAt),
        )
      : null;
    const cost = runCostText(run.cost)?.text;
    return ['', `turn ${run.turnNumber}`, time, cost]
      .filter((t) => t !== null && t !== undefined)
      .join(' · ')
      .trimStart();
  });

  /**
   * A finished run can be reviewed by the Setup assistant (ADR-0130), which reads it as the person
   * may: by anyone who may work, not a Viewer, who cannot use it.
   */
  protected readonly canAsk = computed(
    () => !!this.run() && !this.active() && mayWork(this.current.access()),
  );
  /** On a phone: what its foot has no place for. */
  protected readonly menu = computed<MenuAction[]>(() =>
    this.canAsk() && !this.failed()
      ? [
          {
            id: 'run-ask-assistant',
            label: 'Ask about this run',
            icon: 'lucideWandSparkles',
            note: 'The Setup assistant reads it as you may',
          },
        ]
      : [],
  );
  /** The conversation's last turn, which its person and the Owner run again (the API decides). */
  protected readonly canRetry = computed(() => {
    const conversation = this.conversation();
    return (
      !!conversation &&
      retryable(conversation) &&
      conversation.turns.at(-1)?.id === this.runId() &&
      (this.current.access().role === 'OWNER' ||
        conversation.personPrincipalId === this.caller.id())
    );
  });
  /** A turn that stopped at its time limit goes on from where it stopped. */
  protected readonly retryLabel = computed(() =>
    stoppedAtTimeLimit(this.run()?.failureClass) ? 'Continue' : 'Try again',
  );

  protected readonly failureLabel = computed(() => failureClassLabel(this.run()?.failureClass));
  /** It failed before any of its work left the runner. */
  protected readonly nothingPushed = computed(() => {
    const run = this.run();
    const writable = run?.repositories.filter((repo) => !repo.readOnly) ?? [];
    return !this.active() && writable.length > 0 && writable.every((repo) => !repo.pushed);
  });

  protected readonly day = formatDay;
  protected readonly count = plural;
  protected readonly busy = signal(false);
  private readonly retryKey = new SubmissionKey();

  constructor() {
    // `runs/:runId`, or an address under another conversation: to the run under its own.
    effect(() => {
      const run = this.run();
      if (!run || run.conversationId === this.conversationId()) return;
      untracked(
        () =>
          void this.router.navigate(
            ['/c', this.companyId(), 'conversations', run.conversationId, 'runs', run.id],
            { replaceUrl: true },
          ),
      );
    });
    // Once it is over, its conversation says whether it may be tried again, and what it opened.
    let was = false;
    effect(() => {
      const active = this.active();
      if (was && !active) untracked(() => this.conversationRes.reload());
      was = active;
    });
    effect((onCleanup) => {
      if (!this.active()) return;
      const clock = setInterval(() => this.now.set(Date.now()), CLOCK_MS);
      onCleanup(() => clearInterval(clock));
    });
  }

  protected askAssistant(): void {
    void this.router.navigate(['/c', this.companyId(), 'assistant'], {
      queryParams: { review: this.runId() },
    });
  }

  protected async cancel(): Promise<void> {
    const companyId = this.current.id();
    if (!companyId || this.busy()) return;
    this.busy.set(true);
    try {
      this.runRes.set(await this.api.invoke(cancelRun, { companyId, runId: this.runId() }));
      this.notify.success('Cancelling the run');
    } catch (error) {
      this.notify.error("Couldn't cancel the run", error);
    } finally {
      this.busy.set(false);
    }
  }

  protected async retry(): Promise<void> {
    const conversationId = this.conversation()?.id;
    const companyId = this.current.id();
    if (!companyId || !conversationId || this.busy()) return;
    this.busy.set(true);
    try {
      const where = { companyId, conversationId };
      await submitWithKey(this.retryKey, { ...where, turn: this.runId() }, (key) =>
        this.api.invoke(retryConversation, { ...where, 'Idempotency-Key': key }),
      );
      await this.router.navigate(['/c', companyId, 'conversations', conversationId]);
    } catch (error) {
      this.notify.error("Couldn't try it again", error);
    } finally {
      this.busy.set(false);
    }
  }
}
