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
  lucideCircleAlert,
  lucideColumns2,
  lucideExternalLink,
  lucidePencil,
  lucidePlay,
  lucidePlus,
  lucideTrash2,
} from '@ng-icons/lucide';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmAlertDialogImports } from '@spartan-ng/helm/alert-dialog';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import {
  deleteAgentTestCase,
  listAgentTestCases,
  startAgentTests,
} from '../../../api/generated/functions';
import type { AgentTest, AgentTestCase, AgentTestChange } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { Notify } from '../../../core/notify';
import { pollWhileVisible } from '../../../core/polling';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { LiveDot } from '../../../shared/run-status';
import { Time } from '../../../shared/time';
import { AgentTestCaseDialog, type TestCaseEdit } from './agent-test-case-dialog';
import { AgentTestComparisonDialog } from './agent-test-comparison';
import {
  caseSourceText,
  partsOf,
  partsText,
  TEST_MARK_LABELS,
  testedText,
  testEnded,
  testStateText,
} from './agent-test-view';

/** How often the cases are read again while one of their latest tests runs. */
const POLL_MS = 5_000;

/**
 * The test cases of an agent (ADR-0138): picked and run, each with its latest test and how its
 * tester judged it, and the comparison of a test's result with the old one. On the page of the
 * cases (`manage`) they are also written, renamed and deleted there; in the editor they run on
 * the change that is not saved yet (`change`), which `check` validates first.
 *
 * Each picked case is one turn, which its tester's budget or subscription pays, so none is picked
 * until the person picks it, and the button says how many it starts. While a latest test runs, the
 * list is read again every few seconds.
 */
@Component({
  selector: 'app-agent-test-cases',
  imports: [
    RouterLink,
    NgIcon,
    HlmAlertImports,
    HlmAlertDialogImports,
    HlmButton,
    HlmSpinner,
    AgentTestCaseDialog,
    AgentTestComparisonDialog,
    ErrorState,
    ListSkeleton,
    LiveDot,
    Time,
  ],
  providers: [
    provideIcons({
      lucideCircleAlert,
      lucideColumns2,
      lucideExternalLink,
      lucidePencil,
      lucidePlay,
      lucidePlus,
      lucideTrash2,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0', 'data-testid': 'test-cases' },
  template: `
    @if (listed.error() && !listed.hasValue()) {
      <app-error-state
        [error]="listed.error()"
        heading="Couldn't load the test cases"
        (retry)="listed.reload()"
      />
    } @else if (!listed.hasValue()) {
      <app-list-skeleton [rows]="3" />
    } @else {
      <div class="flex min-w-0 flex-col gap-3">
        <div class="flex flex-wrap items-center gap-2">
          @if (cases().length > 1) {
            <label class="flex min-h-8 items-center gap-2 pe-2 text-sm font-medium max-sm:min-h-11">
              <input
                type="checkbox"
                class="accent-primary size-4 shrink-0"
                data-testid="pick-all"
                [checked]="picked().length === cases().length"
                [indeterminate]="picked().length > 0 && picked().length < cases().length"
                (change)="pickAll($any($event.target).checked)"
              />
              Pick all {{ cases().length }}
            </label>
          }
          @if (cases().length > 0) {
            <button
              hlmBtn
              size="sm"
              type="button"
              class="max-sm:h-11"
              data-testid="run-tests"
              [disabled]="starting() || picked().length === 0"
              (click)="run()"
            >
              @if (starting()) {
                <hlm-spinner aria-hidden="true" />
              } @else {
                <ng-icon name="lucidePlay" aria-hidden="true" />
              }
              {{ runLabel() }}
            </button>
          }
          @if (manage()) {
            <button
              hlmBtn
              variant="outline"
              size="sm"
              type="button"
              class="ms-auto max-sm:h-11"
              data-testid="add-test-case"
              [disabled]="full()"
              [title]="full() ? 'An agent has at most ' + limit() + ' test cases' : ''"
              (click)="edit.set({ kind: 'new' })"
            >
              <ng-icon name="lucidePlus" aria-hidden="true" />
              Write a test case
            </button>
          }
        </div>
        @if (cases().length > 0) {
          <p class="text-muted-foreground text-xs text-pretty" data-testid="test-runs-on">
            {{ runsOn() }} Each case is one turn, with your accounts, and paid like your own
            conversations.
          </p>
        }
        @if (startError(); as message) {
          <div hlmAlert variant="destructive" role="alert" data-testid="tests-error">
            <ng-icon name="lucideCircleAlert" aria-hidden="true" />
            <p hlmAlertDescription>{{ message }}</p>
          </div>
        }

        @if (cases().length === 0) {
          <div
            class="text-muted-foreground flex flex-col gap-1 rounded-xl border border-dashed px-4 py-5 text-sm text-pretty"
            data-testid="no-test-cases"
          >
            <p class="text-foreground font-semibold">No test cases yet</p>
            <p>
              Open a conversation of {{ agentName() }} that shows what it should handle, and pick
              “Save as a test case” in its menu.
              @if (manage()) {
                Or write a request here.
              }
            </p>
          </div>
        } @else {
          <ul class="bg-card m-0 flex min-w-0 list-none flex-col divide-y rounded-xl border p-0">
            @for (c of cases(); track c.id) {
              <li
                class="flex min-w-0 flex-col gap-2 px-3 py-3 sm:px-4"
                data-testid="test-case"
                [attr.data-case]="c.id"
              >
                <div class="flex min-w-0 items-start gap-3">
                  <input
                    type="checkbox"
                    class="accent-primary mt-0.5 size-4 shrink-0"
                    [id]="'pick-' + c.id"
                    [checked]="isPicked(c.id)"
                    [attr.aria-describedby]="'case-' + c.id"
                    (change)="pick(c.id, $any($event.target).checked)"
                  />
                  <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                    <label
                      class="text-sm font-semibold break-words"
                      data-testid="test-case-name"
                      [attr.for]="'pick-' + c.id"
                      >{{ c.name }}</label
                    >
                    <p
                      class="text-muted-foreground line-clamp-2 text-sm break-words"
                      data-testid="test-case-request"
                      [id]="'case-' + c.id"
                      [title]="c.request"
                    >
                      {{ c.request }}
                    </p>
                    <p
                      class="text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs"
                      data-testid="test-case-source"
                    >
                      @if (c.conversationId) {
                        <a
                          class="underline underline-offset-[3px]"
                          target="_blank"
                          [routerLink]="['/c', companyId(), 'conversations', c.conversationId]"
                          >{{ sourceOf(c) }}<span class="sr-only"> (opens in a new tab)</span></a
                        >
                      } @else {
                        <span>{{ sourceOf(c) }}</span>
                      }
                      @if (c.subject; as s) {
                        <span>· {{ s.key }}</span>
                      }
                      @if (c.attachments > 0) {
                        <span
                          >· its
                          {{ c.attachments === 1 ? 'file is' : c.attachments + ' files are' }} not
                          part of a test</span
                        >
                      }
                    </p>
                  </div>
                  @if (manage()) {
                    <div class="flex shrink-0 items-center">
                      <button
                        hlmBtn
                        variant="ghost"
                        size="icon-sm"
                        type="button"
                        class="text-muted-foreground max-sm:size-11"
                        data-testid="edit-test-case"
                        [attr.aria-label]="'Change ' + c.name"
                        title="Change"
                        (click)="edit.set({ kind: 'change', testCase: c })"
                      >
                        <ng-icon name="lucidePencil" aria-hidden="true" />
                      </button>
                      <button
                        hlmBtn
                        variant="ghost"
                        size="icon-sm"
                        type="button"
                        class="text-muted-foreground max-sm:size-11"
                        data-testid="delete-test-case"
                        [attr.aria-label]="'Delete ' + c.name"
                        title="Delete"
                        (click)="askDelete(c)"
                      >
                        <ng-icon name="lucideTrash2" aria-hidden="true" />
                      </button>
                    </div>
                  }
                </div>
                @if (c.latestTest; as t) {
                  <div
                    class="ms-7 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 text-xs"
                    data-testid="latest-test"
                    [attr.data-state]="t.state"
                    [attr.data-mark]="t.mark ?? ''"
                  >
                    <span
                      class="inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 font-semibold"
                      [class]="toneOf(t)"
                    >
                      @if (t.state === 'RUNNING') {
                        <app-live-dot />
                      }
                      {{ stateOf(t) }}
                    </span>
                    @if (t.mark) {
                      <span class="font-semibold" data-testid="test-mark">{{ markOf(t) }}</span>
                    }
                    <span class="text-muted-foreground min-w-0 break-words">
                      {{ ranOf(t) }} · <app-time [value]="t.createdAt" />
                      @if (!t.mine && t.testerName) {
                        · by {{ t.testerName }}
                      }
                    </span>
                    @if (t.mine) {
                      @if (t.state === 'WAITING') {
                        <a
                          hlmBtn
                          variant="outline"
                          size="sm"
                          target="_blank"
                          class="max-sm:h-11"
                          data-testid="answer-test"
                          [routerLink]="['/c', companyId(), 'conversations', t.id]"
                        >
                          <ng-icon name="lucideExternalLink" aria-hidden="true" />
                          Answer it<span class="sr-only"> (opens in a new tab)</span>
                        </a>
                      } @else if (endedOf(t)) {
                        <button
                          hlmBtn
                          variant="outline"
                          size="sm"
                          type="button"
                          class="max-sm:h-11"
                          data-testid="compare-test"
                          (click)="shown.set(t.id)"
                        >
                          <ng-icon name="lucideColumns2" aria-hidden="true" />
                          {{ t.mark ? 'Compare again' : 'Compare' }}
                        </button>
                      }
                    }
                  </div>
                }
              </li>
            }
          </ul>
        }
      </div>
    }

    <app-agent-test-case-dialog
      [companyId]="companyId()"
      [agentId]="agentId()"
      [agentName]="agentName()"
      [edit]="edit()"
      (saved)="onSaved()"
      (closed)="edit.set(null)"
    />
    <app-agent-test-comparison
      [companyId]="companyId()"
      [agentId]="agentId()"
      [testId]="shown()"
      (changed)="onTest($event)"
      (closed)="close()"
    />
    <hlm-alert-dialog [state]="deleting() ? 'open' : 'closed'" (closed)="deleting.set(null)">
      <hlm-alert-dialog-content *hlmAlertDialogPortal="let ctx">
        <hlm-alert-dialog-header>
          <h2 hlmAlertDialogTitle>Delete the test case “{{ deleting()?.name }}”?</h2>
          <p hlmAlertDialogDescription>
            Its tests leave the list with it, and one that still runs is cancelled. The conversation
            it was saved from stays.
          </p>
        </hlm-alert-dialog-header>
        @if (deleteError(); as message) {
          <div hlmAlert variant="destructive" role="alert">
            <ng-icon name="lucideCircleAlert" aria-hidden="true" />
            <p hlmAlertDescription>{{ message }}</p>
          </div>
        }
        <hlm-alert-dialog-footer>
          <button hlmAlertDialogCancel [disabled]="busy()">Keep it</button>
          <button
            hlmAlertDialogAction
            variant="destructive"
            data-testid="confirm-delete-test-case"
            [disabled]="busy()"
            (click)="remove()"
          >
            @if (busy()) {
              <hlm-spinner aria-hidden="true" />
            }
            Delete
          </button>
        </hlm-alert-dialog-footer>
      </hlm-alert-dialog-content>
    </hlm-alert-dialog>
  `,
})
export class AgentTestCases {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  readonly companyId = input.required<string>();
  readonly agentId = input.required<string>();
  readonly agentName = input.required<string>();
  /** The agent's saved version, which the tests run or change. */
  readonly version = input.required<number>();
  /** The editor's change that is not saved: the tests run with it. Null for the agent as it is. */
  readonly change = input<AgentTestChange | null>(null);
  /** Checks the editor's fields before a start; false keeps it from starting. */
  readonly check = input<(() => boolean) | null>(null);
  /** Cases are written, renamed and deleted here. */
  readonly manage = input(false);
  /** A test whose comparison is open from the start (a link from its conversation). */
  readonly test = input<string | null>(null);

  readonly testClosed = output<void>();

  protected readonly edit = signal<TestCaseEdit | null>(null);
  protected readonly shown = linkedSignal(() => this.test());
  protected readonly deleting = signal<AgentTestCase | null>(null);
  protected readonly deleteError = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly starting = signal(false);
  protected readonly startError = signal<string | null>(null);
  private readonly pickedIds = signal<ReadonlySet<string>>(new Set());

  protected readonly listed = resource({
    params: () => ({ companyId: this.companyId(), agentId: this.agentId() }),
    loader: ({ params }) => this.api.invoke(listAgentTestCases, params),
  });
  protected readonly cases = computed<readonly AgentTestCase[]>(() =>
    this.listed.hasValue() ? (this.listed.value()?.items ?? []) : [],
  );
  protected readonly limit = computed(() =>
    this.listed.hasValue() ? (this.listed.value()?.limit ?? 0) : 0,
  );
  protected readonly full = computed(() => this.cases().length >= this.limit());
  /** In the list's order, and only those that are still in it. */
  protected readonly picked = computed(() =>
    this.cases()
      .filter((c) => this.pickedIds().has(c.id))
      .map((c) => c.id),
  );
  protected readonly runLabel = computed(() => {
    const count = this.picked().length;
    if (count === 0) return 'Run';
    return count === 1 ? 'Run 1 case' : `Run ${count} cases`;
  });
  protected readonly runsOn = computed(() => {
    const parts = partsText(partsOf(this.change()));
    if (parts)
      return `Runs on your unsaved change of the ${parts}, over version ${this.version()}.`;
    return `Runs on ${this.agentName()} as it is saved, version ${this.version()}.`;
  });

  protected readonly sourceOf = caseSourceText;
  protected readonly stateOf = testStateText;
  protected readonly endedOf = (t: AgentTest) => testEnded(t.state);
  protected readonly markOf = (t: AgentTest) => (t.mark ? TEST_MARK_LABELS[t.mark] : '');
  protected readonly ranOf = (t: AgentTest) => testedText(t.version, t.changed);

  constructor() {
    pollWhileVisible(() => {
      const waits = this.cases().some((c) => c.latestTest && !testEnded(c.latestTest.state));
      if (waits && !this.listed.isLoading()) this.listed.reload();
    }, POLL_MS);
  }

  protected toneOf(t: AgentTest): string {
    switch (t.state) {
      case 'RUNNING':
        return 'bg-primary/10 text-primary';
      case 'WAITING':
        return t.mine ? 'bg-human-soft text-human' : 'bg-muted text-muted-foreground';
      case 'FAILED':
        return 'bg-destructive/10 text-destructive';
      default:
        return 'bg-muted text-muted-foreground';
    }
  }

  protected isPicked(id: string): boolean {
    return this.pickedIds().has(id);
  }

  protected pick(id: string, on: boolean): void {
    this.pickedIds.update((ids) => {
      const next = new Set(ids);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  protected pickAll(on: boolean): void {
    this.pickedIds.set(new Set(on ? this.cases().map((c) => c.id) : []));
  }

  protected async run(): Promise<void> {
    const caseIds = this.picked();
    if (this.starting() || caseIds.length === 0) return;
    this.startError.set(null);
    if (this.check()?.() === false) return;
    this.starting.set(true);
    try {
      const batch = await this.api.invoke(startAgentTests, {
        companyId: this.companyId(),
        agentId: this.agentId(),
        body: { caseIds, change: this.change() },
      });
      const started = new Map(batch.tests.map((t) => [t.caseId, t]));
      this.listed.update((list) =>
        list
          ? {
              ...list,
              items: list.items.map((c) => ({
                ...c,
                latestTest: started.get(c.id) ?? c.latestTest,
              })),
            }
          : list,
      );
      this.pickedIds.set(new Set());
    } catch (error) {
      this.startError.set(`Nothing was started. ${problemMessage(error)}`);
    } finally {
      this.starting.set(false);
    }
  }

  protected onSaved(): void {
    this.listed.reload();
  }

  /** What the comparison read or judged, on its case. */
  protected onTest(test: AgentTest): void {
    this.listed.update((list) =>
      list
        ? {
            ...list,
            items: list.items.map((c) =>
              c.latestTest?.id === test.id ? { ...c, latestTest: test } : c,
            ),
          }
        : list,
    );
  }

  protected close(): void {
    this.shown.set(null);
    this.testClosed.emit();
  }

  protected askDelete(testCase: AgentTestCase): void {
    this.deleteError.set(null);
    this.deleting.set(testCase);
  }

  protected async remove(): Promise<void> {
    const testCase = this.deleting();
    if (!testCase || this.busy()) return;
    this.busy.set(true);
    this.deleteError.set(null);
    try {
      await this.api.invoke(deleteAgentTestCase, {
        companyId: this.companyId(),
        agentId: this.agentId(),
        testCaseId: testCase.id,
      });
      this.deleting.set(null);
      this.pick(testCase.id, false);
      this.notify.success(`${testCase.name} deleted`);
      this.listed.reload();
    } catch (error) {
      this.deleteError.set(problemMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}
