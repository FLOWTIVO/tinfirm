import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  DOCUMENT,
  effect,
  type ElementRef,
  inject,
  input,
  resource,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowDown, lucidePaperclip, lucideTriangleAlert } from '@ng-icons/lucide';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { Api } from '../../../api/generated/api';
import { getAgent, listMyAccounts } from '../../../api/generated/functions';
import type { Conversation, ConversationBinding, Decision } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { CallerPrincipal } from '../../../core/caller-principal';
import { CurrentCompany } from '../../../core/current-company';
import { sameParams } from '../../../core/paged-resource';
import { mediaQuery, THREE_COLUMNS } from '../../../core/media-query';
import { Notify } from '../../../core/notify';
import { isBreakGlass, isMember, isViewer, managesCompany } from '../../../core/permissions';
import { ThreadScroll } from '../../../core/scroll-anchor';
import { tabKeyTarget } from '../../../core/tab-keys';
import { continueBindingAfterSignIn } from '../../../shared/binding-card';
import { chatPlaceView } from '../../../shared/chat/chat-place';
import { ErrorState } from '../../../shared/error-state';
import { OwnAnswer } from '../../../shared/own-answer';
import { PinnedCards, type PinnedJump } from '../../../shared/pinned-cards';
import { type SignInResult, signInReturn } from '../../../shared/sign-in-result';
import { ViewerNotice } from '../../../shared/viewer-notice';
import { NotFound } from '../../not-found';
import { ConversationDrafts } from '../drafts/conversation-drafts';
import { Composer } from './composer';
import { ConversationCards } from './conversation-cards';
import { ConversationHeader } from './conversation-header';
import { ConversationSide, type ConversationTab } from './conversation-side';
import { ConversationStatus } from './conversation-status';
import { ConversationStore } from './conversation-store';
import { conversationPhase, openQuestions, turnActive } from './conversation-view';
import { MessageList } from './message-list';
import { OwnerNotice } from './owner-notice';
import { TrackerPlaceNotice } from '../triggers/conversation/tracker-place-notice';
import { ConversationProposals } from './conversation-proposals';
import { ConversationTestNote } from './conversation-test-note';

/**
 * The conversation page, `conversations/:conversationId` (plan §4.1, ADR-0145): one agent's work
 * for one person. It is a screen of its own: the header and the message box stay, and only the
 * thread between them scrolls.
 *
 * It has three parts: the thread, the files and the details (`ConversationSide`). From `lg` the
 * thread stands beside a column with the other two; below it each is a tab that keeps its place.
 * From 90rem the list stands beside it (`Conversations`, its parent), and the way back becomes a
 * way to close it.
 *
 * The thread: where a trigger's conversation lives, a test's case or a shadow's proposals, then the
 * messages and turns (`MessageList`, with W4b's decision cards where they were raised and the live
 * turn), what the state means (`ConversationStatus`), the Connect cards (`ConversationCards`) and
 * the Setup assistant's drafts for its person (`ConversationDrafts`, ADR-0127). It opens at what
 * waits on the reader, else at the newest answer (`ThreadScroll`); while the reader is elsewhere in
 * it, a button leads to the end, and one line (`PinnedCards`) to an open card out of view.
 *
 * Under it the message box (`Composer`), which also takes the own answer to a card's question
 * (`OwnAnswer`). The Owner, who is not its person, gets the banner where it would be
 * (`OwnerNotice`); a conversation a chat holds says where to write instead.
 *
 * The conversation lives in a `ConversationStore` (freshness: every answer replaces it, the live
 * turn's stream drives it, otherwise it polls while visible). Back from a sign-in a Connect card
 * started (`?account=`), the page continues the binding and says what happened.
 */
@Component({
  selector: 'app-conversation-page',
  imports: [
    NgIcon,
    HlmSkeleton,
    Composer,
    ConversationCards,
    ConversationHeader,
    ConversationSide,
    ConversationStatus,
    ErrorState,
    MessageList,
    NotFound,
    OwnerNotice,
    ViewerNotice,
    PinnedCards,
    ConversationDrafts,
    TrackerPlaceNotice,
    ConversationProposals,
    ConversationTestNote,
  ],
  providers: [
    ConversationStore,
    OwnAnswer,
    provideIcons({ lucideArrowDown, lucidePaperclip, lucideTriangleAlert }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'bg-card flex min-h-0 min-w-0 flex-1 flex-col overflow-clip md:m-3 md:rounded-[20px] md:border min-[90rem]:ms-0',
    'data-testid': 'conversation-page',
  },
  template: `
    @let companyId = current.id() ?? '';
    @if (store.notFound()) {
      <app-not-found class="overflow-y-auto" />
    } @else if (conversation(); as c) {
      <div
        class="flex min-h-0 min-w-0 flex-1 flex-col"
        [attr.data-phase]="phase()"
        [attr.data-conversation-id]="c.id"
      >
        <app-conversation-header
          [conversation]="c"
          [companyId]="companyId"
          [mine]="mine()"
          [canAct]="canAct()"
          [agentPaused]="agentPaused()"
          [agentEditable]="agentEditable()"
          [beside]="beside()"
        />
        @if (!wide()) {
          <div
            class="bg-card flex shrink-0 border-b px-2"
            role="tablist"
            aria-label="Parts of the conversation"
            data-testid="conversation-tabs"
          >
            @for (t of tabs(); track t.id) {
              <button
                type="button"
                role="tab"
                class="text-muted-foreground aria-selected:text-foreground aria-selected:border-primary focus-visible:ring-ring/50 inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-t-sm border-b-2 border-transparent text-sm font-semibold outline-none focus-visible:ring-3"
                [id]="'conversation-tab-' + t.id"
                [attr.aria-selected]="tab() === t.id"
                [attr.aria-controls]="'conversation-' + t.id + '-panel'"
                [tabIndex]="tab() === t.id ? 0 : -1"
                [attr.data-testid]="'tab-' + t.id"
                (click)="tab.set(t.id)"
                (keydown)="onTabKeys($event)"
              >
                {{ t.label }}
                @if (t.count) {
                  <span class="font-mono text-xs font-medium tabular-nums">{{ t.count }}</span>
                }
              </button>
            }
          </div>
        }

        <div
          class="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] [grid-template-areas:'body'] lg:grid-cols-[minmax(0,1fr)_18.5rem] lg:[grid-template-areas:'body_side']"
        >
          <section
            id="conversation-thread-panel"
            class="flex min-h-0 min-w-0 flex-col [grid-area:body]"
            aria-label="Conversation"
            data-testid="thread"
            [class.max-lg:invisible]="tab() !== 'thread'"
            [attr.role]="wide() ? null : 'tabpanel'"
          >
            <div
              #scroller
              class="focus-visible:ring-ring/50 relative min-h-0 flex-1 overflow-y-auto overscroll-contain outline-none focus-visible:ring-3 focus-visible:ring-inset"
              tabindex="0"
              data-testid="thread-scroller"
            >
              <div
                #content
                class="mx-auto flex max-w-[52rem] min-w-0 flex-col gap-5 px-4 pt-4 sm:px-6 sm:pt-5"
                [class]="pinnable() ? 'pb-20' : 'pb-4'"
              >
                <!-- A trigger's conversation: where it lives, and where people talk (W5). -->
                <app-tracker-place-notice [conversation]="c" [openQuestions]="questions()" />
                <!-- A test of the agent (ADR-0138): the case it repeats and the way to the comparison. -->
                @if (c.test) {
                  <app-conversation-test-note
                    [conversation]="c"
                    [companyId]="companyId"
                    [mine]="mine()"
                  />
                }
                <!-- A shadow conversation (ADR-0126): what it would have written, beside what people did. -->
                @if (c.shadow) {
                  <app-conversation-proposals
                    [companyId]="companyId"
                    [conversationId]="c.id"
                    [subjectKey]="c.subject?.key ?? null"
                    [tracked]="c.place === 'TRACKER_ISSUE'"
                    [test]="!!c.test"
                    [revision]="c"
                  />
                }
                <app-message-list
                  [conversation]="c"
                  [companyId]="companyId"
                  [principalId]="caller.id()"
                  [payerMine]="payerMine()"
                  [reader]="reader()"
                  [agentEditable]="agentEditable()"
                  (decided)="onDecided($event)"
                  (outdated)="store.acted()"
                  (runStatus)="store.refresh()"
                  (runEnded)="store.refresh()"
                  (toCards)="showCards()"
                />
                <app-conversation-status
                  [conversation]="c"
                  [companyId]="companyId"
                  [phase]="phase()"
                  [mine]="mine()"
                  [payerMine]="payerMine()"
                  [canAct]="canAct()"
                  [access]="caller.modelAccess()"
                />
                <app-conversation-cards
                  [conversation]="c"
                  [companyId]="companyId"
                  [mine]="mine()"
                  [signIn]="signIn()"
                  (bindingChanged)="onBinding($event)"
                  (outdated)="store.acted()"
                />
                @if (setupAssistant() && mine()) {
                  <!-- The Setup assistant's drafts, which only its person applies (ADR-0127). -->
                  <app-conversation-drafts
                    [companyId]="companyId"
                    [conversationId]="c.id"
                    [revision]="c.updatedAt"
                  />
                }
              </div>
            </div>

            <div class="relative shrink-0 px-3 pb-3.5 sm:px-6" data-testid="composer-dock">
              <!-- Over the thread's end, not above the box: the thread keeps its height. -->
              <div
                class="pointer-events-none absolute inset-x-3 bottom-full flex flex-col items-end gap-2 pb-2 *:pointer-events-auto sm:inset-x-6"
              >
                @if (scroll.away()) {
                  <button
                    type="button"
                    class="bg-card hover:bg-accent focus-visible:ring-ring/50 inline-flex size-11 items-center justify-center rounded-full border shadow-[0_6px_16px_-4px_rgb(0_0_0/0.25)] outline-none focus-visible:ring-3 md:size-10"
                    aria-label="Go to the latest"
                    title="Go to the latest"
                    data-testid="thread-latest"
                    (click)="scroll.toEnd()"
                  >
                    <ng-icon name="lucideArrowDown" class="text-xl" aria-hidden="true" />
                  </button>
                }
                @if (!cardsInView()) {
                  <app-pinned-cards
                    class="w-full"
                    [decisions]="c.decisions"
                    [bindings]="mine() ? c.bindings : []"
                    [agentName]="c.agentName"
                    [mine]="pinsMine()"
                    (jump)="jumpTo($event)"
                  />
                }
              </div>
              @if (store.refreshError(); as error) {
                <p
                  class="text-warning flex items-start gap-2 pt-2 text-xs"
                  role="status"
                  data-testid="refresh-error"
                >
                  <ng-icon name="lucideTriangleAlert" class="mt-0.5 shrink-0" aria-hidden="true" />
                  Couldn't read the conversation again: {{ refreshMessage(error) }} It shows as it
                  was; Tinfirm tries again.
                </p>
              }
              @if (composing()) {
                <app-composer
                  class="pt-2"
                  [agentName]="c.agentName"
                  [openQuestions]="questions()"
                  [turnActive]="active()"
                  [external]="composerNote()"
                  [answersOnly]="answersOnly()"
                  [postedWhere]="postedWhere()"
                  (posted)="scroll.follow()"
                >
                  @if (canAttach()) {
                    <button
                      composerActions
                      type="button"
                      class="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring/50 inline-flex size-11 shrink-0 items-center justify-center rounded-full outline-none focus-visible:ring-3"
                      aria-label="Add a file"
                      title="Add a file"
                      data-testid="composer-attach"
                      (click)="side()?.pickFile()"
                    >
                      <ng-icon name="lucidePaperclip" class="text-xl" aria-hidden="true" />
                    </button>
                  }
                </app-composer>
              } @else if (banner()) {
                @if (viewer()) {
                  <app-viewer-notice class="block pt-2" place="conversation" />
                } @else {
                  <app-owner-notice class="pt-2" [conversation]="c" />
                }
              }
            </div>
          </section>

          <app-conversation-side
            [conversation]="c"
            [companyId]="companyId"
            [mine]="mine()"
            [mayAcknowledge]="mayAcknowledge()"
            [principalId]="caller.id()"
            [access]="caller.modelAccess()"
            [tab]="wide() ? null : tab()"
            (changed)="store.acted()"
            (refused)="tab.set('files')"
          />
        </div>
      </div>
    } @else if (store.error(); as error) {
      <app-error-state
        class="overflow-y-auto p-4"
        [error]="error"
        heading="Couldn't open this conversation"
        (retry)="reload()"
      />
    } @else {
      <div class="flex flex-col gap-3 p-4" aria-busy="true" data-testid="conversation-loading">
        <span class="sr-only" role="status">Loading the conversation…</span>
        <hlm-skeleton class="h-7 w-1/2" />
        <hlm-skeleton class="h-4 w-2/3" />
        <hlm-skeleton class="h-72 w-full" />
      </div>
    }
  `,
})
export class ConversationPage {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly doc = inject(DOCUMENT);
  protected readonly store = inject(ConversationStore);
  protected readonly current = inject(CurrentCompany);
  protected readonly caller = inject(CallerPrincipal);

  /** From the route (`/c/:companyId/conversations/:conversationId`). */
  readonly conversationId = input.required<string>();

  private readonly back = signInReturn();
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  private readonly content = viewChild<ElementRef<HTMLElement>>('content');
  protected readonly side = viewChild(ConversationSide);

  /** From `lg` the files and the details stand beside the thread; below it each part is a tab. */
  protected readonly wide = mediaQuery('(min-width: 64rem)');
  /** The list stands beside the page. */
  protected readonly beside = mediaQuery(THREE_COLUMNS);
  /** The part that shows below `lg`. */
  protected readonly tab = signal<ConversationTab>('thread');

  protected readonly conversation = computed(() => {
    const c = this.store.conversation();
    return c?.id === this.conversationId() ? c : null;
  });

  /**
   * Whether the page knows who reads it: a member's principal comes with their model access
   * (plan §9, gap 2); an instance admin who is not a member has none.
   */
  protected readonly readerKnown = computed(
    () => this.caller.id() !== null || !isMember(this.current.access()),
  );
  /** The reader is the conversation's person: they write, decide and connect accounts here. */
  protected readonly mine = computed(() => {
    const me = this.caller.id();
    return !!me && this.conversation()?.personPrincipalId === me;
  });
  /** The reader pays for it: "your budget". */
  protected readonly payerMine = computed(() => {
    const me = this.caller.id();
    return !!me && this.conversation()?.payer.principalId === me;
  });
  /** Its person and the Owner cancel, retry and end (the API decides again). */
  protected readonly canAct = computed(() => {
    const access = this.current.access();
    return this.mine() || access.role === 'OWNER' || isBreakGlass(access);
  });
  /** Who reads a queue reason: the reader's own budget and hosts for its person, the company's for an admin. */
  protected readonly reader = computed(() => ({
    member: this.mine(),
    admin: managesCompany(this.current.access()),
  }));
  /** OWNER or ADMIN: may store a file that looks like a credential, once acknowledged (ADR-0014). */
  protected readonly mayAcknowledge = computed(() => {
    const role = this.current.access().role;
    return role === 'OWNER' || role === 'ADMIN';
  });
  /** A chat holds it (package 5): the composer says where to write instead. */
  protected readonly chat = computed(() => {
    const c = this.conversation();
    return c ? chatPlaceView(c) : null;
  });
  /**
   * What the composer says instead of taking a message: a chat's or a tracker issue's place, while
   * the reader may post neither a message nor an answer here (`mayPost`, `mayAnswer`).
   */
  protected readonly composerNote = computed(() => {
    const c = this.conversation();
    if (!c || c.mayPost || (c.mayAnswer && this.questions() > 0)) return null;
    return this.chat()?.composer ?? null;
  });
  /** Only answers to the open questions here: people talk on the issue or in the chat. */
  protected readonly answersOnly = computed(() => {
    const c = this.conversation();
    return !!c && !c.mayPost && !!c.mayAnswer && this.questions() > 0;
  });
  /** Where an answer sent here is posted too. */
  protected readonly postedWhere = computed(() => {
    const place = this.conversation()?.place;
    return place === 'TRACKER_ISSUE'
      ? 'on the issue'
      : place === 'CHAT_THREAD'
        ? 'in the chat'
        : null;
  });
  /**
   * Whose cards are pinned: its person's, and those of anyone who may write in it (`mayPost`,
   * `mayAnswer`: a trigger's author or team) or decide one of its open decisions.
   */
  protected readonly pinsMine = computed(() => {
    const c = this.conversation();
    if (!c) return false;
    return (
      this.mine() ||
      !!c.mayPost ||
      !!c.mayAnswer ||
      c.decisions.some((d) => d.status === 'OPEN' && d.mayDecide)
    );
  });
  /** Whether one of the reader's open cards in the thread is in view: then nothing is pinned. */
  protected readonly cardsInView = signal(false);
  /** A Viewer never writes, answers or decides (ADR-0077): a note in the composer's place. */
  protected readonly viewer = computed(() => isViewer(this.current.access()));

  protected readonly composing = computed(() => {
    const c = this.conversation();
    if (this.viewer() || c?.state !== 'OPEN') return false;
    // A test repeats one turn (ADR-0138): it takes answers to the agent's questions, nothing else.
    if (c.test) return !!c.mayAnswer && this.questions() > 0;
    return this.mine() || !!c.mayPost || !!c.mayAnswer;
  });
  /** The Owner reading someone else's conversation: the banner where the composer would be. */
  protected readonly banner = computed(() => {
    const c = this.conversation();
    if (c && this.viewer()) return c.state === 'OPEN';
    return !!c && this.readerKnown() && !this.mine() && !c.trigger;
  });
  /** Its person adds files while it is open, from the composer too. */
  protected readonly canAttach = computed(
    () => this.mine() && this.conversation()?.state === 'OPEN' && this.conversation()?.test == null,
  );
  protected readonly tabs = computed<{ id: ConversationTab; label: string; count: number }[]>(
    () => {
      const c = this.conversation();
      const files = c ? c.outputs.length + c.attachments.filter((a) => !a.outputId).length : 0;
      return [
        { id: 'thread', label: 'Conversation', count: 0 },
        { id: 'files', label: 'Files', count: files },
        { id: 'details', label: 'Details', count: 0 },
      ];
    },
  );
  /** An open card may be pinned over the thread's end: room is kept under its last line. */
  protected readonly pinnable = computed(() => {
    const c = this.conversation();
    return (
      !!c &&
      (c.decisions.some((d) => d.status === 'OPEN' && d.mayDecide) ||
        (this.mine() && c.bindings.some((b) => b.state === 'WAITING')))
    );
  });
  protected readonly active = computed(() => {
    const c = this.conversation();
    return !!c && turnActive(c);
  });
  protected readonly questions = computed(() => {
    const c = this.conversation();
    return c ? openQuestions(c) : 0;
  });

  /** The agent: whether it is paused, and whether the reader may approve "for good". */
  private readonly agentKey = computed(
    () => {
      const companyId = this.current.id();
      const c = this.conversation();
      return companyId && c
        ? { companyId, agentId: c.agentId, reason: c.waitingReason ?? '', state: c.state }
        : undefined;
    },
    { equal: sameParams },
  );
  private readonly agent = resource({
    params: () => this.agentKey(),
    loader: ({ params }) =>
      this.api.invoke(getAgent, { companyId: params.companyId, agentId: params.agentId }),
  });
  protected readonly agentPaused = computed(
    () => this.agent.hasValue() && this.agent.value()?.status === 'PAUSED',
  );
  protected readonly agentEditable = computed(
    () => this.agent.hasValue() && !!this.agent.value()?.editableByMe,
  );
  /** The company's Setup assistant (ADR-0127): its drafts show in the thread. */
  protected readonly setupAssistant = computed(
    () => this.agent.hasValue() && !!this.agent.value()?.builtIn,
  );

  protected readonly phase = computed(() => {
    const c = this.conversation();
    return c ? conversationPhase(c, this.agentPaused()) : 'idle';
  });

  /** The reader's accounts, when one of their bindings waits: whether each system offers a sign-in. */
  private readonly accounts = resource({
    params: () => {
      const companyId = this.current.id();
      const c = this.conversation();
      const waits = !!c && c.bindings.some((b) => b.state === 'WAITING');
      return companyId && this.mine() && waits ? companyId : undefined;
    },
    loader: ({ params: companyId }) => this.api.invoke(listMyAccounts, { companyId }),
  });
  protected readonly signIn = computed<ReadonlyMap<string, boolean>>(() => {
    const items = this.accounts.hasValue() ? (this.accounts.value()?.items ?? []) : [];
    return new Map(items.map((a) => [a.system.id, a.oauthAvailable]));
  });

  protected readonly scroll = new ThreadScroll(
    () => untracked(this.scroller)?.nativeElement,
    () => untracked(this.content)?.nativeElement,
  );

  constructor() {
    effect(() => {
      const companyId = this.current.id();
      const conversationId = this.conversationId();
      if (companyId) untracked(() => void this.store.open(companyId, conversationId));
    });

    // Back from a sign-in that a Connect card started: continue its binding, once.
    effect(() => {
      const result = this.back.result();
      const c = this.conversation();
      if (!result || !c) return;
      untracked(() => {
        this.back.dismiss();
        void this.afterSignIn(result, c);
      });
    });

    // A turn that failed on a spent budget, or waits for its reset: the reader's own budget is
    // read again, so that the panel and the failure say what is left and when it resets.
    let budgetSeen = '';
    effect(() => {
      const c = this.conversation();
      if (!c || !this.payerMine()) return;
      const key =
        c.failureClass === 'USAGE_LIMIT' || c.waitingReason === 'BUDGET_SPENT'
          ? `${c.id}|${c.failureClass ?? ''}|${c.waitingReason ?? ''}|${c.turnCount}`
          : '';
      if (key && key !== budgetSeen) untracked(() => this.caller.reload());
      budgetSeen = key;
    });

    // The thread opens once it is drawn, before it shows; from then on only the reader moves it.
    let opened: string | null = null;
    afterRenderEffect({
      write: () => {
        const c = this.conversation();
        const content = this.content()?.nativeElement;
        untracked(() => {
          this.scroll.watch();
          if (!c || !content || c.id === opened) return;
          opened = c.id;
          this.tab.set('thread');
          this.openThread(c, content);
        });
      },
    });

    // The open cards in the thread ([data-open-card]): while one is in view, nothing is pinned over
    // it. Without IntersectionObserver (old browsers, tests) the thread's cards stand alone.
    const Observer = this.doc.defaultView?.IntersectionObserver;
    if (!Observer) {
      this.cardsInView.set(true);
      return;
    }
    const seen = new Set<Element>();
    let observer: IntersectionObserver | undefined;
    afterRenderEffect({
      read: () => {
        this.conversation();
        const root = this.scroller()?.nativeElement;
        observer?.disconnect();
        seen.clear();
        if (!root) return;
        observer = new Observer(
          (entries) => {
            for (const entry of entries) {
              if (entry.isIntersecting) seen.add(entry.target);
              else seen.delete(entry.target);
            }
            this.cardsInView.set(seen.size > 0);
          },
          { root, threshold: 0.25 },
        );
        for (const card of root.querySelectorAll('[data-open-card]')) observer.observe(card);
      },
    });
    inject(DestroyRef).onDestroy(() => observer?.disconnect());
  }

  /**
   * Opens the thread where the reader goes on: at a card that waits on them, with what led to it
   * above; at the end of a turn that works now; at the top of a shadow conversation, which every
   * test is too: its comparison is there; else at the newest answer.
   */
  private openThread(c: Conversation, content: HTMLElement): void {
    const card = content.querySelector('[data-open-card]');
    if (card) this.scroll.openAt(card, 96);
    else if (turnActive(c)) this.scroll.follow();
    else if (c.shadow) this.scroll.openAt(content, 0);
    else {
      this.scroll.openAt(content.querySelector('[data-testid=message-list] > li:last-child'), 16);
    }
  }

  protected reload(): void {
    void this.store.refresh();
  }

  protected refreshMessage(error: unknown): string {
    return problemMessage(error);
  }

  protected onTabKeys(event: KeyboardEvent): void {
    const to = tabKeyTarget(
      event.key,
      this.tabs().map((t) => t.id),
      this.tab(),
      false,
    );
    if (!to) return;
    event.preventDefault();
    this.tab.set(to);
    this.doc.getElementById(`conversation-tab-${to}`)?.focus();
  }

  /** Decided in its card: a reader at the thread's end stays there as the agent goes on. */
  protected onDecided(decision: Decision): void {
    this.scroll.followIfAtEnd();
    this.store.replaceDecision(decision);
  }

  protected onBinding(binding: ConversationBinding): void {
    this.store.replaceBinding(binding);
    if (binding.state === 'BOUND') {
      this.notify.success(binding.text, 'The conversation goes on with it.');
    }
  }

  /** The pinned line's action: the card in the thread, in view and focused. */
  protected jumpTo(jump: PinnedJump): void {
    const thread = this.content()?.nativeElement;
    let card: HTMLElement | null | undefined;
    if (jump.kind === 'decision') {
      card = thread?.querySelector<HTMLElement>(`[data-decision-id="${CSS.escape(jump.id)}"]`);
    } else {
      const binding = this.conversation()?.bindings.find((b) => b.id === jump.id);
      card = binding
        ? thread?.querySelector<HTMLElement>(`[id="binding-${CSS.escape(binding.systemId)}"]`)
        : null;
    }
    if (!card) return;
    this.scroll.reveal(
      card,
      card.querySelector<HTMLElement>('[tabindex], button, a, input, textarea') ?? card,
    );
  }

  /** "Connect the account" of a queued turn: the Connect cards, in view and focused. */
  protected showCards(): void {
    const cards = this.doc.getElementById('bindings');
    if (cards) this.scroll.reveal(cards);
  }

  private async afterSignIn(result: SignInResult, c: Conversation): Promise<void> {
    if (!result.connected) {
      this.notify.warning('Nothing was connected', result.message);
      return;
    }
    try {
      const binding = await continueBindingAfterSignIn(
        this.api,
        { companyId: this.current.id() ?? '', conversationId: c.id },
        result,
        c.bindings,
      );
      if (binding) this.onBinding(binding);
      else this.notify.success(result.message);
      void this.store.refresh();
    } catch (error) {
      this.notify.error('Your account is connected, but the conversation could not go on', error);
    }
  }
}
