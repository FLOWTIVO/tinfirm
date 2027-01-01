import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  type ElementRef,
  inject,
  Injector,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowUp, lucideCircleAlert, lucideMessageCircle, lucideX } from '@ng-icons/lucide';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import type { Conversation } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { isRetryable } from '../../../core/submission-key';
import { OwnAnswer } from '../../../shared/own-answer';
import { ConversationStore } from './conversation-store';

/** The longest message the API takes (`ConversationMessageRequest.body`). */
export const MAX_MESSAGE = 100_000;

/** The modifier of Enter that sends a message: ⌘ on Apple's systems, else Ctrl. */
export const MOD_KEY = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '') ? '⌘' : 'Ctrl';

let nextId = 0;

/**
 * The message box at the foot of an open conversation (plan §4.1, `Composer`; DESIGN.md,
 * Composer): one row that grows with what is written, Markdown, sent with the button or Ctrl+Enter
 * (⌘+Enter) as the next turn (`postConversationMessage`). Under it, only while it matters: what
 * becomes of the message when a turn runs (the agent takes it after its current step, or in the
 * next turn), and with open questions "This answers the open questions" (`answersOpenQuestions`,
 * off by default and again whenever their number changes). The message is an idempotent
 * submission: sent again after a network error, it carries the same key and is posted once. It
 * keeps the text until the server took it. More buttons stand before the text
 * (`[composerActions]`). For a conversation a chat holds, it says where to write instead
 * (`external`); the cards above it stay answerable. On a trigger's tracker issue it takes only
 * answers to the open questions (`answersOnly`).
 *
 * A question's card may hand it the reader's own answer (`OwnAnswer`, ADR-0145): it then names the
 * question, and what is sent is that question's answer.
 */
@Component({
  selector: 'app-composer',
  imports: [NgIcon, HlmSpinner],
  providers: [provideIcons({ lucideArrowUp, lucideCircleAlert, lucideMessageCircle, lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block', 'data-testid': 'composer' },
  template: `
    @if (external(); as note) {
      <!-- A chat holds the conversation: its messages come from there (409 PLACE_IS_EXTERNAL). -->
      <p
        class="bg-card text-muted-foreground flex items-start gap-2 rounded-[18px] border px-4 py-3 text-sm"
        role="note"
        data-testid="composer-external"
      >
        <ng-icon name="lucideMessageCircle" class="mt-0.5 shrink-0" aria-hidden="true" />
        {{ note }}
      </p>
    } @else {
      <form class="flex flex-col gap-1.5" novalidate (submit)="send($event)">
        @if (error(); as message) {
          <p
            class="text-destructive flex items-start gap-2 text-sm"
            role="alert"
            data-testid="composer-error"
          >
            <ng-icon name="lucideCircleAlert" class="mt-0.5 shrink-0" aria-hidden="true" />
            {{ message }}
          </p>
        }
        @if (own.to(); as question) {
          <div class="flex min-w-0 items-center gap-1 ps-4 text-sm" data-testid="composer-own">
            <p class="min-w-0 flex-1 truncate">
              <strong class="font-semibold">Your own answer</strong>
              <span class="text-muted-foreground"> {{ question.question }}</span>
            </p>
            <button
              type="button"
              class="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring/50 inline-flex size-9 shrink-0 items-center justify-center rounded-full outline-none focus-visible:ring-3 max-md:size-11"
              aria-label="Write a message instead"
              title="Write a message instead"
              (click)="own.to.set(null)"
            >
              <ng-icon name="lucideX" aria-hidden="true" />
            </button>
          </div>
        }
        <div
          class="bg-card focus-within:ring-ring/40 flex items-end gap-1 rounded-[26px] border p-[3px] transition-shadow focus-within:ring-3"
        >
          <ng-content select="[composerActions]" />
          <label class="sr-only" [for]="ids.body">{{
            own.to() ? 'Your own answer' : 'Message to ' + agentName()
          }}</label>
          <textarea
            #box
            rows="1"
            class="placeholder:text-muted-foreground max-h-[min(15rem,40dvh)] min-h-11 min-w-0 flex-1 resize-none bg-transparent px-1.5 py-2.5 text-base leading-6 outline-none [field-sizing:content] first:ps-4"
            data-testid="composer-input"
            [id]="ids.body"
            [attr.aria-describedby]="ids.hint"
            [attr.maxlength]="max"
            [placeholder]="placeholder()"
            [value]="text()"
            [disabled]="busy()"
            (input)="text.set(box.value)"
            (keydown)="onKeydown($event)"
          ></textarea>
          <button
            type="submit"
            class="bg-primary text-primary-foreground focus-visible:ring-ring/50 inline-flex size-11 shrink-0 items-center justify-center rounded-full outline-none hover:opacity-90 focus-visible:ring-3 disabled:opacity-50"
            data-testid="composer-send"
            [title]="'Send (' + modKey + ' Enter)'"
            [disabled]="busy() || !text().trim()"
          >
            @if (busy()) {
              <hlm-spinner class="size-4" aria-hidden="true" />
            } @else {
              <ng-icon name="lucideArrowUp" class="text-xl" aria-hidden="true" />
            }
            <span class="sr-only">Send</span>
          </button>
        </div>
        @if (asksWhat()) {
          <label class="text-muted-foreground flex items-center gap-2 ps-4 text-xs max-md:min-h-11">
            <input
              type="checkbox"
              class="accent-primary size-4"
              data-testid="answers-open-questions"
              [checked]="answers()"
              [disabled]="busy()"
              (change)="answers.set($any($event.target).checked)"
            />
            {{ answersLabel() }}
          </label>
        }
        <p
          class="text-muted-foreground ps-4 text-xs"
          data-testid="composer-hint"
          [class.sr-only]="!tells()"
          [id]="ids.hint"
        >
          {{ hint() }}
        </p>
      </form>
    }
  `,
})
export class Composer {
  private readonly store = inject(ConversationStore);
  private readonly injector = inject(Injector);
  protected readonly own = inject(OwnAnswer);

  readonly agentName = input.required<string>();
  /** The open questions a message can answer. */
  readonly openQuestions = input(0);
  /** A turn is queued or running: the message waits for the next one. */
  readonly turnActive = input(false);
  /**
   * A chat holds the conversation (`chatPlaceView(…).composer`): what is said instead of the
   * message field, since its messages come from the chat. Null for a conversation of the app.
   */
  readonly external = input<string | null>(null);
  /**
   * The reader may answer the open questions here but not post a plain message
   * (`Conversation.mayAnswer` without `mayPost`: people talk on a tracker's issue or in a chat's
   * thread); what is sent answers them and is posted there too.
   */
  readonly answersOnly = input(false);
  /** Where an answer sent here is posted too ("on the issue", "in the chat"). */
  readonly postedWhere = input<string | null>(null);
  /** The message was posted; the conversation as the server answered it. */
  readonly posted = output<Conversation>();

  private readonly box = viewChild<ElementRef<HTMLTextAreaElement>>('box');

  protected readonly ids = { body: `composer-${nextId}`, hint: `composer-${nextId++}-hint` };
  protected readonly max = MAX_MESSAGE;
  protected readonly modKey = MOD_KEY;

  protected readonly text = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  /** Off by default, and again whenever the number of open questions changes. */
  protected readonly answers = linkedSignal({
    source: this.openQuestions,
    computation: () => false,
  });

  protected readonly placeholder = computed(() =>
    this.own.to() || this.answersOnly() ? 'Your own answer' : `Message ${this.agentName()}`,
  );
  /** A message beside open questions: whether it answers them is the reader's to say. */
  protected readonly asksWhat = computed(
    () => this.openQuestions() > 0 && !this.answersOnly() && !this.own.to() && !!this.text().trim(),
  );
  /** The hint is worth a line: what is being written does not simply become the next turn. */
  protected readonly tells = computed(
    () => this.answersOnly() || this.asksWhat() || (this.turnActive() && !!this.text().trim()),
  );
  protected readonly answersLabel = computed(() =>
    this.openQuestions() === 1
      ? 'This answers the open question'
      : `This answers the ${this.openQuestions()} open questions`,
  );
  protected readonly hint = computed(() => {
    const agent = this.agentName();
    if (this.own.to()) return `${agent} gets this as the answer to its question.`;
    if (this.answersOnly()) {
      const where = this.postedWhere();
      return where
        ? `${agent} gets this as the answer to its open questions; it is posted ${where} too.`
        : `${agent} gets this as the answer to its open questions and goes on.`;
    }
    if (this.openQuestions() > 0 && this.answers()) {
      return `${agent} gets this as the answer to its open questions and goes on.`;
    }
    if (this.turnActive()) {
      return `${agent} is at work: it takes your message after its current step, or in the next turn.`;
    }
    if (this.openQuestions() > 0) {
      return `${agent} gets this as a message; its open questions stay open.`;
    }
    return `${agent} gets this as the next turn.`;
  });

  constructor() {
    effect(() => {
      const takes = this.external() === null;
      untracked(() => {
        this.own.available.set(takes);
        if (!takes) this.own.to.set(null);
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.own.available.set(false);
      this.own.to.set(null);
    });
    // A card handed a question over: the cursor goes where its answer is written.
    effect(() => {
      if (this.own.to()) untracked(() => this.focus());
    });
  }

  /** Puts the cursor in the box. */
  focus(): void {
    this.box()?.nativeElement.focus();
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void this.send(event);
    }
  }

  protected async send(event: Event): Promise<void> {
    event.preventDefault();
    const text = this.text().trim();
    if (!text || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    let posted = false;
    try {
      const question = this.own.to();
      if (question) {
        // The card says what went wrong; the text stays here until the server took it.
        posted = await question.send(text);
        if (posted) this.text.set('');
        return;
      }
      const answers = this.answersOnly() || (this.openQuestions() > 0 && this.answers());
      const conversation = await this.store.post(text, answers);
      this.text.set('');
      this.answers.set(false);
      posted = true;
      this.posted.emit(conversation);
    } catch (error) {
      this.error.set(
        isRetryable(error)
          ? `${problemMessage(error)} Your message is still here: send it again, and it is posted once.`
          : problemMessage(error),
      );
    } finally {
      this.busy.set(false);
      // The box was off while it sent: the cursor goes back to it, for the next message.
      if (posted) afterNextRender({ write: () => this.focus() }, { injector: this.injector });
    }
  }
}
