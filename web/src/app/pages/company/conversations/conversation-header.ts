import { NgTemplateOutlet } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  type ElementRef,
  inject,
  Injector,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideArrowLeft,
  lucideCheck,
  lucideEllipsisVertical,
  lucideFlaskConical,
  lucidePencil,
  lucideRotateCw,
  lucideSquare,
  lucideSquareCheck,
  lucideX,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmDropdownMenuImports } from '@spartan-ng/helm/dropdown-menu';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import type { AgentTestCase, Conversation } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { Notify } from '../../../core/notify';
import { ConfirmDialog } from '../../../shared/confirm-dialog';
import { LiveDot, stoppedAtTimeLimit } from '../../../shared/run-status';
import { AgentTestCaseDialog, type TestCaseEdit } from '../agents/agent-test-case-dialog';
import { ConversationStore } from './conversation-store';
import { type ChipTone, retryable, stateChip, turnActive } from './conversation-view';

const STATE_TONES: Record<ChipTone, string> = {
  human: 'text-human',
  agent: 'text-primary',
  destructive: 'text-destructive',
  muted: '',
};

/** The longest title the API takes (`ConversationUpdateRequest.title`). */
const MAX_TITLE = 200;

/** The words of the actions' failures, per problem code. */
const ACTION_MESSAGES = {
  CONVERSATION_BOUND: 'Only the person whose conversation this is renames it.',
};

/**
 * The head of the conversation page (plan §4.1, `ConversationHeader`; ADR-0145), one row: the way
 * back to the list (beside the list, the way to close it), the title on one line, and under it the
 * state from `waitingOn` (orange only when the reader must act), the agent, and what it is about;
 * the details say the rest. Its menu has Rename, for its person; "Save as a test case" (ADR-0138),
 * for whoever edits the agent; and Cancel turn, Retry and End (with a confirm dialog), for its
 * person and the Owner, as the API allows.
 */
@Component({
  selector: 'app-conversation-header',
  imports: [
    ConfirmDialog,
    NgTemplateOutlet,
    RouterLink,
    NgIcon,
    HlmButton,
    HlmDropdownMenuImports,
    HlmInput,
    HlmSpinner,
    AgentTestCaseDialog,
    LiveDot,
  ],
  providers: [
    provideIcons({
      lucideArrowLeft,
      lucideCheck,
      lucideEllipsisVertical,
      lucideFlaskConical,
      lucidePencil,
      lucideRotateCw,
      lucideSquare,
      lucideSquareCheck,
      lucideX,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'bg-card flex min-h-15 min-w-0 shrink-0 items-center gap-0.5 px-1 lg:border-b lg:px-2.5',
    'data-testid': 'conversation-header',
  },
  template: `
    @let c = conversation();
    <ng-template #back>
      <a
        hlmBtn
        variant="ghost"
        size="icon"
        class="shrink-0 text-xl max-md:size-11"
        data-testid="conversation-back"
        queryParamsHandling="preserve"
        [attr.aria-label]="beside() ? 'Close the conversation' : 'Back to conversations'"
        [title]="beside() ? 'Close' : 'Conversations'"
        [routerLink]="['/c', companyId(), 'conversations']"
      >
        <ng-icon [name]="beside() ? 'lucideX' : 'lucideArrowLeft'" aria-hidden="true" />
      </a>
    </ng-template>
    @if (!beside()) {
      <ng-container [ngTemplateOutlet]="back" />
    }
    @if (editing()) {
      <form class="flex min-w-0 flex-1 items-center gap-1.5 py-2" (submit)="saveTitle($event)">
        <label class="sr-only" for="conversation-title-input">Title</label>
        <input
          #titleInput
          id="conversation-title-input"
          hlmInput
          class="min-w-0 flex-1 text-base font-semibold max-md:h-11"
          data-testid="rename-input"
          [attr.maxlength]="maxTitle"
          [value]="draft()"
          [disabled]="busy() === 'rename'"
          (input)="draft.set(titleInput.value)"
          (keydown.escape)="editing.set(false)"
        />
        <button
          hlmBtn
          type="submit"
          class="max-md:h-11"
          data-testid="rename-save"
          [disabled]="busy() === 'rename' || !draft().trim()"
        >
          @if (busy() === 'rename') {
            <hlm-spinner aria-hidden="true" />
          } @else {
            <ng-icon name="lucideCheck" aria-hidden="true" />
          }
          Save
        </button>
        <button
          hlmBtn
          variant="ghost"
          type="button"
          class="max-md:h-11"
          (click)="editing.set(false)"
        >
          Cancel
        </button>
      </form>
    } @else {
      <div class="min-w-0 flex-1" [class]="beside() ? 'ps-2.5' : 'ps-0.5'">
        <h1
          class="truncate text-base leading-[1.375rem] font-bold tracking-tight lg:text-[1.0625rem]"
          data-testid="conversation-title"
          [title]="c.title"
        >
          {{ c.title }}
        </h1>
        <p
          class="text-muted-foreground flex min-w-0 items-center gap-1.5 text-[0.8125rem] leading-[1.125rem] whitespace-nowrap"
        >
          <span
            class="inline-flex min-w-0 shrink-0 items-center gap-1.5 font-semibold"
            data-testid="conversation-state"
            [attr.data-tone]="chip().tone"
            [class]="stateTones[chip().tone]"
            [class.sr-only]="chip().quiet"
          >
            @if (chip().live) {
              <app-live-dot />
            } @else if (chip().tone !== 'muted') {
              <span class="size-[7px] shrink-0 rounded-full bg-current" aria-hidden="true"></span>
            }
            {{ chip().label }}
          </span>
          @if (!chip().quiet) {
            <span aria-hidden="true">·</span>
          }
          <span class="truncate">{{ c.agentName }}</span>
          @if (!mine() && c.personName) {
            <span class="truncate">· for {{ c.personName }}</span>
          }
          @if (c.subject; as s) {
            <span class="truncate max-md:hidden"
              >· <span class="font-mono text-xs">{{ s.key }}</span></span
            >
          }
        </p>
      </div>
      @if (canRename() || acts() || canSaveCase()) {
        <button
          hlmBtn
          variant="ghost"
          size="icon"
          type="button"
          class="shrink-0 text-xl max-md:size-11"
          aria-label="Conversation actions"
          data-testid="conversation-menu"
          [hlmDropdownMenuTrigger]="menu"
          align="end"
        >
          @if (busy()) {
            <hlm-spinner aria-hidden="true" />
          } @else {
            <ng-icon name="lucideEllipsisVertical" aria-hidden="true" />
          }
        </button>
      }
    }
    @if (beside()) {
      <ng-container [ngTemplateOutlet]="back" />
    }

    <ng-template #menu>
      <hlm-dropdown-menu class="w-52">
        @if (canRename()) {
          <button
            hlmDropdownMenuItem
            type="button"
            data-testid="rename"
            (triggered)="renameFromMenu()"
          >
            <ng-icon name="lucidePencil" aria-hidden="true" />
            Rename
          </button>
        }
        @if (canSaveCase()) {
          <button
            hlmDropdownMenuItem
            type="button"
            data-testid="save-test-case"
            (triggered)="askSaveCase()"
          >
            <ng-icon name="lucideFlaskConical" aria-hidden="true" />
            Save as a test case
          </button>
        }
        @if (acts() && active()) {
          <button
            hlmDropdownMenuItem
            type="button"
            data-testid="cancel-turn"
            (triggered)="cancel()"
          >
            <ng-icon name="lucideSquare" aria-hidden="true" />
            Cancel turn
          </button>
        }
        @if (acts() && canRetry()) {
          <button hlmDropdownMenuItem type="button" data-testid="retry-turn" (triggered)="retry()">
            <ng-icon name="lucideRotateCw" aria-hidden="true" />
            {{ goesOn() ? 'Continue' : 'Retry' }}
          </button>
        }
        @if (acts() && c.state === 'OPEN') {
          @if (active() || canRetry() || canSaveCase() || canRename()) {
            <hlm-dropdown-menu-separator />
          }
          <button
            hlmDropdownMenuItem
            type="button"
            data-testid="end-conversation"
            (triggered)="askEnd()"
          >
            <ng-icon name="lucideSquareCheck" aria-hidden="true" />
            End conversation
          </button>
        }
      </hlm-dropdown-menu>
    </ng-template>

    <app-agent-test-case-dialog
      [companyId]="companyId()"
      [agentId]="c.agentId"
      [agentName]="c.agentName"
      [edit]="savingCase()"
      (saved)="onCaseSaved($event)"
      (closed)="savingCase.set(null)"
    />

    <app-confirm-dialog
      [open]="endOpen()"
      heading="End this conversation?"
      confirmLabel="End conversation"
      cancelLabel="Keep it open"
      [busy]="busy() === 'end'"
      [error]="endError()"
      confirmTestId="confirm-end"
      errorTestId="end-error"
      (confirm)="end()"
      (closed)="endOpen.set(false)"
    >
      It takes nothing more: no message, no turn. A turn that runs finishes and its result is kept;
      open questions and approvals are cancelled. Its outputs and files stay. You can’t undo this.
    </app-confirm-dialog>
  `,
})
export class ConversationHeader {
  private readonly store = inject(ConversationStore);
  private readonly notify = inject(Notify);
  private readonly injector = inject(Injector);

  readonly conversation = input.required<Conversation>();
  readonly companyId = input.required<string>();
  /** The reader is the conversation's person: they rename it. */
  readonly mine = input(false);
  /** The reader may cancel, retry and end: its person and the Owner (the API decides again). */
  readonly canAct = input(false);
  readonly agentPaused = input(false);
  /** The reader edits the agent: how the conversation began can become its test case (ADR-0138). */
  readonly agentEditable = input(false);
  /** The list stands beside it: closing it takes the place of the way back. */
  readonly beside = input(false);

  private readonly titleInput = viewChild<ElementRef<HTMLInputElement>>('titleInput');

  protected readonly stateTones = STATE_TONES;
  protected readonly maxTitle = MAX_TITLE;
  protected readonly busy = signal<'rename' | 'cancel' | 'retry' | 'end' | null>(null);
  protected readonly editing = signal(false);
  protected readonly draft = signal('');
  protected readonly savingCase = signal<TestCaseEdit | null>(null);
  protected readonly endOpen = signal(false);
  protected readonly endError = signal<string | null>(null);

  protected readonly chip = computed(() =>
    stateChip(this.conversation(), this.mine(), this.agentPaused()),
  );
  protected readonly canRename = computed(
    () => this.mine() && this.conversation().state === 'OPEN',
  );
  protected readonly active = computed(() => turnActive(this.conversation()));
  protected readonly canRetry = computed(() => retryable(this.conversation()));
  /** Cancel, Retry or End has something to do. */
  protected readonly acts = computed(
    () =>
      this.canAct() && (this.active() || this.canRetry() || this.conversation().state === 'OPEN'),
  );
  /**
   * Its own person, or whoever sees a trigger's, once its first turn has ended and while its words
   * are kept; never a test's own. An Owner who reads someone else's cannot show it to others.
   */
  protected readonly canSaveCase = computed(() => {
    const c = this.conversation();
    return (
      this.agentEditable() &&
      !c.test &&
      !c.contentPurgedAt &&
      (this.mine() || !!c.trigger) &&
      c.turnCount > (this.active() ? 1 : 0)
    );
  });
  /** The last turn stopped at its time limit: Retry goes on from where it stopped. */
  protected readonly goesOn = computed(
    () =>
      this.conversation().turnStatus === 'FAILED' &&
      stoppedAtTimeLimit(this.conversation().failureClass),
  );

  protected startRename(): void {
    this.draft.set(this.conversation().title);
    this.editing.set(true);
    afterNextRender(
      {
        write: () => {
          const input = this.titleInput()?.nativeElement;
          input?.focus();
          input?.select();
        },
      },
      { injector: this.injector },
    );
  }

  /** From the menu: once it closed and gave the focus back to its button. */
  protected renameFromMenu(): void {
    setTimeout(() => this.startRename());
  }

  protected async saveTitle(event: Event): Promise<void> {
    event.preventDefault();
    const title = this.draft().trim();
    if (!title || this.busy()) return;
    if (title === this.conversation().title) {
      this.editing.set(false);
      return;
    }
    this.busy.set('rename');
    try {
      await this.store.rename(title);
      this.editing.set(false);
    } catch (error) {
      this.notify.error("Couldn't rename the conversation", error, ACTION_MESSAGES);
    } finally {
      this.busy.set(null);
    }
  }

  protected async cancel(): Promise<void> {
    await this.act(
      'cancel',
      () => this.store.cancel(),
      'Turn cancelled',
      "Couldn't cancel the turn",
    );
  }

  protected async retry(): Promise<void> {
    await this.act(
      'retry',
      () => this.store.retry(),
      `${this.conversation().agentName} runs the turn again`,
      "Couldn't retry the turn",
    );
  }

  /** From the menu: once it closed and gave the focus back to its button. */
  protected askSaveCase(): void {
    const c = this.conversation();
    setTimeout(() =>
      this.savingCase.set({
        kind: 'conversation',
        conversationId: c.id,
        name: c.title,
        personal: !c.trigger,
      }),
    );
  }

  protected onCaseSaved(testCase: AgentTestCase): void {
    this.notify.success(
      `Saved as the test case ${testCase.name}`,
      `Run it from the test cases of ${this.conversation().agentName}, or from its editor.`,
    );
  }

  protected askEnd(): void {
    this.endError.set(null);
    this.endOpen.set(true);
  }

  protected async end(): Promise<void> {
    if (this.busy()) return;
    this.busy.set('end');
    this.endError.set(null);
    try {
      await this.store.end();
      this.endOpen.set(false);
      this.notify.success('Conversation ended', 'It is read only now; its outputs and files stay.');
    } catch (error) {
      this.endError.set(problemMessage(error, ACTION_MESSAGES));
    } finally {
      this.busy.set(null);
    }
  }

  private async act(
    kind: 'cancel' | 'retry',
    action: () => Promise<Conversation>,
    done: string,
    failed: string,
  ): Promise<void> {
    if (this.busy()) return;
    this.busy.set(kind);
    try {
      await action();
      this.notify.success(done);
    } catch (error) {
      this.notify.error(failed, error, ACTION_MESSAGES);
    } finally {
      this.busy.set(null);
    }
  }
}
