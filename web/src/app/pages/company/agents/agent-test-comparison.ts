import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  resource,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideExternalLink } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { Api } from '../../../api/generated/api';
import { getAgentTest, markAgentTest } from '../../../api/generated/functions';
import type {
  AgentTest,
  AgentTestMark,
  AgentTestResult,
  AgentTestWrite,
} from '../../../api/generated/models';
import { problemMessage, toProblem } from '../../../api/problem';
import { pollWhileVisible } from '../../../core/polling';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { Markdown } from '../../../shared/markdown';
import { failureClassLabel, formatDuration, LiveDot } from '../../../shared/run-status';
import { Time } from '../../../shared/time';
import { TEST_MARKS, testedText, testEnded, writeContent, writeTitle } from './agent-test-view';

/** How often a test that has not ended is read again. */
const POLL_MS = 5_000;

/**
 * One test's result beside the old one (ADR-0138, `getAgentTest`): what the turn answered, what it
 * wrote and what it made, before and after, side by side from `md`. Tinfirm compares nothing: the
 * tester judges the new one Better, Same or Worse, and may take the mark back. "Before" is the
 * first turn of the conversation the case came from, or for a written case the tester's test
 * before this one.
 *
 * Its links open a new tab: the dialog also opens over the editor, whose change is not saved.
 */
@Component({
  selector: 'app-agent-test-comparison',
  imports: [
    NgTemplateOutlet,
    RouterLink,
    NgIcon,
    HlmButton,
    HlmDialogImports,
    ListSkeleton,
    LiveDot,
    Markdown,
    Time,
  ],
  providers: [provideIcons({ lucideExternalLink })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <hlm-dialog [state]="testId() ? 'open' : 'closed'" (closed)="closed.emit()">
      <hlm-dialog-content
        *hlmDialogPortal="let ctx"
        class="max-h-[92svh] overflow-y-auto sm:max-w-3xl lg:max-w-5xl"
        data-testid="test-comparison"
      >
        <hlm-dialog-header>
          <h2 hlmDialogTitle>{{ comparison()?.test?.caseName ?? 'The two results' }}</h2>
          <p hlmDialogDescription>
            What the agent did before, and what it did in this test. A test writes nothing outside
            Tinfirm. You judge the difference; Tinfirm does not.
          </p>
        </hlm-dialog-header>

        @if (comparison(); as c) {
          <section class="bg-muted flex min-w-0 flex-col gap-1 rounded-lg px-3 py-2.5">
            <h3 class="text-muted-foreground text-xs font-semibold">What started both</h3>
            <p
              class="max-h-32 overflow-y-auto text-sm break-words whitespace-pre-wrap"
              tabindex="0"
              data-testid="comparison-request"
              [textContent]="c.request"
            ></p>
          </section>

          <div class="grid min-w-0 gap-4 md:grid-cols-2">
            <section class="flex min-w-0 flex-col gap-2" data-testid="comparison-before">
              @if (c.before; as before) {
                <h3 class="text-sm font-bold">
                  Before
                  <span class="text-muted-foreground font-normal">{{ beforeText(before) }}</span>
                </h3>
                <ng-container
                  [ngTemplateOutlet]="result"
                  [ngTemplateOutletContext]="{ $implicit: before }"
                />
              } @else {
                <h3 class="text-sm font-bold">Before</h3>
                <p class="text-muted-foreground text-sm text-pretty" data-testid="no-before">
                  Nothing to compare with yet. The next test of this case shows this one here.
                </p>
              }
            </section>
            <section class="flex min-w-0 flex-col gap-2" data-testid="comparison-after">
              <h3 class="text-sm font-bold">
                This test
                <span class="text-muted-foreground font-normal">{{ afterText(c.after) }}</span>
              </h3>
              <ng-container
                [ngTemplateOutlet]="result"
                [ngTemplateOutletContext]="{ $implicit: c.after }"
              />
            </section>
          </div>

          @if (ended()) {
            <div
              class="bg-popover sticky -bottom-6 -mx-6 -mb-6 flex flex-wrap items-center gap-2 border-t px-6 py-3"
              role="group"
              aria-label="Your judgement of this test"
            >
              <span class="text-sm font-semibold">This test is</span>
              @for (m of marks; track m.value) {
                <button
                  hlmBtn
                  size="sm"
                  type="button"
                  [variant]="c.test.mark === m.value ? 'default' : 'outline'"
                  [attr.data-testid]="'mark-' + m.value"
                  [attr.aria-pressed]="c.test.mark === m.value"
                  [disabled]="marking()"
                  (click)="mark(c.test, m.value)"
                >
                  {{ m.label }}
                </button>
              }
              <span class="text-muted-foreground text-xs">
                @if (c.test.mark) {
                  Everyone who edits the agent sees your mark. Press it again to take it back.
                } @else {
                  than before
                }
              </span>
              @if (markError(); as message) {
                <p class="text-destructive w-full text-xs" role="alert">{{ message }}</p>
              }
            </div>
          }
        } @else if (loadError(); as message) {
          <p class="text-destructive text-sm" role="alert" data-testid="comparison-error">
            {{ message }}
          </p>
        } @else {
          <app-list-skeleton [rows]="3" />
        }
      </hlm-dialog-content>
    </hlm-dialog>

    <ng-template #result let-r>
      <p class="text-muted-foreground flex flex-wrap items-center gap-x-1.5 text-xs">
        <app-time [value]="r.at" />
        @if (r.durationSeconds !== null && r.durationSeconds !== undefined) {
          <span>· {{ duration(r.durationSeconds) }}</span>
        }
        @if (r.conversationId) {
          <span aria-hidden="true">·</span>
          <a
            class="text-foreground inline-flex items-center gap-1 font-semibold underline underline-offset-[3px]"
            target="_blank"
            data-testid="result-conversation"
            [routerLink]="['/c', companyId(), 'conversations', r.conversationId]"
            >Its conversation<ng-icon name="lucideExternalLink" size="12" aria-hidden="true" /><span
              class="sr-only"
            >
              (opens in a new tab)</span
            ></a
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
          <p class="text-sm font-medium" role="status" data-testid="result-waiting">
            It waits for you: open its conversation and answer there.
          </p>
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
      <div class="flex min-w-0 flex-col gap-1 rounded-lg border px-3 py-2.5">
        <h4 class="text-muted-foreground text-xs font-semibold">What it answered</h4>
        @if (r.answer) {
          <app-markdown
            class="max-h-96 overflow-y-auto text-sm"
            data-testid="result-answer"
            [text]="r.answer"
          />
        } @else {
          <p class="text-muted-foreground text-sm" data-testid="result-answer">Nothing.</p>
        }
      </div>
      <div class="flex min-w-0 flex-col gap-2 rounded-lg border px-3 py-2.5">
        <h4 class="text-muted-foreground text-xs font-semibold">
          {{ writesHeading(r) }}
        </h4>
        @if (!r.writesKnown) {
          <p class="text-muted-foreground text-sm text-pretty" data-testid="writes-unknown">
            Not known any more: Tinfirm keeps the record of a turn’s tool calls for a few days only.
          </p>
        } @else {
          <ol class="flex min-w-0 flex-col gap-2">
            @for (w of r.writes; track $index) {
              <li class="flex min-w-0 flex-col gap-1" data-testid="result-write">
                <span class="text-sm font-medium break-words">{{ titleOf(w) }}</span>
                @if (contentOf(w); as text) {
                  <pre
                    class="bg-muted max-h-48 overflow-auto rounded-md px-2.5 py-2 font-mono text-xs break-words whitespace-pre-wrap"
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
        <div class="flex min-w-0 flex-col gap-1 rounded-lg border px-3 py-2.5">
          <h4 class="text-muted-foreground text-xs font-semibold">What it made</h4>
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
    </ng-template>
  `,
})
export class AgentTestComparisonDialog {
  private readonly api = inject(Api);

  readonly companyId = input.required<string>();
  readonly agentId = input.required<string>();
  /** The test to show; null closes the dialog. */
  readonly testId = input<string | null>(null);

  readonly closed = output<void>();
  /** The test as its mark or its end left it. */
  readonly changed = output<AgentTest>();

  protected readonly marks = TEST_MARKS;
  protected readonly titleOf = writeTitle;
  protected readonly contentOf = writeContent;
  protected readonly marking = signal(false);
  protected readonly markError = signal<string | null>(null);

  private readonly read = resource({
    params: () => {
      const testId = this.testId();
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
    return read && read.test.id === this.testId() ? read : null;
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

  constructor() {
    pollWhileVisible(() => {
      if (this.comparison() && !this.ended() && !this.read.isLoading()) this.read.reload();
    }, POLL_MS);
  }

  protected beforeText(before: AgentTestResult): string {
    return before.version == null
      ? 'the conversation it was saved from'
      : testedText(before.version, before.changed).toLowerCase();
  }

  protected afterText(after: AgentTestResult): string {
    return testedText(after.version, after.changed).toLowerCase();
  }

  protected problemText(r: AgentTestResult): string {
    const problem = failureClassLabel(r.problem) ?? r.problem;
    return problem ? `: ${problem}` : '.';
  }

  protected writesHeading(r: AgentTestResult): string {
    const count = r.writesKnown ? ` (${r.writes.length})` : '';
    // A test holds every write; a conversation made its own, unless it was in shadow mode.
    const held =
      r.writes.length > 0 ? r.writes.every((w: AgentTestWrite) => w.held) : r.version != null;
    return `${held ? 'What it would have written' : 'What it wrote'}${count}`;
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
