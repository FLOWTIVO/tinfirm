import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  type ElementRef,
  inject,
  InjectionToken,
  Injector,
  input,
  signal,
  viewChild,
  type OnInit,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideArrowLeft,
  lucideChevronRight,
  lucideClock,
  lucideExternalLink,
  lucideGauge,
  lucideInfo,
  lucideListChecks,
  lucideLogOut,
  lucideMail,
  lucideReply,
  lucideSearchCode,
  lucideTextAlignStart,
  lucideTicket,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import type { AgentSummary, Conversation } from '../../api/generated/models';
import { pollWhileVisible } from '../../core/polling';
import { SubmissionKey, submitWithKey } from '../../core/submission-key';
import { CopyButton } from '../../shared/copy-button';
import { Logo } from '../../shared/logo';
import { Markdown } from '../../shared/markdown';
import { ActionsMenu, type MenuAction } from '../../shared/place/actions-menu';
import { Notice } from '../../shared/place/notice';
import { Tile } from '../../shared/place/tile';
import { Time } from '../../shared/time';
import {
  EmailConversations,
  emailKey,
  LastAgent,
  type RememberedConversation,
} from './email-conversations';
import { ACTIONS, emailRequest, fenceTag, type EmailAction, type OpenEmail } from './email-request';
import {
  attachmentsOf,
  holdAttachments,
  MAX_ATTACHMENT_MEGABYTES,
  MAX_ATTACHMENTS,
  type HeldAttachments,
} from './email-attachments';
import { isMcpRetryable, McpClient, toolErrorMessage } from './mcp-client';
import { bodyText, loadOffice, type MessageRead, type OfficeApi } from './office';
import { OutlookAuth, SignedOutError, SignInError } from './outlook-auth';
import { PaneComposer } from './pane-composer';
import { isActive, openQuestions, paneStatus } from './pane-status';
import { paneThread } from './pane-thread';
import { replyHtml } from './reply-body';

/** How often the pane reads a conversation, as the app's `CONVERSATION_POLL_TIMING`. */
export interface OutlookPollTiming {
  /** While its turn goes: the agent or a runner host is on it. */
  readonly activeMs: number;
  /** While it waits for the person or for nobody. */
  readonly idleMs: number;
}

export const OUTLOOK_POLL_TIMING = new InjectionToken<OutlookPollTiming>('OUTLOOK_POLL_TIMING', {
  providedIn: 'root',
  factory: () => ({ activeMs: 4000, idleMs: 30_000 }),
});

type Phase = 'loading' | 'no-office' | 'not-outlook' | 'signed-out' | 'ready';

/** The open email as the pane shows it, and the key it remembers a conversation by. */
interface ShownEmail {
  key: string | null;
  subject: string;
  from: string | null;
  date: Date | null;
  /** Its attachments, not counting the images of its body. */
  attachments: number;
}

function shown(item: MessageRead, key: string | null): ShownEmail {
  return {
    key,
    subject: item.subject || '(no subject)',
    from: item.from ? item.from.displayName || item.from.emailAddress : null,
    date: item.dateTimeCreated ?? null,
    attachments: attachmentsOf(item).length,
  };
}

/** What stands alone in the pane: a sign-in, or why it cannot go on. */
const ALONE =
  'bg-card flex flex-1 flex-col items-center gap-3 overflow-y-auto border-t px-5 pt-12 pb-5 text-center';
/** The part of the pane that scrolls, over the composer. */
const BODY = 'bg-card min-h-0 flex-1 overflow-y-auto overscroll-contain border-t p-3.5';
const COLUMN = 'mx-auto flex max-w-xl flex-col gap-3.5';
const QUIET =
  'text-primary focus-visible:ring-ring/50 inline-flex min-h-9 items-center gap-1.5 rounded-md text-sm font-semibold outline-none hover:underline focus-visible:ring-3';

/** What the pane's menu holds besides the email's own steps. */
const MENU: readonly MenuAction[] = [
  {
    id: 'sign-out',
    label: 'Sign out',
    icon: 'lucideLogOut',
    note: 'On this computer. Your conversations stay in Tinfirm.',
  },
];

/**
 * The Outlook add-in's task pane (ADR-0074, ADR-0076), `/outlook/:companyId`, outside the shell:
 * inside Outlook it signs the person in through Office's dialog, then asks one of the agents they may
 * use to summarise, triage or investigate the open email, draft a reply, or follow their own words,
 * as a personal conversation through the company's MCP endpoint, with the email's attachments when
 * the person sends them (ADR-0084). It shows the whole conversation and
 * follows it while a turn runs, keeping the earlier answers in view; it opens Outlook's reply form
 * with an answer, and remembers the conversation of each email in the mailbox's roaming settings,
 * so that every Outlook of the mailbox shows it again. It never sends an email.
 */
@Component({
  selector: 'app-outlook-task-pane',
  imports: [
    NgIcon,
    NgTemplateOutlet,
    HlmButton,
    HlmNativeSelectImports,
    HlmSpinner,
    ActionsMenu,
    CopyButton,
    Logo,
    Markdown,
    Notice,
    PaneComposer,
    Tile,
    Time,
  ],
  providers: [
    provideIcons({
      lucideArrowLeft,
      lucideChevronRight,
      lucideClock,
      lucideExternalLink,
      lucideGauge,
      lucideInfo,
      lucideListChecks,
      lucideLogOut,
      lucideMail,
      lucideReply,
      lucideSearchCode,
      lucideTextAlignStart,
      lucideTicket,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'bg-background text-foreground flex h-dvh flex-col' },
  template: `
    <header class="flex h-12 shrink-0 items-center gap-2 ps-3.5 pe-1.5">
      <app-logo class="h-5" />
      <span class="flex-1 font-bold tracking-tight">Tinfirm</span>
      @if (phase() === 'ready') {
        <app-actions-menu
          testId="pane-menu"
          heading="Tinfirm for Outlook"
          [actions]="menu"
          (picked)="signOut()"
        />
      }
    </header>
    @if (error(); as message) {
      <div class="max-h-[40dvh] shrink-0 overflow-y-auto px-2.5 pb-2.5">
        <app-notice tone="fail" role="alert" data-testid="pane-error">{{ message }}</app-notice>
      </div>
    }

    @switch (phase()) {
      @case ('loading') {
        <div
          class="bg-card text-muted-foreground flex flex-1 items-center justify-center gap-2 border-t text-sm"
          aria-busy="true"
        >
          <hlm-spinner class="size-4" /> Loading…
        </div>
      }
      @case ('no-office') {
        <section class="${ALONE}" data-testid="no-office">
          <h1 class="text-lg leading-6 font-bold text-balance">
            Outlook’s add-in library didn’t start
          </h1>
          <p class="text-muted-foreground max-w-sm text-sm text-pretty">
            This computer must reach <code>appsforoffice.microsoft.com</code> and
            <code>ajax.aspnetcdn.com</code>, where Microsoft serves it. Check the network or VPN,
            then close the pane and open it again.
          </p>
        </section>
      }
      @case ('not-outlook') {
        <section class="${ALONE}" data-testid="not-outlook">
          <app-logo class="h-11" />
          <h1 class="text-lg leading-6 font-bold text-balance">Open this from Outlook</h1>
          <p class="text-muted-foreground max-w-sm text-sm text-pretty">
            This page is Tinfirm’s Outlook add-in. Open an email in Outlook and choose
            <strong>Ask an agent</strong> on its toolbar.
          </p>
        </section>
      }
      @case ('signed-out') {
        <section class="${ALONE}" data-testid="signed-out">
          <app-logo class="h-11" />
          <h1 class="text-lg leading-6 font-bold text-balance">Ask an agent about this email</h1>
          <p class="text-muted-foreground max-w-sm text-sm text-pretty">
            Sign in once on this computer. It works with your own agents and accounts.
          </p>
          <button
            hlmBtn
            type="button"
            class="mt-1.5 h-[46px] w-full max-w-sm"
            [disabled]="signingIn()"
            (click)="signIn()"
            data-testid="sign-in"
          >
            @if (signingIn()) {
              <hlm-spinner aria-hidden="true" />
            }
            Sign in
          </button>
        </section>
      }
      @case ('ready') {
        @if (email(); as mail) {
          <ng-template #about>
            <div class="bg-muted flex items-center gap-2.5 rounded-xl px-3 py-2.5">
              <ng-icon
                name="lucideMail"
                class="text-muted-foreground shrink-0 text-lg"
                aria-hidden="true"
              />
              <div class="flex min-w-0 flex-col">
                <strong
                  class="truncate text-sm leading-[1.1875rem] font-semibold"
                  data-testid="email-subject"
                  >{{ mail.subject }}</strong
                >
                @if (mail.from || mail.attachments) {
                  <span class="text-muted-foreground truncate text-xs leading-[1.0625rem]">{{
                    describe(mail)
                  }}</span>
                }
              </div>
            </div>
          </ng-template>

          @if (current(); as remembered) {
            <section
              class="flex min-h-0 flex-1 flex-col"
              aria-label="The conversation"
              data-testid="conversation"
            >
              <div #scroll class="${BODY}">
                <div class="${COLUMN}">
                  <ng-container [ngTemplateOutlet]="about" />
                  @if (conversation(); as c) {
                    @let status = statusOf(c);
                    <ol
                      class="flex flex-col gap-3.5"
                      aria-label="Messages"
                      aria-live="polite"
                      data-testid="thread"
                    >
                      @for (m of thread(); track m.id) {
                        <li
                          class="min-w-0"
                          data-testid="thread-message"
                          [attr.data-author]="m.author"
                        >
                          @switch (m.author) {
                            @case ('you') {
                              <div class="flex flex-col items-end gap-1">
                                <div
                                  class="bg-bubble-me text-bubble-me-foreground markdown-on-fill max-w-[90%] min-w-0 rounded-[18px_6px_18px_18px] px-3.5 py-2 text-[0.9375rem]"
                                >
                                  <span class="sr-only">You:</span>
                                  <app-markdown [text]="m.text" />
                                </div>
                                @if (m.aboutEmail) {
                                  <p class="text-muted-foreground flex items-center gap-1 text-xs">
                                    <ng-icon
                                      name="lucideMail"
                                      class="shrink-0"
                                      aria-hidden="true"
                                    />
                                    With this email’s text
                                  </p>
                                }
                                @if (m.waiting) {
                                  <p
                                    class="text-muted-foreground flex items-center gap-1 text-xs"
                                    data-testid="message-waiting"
                                  >
                                    <ng-icon
                                      name="lucideClock"
                                      class="shrink-0"
                                      aria-hidden="true"
                                    />
                                    Waits for the agent
                                  </p>
                                }
                              </div>
                            }
                            @case ('tinfirm') {
                              <div
                                class="text-muted-foreground flex min-w-0 items-start gap-1.5 text-xs"
                              >
                                <ng-icon
                                  name="lucideInfo"
                                  class="mt-0.5 shrink-0"
                                  aria-hidden="true"
                                />
                                <span class="sr-only">Tinfirm:</span>
                                <app-markdown [text]="m.text" />
                              </div>
                            }
                            @default {
                              <div class="flex min-w-0 flex-col gap-2 text-sm leading-[1.375rem]">
                                <p class="flex items-center gap-2 text-[0.8125rem]">
                                  @if (m.author === 'agent') {
                                    <app-tile
                                      class="size-5! rounded-[6px]! text-[0.5625rem]!"
                                      [agent]="c.agentName"
                                    />
                                  }
                                  <strong class="min-w-0 truncate font-semibold">{{
                                    m.author === 'agent' ? c.agentName : (m.name ?? 'Someone')
                                  }}</strong>
                                  <app-time
                                    class="text-muted-foreground shrink-0"
                                    mode="clock"
                                    [value]="m.at"
                                  />
                                </p>
                                @if (m.reply; as reply) {
                                  <div
                                    class="flex flex-col gap-2.5"
                                    [class]="
                                      remembered.action === 'DRAFT_REPLY'
                                        ? 'rounded-xl border p-3'
                                        : ''
                                    "
                                  >
                                    <app-markdown [text]="m.text" />
                                    <div class="flex items-center gap-2">
                                      <button
                                        hlmBtn
                                        type="button"
                                        class="h-[38px]"
                                        data-testid="use-as-reply"
                                        [variant]="
                                          remembered.action === 'DRAFT_REPLY'
                                            ? 'default'
                                            : 'outline'
                                        "
                                        (click)="useAsReply(reply)"
                                      >
                                        Use as reply
                                      </button>
                                      <app-copy-button
                                        class="[&>button]:size-[38px]"
                                        variant="outline"
                                        ariaLabel="Copy the answer"
                                        [value]="reply"
                                      />
                                    </div>
                                  </div>
                                } @else {
                                  <app-markdown [text]="m.text" />
                                }
                              </div>
                            }
                          }
                        </li>
                      }
                    </ol>

                    <!-- Where the conversation stands, under its newest message; "Done." says nothing more. -->
                    @if (status.tone !== 'done' || c.state === 'ENDED') {
                      <p
                        class="flex items-center gap-2 text-sm"
                        role="status"
                        [class.text-muted-foreground]="
                          status.tone === 'agent' || status.tone === 'done'
                        "
                        [class.text-human]="status.tone === 'person'"
                        [class.text-destructive]="status.tone === 'failed'"
                        data-testid="conversation-status"
                      >
                        @if (status.active) {
                          <hlm-spinner class="size-4 shrink-0" />
                        }
                        {{ status.text }}
                      </p>
                    }
                  } @else {
                    <div class="text-muted-foreground flex items-center gap-2 text-sm">
                      <hlm-spinner class="size-4" /> Reading the conversation…
                    </div>
                  }

                  <div class="flex flex-col items-start gap-1">
                    <button
                      type="button"
                      class="${QUIET}"
                      (click)="startOver()"
                      data-testid="start-over"
                    >
                      <ng-icon name="lucideArrowLeft" aria-hidden="true" />
                      Something else about this email
                    </button>
                    <a
                      class="${QUIET}"
                      target="_blank"
                      rel="noopener"
                      [href]="conversationUrl(remembered)"
                    >
                      <ng-icon name="lucideExternalLink" aria-hidden="true" />
                      Open in Tinfirm
                    </a>
                  </div>
                  <p class="text-muted-foreground text-xs text-pretty">
                    Personal to you. Your company’s owners can read it in full; each read is
                    recorded and shown to you.
                  </p>
                </div>
              </div>
              @if (conversation(); as c) {
                @if (mayWrite(c)) {
                  <app-pane-composer
                    inputId="pane-message"
                    [label]="questions().length ? 'Your answer' : 'Your message to the agent'"
                    [placeholder]="questions().length ? 'Your answer' : 'Message ' + c.agentName"
                    [busy]="sending()"
                    [(value)]="message"
                    (sent)="send()"
                  />
                }
              }
            </section>
          } @else {
            <section
              class="flex min-h-0 flex-1 flex-col"
              aria-label="Ask about this email"
              data-testid="ask"
            >
              <div class="${BODY}">
                <div class="${COLUMN}">
                  <ng-container [ngTemplateOutlet]="about" />
                  @if (agents(); as list) {
                    @if (list.length) {
                      <div class="flex flex-col gap-1.5">
                        <label class="text-[0.8125rem] font-semibold" for="pane-agent">Agent</label>
                        <hlm-native-select
                          class="w-full"
                          selectId="pane-agent"
                          [value]="agentId() ?? ''"
                          (valueChange)="chooseAgent($event)"
                        >
                          @for (agent of list; track agent.id) {
                            <option [value]="agent.id">
                              {{ agent.name }} · &#64;{{ agent.handle }}
                            </option>
                          }
                        </hlm-native-select>
                      </div>
                      @if (mail.attachments) {
                        <label
                          class="flex cursor-pointer items-center gap-2.5 text-sm"
                          data-testid="send-attachments"
                        >
                          <input
                            type="checkbox"
                            class="accent-primary size-5 shrink-0"
                            [checked]="sendAttachments()"
                            (change)="sendAttachments.set($any($event.target).checked)"
                          />
                          Send the
                          {{
                            mail.attachments === 1
                              ? 'attachment'
                              : mail.attachments + ' attachments'
                          }}
                          too
                        </label>
                      }
                      <ul class="divide-y overflow-hidden rounded-xl border">
                        @for (choice of actions; track choice.action) {
                          <li>
                            <button
                              type="button"
                              class="hover:bg-accent focus-visible:ring-ring/50 flex min-h-12 w-full items-center gap-3 px-3 text-start text-sm font-semibold outline-none focus-visible:ring-3 focus-visible:ring-inset disabled:opacity-50"
                              [title]="choice.hint"
                              [disabled]="busy() !== null || !agentId()"
                              (click)="start(choice.action)"
                              [attr.data-action]="choice.action"
                            >
                              @if (busy() === choice.action) {
                                <hlm-spinner class="size-[18px] shrink-0" />
                              } @else {
                                <ng-icon
                                  class="text-muted-foreground shrink-0 text-lg"
                                  aria-hidden="true"
                                  [name]="choice.icon"
                                />
                              }
                              <span class="min-w-0 flex-1">{{ choice.label }}</span>
                              <ng-icon
                                name="lucideChevronRight"
                                class="text-muted-foreground shrink-0"
                                aria-hidden="true"
                              />
                            </button>
                          </li>
                        }
                      </ul>
                      <p class="text-muted-foreground text-xs text-pretty">
                        The agent gets this email’s text, and its attachments when you send them: at
                        most {{ maxAttachments }} files and {{ maxAttachmentMegabytes }} MB, none
                        that holds a credential. It works with your own accounts and budget.
                      </p>
                    } @else {
                      <p class="text-muted-foreground text-sm" data-testid="no-agents">
                        You may not use any agent yet. Ask a colleague to share one with you in
                        Tinfirm.
                      </p>
                    }
                  } @else if (error()) {
                    <button
                      hlmBtn
                      variant="outline"
                      type="button"
                      class="self-start"
                      data-testid="agents-again"
                      (click)="agentsAgain()"
                    >
                      Try again
                    </button>
                  } @else {
                    <div class="text-muted-foreground flex items-center gap-2 text-sm">
                      <hlm-spinner class="size-4" /> Loading your agents…
                    </div>
                  }
                </div>
              </div>
              @if (agents()?.length) {
                <app-pane-composer
                  inputId="pane-ask"
                  label="Your question about this email"
                  placeholder="Or ask in your words"
                  [busy]="busy() === 'ASK'"
                  [disabled]="busy() !== null || !agentId()"
                  [(value)]="ownWords"
                  (sent)="start('ASK')"
                />
              }
            </section>
          }
        } @else {
          <p class="${ALONE} text-muted-foreground text-sm" data-testid="no-email">
            Select an email to ask an agent about it.
          </p>
        }
      }
    }
  `,
})
export class TaskPane implements OnInit {
  /** The route's company, whose endpoint the pane calls. */
  readonly companyId = input.required<string>();

  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly timing = inject(OUTLOOK_POLL_TIMING);

  protected readonly actions = ACTIONS;
  protected readonly menu = MENU;
  protected readonly phase = signal<Phase>('loading');
  protected readonly error = signal<string | null>(null);
  protected readonly signingIn = signal(false);
  protected readonly email = signal<ShownEmail | null>(null);
  protected readonly agents = signal<AgentSummary[] | null>(null);
  protected readonly agentId = signal<string | null>(null);
  protected readonly ownWords = signal('');
  protected readonly sendAttachments = signal(true);
  protected readonly maxAttachments = MAX_ATTACHMENTS;
  protected readonly maxAttachmentMegabytes = MAX_ATTACHMENT_MEGABYTES;
  protected readonly busy = signal<EmailAction | null>(null);
  protected readonly current = signal<RememberedConversation | null>(null);
  protected readonly conversation = signal<Conversation | null>(null);
  protected readonly message = signal('');
  protected readonly sending = signal(false);

  protected readonly questions = computed(() => {
    const c = this.conversation();
    return c ? openQuestions(c) : [];
  });
  protected readonly thread = computed(() => {
    const c = this.conversation();
    return c ? paneThread(c) : [];
  });

  private office: OfficeApi | null = null;
  private auth!: OutlookAuth;
  private mcp!: McpClient;
  private remembered!: EmailConversations;
  private lastAgent!: LastAgent;
  private reading = false;
  /** When a conversation that waits for the person, or for nobody, may be read again. */
  private nextIdleReadAt = 0;
  private destroyed = false;
  /** Counts the emails selected, so that a key made for an earlier one is dropped. */
  private selections = 0;
  /**
   * One key per start and per message (CONVENTIONS §15.14), kept while the same request is sent
   * again after a failure on the way.
   */
  private readonly startKey = new SubmissionKey(isMcpRetryable);
  private readonly messageKey = new SubmissionKey(isMcpRetryable);
  /**
   * What a start that failed on the way sent: its held attachments and the fence tag of its
   * message, so that the same start sent again is the same request, under the same key.
   */
  private pendingStart: {
    mailKey: string | null;
    send: boolean;
    held: HeldAttachments;
    tag: string;
  } | null = null;

  private readonly scroll = viewChild<ElementRef<HTMLElement>>('scroll');
  private readonly newest = computed(() => this.thread().at(-1)?.id ?? null);

  constructor() {
    // A conversation opens at its newest message, and a message that comes in comes into view.
    effect(() => {
      const box = this.scroll()?.nativeElement;
      if (!box || !this.newest()) return;
      afterNextRender(
        () => box.querySelector('ol > li:last-child')?.scrollIntoView?.({ block: 'start' }),
        { injector: this.injector },
      );
    });
    this.destroyRef.onDestroy(() => (this.destroyed = true));
    pollWhileVisible((shown) => void this.follow(shown), this.timing.activeMs);
  }

  ngOnInit(): void {
    const companyId = this.companyId();
    this.auth = new OutlookAuth(companyId);
    this.mcp = new McpClient(companyId, this.auth);
    this.lastAgent = new LastAgent(companyId);
    void this.boot();
  }

  private async boot(): Promise<void> {
    this.office = await loadOffice();
    if (this.destroyed) return;
    if (!this.office) {
      // Office.js did not load, or did not start: it was refused, unreachable or timed out.
      this.phase.set('no-office');
      return;
    }
    if (!this.office.context.mailbox) {
      this.phase.set('not-outlook');
      return;
    }
    // Every Outlook of the mailbox shares the roaming settings (ADR-0076).
    this.remembered = new EmailConversations(
      this.companyId(),
      this.office.context.roamingSettings ?? null,
    );
    try {
      // A pinned pane follows the selected email (Mailbox 1.5).
      this.office.context.mailbox.addHandlerAsync(
        this.office.EventType.ItemChanged,
        () => void this.readItem(),
      );
    } catch {
      // An older Outlook: the pane reads the email it was opened on.
    }
    await this.readItem();
    if (this.destroyed) return;
    if (this.auth.isSignedIn()) {
      this.phase.set('ready');
      void this.loadAgents();
      void this.follow();
    } else {
      this.phase.set('signed-out');
    }
  }

  protected async signIn(): Promise<void> {
    if (!this.office || this.signingIn()) return;
    this.signingIn.set(true);
    this.error.set(null);
    try {
      await this.auth.signIn(this.office);
      this.phase.set('ready');
      void this.loadAgents();
      void this.follow();
    } catch (error) {
      if (!(error instanceof SignInError && error.dismissed)) {
        this.error.set(error instanceof Error ? error.message : 'The sign-in did not finish.');
      }
    } finally {
      this.signingIn.set(false);
    }
  }

  protected async signOut(): Promise<void> {
    const revoked = await this.auth.signOut();
    this.agents.set(null);
    this.conversation.set(null);
    this.error.set(
      revoked
        ? null
        : 'Signed out on this computer, but Tinfirm did not confirm it. Revoke “Tinfirm for Outlook” under Connected apps on your profile in Tinfirm.',
    );
    this.phase.set('signed-out');
  }

  /** The email Outlook shows now, and the conversation remembered for it. */
  private async readItem(): Promise<void> {
    const item = this.office?.context.mailbox?.item ?? null;
    const selection = ++this.selections;
    const key = item ? await emailKey(item) : null;
    // Another email was selected while this one's key was made.
    if (selection !== this.selections) return;
    const mail = item ? shown(item, key) : null;
    this.email.set(mail);
    // Before ADR-0076 this computer remembered a conversation by Outlook's item id.
    const legacyKey = item?.itemId ?? item?.internetMessageId ?? null;
    this.current.set(key ? this.remembered.get(key, legacyKey) : null);
    this.conversation.set(null);
    this.message.set('');
    this.error.set(null);
    this.pendingStart = null;
    void this.follow();
  }

  private async loadAgents(): Promise<void> {
    try {
      const page = await this.mcp.listAgents();
      // The person signed out meanwhile: nothing of the answer lands.
      if (this.phase() !== 'ready') return;
      const usable = page.items.filter((agent) => agent.usableByMe && agent.status === 'ACTIVE');
      this.agents.set(usable);
      const last = this.lastAgent.get();
      this.agentId.set(usable.find((agent) => agent.id === last)?.id ?? usable[0]?.id ?? null);
    } catch (error) {
      this.fail(error);
    }
  }

  protected agentsAgain(): void {
    this.error.set(null);
    void this.loadAgents();
  }

  protected chooseAgent(agentId: string | null | undefined): void {
    if (!agentId) return;
    this.agentId.set(agentId);
    this.lastAgent.set(agentId);
  }

  /**
   * Starts the conversation about the open email, as the person asked at the click: the email,
   * the agent, their words and whether its attachments go are read before the first wait, so that
   * a change made while the email is read or its files are held is for the next start.
   */
  protected async start(action: EmailAction): Promise<void> {
    const office = this.office;
    const item = office?.context.mailbox?.item;
    const agentId = this.agentId();
    const mail = this.email();
    const ownWords = this.ownWords();
    const send = this.sendAttachments();
    if (!office || !item || !agentId || !mail || this.busy()) return;
    this.busy.set(action);
    this.error.set(null);
    try {
      const body = await bodyText(office, item);
      const { held, tag } = await this.holdFor(office, item, mail, send);
      const open: OpenEmail = {
        subject: item.subject ?? '',
        from: item.from ?? null,
        to: item.to ?? [],
        cc: item.cc ?? [],
        date: item.dateTimeCreated ?? null,
        body,
        attached: held.attached,
        leftOut: held.leftOut,
      };
      const request = {
        agent: agentId,
        message: emailRequest(action, open, ownWords, tag),
        fileIds: held.ids,
      };
      const started = await submitWithKey(this.startKey, request, (key) =>
        this.mcp.startConversation(request.agent, request.message, key, request.fileIds),
      );
      this.pendingStart = null;
      const remembered = mail.key
        ? this.remembered.remember(mail.key, started, action)
        : {
            conversationId: started.id,
            agentName: started.agentName,
            action,
            startedAt: new Date().toISOString(),
          };
      if (this.email() === mail) {
        this.current.set(remembered);
        this.conversation.set(started);
        // Words written since the click are not the ones sent: they stay.
        if (this.ownWords() === ownWords) this.ownWords.set('');
      }
    } catch (error) {
      // A failure on the way keeps the held files for the same start, sent again with its key.
      if (!isMcpRetryable(error)) this.pendingStart = null;
      this.fail(error);
    } finally {
      this.busy.set(null);
    }
  }

  /**
   * The email's attachments held for the start, and the fence tag of its message: those of a
   * start of the same email and choice that failed on the way, so that the start sent again is
   * the same request, else held and drawn now. `send` is the choice at the click.
   */
  private async holdFor(
    office: OfficeApi,
    item: MessageRead,
    mail: ShownEmail,
    send: boolean,
  ): Promise<{ held: HeldAttachments; tag: string }> {
    const kept = this.pendingStart;
    if (kept && kept.mailKey === mail.key && kept.send === send) return kept;
    const held = await holdAttachments(office, item, send, (name, type, file) =>
      this.mcp.holdFile(name, type, file),
    );
    const pending = { mailKey: mail.key, send, held, tag: fenceTag() };
    this.pendingStart = pending;
    return pending;
  }

  /**
   * Reads the conversation: once when none was read yet, every `activeMs` while its turn goes,
   * every `idleMs` while it waits for the person (who may act in Tinfirm) or for nobody, at once
   * when the pane is `shown` again, and no more once it has ended.
   */
  private async follow(shown = false): Promise<void> {
    if (shown) this.nextIdleReadAt = 0;
    const remembered = this.current();
    const read = this.conversation();
    if (!remembered || this.phase() !== 'ready' || this.reading) return;
    if (read && read.state === 'ENDED') return;
    if (read && !isActive(read) && Date.now() < this.nextIdleReadAt) return;
    this.reading = true;
    try {
      const conversation = await this.mcp.getConversation(remembered.conversationId);
      // The person signed out meanwhile: nothing of the answer lands.
      if (this.phase() !== 'ready') return;
      this.nextIdleReadAt = Date.now() + this.timing.idleMs;
      if (this.current() === remembered) this.conversation.set(conversation);
    } catch (error) {
      this.fail(error);
    } finally {
      this.reading = false;
    }
  }

  protected mayWrite(conversation: Conversation): boolean {
    if (conversation.state !== 'OPEN' || isActive(conversation)) return false;
    return (this.questions().length ? conversation.mayAnswer : conversation.mayPost) === true;
  }

  protected async send(): Promise<void> {
    const conversation = this.conversation();
    const remembered = this.current();
    const body = this.message().trim();
    if (!conversation || !body || this.sending()) return;
    this.sending.set(true);
    this.error.set(null);
    try {
      const request = {
        conversation: conversation.id,
        body,
        answersOpenQuestions: this.questions().length > 0,
      };
      // The answer is the conversation as it is now, the message among its messages: the pane
      // shows it from the answer, and reads nothing more for it, so that a read that fails after
      // the message was taken cannot leave it in the composer to be sent twice.
      const sent = await submitWithKey(this.messageKey, request, (key) =>
        this.mcp.sendMessage(request.conversation, request.body, request.answersOpenQuestions, key),
      );
      // The person may have selected another email meanwhile: its pane is not this conversation's.
      if (this.current() === remembered) {
        this.message.set('');
        this.conversation.set(sent);
      }
    } catch (error) {
      this.fail(error);
    } finally {
      this.sending.set(false);
    }
  }

  /** Outlook's own reply form, with the agent's text: the person edits and sends it. */
  protected useAsReply(markdown: string): void {
    this.office?.context.mailbox?.item?.displayReplyForm({ htmlBody: replyHtml(markdown) });
  }

  protected startOver(): void {
    const mail = this.email();
    if (mail?.key) this.remembered.forget(mail.key);
    this.current.set(null);
    this.conversation.set(null);
    this.message.set('');
    this.pendingStart = null;
  }

  protected conversationUrl(remembered: RememberedConversation): string {
    return `${location.origin}/c/${this.companyId()}/conversations/${remembered.conversationId}`;
  }

  /** Whom the email is from, and how many attachments it has. */
  protected describe(mail: ShownEmail): string {
    const files = mail.attachments
      ? `${mail.attachments} ${mail.attachments === 1 ? 'attachment' : 'attachments'}`
      : '';
    if (!mail.from) return files;
    return `From ${mail.from}${files ? `, with ${files}` : ''}`;
  }

  protected statusOf(conversation: Conversation) {
    return paneStatus(conversation);
  }

  private fail(error: unknown): void {
    if (error instanceof SignedOutError) {
      this.phase.set('signed-out');
    }
    this.error.set(toolErrorMessage(error));
  }
}
