import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  resource,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideExternalLink,
  lucideMessageSquare,
  lucideMessagesSquare,
  lucidePencil,
  lucidePlay,
  lucideTrash2,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { getAgentTest, markAgentTest } from '../../../api/generated/functions';
import type {
  AgentTest,
  AgentTestCase,
  AgentTestMark,
  AgentTestResult,
  AgentTestWrite,
} from '../../../api/generated/models';
import { problemMessage, toProblem } from '../../../api/problem';
import { pollWhileVisible } from '../../../core/polling';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { Markdown } from '../../../shared/markdown';
import { ActionsMenu, type MenuAction } from '../../../shared/place/actions-menu';
import { Fold } from '../../../shared/place/fold';
import { Notice } from '../../../shared/place/notice';
import { THING } from '../../../shared/place/thing-page';
import { failureClassLabel, formatDuration, LiveDot } from '../../../shared/run-status';
import { Segmented } from '../../../shared/segmented';
import { Time } from '../../../shared/time';
import {
  caseFactsText,
  partsText,
  TEST_MARKS,
  testEnded,
  writeContent,
  writeTitle,
} from './agent-test-view';

/** How often a test that has not ended is read again. */
const POLL_MS = 5_000;

const SIDES = [
  { value: 'before', label: 'Before' },
  { value: 'after', label: 'This test' },
];

/** What the menu of a case asks of the list it is in. */
export type TestCaseAction = 'run-test-case' | 'edit-test-case' | 'delete-test-case';

/**
 * One test case of an agent, opened from the list (ADR-0138): what starts it, and the result of its
 * latest test beside the old one (`getAgentTest`): what the turn answered, wrote and made. Side by
 * side where there is room, else one of the two. Tinfirm compares nothing: the tester judges the new
 * one Better, Same or Worse, and may take the mark back. "Before" is the first turn of the
 * conversation the case came from, or for a written case the tester's test before this one. Only who
 * ran a test reads its result.
 *
 * Its links open a new tab: it also opens in the editor, whose change is not saved.
 */
@Component({
  selector: 'app-agent-test-case',
  imports: [
    NgTemplateOutlet,
    RouterLink,
    NgIcon,
    HlmButton,
    HlmSpinner,
    ActionsMenu,
    Fold,
    ListSkeleton,
    LiveDot,
    Markdown,
    Notice,
    Segmented,
    ...THING,
    Time,
  ],
  providers: [
    provideIcons({
      lucideExternalLink,
      lucideMessageSquare,
      lucideMessagesSquare,
      lucidePencil,
      lucidePlay,
      lucideTrash2,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 min-w-0 flex-1 flex-col', 'data-testid': 'test-comparison' },
  template: `
    @let c = comparison();
    <app-thing-page
      backLabel="the test cases"
      [heading]="testCase()?.name ?? c?.test?.caseName ?? 'Test case'"
      [back]="back()"
      [backQuery]="{ caseId: null, testId: null }"
      [beside]="beside()"
    >
      <span thingState class="truncate" data-testid="test-case-source">{{ facts() }}</span>
      <app-actions-menu
        thingActions
        testId="test-case-menu"
        [heading]="testCase()?.name ?? ''"
        [actions]="actions()"
        [busy]="running()"
        (picked)="onAction($event)"
      />

      @if (request(); as text) {
        <app-fold
          class="border-b"
          name="What started it"
          icon="lucideMessageSquare"
          data-testid="test-case-request"
          [value]="text"
          [(open)]="whole"
        >
          <p
            class="max-h-72 overflow-y-auto text-sm break-words whitespace-pre-wrap"
            tabindex="0"
            data-testid="comparison-request"
            [textContent]="text"
          ></p>
        </app-fold>
      }

      @if (c) {
        <div class="border-b px-4 py-2.5 @2xl:hidden">
          <app-segmented
            inputId="comparison-side"
            label="Which result to show"
            [options]="sides"
            [(value)]="side"
          />
        </div>
        <div class="grid min-w-0 @2xl:min-h-full @2xl:grid-cols-2 @2xl:divide-x">
          <section
            class="min-w-0 px-4 py-4 @2xl:px-5"
            aria-labelledby="comparison-before"
            data-testid="comparison-before"
            [class.@max-2xl:hidden]="side() !== 'before'"
          >
            <h2 class="text-sm font-bold @max-2xl:sr-only @2xl:pb-3" id="comparison-before">
              Before
            </h2>
            @if (c.before; as before) {
              <ng-container
                [ngTemplateOutlet]="result"
                [ngTemplateOutletContext]="{ $implicit: before }"
              />
            } @else {
              <p class="text-muted-foreground text-sm text-pretty" data-testid="no-before">
                Nothing to compare with yet. The next test of this case shows this one here.
              </p>
            }
          </section>
          <section
            class="min-w-0 px-4 py-4 @2xl:px-5"
            aria-labelledby="comparison-after"
            data-testid="comparison-after"
            [class.@max-2xl:hidden]="side() !== 'after'"
          >
            <h2 class="text-sm font-bold @max-2xl:sr-only @2xl:pb-3" id="comparison-after">
              This test
            </h2>
            <ng-container
              [ngTemplateOutlet]="result"
              [ngTemplateOutletContext]="{ $implicit: c.after }"
            />
          </section>
        </div>
      } @else if (loadError(); as message) {
        <p
          class="text-destructive p-4 text-sm @2xl:px-5"
          role="alert"
          data-testid="comparison-error"
        >
          {{ message }}
        </p>
      } @else if (shownTest()) {
        <app-list-skeleton class="block p-4" [rows]="3" />
      } @else if (testCase(); as own) {
        <p
          class="text-muted-foreground px-4 py-4 text-sm text-pretty @2xl:px-5"
          data-testid="no-result"
        >
          @if (own.latestTest; as t) {
            {{ t.testerName ?? 'Someone else' }} ran its last test, and only they read the result.
            Run it yourself to compare.
          } @else {
            Not run yet. A test reads with your accounts and writes nothing outside Tinfirm: what it
            would write is listed here, beside what it did before.
          }
        </p>
      }

      @if (c && ended()) {
        <div
          thingFoot
          class="flex w-full min-w-0 flex-wrap items-center gap-x-4 gap-y-2"
          role="group"
          aria-label="Your judgement of this test"
        >
          <span class="flex min-w-0 flex-col text-sm font-semibold max-md:w-full">
            Is this test better than before?
            @if (c.test.mark) {
              <span class="text-muted-foreground text-xs font-normal" data-testid="mark-hint">
                Everyone who edits the agent sees it. Press it again to take it back.
              </span>
            }
          </span>
          <span class="flex gap-2 max-md:w-full">
            @for (m of marks; track m.value) {
              <button
                hlmBtn
                variant="outline"
                type="button"
                class="aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary max-md:h-11 max-md:flex-1"
                [attr.data-testid]="'mark-' + m.value"
                [attr.aria-pressed]="c.test.mark === m.value"
                [disabled]="marking()"
                (click)="mark(c.test, m.value)"
              >
                {{ m.label }}
              </button>
            }
          </span>
          @if (markError(); as message) {
            <p class="text-destructive w-full text-xs" role="alert">{{ message }}</p>
          }
        </div>
      } @else if (testCase() && !shownTest()) {
        <div thingFoot class="flex w-full items-center gap-3">
          <span class="text-muted-foreground min-w-0 flex-1 text-[0.8125rem] text-pretty">
            One turn, paid like your conversations
          </span>
          <button
            hlmBtn
            type="button"
            class="max-md:h-11"
            data-testid="run-test-case-now"
            [disabled]="running()"
            (click)="acted.emit('run-test-case')"
          >
            @if (running()) {
              <hlm-spinner aria-hidden="true" />
            } @else {
              <ng-icon name="lucidePlay" aria-hidden="true" />
            }
            Run it
          </button>
        </div>
      }
    </app-thing-page>

    <ng-template #result let-r>
      <div class="flex flex-col gap-4">
        <p class="text-muted-foreground flex items-start gap-3 text-[0.8125rem] leading-5">
          <span class="min-w-0 flex-1">
            {{ ranText(r) }}<app-time [value]="r.at" />
            @if (r.durationSeconds !== null && r.durationSeconds !== undefined) {
              · {{ duration(r.durationSeconds) }}
            }
          </span>
          @if (r.conversationId) {
            <a
              class="text-primary focus-visible:ring-ring/50 shrink-0 rounded-sm font-semibold outline-none hover:underline focus-visible:ring-3"
              target="_blank"
              data-testid="result-conversation"
              [routerLink]="['/c', companyId(), 'conversations', r.conversationId]"
              >Open it<span class="sr-only"> (its conversation, in a new tab)</span></a
            >
          }
        </p>
        @switch (r.state) {
          @case ('RUNNING') {
            <p class="flex items-center gap-2 text-sm" role="status" data-testid="result-running">
              <app-live-dot /> It still runs. The result shows here when it ends.
            </p>
          }
          @case ('WAITING') {
            <app-notice
              brief
              tone="human"
              heading="It waits for you"
              role="status"
              data-testid="result-waiting"
            >
              Answer it in its conversation, and it goes on.
              @if (r.conversationId) {
                <a
                  noticeAction
                  hlmBtn
                  variant="outline"
                  size="sm"
                  target="_blank"
                  data-testid="answer-test"
                  [routerLink]="['/c', companyId(), 'conversations', r.conversationId]"
                >
                  Answer it<span class="sr-only"> (opens in a new tab)</span>
                </a>
              }
            </app-notice>
          }
          @case ('FAILED') {
            <p class="text-destructive text-sm" data-testid="result-problem">
              Failed{{ problemText(r) }}
            </p>
          }
          @case ('CANCELLED') {
            <p class="text-muted-foreground text-sm" data-testid="result-problem">Cancelled.</p>
          }
        }
        <div class="flex min-w-0 flex-col gap-1">
          <h3 class="text-muted-foreground text-[0.8125rem] font-semibold">What it answered</h3>
          @if (r.answer) {
            <app-markdown class="text-sm" data-testid="result-answer" [text]="r.answer" />
          } @else {
            <p class="text-muted-foreground text-sm" data-testid="result-answer">Nothing.</p>
          }
        </div>
        <div class="flex min-w-0 flex-col gap-2">
          <h3 class="text-muted-foreground text-[0.8125rem] font-semibold">
            {{ writesHeading(r) }}
            @if (r.writesKnown && r.writes.length > 0) {
              <span class="ms-1 font-mono text-xs font-medium">{{ r.writes.length }}</span>
            }
          </h3>
          @if (!r.writesKnown) {
            <p class="text-muted-foreground text-sm text-pretty" data-testid="writes-unknown">
              Not known any more: Tinfirm keeps the record of a turn’s tool calls for a few days
              only.
            </p>
          } @else {
            <ol class="flex min-w-0 flex-col gap-2">
              @for (w of r.writes; track $index) {
                <li
                  class="flex min-w-0 flex-col gap-1.5 rounded-[14px] border px-3 py-2.5"
                  data-testid="result-write"
                >
                  <span class="text-[0.8125rem] font-semibold break-words">{{ titleOf(w) }}</span>
                  @if (contentOf(w); as text) {
                    <pre
                      class="text-muted-foreground max-h-64 overflow-auto font-mono text-xs break-words whitespace-pre-wrap"
                      tabindex="0"
                      [attr.aria-label]="'What would have been sent: ' + titleOf(w)"
                      >{{ text }}</pre>
                  }
                </li>
              } @empty {
                <li class="text-muted-foreground text-sm">Nothing.</li>
              }
            </ol>
          }
        </div>
        @if (r.outputs.length > 0) {
          <div class="flex min-w-0 flex-col gap-1">
            <h3 class="text-muted-foreground text-[0.8125rem] font-semibold">What it made</h3>
            <ul class="flex min-w-0 flex-col gap-1">
              @for (o of r.outputs; track $index) {
                <li class="text-sm break-words" data-testid="result-output">
                  @if (o.url) {
                    <a
                      class="underline underline-offset-[3px]"
                      target="_blank"
                      rel="noopener noreferrer"
                      [href]="o.url"
                      >{{ o.title }}<span class="sr-only"> (opens in a new tab)</span></a
                    >
                  } @else {
                    {{ o.title }}
                  }
                </li>
              }
            </ul>
          </div>
        }
      </div>
    </ng-template>
  `,
})
export class AgentTestCaseView {
  private readonly api = inject(Api);

  readonly companyId = input.required<string>();
  readonly agentId = input.required<string>();
  /** The case, once the list knows it: a link may name a test whose case was deleted since. */
  readonly testCase = input<AgentTestCase | null>(null);
  /** The test the address names, where it is not the case's latest. */
  readonly testId = input<string | null>(null);
  /** The list's own address: the way back, and what closes it beside the list. */
  readonly back = input.required<readonly unknown[]>();
  readonly beside = input(false);
  /** The list starts a test. */
  readonly running = input(false);

  /** The test as its mark or its end left it. */
  readonly changed = output<AgentTest>();
  readonly acted = output<TestCaseAction>();

  protected readonly sides = SIDES;
  protected readonly marks = TEST_MARKS;
  protected readonly titleOf = writeTitle;
  protected readonly contentOf = writeContent;
  protected readonly side = signal('after');
  /** What started it is read whole; of another case it folds again. */
  protected readonly whole = linkedSignal<string | undefined, boolean>({
    source: () => this.testCase()?.id,
    computation: () => false,
  });
  protected readonly marking = signal(false);
  protected readonly markError = signal<string | null>(null);

  /** The test whose result shows: nobody but its tester reads one. */
  protected readonly shownTest = computed(() => {
    const latest = this.testCase()?.latestTest;
    return this.testId() ?? (latest?.mine ? latest.id : null);
  });
  private readonly read = resource({
    params: () => {
      const testId = this.shownTest();
      return testId ? { companyId: this.companyId(), agentId: this.agentId(), testId } : undefined;
    },
    loader: async ({ params }) => {
      const result = await this.api.invoke(getAgentTest, params);
      this.markError.set(null);
      this.changed.emit(result.test);
      return result;
    },
  });
  protected readonly comparison = computed(() => {
    const read = this.read.hasValue() ? this.read.value() : undefined;
    return read && read.test.id === this.shownTest() ? read : null;
  });
  protected readonly ended = computed(() => {
    const c = this.comparison();
    return !!c && testEnded(c.test.state);
  });
  protected readonly loadError = computed(() => {
    const error = this.read.error();
    if (!error) return null;
    return toProblem(error).status === 404
      ? 'This test is gone, or someone else ran it: only its tester reads a test’s result.'
      : `Couldn't load the results: ${problemMessage(error)}`;
  });
  protected readonly request = computed(
    () => this.testCase()?.request ?? this.comparison()?.request ?? '',
  );
  protected readonly facts = computed(() => {
    const own = this.testCase();
    return own ? caseFactsText(own) : '';
  });

  protected readonly actions = computed<MenuAction[]>(() => {
    const own = this.testCase();
    if (!own) return [];
    return [
      {
        id: 'run-test-case',
        label: own.latestTest ? 'Run it again' : 'Run it',
        note: 'One turn, paid like your conversations',
        icon: 'lucidePlay',
      },
      {
        id: 'edit-test-case',
        label: own.source === 'WRITTEN' ? 'Change it' : 'Change its name',
        icon: 'lucidePencil',
      },
      ...(own.conversationId
        ? [
            {
              id: 'open-source',
              label: 'Open the conversation it came from',
              icon: 'lucideMessagesSquare',
            },
          ]
        : []),
      {
        id: 'delete-test-case',
        label: 'Delete the test case…',
        icon: 'lucideTrash2',
        danger: true,
      },
    ];
  });

  constructor() {
    pollWhileVisible(() => {
      if (this.comparison() && !this.ended() && !this.read.isLoading()) this.read.reload();
    }, POLL_MS);
  }

  protected onAction(id: string): void {
    if (id !== 'open-source') {
      this.acted.emit(id as TestCaseAction);
      return;
    }
    const conversationId = this.testCase()?.conversationId;
    if (conversationId) {
      window.open(`/c/${this.companyId()}/conversations/${conversationId}`, '_blank', 'noopener');
    }
  }

  /** "Version 4 with other instructions, 2 hours ago"; a conversation says only when. */
  protected ranText(r: AgentTestResult): string {
    if (r.version == null) return 'The conversation it was saved from, ';
    const parts = partsText(r.changed);
    return `Version ${r.version}${parts ? ` with other ${parts}` : ''}, `;
  }

  protected problemText(r: AgentTestResult): string {
    const problem = failureClassLabel(r.problem) ?? r.problem;
    return problem ? `: ${problem}` : '.';
  }

  protected writesHeading(r: AgentTestResult): string {
    // A test holds every write; a conversation made its own, unless it was in shadow mode.
    const held =
      r.writes.length > 0 ? r.writes.every((w: AgentTestWrite) => w.held) : r.version != null;
    return held ? 'What it would have written' : 'What it wrote';
  }

  protected duration(seconds: number): string {
    return formatDuration(seconds * 1000);
  }

  /** Judges the test; the same mark again takes it back. */
  protected async mark(test: AgentTest, mark: AgentTestMark): Promise<void> {
    if (this.marking()) return;
    this.marking.set(true);
    this.markError.set(null);
    try {
      const marked = await this.api.invoke(markAgentTest, {
        companyId: this.companyId(),
        agentId: this.agentId(),
        testId: test.id,
        body: { mark: test.mark === mark ? null : mark },
      });
      this.read.update((c) => (c && c.test.id === marked.id ? { ...c, test: marked } : c));
      this.changed.emit(marked);
    } catch (error) {
      this.markError.set(problemMessage(error));
    } finally {
      this.marking.set(false);
    }
  }
}
