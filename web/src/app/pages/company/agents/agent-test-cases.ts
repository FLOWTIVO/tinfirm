import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  resource,
  signal,
} from '@angular/core';
import { type Params, Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowLeft, lucideColumns2, lucidePlay, lucidePlus } from '@ng-icons/lucide';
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
import { mediaQuery, THREE_COLUMNS } from '../../../core/media-query';
import { Notify } from '../../../core/notify';
import { pollWhileVisible } from '../../../core/polling';
import { ConfirmDialog } from '../../../shared/confirm-dialog';
import { ErrorAlert } from '../../../shared/error-alert';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { Notice } from '../../../shared/place/notice';
import { ROWS } from '../../../shared/place/rows';
import { Time } from '../../../shared/time';
import { AgentTestCaseView, type TestCaseAction } from './agent-test-case';
import { AgentTestCaseDialog, type TestCaseEdit } from './agent-test-case-dialog';
import { caseSourceText, caseStand, partsOf, partsText, testEnded } from './agent-test-view';

/** How often the cases are read again while one of their latest tests runs. */
const POLL_MS = 5_000;

/**
 * The test cases of an agent (ADR-0138), a screen of its own: picked and run, each with how its
 * latest test stands, and beside the list the case that is open (`agent-test-case`), on a narrower
 * screen in its place. They run on the agent as it is saved, or with `trying` on the change its
 * editor did not save (`change`), which `check` validates first. The address names what is open:
 * `?caseId=`, or `?testId=` where a test's conversation links.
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
    HlmButton,
    HlmSpinner,
    AgentTestCaseDialog,
    AgentTestCaseView,
    ConfirmDialog,
    ErrorAlert,
    ErrorState,
    ListSkeleton,
    Notice,
    ...ROWS,
    Time,
  ],
  providers: [provideIcons({ lucideArrowLeft, lucideColumns2, lucidePlay, lucidePlus })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)]',
    '[class]': "beside() ? 'grid-cols-[22.5rem_minmax(0,1fr)]' : 'grid-cols-[minmax(0,1fr)]'",
    'data-testid': 'test-cases',
  },
  template: `
    <section
      class="flex min-h-0 min-w-0 flex-col [grid-area:1/1]"
      aria-labelledby="test-cases-title"
      [class]="
        beside()
          ? 'p-3'
          : 'bg-card overflow-clip md:m-3 md:rounded-[20px] md:border' +
            (opened() ? ' invisible' : '')
      "
    >
      <header
        class="flex min-h-15 shrink-0 items-center gap-2 px-1"
        [class.border-b]="!beside()"
        [class.md:px-2.5]="!beside()"
      >
        <a
          hlmBtn
          variant="ghost"
          size="icon"
          class="shrink-0 text-xl"
          data-testid="page-back"
          queryParamsHandling="merge"
          [attr.aria-label]="'Back to ' + backLabel()"
          [title]="backLabel()"
          [queryParams]="leave()"
          [routerLink]="back()"
        >
          <ng-icon name="lucideArrowLeft" aria-hidden="true" />
        </a>
        <div class="min-w-0 flex-1">
          <h1
            class="truncate text-base leading-[1.375rem] font-bold tracking-tight outline-none lg:text-[1.0625rem]"
            id="test-cases-title"
            tabindex="-1"
          >
            Test cases
          </h1>
          <p class="text-muted-foreground truncate text-[0.8125rem] leading-[1.125rem]">
            {{ agentName() }}, {{ trying() ? 'your unsaved change' : 'version ' + version() }}
          </p>
        </div>
        <button
          hlmBtn
          size="icon"
          type="button"
          class="shrink-0 text-xl"
          aria-label="New test case"
          data-testid="add-test-case"
          [variant]="beside() ? 'outline' : 'ghost'"
          [disabled]="full()"
          [title]="full() ? 'An agent has at most ' + limit() + ' test cases' : 'New test case'"
          (click)="edit.set({ kind: 'new' })"
        >
          <ng-icon name="lucidePlus" aria-hidden="true" />
        </button>
      </header>

      <div
        class="flex min-h-0 flex-1 flex-col"
        [class]="beside() ? 'bg-card mt-1 overflow-clip rounded-[20px] border' : ''"
      >
        <div class="@container min-h-0 flex-1 overflow-y-auto overscroll-contain">
          @if (trying() && !beside()) {
            <app-notice tone="agent" class="m-4 mb-2" data-testid="test-runs-on">
              {{ runsOn() }}
            </app-notice>
          }
          @if (listed.error() && !listed.hasValue()) {
            <app-error-state
              class="block p-4"
              [error]="listed.error()"
              heading="Couldn't load the test cases"
              (retry)="listed.reload()"
            />
          } @else if (!listed.hasValue()) {
            <app-list-skeleton class="block p-4" [rows]="4" />
          } @else if (cases().length === 0) {
            <div
              class="text-muted-foreground flex flex-col gap-1.5 px-4 py-5 text-sm text-pretty"
              data-testid="no-test-cases"
            >
              <h2 class="text-foreground font-semibold">No test cases yet</h2>
              <p>
                Open a conversation of {{ agentName() }} that shows what it should handle, and pick
                “Save as a test case” in its menu. Or write a request here.
              </p>
            </div>
          } @else {
            <label
              class="has-focus-visible:ring-ring/50 flex min-h-12 cursor-pointer items-center gap-3 border-b px-4 text-[0.8125rem] font-semibold has-focus-visible:ring-3 has-focus-visible:ring-inset"
            >
              <input
                type="checkbox"
                class="accent-primary size-[1.125rem] shrink-0"
                data-testid="pick-all"
                [checked]="picked().length === cases().length"
                [indeterminate]="picked().length > 0 && picked().length < cases().length"
                (change)="pickAll($any($event.target).checked)"
              />
              @if (picked().length > 0) {
                {{ picked().length }} of {{ cases().length }} picked
              } @else {
                Pick {{ cases().length === 1 ? 'it' : 'all ' + cases().length }}
              }
            </label>
            <ul class="divide-y border-b">
              @for (c of cases(); track c.id) {
                @let stand = standOf(c);
                <li
                  class="flex items-stretch"
                  data-testid="test-case"
                  [attr.data-case]="c.id"
                  [class.bg-accent]="beside() && openCase()?.id === c.id"
                >
                  <label
                    class="has-focus-visible:ring-ring/50 flex shrink-0 cursor-pointer items-center ps-4 pe-1 has-focus-visible:ring-3 has-focus-visible:ring-inset"
                  >
                    <input
                      type="checkbox"
                      class="accent-primary size-[1.125rem]"
                      [id]="'pick-' + c.id"
                      [attr.aria-label]="'Pick ' + c.name"
                      [checked]="isPicked(c.id)"
                      (change)="pick(c.id, $any($event.target).checked)"
                    />
                  </label>
                  <button
                    app-setting
                    type="button"
                    class="ps-2!"
                    [name]="c.name"
                    [opens]="!beside()"
                    [attr.aria-current]="openCase()?.id === c.id || null"
                    [attr.data-state]="c.latestTest?.state ?? 'NONE'"
                    [attr.data-mark]="c.latestTest?.mark ?? ''"
                    (click)="open(c.id)"
                  >
                    <ng-container settingValue>
                      <app-state [tone]="stand.tone">{{ stand.text }}</app-state>
                      @if (c.latestTest; as t) {
                        · version {{ t.version }}{{ t.changed.length > 0 ? ', changed' : '' }},
                        <app-time [value]="t.createdAt" />{{
                          !t.mine && t.testerName ? ', by ' + t.testerName : ''
                        }}
                      } @else {
                        · {{ sourceOf(c) }}
                      }
                    </ng-container>
                  </button>
                </li>
              }
            </ul>
            @if (!trying() && !beside()) {
              <p class="text-muted-foreground px-4 py-3 text-xs text-pretty">
                A test reads with your accounts and writes nothing outside Tinfirm: what it would
                write is listed.
              </p>
            }
          }
        </div>
        @if (cases().length > 0) {
          <div class="flex shrink-0 flex-col gap-2 border-t px-4 pt-2.5 pb-4 md:py-3">
            <app-error-alert class="empty:hidden" [message]="startError()" testId="tests-error" />
            <div class="flex items-center gap-3">
              <span class="text-muted-foreground min-w-0 flex-1 text-[0.8125rem] text-pretty">
                One turn each, paid like your conversations
              </span>
              <button
                hlmBtn
                type="button"
                class="max-md:h-11"
                data-testid="run-tests"
                [disabled]="starting() || picked().length === 0"
                (click)="run(picked())"
              >
                @if (starting()) {
                  <hlm-spinner aria-hidden="true" />
                } @else {
                  <ng-icon name="lucidePlay" aria-hidden="true" />
                }
                Run{{ picked().length > 0 ? ' ' + picked().length : '' }}
              </button>
            </div>
          </div>
        }
      </div>
    </section>

    @if (opened()) {
      <app-agent-test-case
        [class]="beside() ? '[grid-area:1/2]' : '[grid-area:1/1]'"
        [companyId]="companyId()"
        [agentId]="agentId()"
        [testCase]="openCase()"
        [testId]="at().testId"
        [back]="here()"
        [beside]="beside()"
        [running]="starting()"
        (changed)="onTest($event)"
        (acted)="onAction($event)"
      />
    } @else if (beside()) {
      <div
        class="bg-card my-3 me-3 flex flex-col items-center justify-center gap-2 rounded-[20px] border p-6 text-center [grid-area:1/2]"
      >
        <ng-icon name="lucideColumns2" class="text-muted-foreground text-2xl" aria-hidden="true" />
        <h2 class="font-semibold">Before and after, side by side</h2>
        <p
          class="text-muted-foreground max-w-80 text-sm text-pretty"
          [attr.data-testid]="trying() ? 'test-runs-on' : null"
        >
          @if (trying()) {
            {{ runsOn() }}
          } @else {
            Open a case to see what the agent did before and what it did in its last test. A test
            writes nothing outside Tinfirm.
          }
        </p>
      </div>
    }

    <app-agent-test-case-dialog
      [companyId]="companyId()"
      [agentId]="agentId()"
      [agentName]="agentName()"
      [edit]="edit()"
      (saved)="listed.reload()"
      (closed)="edit.set(null)"
    />
    <app-confirm-dialog
      confirmLabel="Delete"
      cancelLabel="Keep it"
      confirmTestId="confirm-delete-test-case"
      [heading]="'Delete the test case “' + (deleting()?.name ?? '') + '”?'"
      [open]="!!deleting()"
      [busy]="busy()"
      [error]="deleteError()"
      (confirm)="remove()"
      (closed)="deleting.set(null)"
    >
      Its tests leave the list with it, and one that still runs is cancelled. The conversation it
      was saved from stays.
    </app-confirm-dialog>
  `,
})
export class AgentTestCases {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly notify = inject(Notify);

  readonly companyId = input.required<string>();
  readonly agentId = input.required<string>();
  readonly agentName = input.required<string>();
  /** The agent's saved version, which the tests run or change. */
  readonly version = input.required<number>();
  /** Opened from the editor: the tests run with its change, as far as one is part of a test. */
  readonly trying = input(false, { transform: booleanAttribute });
  readonly change = input<AgentTestChange | null>(null);
  /** Checks the editor's fields before a start; false keeps it from starting. */
  readonly check = input<(() => boolean) | null>(null);
  /** This screen's own address. */
  readonly here = input.required<readonly unknown[]>();
  /** Where the way back leads, in words too, and what it takes off the address. */
  readonly back = input.required<readonly unknown[]>();
  readonly backLabel = input.required<string>();
  readonly backQuery = input<Params>({});
  /** What is open, as the address names it. */
  readonly caseId = input<string | undefined>(undefined);
  readonly testId = input<string | undefined>(undefined);

  /** Room for the open case beside the list. */
  protected readonly beside = mediaQuery(THREE_COLUMNS);
  /** What is open; moved at once when the reader goes on, before the address follows. */
  protected readonly at = linkedSignal(() => ({
    caseId: this.caseId() ?? null,
    testId: this.testId() ?? null,
  }));
  /** A case that is gone shows the list: an old address names it, or someone else deleted it. */
  protected readonly opened = computed(() => {
    const { caseId, testId } = this.at();
    return !!testId || (!!caseId && (!!this.openCase() || this.listed.status() === 'loading'));
  });
  /** The case of a test that is not its latest, known once the test is read. */
  private readonly caseOfTest = signal<string | null>(null);
  protected readonly openCase = computed(() => {
    const { caseId, testId } = this.at();
    const id = caseId ?? (testId ? this.caseOfTest() : null);
    return (
      this.cases().find((c) => (id ? c.id === id : !!testId && c.latestTest?.id === testId)) ?? null
    );
  });
  protected readonly leave = computed<Params>(() => ({
    caseId: null,
    testId: null,
    ...this.backQuery(),
  }));

  protected readonly edit = signal<TestCaseEdit | null>(null);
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
  protected readonly full = computed(
    () => this.listed.hasValue() && this.cases().length >= this.limit(),
  );
  /** In the list's order, and only those that are still in it. */
  protected readonly picked = computed(() =>
    this.cases()
      .filter((c) => this.pickedIds().has(c.id))
      .map((c) => c.id),
  );
  /** In the editor: what of its change a test takes, as the rest decides nothing of a turn. */
  protected readonly runsOn = computed(() => {
    const parts = partsText(partsOf(this.change()));
    return parts
      ? `Runs your unsaved change of the ${parts}. Nothing is saved, and nothing is written outside Tinfirm.`
      : `Nothing you changed is part of a test: it runs version ${this.version()}, and writes nothing outside Tinfirm.`;
  });

  protected readonly standOf = caseStand;
  protected readonly sourceOf = (c: AgentTestCase) => {
    const text = caseSourceText(c);
    return text.charAt(0).toLowerCase() + text.slice(1);
  };

  constructor() {
    pollWhileVisible(() => {
      const waits = this.cases().some((c) => c.latestTest && !testEnded(c.latestTest.state));
      if (waits && !this.listed.isLoading()) this.listed.reload();
    }, POLL_MS);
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

  /** Opens a case, or none, and says so in the address; beside the list they take each other's place. */
  protected open(caseId: string | null): void {
    this.at.set({ caseId, testId: null });
    void this.router.navigate([], {
      queryParams: { caseId, testId: null },
      queryParamsHandling: 'merge',
      replaceUrl: this.beside(),
    });
  }

  protected onAction(action: TestCaseAction): void {
    const testCase = this.openCase();
    if (!testCase) return;
    switch (action) {
      case 'run-test-case':
        void this.run([testCase.id]);
        break;
      case 'edit-test-case':
        this.edit.set({ kind: 'change', testCase });
        break;
      case 'delete-test-case':
        this.deleteError.set(null);
        this.deleting.set(testCase);
        break;
    }
  }

  protected async run(caseIds: readonly string[]): Promise<void> {
    if (this.starting() || caseIds.length === 0) return;
    this.startError.set(null);
    if (this.check()?.() === false) return;
    this.starting.set(true);
    try {
      const batch = await this.api.invoke(startAgentTests, {
        companyId: this.companyId(),
        agentId: this.agentId(),
        body: { caseIds: [...caseIds], change: this.change() },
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
      // An older test that is open gives way to the one just started.
      const open = this.openCase();
      if (open && this.at().testId && started.has(open.id)) this.open(open.id);
    } catch (error) {
      // On a narrow screen an open case covers the list, whose foot says it else.
      if (this.opened() && !this.beside()) this.notify.error('Nothing was started', error);
      else this.startError.set(`Nothing was started. ${problemMessage(error)}`);
    } finally {
      this.starting.set(false);
    }
  }

  /** What the open case read or judged, on its row. */
  protected onTest(test: AgentTest): void {
    if (test.id === this.at().testId) this.caseOfTest.set(test.caseId);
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
      this.open(null);
      this.listed.reload();
    } catch (error) {
      this.deleteError.set(problemMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}
