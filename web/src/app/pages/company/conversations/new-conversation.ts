import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  resource,
  signal,
  untracked,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideBot,
  lucideChevronRight,
  lucideChevronsUpDown,
  lucideFolderGit2,
  lucideTicket,
  lucideUserRoundKey,
  lucideWandSparkles,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { HlmKbdImports } from '@spartan-ng/helm/kbd';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import {
  getAgent,
  getAgentReadiness,
  listAgents,
  listConversations,
  listMyAccounts,
  listSystems,
  startConversation,
} from '../../../api/generated/functions';
import type {
  AgentReadiness,
  ConversationStartRequest,
  ConversationSubjectInput,
  ExternalSystem,
} from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { CallerPrincipal } from '../../../core/caller-principal';
import { loadAll } from '../../../core/company-data';
import { CurrentCompany } from '../../../core/current-company';
import { mediaQuery, PHONE_SCREEN, THREE_COLUMNS } from '../../../core/media-query';
import { Notify } from '../../../core/notify';
import { SubmissionKey, submitWithKey } from '../../../core/submission-key';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { Notice } from '../../../shared/place/notice';
import { PANEL } from '../../../shared/place/panel';
import { TONE_TEXT } from '../../../shared/place/state-text';
import { THING } from '../../../shared/place/thing-page';
import { Tile } from '../../../shared/place/tile';
import { signInReturn } from '../../../shared/sign-in-result';
import { WhoActsWhoPays } from '../../../shared/who-acts-who-pays';
import { plural } from '../../../shared/words';
import { WideningCard } from '../agents/widening-card';
import { AgentPicker } from './agent-picker';
import { MAX_MESSAGE, MOD_KEY } from './composer';
import { ConnectNow } from './connect-now';
import { IssuePanel } from './issue-panel';
import {
  agentNote,
  conversationTitle,
  MAX_REPOSITORIES,
  paysLine,
  readinessNotes,
  startProblem,
  SUBJECT_KINDS,
  TO_CONNECT,
} from './new-conversation-words';

/** How many of the reader's conversations say whom they talked to last. */
const LAST_CONVERSATIONS = 20;
/** How many agents "You talked to last" names. */
const LAST_AGENTS = 3;

/** What of the conversation opens over the page. */
type Part = 'agent' | 'issue' | 'repositories' | 'who';

/**
 * Start a conversation, `conversations/new?agentId=&subjectSystemId=&subjectKey=` (plan §4.2,
 * ADR-0146): to whom, the message, and in one line who acts and who pays, before anything goes.
 *
 * The agent is the address's, else the only one the reader may use, else the one they talked to
 * last; its row says what it acts with, or what it lacks, and opens the others. Under the message
 * are what it is about (an issue or a change request) and the repositories of the workspace (the
 * agent's, preset from the settings' defaults), each a chip that opens it. The line of who acts and
 * who pays opens the whole of it, from the agent's readiness (`getAgentReadiness`). Start (or
 * Ctrl+Enter / ⌘+Enter) sends `startConversation`, an idempotent submission, and opens it.
 *
 * What stands between the agent and the message is what the reader should know or do first: an
 * account to connect (now, or when the agent first needs it), a new version of the agent to accept
 * (W3's card), a first turn that would wait, and nobody who can pay (`REFUSED`: Start is off).
 */
@Component({
  selector: 'app-new-conversation',
  imports: [
    RouterLink,
    NgIcon,
    HlmButton,
    HlmEmptyImports,
    HlmKbdImports,
    HlmSpinner,
    AgentPicker,
    ConnectNow,
    ErrorState,
    IssuePanel,
    ListSkeleton,
    Notice,
    PANEL,
    THING,
    Tile,
    WhoActsWhoPays,
    WideningCard,
  ],
  providers: [
    provideIcons({
      lucideBot,
      lucideChevronRight,
      lucideChevronsUpDown,
      lucideFolderGit2,
      lucideTicket,
      lucideUserRoundKey,
      lucideWandSparkles,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex min-h-0 flex-1 flex-col',
    'data-testid': 'new-conversation',
  },
  template: `
    @let companyId = current.id() ?? '';
    <app-thing-page
      heading="New conversation"
      backLabel="conversations"
      [back]="['/c', companyId, 'conversations']"
      [keepQuery]="false"
      [beside]="beside()"
    >
      @if (title(); as t) {
        <span
          thingState
          class="truncate"
          data-testid="title-preview"
          title="The first line of the message becomes its title"
          >{{ t }}</span
        >
      }
      @if (agentsRes.isLoading() && !agentsRes.hasValue()) {
        <app-list-skeleton class="block p-4" [rows]="3" />
      } @else if (agentsRes.error(); as error) {
        <app-error-state
          class="block p-4"
          [error]="error"
          heading="Couldn't load the agents you may use"
          (retry)="agentsRes.reload()"
        />
      } @else if (none()) {
        <div hlmEmpty data-testid="no-agents">
          <div hlmEmptyHeader>
            <div hlmEmptyMedia variant="icon"><ng-icon name="lucideBot" aria-hidden="true" /></div>
            <h2 hlmEmptyTitle>No agent is shared with you yet</h2>
            <p hlmEmptyDescription>
              {{
                assistant()
                  ? 'The Setup assistant can make your first one with you. It takes a few minutes.'
                  : 'Ask an agent’s owner to share it with one of your groups, or make one of your own.'
              }}
            </p>
          </div>
          <div hlmEmptyContent>
            <div class="flex flex-wrap justify-center gap-2">
              @if (assistant(); as a) {
                <button
                  hlmBtn
                  type="button"
                  data-testid="no-agents-assistant"
                  (click)="choose(a.id)"
                >
                  Make one with the assistant
                </button>
              }
              <a
                hlmBtn
                [variant]="assistant() ? 'outline' : 'default'"
                [routerLink]="['/c', companyId, 'agents', 'new']"
                >Make one yourself</a
              >
            </div>
          </div>
        </div>
      } @else {
        <form
          id="new-conversation-form"
          class="mx-auto flex min-h-full w-full max-w-[42.5rem] flex-col gap-3.5 px-4 py-3.5 md:gap-4 md:px-0 md:py-6 md:max-lg:px-5"
          novalidate
          (submit)="start($event)"
        >
          <button
            type="button"
            class="hover:bg-accent/50 focus-visible:ring-ring/50 flex min-h-15 w-full items-center gap-3 rounded-[14px] border px-3.5 py-2 text-start outline-none focus-visible:ring-3"
            aria-haspopup="dialog"
            data-testid="agent-select"
            [attr.data-agent]="chosenId()"
            (click)="part.set('agent')"
          >
            @if (chosen(); as a) {
              @if (a.builtIn) {
                <app-tile icon="lucideWandSparkles" tone="agent" />
              } @else {
                <app-tile [agent]="a.name" [off]="a.status === 'PAUSED'" />
              }
              <span class="flex min-w-0 flex-1 flex-col">
                <span class="sr-only">To</span>
                <span class="truncate text-[0.9375rem] leading-5 font-semibold">{{ a.name }}</span>
                @if (note(); as n) {
                  <span
                    class="truncate text-[0.8125rem] leading-[1.125rem]"
                    data-testid="readiness-state"
                    [attr.data-state]="n.key"
                    [class]="tones[n.tone]"
                    >{{ n.text }}</span
                  >
                } @else {
                  <span class="text-muted-foreground text-[0.8125rem] leading-[1.125rem]">{{
                    readinessRes.error() ? '@' + a.handle : 'Looking what it needs…'
                  }}</span>
                }
              </span>
            } @else {
              <app-tile icon="lucideBot" />
              <span class="text-muted-foreground flex-1 text-[0.9375rem] font-semibold"
                >Pick an agent</span
              >
            }
            <ng-icon
              name="lucideChevronsUpDown"
              class="text-muted-foreground shrink-0 text-lg"
              aria-hidden="true"
            />
          </button>

          @if (error(); as message) {
            <app-notice tone="fail" role="alert" data-testid="start-error">{{
              message
            }}</app-notice>
          }
          @if (readinessRes.error(); as failed) {
            <app-notice tone="fail" role="alert" data-testid="readiness-error">{{
              readinessMessage(failed)
            }}</app-notice>
          }
          @if (agent()?.status === 'PAUSED') {
            <app-notice tone="warn" data-testid="agent-paused"
              >{{ agent()!.name }} is paused: you can start, and its first turn waits until it is
              resumed.</app-notice
            >
          }
          @for (n of notes(); track n.key) {
            @if (n.tone === 'refused') {
              <app-notice tone="fail" role="alert" data-testid="readiness-refused">{{
                n.text
              }}</app-notice>
            } @else {
              <app-notice tone="warn" data-testid="readiness-waits" [attr.data-note]="n.key">{{
                n.text
              }}</app-notice>
            }
          }
          @if (agent(); as a) {
            @if (a.widening) {
              <app-widening-card
                [companyId]="companyId"
                [agent]="a"
                [widening]="a.widening"
                (accepted)="onAccepted()"
              />
            }
          }
          @for (s of toConnect(); track s.systemId) {
            <section
              class="border-human/40 flex flex-col gap-2.5 rounded-[14px] border p-3.5"
              data-testid="connect-box"
              [attr.aria-label]="'Your account on ' + s.name"
            >
              <div class="flex flex-col gap-1">
                <h2 class="text-[0.9375rem] leading-[1.3125rem] font-semibold">
                  {{
                    s.binding === 'RECONNECT_YOURS'
                      ? 'Your ' + s.name + ' account needs signing in again'
                      : 'It uses ' + s.name + ' with your account'
                  }}
                </h2>
                <p class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty">
                  Connect it now, or when the agent first needs it. You can take it back at any
                  time.
                </p>
              </div>
              <app-connect-now
                [companyId]="companyId"
                [systemId]="s.systemId"
                [systemName]="s.name"
                [systemKind]="s.kind"
                [signInAvailable]="signIn().get(s.systemId) ?? false"
                (connected)="onConnected(s.name)"
              />
            </section>
          }

          <div
            class="md:border-input md:focus-within:border-ring md:focus-within:ring-ring/30 flex flex-auto flex-col gap-2.5 md:flex-none md:rounded-[14px] md:border md:px-3.5 md:py-3 md:transition-[border-color,box-shadow] md:focus-within:ring-3"
            data-testid="first-message-box"
          >
            <label class="sr-only" for="new-message-text">Your first message</label>
            <p class="sr-only" id="new-message-hint">
              Markdown. Its first line becomes the conversation’s title.
            </p>
            <textarea
              #messageInput
              id="new-message-text"
              class="placeholder:text-muted-foreground block min-h-30 w-full flex-auto resize-none bg-transparent px-0.5 py-1 text-[1.0625rem] leading-normal outline-none [field-sizing:content] md:max-h-[50vh] md:min-h-55 md:text-[0.9375rem]"
              data-testid="first-message"
              aria-describedby="new-message-hint"
              [attr.maxlength]="maxMessage"
              [placeholder]="
                chosen() ? 'What should ' + chosen()!.name + ' do?' : 'What should it do?'
              "
              [value]="message()"
              (input)="message.set(messageInput.value)"
              (keydown)="onKeydown($event)"
            ></textarea>
            <div class="flex flex-wrap gap-2 empty:hidden">
              @if (subjectSystems().length > 0 || subject()) {
                <button
                  type="button"
                  aria-haspopup="dialog"
                  data-testid="subject-open"
                  [class]="chip"
                  [class.chip-on]="!!subject()"
                  (click)="part.set('issue')"
                >
                  <ng-icon name="lucideTicket" class="shrink-0 text-base" aria-hidden="true" />
                  <span class="truncate">{{ subject()?.key ?? 'Issue' }}</span>
                </button>
              }
              @if (repositories().length > 0) {
                <button
                  type="button"
                  aria-haspopup="dialog"
                  data-testid="repositories-open"
                  [class]="chip"
                  [class.chip-on]="chosenRepos().size > 0"
                  [disabled]="!settingsRead()"
                  (click)="part.set('repositories')"
                >
                  <ng-icon name="lucideFolderGit2" class="shrink-0 text-base" aria-hidden="true" />
                  <span class="truncate">{{ reposText() }}</span>
                </button>
              }
            </div>
          </div>
          @if (chosenRepos().size > maxRepositories) {
            <app-notice tone="fail" role="alert">Pick at most 20 repositories.</app-notice>
          }

          <div class="flex items-center gap-3">
            <div class="min-w-0 flex-1">
              @if (readiness(); as r) {
                <button
                  type="button"
                  class="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 flex max-w-full items-center gap-2 rounded-md text-start text-[0.8125rem] leading-[1.125rem] outline-none focus-visible:ring-3 max-md:min-h-11"
                  aria-haspopup="dialog"
                  data-testid="who-open"
                  (click)="part.set('who')"
                >
                  <ng-icon
                    name="lucideUserRoundKey"
                    class="shrink-0 text-base"
                    aria-hidden="true"
                  />
                  <span class="min-w-0">{{ pays(r) }}</span>
                  <ng-icon name="lucideChevronRight" class="shrink-0" aria-hidden="true" />
                  <span class="sr-only">Who acts and who pays</span>
                </button>
              }
            </div>
            @if (!phone()) {
              <span class="text-muted-foreground flex shrink-0 items-center gap-1 text-xs">
                <kbd hlmKbd>{{ modKey }}</kbd>
                <kbd hlmKbd>Enter</kbd>
                <span class="sr-only">to start</span>
              </span>
              <button
                hlmBtn
                type="submit"
                class="shrink-0"
                data-testid="start-conversation"
                [disabled]="!canStart()"
              >
                @if (busy()) {
                  <hlm-spinner aria-hidden="true" />
                }
                Start
              </button>
            }
          </div>
        </form>
      }
      @if (phone() && !none() && agentsRes.hasValue()) {
        <button
          thingFoot
          hlmBtn
          type="submit"
          form="new-conversation-form"
          class="h-[46px] flex-1"
          data-testid="start-conversation"
          [disabled]="!canStart()"
        >
          @if (busy()) {
            <hlm-spinner aria-hidden="true" />
          }
          Start
        </button>
      }
    </app-thing-page>

    <app-agent-picker
      [open]="part() === 'agent'"
      [companyId]="companyId"
      [agents]="agents()"
      [chosen]="chosenId()"
      [recent]="recent()"
      (picked)="choose($event)"
      (closed)="part.set(null)"
    />
    <app-issue-panel
      [open]="part() === 'issue'"
      [systems]="subjectSystems()"
      [value]="subject() ?? halfSubject()"
      (changed)="setSubject($event)"
      (closed)="part.set(null)"
    />
    <app-panel
      heading="Repositories"
      description="The workspace of its turns, preset from your settings of the agent."
      testId="repositories"
      width="narrow"
      [open]="part() === 'repositories'"
      (closed)="part.set(null)"
    >
      <ul class="divide-y">
        @for (repo of repositories(); track repo.repositoryId) {
          <li [attr.data-repository]="repo.repositoryId">
            <label
              class="has-[:focus-visible]:ring-ring/50 flex min-h-14 cursor-pointer items-center gap-3 rounded-[10px] py-2 has-[:focus-visible]:ring-3"
            >
              <input
                type="checkbox"
                class="accent-primary size-5 shrink-0 outline-none"
                [checked]="chosenRepos().has(repo.repositoryId)"
                [disabled]="!settingsRead()"
                (change)="toggleRepo(repo.repositoryId, $any($event.target).checked)"
              />
              <span class="flex min-w-0 flex-col">
                <span class="truncate text-[0.9375rem] leading-5 font-semibold">{{
                  repo.name
                }}</span>
                <span class="text-muted-foreground text-[0.8125rem] leading-[1.125rem]">{{
                  repo.access === 'WRITE' ? 'It may push to its own branch' : 'It may only read'
                }}</span>
              </span>
            </label>
          </li>
        }
      </ul>
      @if (readinessRes.error() && !pickedRepos()) {
        <p class="text-muted-foreground pt-3 text-sm" data-testid="repositories-from-settings">
          Your settings could not be read: unless you tick some, it starts with your default
          repositories.
        </p>
      } @else if (chosenRepos().size === 0 && reposNamed()) {
        <p class="text-muted-foreground pt-3 text-sm" data-testid="no-repository">
          No repository: the agent asks you if it needs one.
        </p>
      }
      <button
        panelFoot
        hlmBtn
        type="button"
        class="max-md:flex-1"
        data-testid="repositories-done"
        (click)="part.set(null)"
      >
        Done
      </button>
    </app-panel>
    <app-panel
      heading="Who acts and who pays"
      description="An agent holds no credentials: it acts as you, with the accounts below."
      testId="readiness"
      width="narrow"
      [open]="part() === 'who'"
      (closed)="part.set(null)"
    >
      <app-who-acts-who-pays
        heading=""
        [framed]="false"
        [readiness]="readiness()"
        [access]="caller.modelAccess()"
        [accounts]="accounts()"
      />
      <div class="pt-3 text-sm">
        <h3 class="text-muted-foreground text-xs font-semibold">Who can read it</h3>
        <p>You. An Owner can too, and you would see that they did.</p>
      </div>
    </app-panel>
  `,
})
export class NewConversation {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly notify = inject(Notify);
  protected readonly current = inject(CurrentCompany);
  protected readonly caller = inject(CallerPrincipal);

  /** From the query (`?agentId=&subjectSystemId=&subjectKey=&prompt=`). */
  readonly agentId = input<string | undefined>();
  readonly subjectSystemId = input<string | undefined>();
  readonly subjectKey = input<string | undefined>();
  /** The first message to start with, which the person reads and may change before Start. */
  readonly prompt = input<string | undefined>();

  private readonly back = signInReturn();
  private readonly startKey = new SubmissionKey();

  protected readonly phone = mediaQuery(PHONE_SCREEN);
  protected readonly beside = mediaQuery(THREE_COLUMNS);
  /** What is open over the page. */
  protected readonly part = signal<Part | null>(null);
  protected readonly tones = TONE_TEXT;
  protected readonly chip =
    'border-input hover:bg-accent focus-visible:ring-ring/50 inline-flex h-10 max-w-full min-w-0 items-center gap-2 rounded-full border ps-3 pe-3.5 text-sm font-semibold outline-none focus-visible:ring-3 disabled:opacity-50 [&.chip-on]:bg-primary/10 [&.chip-on]:text-primary [&.chip-on]:border-transparent md:h-8.5';
  protected readonly maxMessage = MAX_MESSAGE;
  protected readonly maxRepositories = MAX_REPOSITORIES;
  protected readonly modKey = MOD_KEY;

  // --- What the reader may use ------------------------------------------------------------------

  protected readonly agentsRes = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) =>
      loadAll((cursor) => this.api.invoke(listAgents, { companyId, usable: true, cursor })),
  });
  protected readonly agents = computed(() =>
    this.agentsRes.hasValue() ? (this.agentsRes.value() ?? []) : [],
  );

  /** The company's Setup assistant, while the reader may talk to it. */
  protected readonly assistant = computed(() => this.agents().find((a) => a.builtIn) ?? null);
  /** No agent but the Setup assistant is there, and nobody asked for that one. */
  protected readonly none = computed(
    () => !this.chosenId() && this.agentsRes.hasValue() && this.agents().every((a) => a.builtIn),
  );

  /** The reader's latest conversations, for whom they talk to; that it cannot be read says nothing. */
  private readonly lastRes = resource({
    params: () => this.current.id(),
    loader: async ({ params: companyId }) => {
      const mine = { companyId, limit: LAST_CONVERSATIONS };
      return this.api.invoke(listConversations, mine).catch(() => ({ items: [] }));
    },
  });
  protected readonly recent = computed<string[]>(() => {
    const usable = new Set(this.agents().flatMap((a) => (a.builtIn ? [] : [a.id])));
    const last = this.lastRes.hasValue() ? (this.lastRes.value()?.items ?? []) : [];
    return [...new Set(last.map((c) => c.agentId))]
      .filter((id) => usable.has(id))
      .slice(0, LAST_AGENTS);
  });

  /** The agent picked: the query's, else the only one the reader may use, else the last one. */
  protected readonly chosenId = linkedSignal<string | null>(() => {
    const fromQuery = this.agentId();
    if (fromQuery) return fromQuery;
    const own = this.agents().filter((a) => !a.builtIn);
    return own.length === 1 ? own[0].id : (this.recent()[0] ?? null);
  });
  /** The agent's row of the list, which is there before the agent itself is read. */
  protected readonly chosen = computed(
    () => this.agents().find((a) => a.id === this.chosenId()) ?? this.agent(),
  );

  /** Bumped after an account is connected or a version accepted: the readiness is read again. */
  private readonly version = signal(0);

  protected readonly agentRes = resource({
    params: () => {
      const companyId = this.current.id();
      const agentId = this.chosenId();
      return companyId && agentId ? { companyId, agentId, v: this.version() } : undefined;
    },
    loader: ({ params }) =>
      this.api.invoke(getAgent, { companyId: params.companyId, agentId: params.agentId }),
  });
  protected readonly agent = computed(() => {
    const a = this.agentRes.hasValue() ? this.agentRes.value() : undefined;
    return a && a.id === this.chosenId() ? a : null;
  });

  protected readonly readinessRes = resource({
    params: () => {
      const companyId = this.current.id();
      const agentId = this.chosenId();
      return companyId && agentId ? { companyId, agentId, v: this.version() } : undefined;
    },
    loader: ({ params }) =>
      this.api.invoke(getAgentReadiness, { companyId: params.companyId, agentId: params.agentId }),
  });
  protected readonly readiness = computed(() => {
    if (!this.readinessRes.hasValue() || this.readinessRes.error()) return null;
    return this.readinessRes.value() ?? null;
  });
  protected readonly notes = computed(() => {
    const r = this.readiness();
    return r ? readinessNotes(r) : [];
  });
  protected readonly refused = computed(() => this.readiness()?.payer.state === 'REFUSED');
  /** Under the agent's name: what it acts with, or what it lacks. */
  protected readonly note = computed(() => {
    const r = this.readiness();
    return r ? agentNote(r, this.agent()?.status === 'PAUSED') : null;
  });
  protected readonly toConnect = computed(() =>
    (this.readiness()?.systems ?? []).filter((s) => TO_CONNECT.has(s.binding)),
  );

  private readonly accountsRes = resource({
    params: () => {
      const companyId = this.current.id();
      return companyId ? { companyId, v: this.version() } : undefined;
    },
    loader: ({ params }) => this.api.invoke(listMyAccounts, { companyId: params.companyId }),
  });
  protected readonly accounts = computed(() =>
    this.accountsRes.hasValue() ? (this.accountsRes.value()?.items ?? []) : [],
  );
  protected readonly signIn = computed<ReadonlyMap<string, boolean>>(
    () => new Map(this.accounts().map((a) => [a.system.id, a.oauthAvailable])),
  );

  private readonly systemsRes = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) =>
      loadAll((cursor) => this.api.invoke(listSystems, { companyId, cursor })),
  });
  /** The company's trackers and code hosts: what a conversation can be about. */
  protected readonly subjectSystems = computed<ExternalSystem[]>(() =>
    (this.systemsRes.hasValue() ? (this.systemsRes.value() ?? []) : []).filter(
      (s) => SUBJECT_KINDS.has(s.kind) && !s.personal,
    ),
  );

  // --- The form ---------------------------------------------------------------------------------

  /** What it is about, from the address or as the reader wrote it. */
  protected readonly subject = linkedSignal<ConversationSubjectInput | null>(() => {
    const systemId = this.subjectSystemId();
    const key = this.subjectKey()?.trim();
    return systemId && key ? { systemId, key } : null;
  });
  /** An address that names only a system, or only a key: what is known, for the reader to finish. */
  protected readonly halfSubject = computed<ConversationSubjectInput | null>(() => {
    const systemId = this.subjectSystemId() ?? '';
    const key = this.subjectKey()?.trim() ?? '';
    return systemId || key ? { systemId, key } : null;
  });
  protected readonly message = linkedSignal(() => (this.prompt() ?? '').slice(0, MAX_MESSAGE));
  protected readonly title = computed(() => conversationTitle(this.message()));

  /**
   * The agent's repositories the reader's turns use, the only ones a start may name: as the version
   * they accepted has them (one the new version adds waits for the acceptance, one it raises keeps
   * the access accepted), less those of a system their settings switch off.
   */
  protected readonly repositories = computed(() => {
    const agent = this.agent();
    if (!agent) return [];
    const off = new Set(this.readiness()?.settings.systemsOff ?? []);
    const widened = new Map(
      (agent.widening?.repositories ?? []).map((r) => [r.repositoryId, r.was ?? null]),
    );
    return agent.repositories.flatMap((r) => {
      if (off.has(r.systemId)) return [];
      if (!widened.has(r.repositoryId)) return [r];
      const was = widened.get(r.repositoryId);
      return was ? [{ ...r, access: was }] : [];
    });
  });
  /**
   * Whether the agent's readiness, with the reader's settings, has answered for this agent (or
   * failed): until then the defaults are not known, so the repositories cannot be chosen and Start
   * waits, or the start would name more repositories than the settings do.
   */
  protected readonly settingsRead = computed(
    () => !!this.chosenId() && !this.readinessRes.isLoading(),
  );
  /** The repositories the reader ticked themselves, for this agent: `null` until they change one. */
  protected readonly pickedRepos = linkedSignal<string | null, ReadonlySet<string> | null>({
    source: () => this.chosenId(),
    computation: () => null,
  });
  /**
   * The workspace: the reader's own choice, else the settings' default repositories, else all of
   * the agent's. A choice stays when the readiness is read again. Without the settings nothing is
   * ticked: the start leaves the list to the server, which knows the defaults.
   */
  protected readonly chosenRepos = computed<ReadonlySet<string>>(() => {
    const picked = this.pickedRepos();
    if (picked) return picked;
    if (!this.readiness()) return new Set<string>();
    const repos = this.repositories().map((r) => r.repositoryId);
    const defaults = (this.readiness()?.settings.defaultRepositoryIds ?? []).filter((id) =>
      repos.includes(id),
    );
    return new Set(defaults.length > 0 ? defaults : repos);
  });
  /**
   * Whether the start names its repositories: with the settings, or with a choice of the
   * reader's. Without either (the settings' read failed), the list is left out and the server
   * takes the defaults, so an empty choice is no "no repository".
   */
  protected readonly reposNamed = computed(() => !!this.readiness() || !!this.pickedRepos());

  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  /** On the chip of the repositories: the one by its name, more by their number. */
  protected readonly reposText = computed(() => {
    const chosen = this.repositories().filter((r) => this.chosenRepos().has(r.repositoryId));
    if (chosen.length === 1) return chosen[0].name;
    if (chosen.length > 1) return plural(chosen.length, 'repository', 'repositories');
    return this.reposNamed() ? 'No repository' : 'Your default repositories';
  });

  protected readonly canStart = computed(
    () =>
      !!this.agent() &&
      this.settingsRead() &&
      !this.busy() &&
      !this.refused() &&
      !!this.message().trim() &&
      this.chosenRepos().size <= MAX_REPOSITORIES,
  );

  constructor() {
    // An address that says half of what it is about asks for the other half.
    effect(() => {
      if (!this.subject() && this.halfSubject() && this.subjectSystems().length > 0) {
        untracked(() => this.part.set('issue'));
      }
    });
    // Back from "Sign in with …" of Connect now: say what happened and read the readiness again.
    effect(() => {
      const result = this.back.result();
      if (!result) return;
      untracked(() => {
        this.back.dismiss();
        if (result.connected) {
          this.notify.success(result.message, 'The agent acts with it from the first turn.');
          this.version.update((v) => v + 1);
        } else {
          this.notify.warning('Nothing was connected', result.message);
        }
      });
    });
  }

  protected choose(agentId: string): void {
    this.part.set(null);
    this.chosenId.set(agentId);
    this.error.set(null);
    // In the URL too, so that a sign-in started here comes back to this agent.
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { agentId },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  protected setSubject(subject: ConversationSubjectInput | null): void {
    this.subject.set(subject);
    this.part.set(null);
  }

  protected pays(r: AgentReadiness): string {
    return paysLine(r, this.caller.modelAccess());
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) void this.start(event);
  }

  protected toggleRepo(repositoryId: string, on: boolean): void {
    const next = new Set(this.chosenRepos());
    if (on) next.add(repositoryId);
    else next.delete(repositoryId);
    this.pickedRepos.set(next);
  }

  protected onAccepted(): void {
    this.version.update((v) => v + 1);
    this.notify.success('Version accepted', 'Your conversations use it from their next turn.');
  }

  protected onConnected(system: string): void {
    this.version.update((v) => v + 1);
    this.notify.success(`${system} is connected`, 'The agent acts with your own account there.');
  }

  protected readinessMessage(error: unknown): string {
    return problemMessage(error, { AGENT_NOT_USABLE: 'This agent is not shared with you.' });
  }

  /** The request, as `startConversation` takes it. */
  private request(): ConversationStartRequest | null {
    const agent = this.agent();
    if (!agent) return null;
    const request: ConversationStartRequest = { agentId: agent.id, message: this.message().trim() };
    const subject = this.subject();
    if (subject) request.subject = subject;
    // Without the settings (their read failed) and without a choice of the reader's, the list is
    // left out: the server then takes the settings' defaults, else all of the agent's.
    if (this.repositories().length > 0 && this.reposNamed()) {
      // In the agent's order, so that the same choice is the same submission; none ticked is an
      // empty list, which starts without a repository (left out, it would be the defaults).
      request.repositoryIds = this.repositories()
        .map((r) => r.repositoryId)
        .filter((id) => this.chosenRepos().has(id));
    }
    return request;
  }

  protected async start(event: Event): Promise<void> {
    event.preventDefault();
    const companyId = this.current.id();
    const body = this.request();
    if (!companyId || !body || !this.canStart()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const conversation = await submitWithKey(this.startKey, { companyId, body }, (key) =>
        this.api.invoke(startConversation, { companyId, 'Idempotency-Key': key, body }),
      );
      void this.router.navigate(['/c', companyId, 'conversations', conversation.id]);
    } catch (error) {
      this.error.set(startProblem(error));
    } finally {
      this.busy.set(false);
    }
  }
}
