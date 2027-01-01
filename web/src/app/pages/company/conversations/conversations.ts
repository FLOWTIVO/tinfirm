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
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideEye,
  lucideMessageSquare,
  lucideMessagesSquare,
  lucidePlus,
  lucideSearchX,
  lucideSlidersHorizontal,
  lucideTag,
  lucideX,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { filter, map } from 'rxjs';
import { Api } from '../../../api/generated/api';
import {
  listAgents,
  listConversations,
  listSubjects,
  listMembers,
  listTriggers,
} from '../../../api/generated/functions';
import type { ConversationSummary, Subject } from '../../../api/generated/models';
import { CallerPrincipal } from '../../../core/caller-principal';
import { CurrentCompany } from '../../../core/current-company';
import { mediaQuery, THREE_COLUMNS } from '../../../core/media-query';
import { pagedResource, sameParams } from '../../../core/paged-resource';
import { isViewer, mayWork } from '../../../core/permissions';
import { pollWhileVisible } from '../../../core/polling';
import { ErrorState } from '../../../shared/error-state';
import { LoadMore } from '../../../shared/load-more';
import { initials } from '../../../shared/forms';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { ViewerNotice } from '../../../shared/viewer-notice';
import { Segmented, type SegmentedOption } from '../../../shared/segmented';
import { Time } from '../../../shared/time';
import { plural } from '../../../shared/words';
import { ConversationFilter, type FilterField } from './conversation-filter';
import {
  type ConversationFilters,
  filterCount,
  filtersOf,
  SHOW_FILTERS,
  showOf,
} from './conversation-labels';
import { ConversationRow } from './conversation-row';

const PAGE_SIZE = 50;

/** How often the list is read again while it shows. */
const POLL_MS = 30_000;

/** The query parameters this page keeps its state in; a conversation opened from the list keeps them too. */
const LIST_PARAMS = [
  'agentId',
  'state',
  'waitingOn',
  'subjectSystemId',
  'subjectKey',
  'triggerId',
  'personId',
  'who',
  'view',
] as const;

interface ListParams extends ConversationFilters {
  readonly companyId: string;
}

/** A filter that narrows the list, as a chip that takes it away. */
interface FilterChip {
  readonly label: string;
  /** What a screen reader and a test know it by. */
  readonly name: string;
  readonly mono?: boolean;
  readonly clear: Record<string, null>;
}

/**
 * The conversations (plan §5, ADR-0145): the reader's own, what waits on them first, then the
 * newest activity; each row says whom it waits on and what was said last. A row of pills shows all,
 * what needs the reader, what works, the open or the ended ones; a filter sheet narrows them by
 * agent and trigger, groups them by the issue they are about (`listSubjects`), and for the Owner
 * switches to "Everyone's" (§10, question 5), which says under a banner that each read is recorded,
 * names each conversation's person and filters by one. All of it is kept in the URL.
 *
 * The page is the parent of the conversation page and stays while one is open: beside it from 90rem,
 * else under it, so that the way back leads to the same place in the same list. The list is a screen
 * of its own: its head stays and its rows scroll. It is read again when it comes back into view and
 * every 30 s while it shows.
 */
@Component({
  selector: 'app-conversations',
  imports: [
    RouterLink,
    RouterOutlet,
    NgIcon,
    HlmButton,
    HlmEmptyImports,
    ConversationFilter,
    ConversationRow,
    ErrorState,
    LoadMore,
    ListSkeleton,
    ViewerNotice,
    Segmented,
    Time,
  ],
  providers: [
    provideIcons({
      lucideEye,
      lucideMessageSquare,
      lucideMessagesSquare,
      lucidePlus,
      lucideSearchX,
      lucideSlidersHorizontal,
      lucideTag,
      lucideX,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)]',
    '[class]':
      "beside() && openId() ? 'grid-cols-[22.5rem_minmax(0,1fr)]' : 'grid-cols-[minmax(0,1fr)]'",
  },
  template: `
    @let companyId = current.id() ?? '';
    @if (seen()) {
      <section
        class="@container flex min-h-0 min-w-0 flex-col [grid-area:1/1]"
        aria-label="Conversations"
        data-testid="conversations"
        [class.invisible]="!shown()"
        [class]="openId() ? 'px-3 py-3' : 'mx-auto w-full max-w-[1128px] md:px-6 md:pt-4 md:pb-6'"
      >
        <div
          class="grid shrink-0 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 gap-y-1 px-4 pb-2.5 [grid-template-areas:'title_filter_new'_'pills_pills_pills'] md:gap-y-2.5 md:px-0 @2xl:[grid-template-areas:'title_title_new'_'pills_filter_filter']"
        >
          <h1
            class="py-2.5 text-2xl leading-9 font-bold tracking-tight [grid-area:title] md:py-0"
            [class.md:text-lg]="!!openId()"
          >
            Conversations
          </h1>
          <button
            hlmBtn
            variant="outline"
            type="button"
            class="size-11 p-0 [grid-area:filter] max-md:-me-2.5 max-md:border-0 max-md:bg-transparent md:size-9 justify-self-end @2xl:w-auto @2xl:px-4"
            aria-haspopup="dialog"
            data-testid="open-filter"
            (click)="filtering.set(true)"
          >
            <ng-icon name="lucideSlidersHorizontal" class="max-md:text-xl" aria-hidden="true" />
            <span class="@max-2xl:sr-only">Filter</span>
          </button>
          @if (member()) {
            <!-- On a phone it is in the bottom bar. -->
            <a
              hlmBtn
              class="size-9 p-0 [grid-area:new] max-md:hidden @2xl:w-auto @2xl:px-4"
              data-testid="new-conversation"
              [routerLink]="['/c', companyId, 'conversations', 'new']"
            >
              <ng-icon name="lucidePlus" aria-hidden="true" />
              <span class="@max-2xl:sr-only">New conversation</span>
            </a>
          }
          <div class="flex min-w-0 [grid-area:pills]">
            <app-segmented
              inputId="conversations-show"
              label="Show"
              data-testid="show"
              [scroll]="true"
              [options]="showOptions()"
              [value]="bySubject() ? '' : (show() ?? '')"
              (valueChange)="setShow($event)"
            />
          </div>
        </div>
        @if (chips().length > 0) {
          <ul class="flex shrink-0 flex-wrap gap-2 px-4 pb-2.5 md:px-0" aria-label="Filters">
            @for (chip of chips(); track chip.name) {
              <li>
                <button
                  type="button"
                  class="bg-primary/10 text-primary hover:bg-primary/15 focus-visible:ring-ring/50 inline-flex h-9 max-w-full items-center gap-1.5 rounded-full ps-3.5 pe-3 text-[0.8125rem] font-semibold outline-none focus-visible:ring-3 md:h-8"
                  [attr.data-testid]="chip.name + '-filter'"
                  [attr.aria-label]="'Stop filtering by ' + chip.label"
                  (click)="navigate(chip.clear)"
                >
                  <span class="truncate" [class.font-mono]="chip.mono">{{ chip.label }}</span>
                  <ng-icon name="lucideX" size="14" aria-hidden="true" />
                </button>
              </li>
            }
          </ul>
        }

        <div
          class="bg-card flex min-h-0 flex-col border-t md:rounded-[14px] md:border"
          [class]="openId() ? 'flex-1' : 'max-md:flex-1'"
        >
          <div
            class="relative min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-[inherit]"
            data-testid="conversation-list"
          >
            @if (viewer()) {
              <app-viewer-notice class="block p-4" place="conversations" />
            }
            @if (everyone()) {
              <div
                class="text-muted-foreground flex items-start gap-2.5 border-b px-4 py-3 text-sm text-pretty @2xl:px-5"
                role="note"
                data-testid="everyone-banner"
              >
                <ng-icon name="lucideEye" class="mt-0.5 shrink-0" aria-hidden="true" />
                <p>
                  <strong class="text-foreground font-semibold"
                    >You are reading everyone’s conversations.</strong
                  >
                  Only each conversation’s person writes, decides and connects accounts in it. Their
                  people are told that the company’s Owner can read them, and every conversation you
                  open is recorded in the audit log.
                </p>
              </div>
            }
            @if (bySubject()) {
              @if (subjects.firstLoad()) {
                <app-list-skeleton [rows]="3" [class]="bare" />
              } @else if (subjects.failed()) {
                <app-error-state
                  class="block p-4"
                  [error]="subjects.error()"
                  heading="Couldn't load the subjects"
                  (retry)="subjects.retry()"
                />
              } @else if (subjects.empty()) {
                <div hlmEmpty data-testid="subjects-empty">
                  <div hlmEmptyHeader>
                    <div hlmEmptyMedia variant="icon">
                      <ng-icon name="lucideTag" aria-hidden="true" />
                    </div>
                    <div hlmEmptyTitle>No conversation has a subject yet</div>
                    <p hlmEmptyDescription>
                      A conversation started about an issue or a change request is grouped here by
                      its key, such as SHOP-241.
                    </p>
                  </div>
                </div>
              } @else {
                <ul class="flex flex-col divide-y" aria-label="Subjects">
                  @for (s of subjects.items(); track subjectKeyOf(s)) {
                    <li
                      class="flex min-w-0 flex-col gap-2 px-4 py-3.5 sm:flex-row sm:items-center sm:gap-4"
                      data-testid="subject"
                      [attr.data-key]="s.key"
                    >
                      <div class="flex min-w-0 flex-1 flex-col gap-1">
                        <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                          @if (s.url) {
                            <a
                              class="focus-visible:ring-ring/50 rounded-sm font-mono text-sm font-semibold underline-offset-2 outline-none hover:underline focus-visible:ring-3"
                              target="_blank"
                              rel="noopener noreferrer"
                              [href]="s.url"
                              >{{ s.key }}<span class="sr-only"> (opens in a new tab)</span></a
                            >
                          } @else {
                            <span class="font-mono text-sm font-semibold">{{ s.key }}</span>
                          }
                          @if (s.systemName) {
                            <span class="text-muted-foreground text-xs">{{ s.systemName }}</span>
                          }
                        </div>
                        @if (s.title) {
                          <p class="text-sm text-pretty break-words">{{ s.title }}</p>
                        }
                        <p class="text-muted-foreground text-xs" data-testid="subject-counts">
                          {{ subjectCounts(s) }}
                          @if (s.lastActivityAt) {
                            · <app-time [value]="s.lastActivityAt" />
                          }
                        </p>
                      </div>
                      @if (s.systemId) {
                        <button
                          hlmBtn
                          variant="outline"
                          size="sm"
                          type="button"
                          class="sm:shrink-0"
                          data-testid="subject-conversations"
                          [attr.aria-label]="'Show conversations about ' + s.key"
                          (click)="showSubject(s)"
                        >
                          Show conversations
                        </button>
                      }
                    </li>
                  }
                </ul>
                @if (subjects.hasMore()) {
                  <div class="flex justify-center border-t p-3">
                    <app-load-more [list]="subjects" />
                  </div>
                }
              }
            } @else if (listLoading()) {
              <app-list-skeleton [rows]="6" [class]="bare" />
            } @else if (conversations.failed()) {
              <app-error-state
                class="block p-4"
                [error]="conversations.error()"
                heading="Couldn't load conversations"
                [messages]="{
                  'status:404': 'This agent or trigger does not exist, or you do not see it.',
                }"
                (retry)="conversations.retry()"
              />
            } @else if (conversations.empty()) {
              @if (filtered()) {
                <div hlmEmpty data-testid="conversations-filtered-empty">
                  <div hlmEmptyHeader>
                    <div hlmEmptyMedia variant="icon">
                      <ng-icon name="lucideSearchX" aria-hidden="true" />
                    </div>
                    <div hlmEmptyTitle>No conversation matches these filters</div>
                    <p hlmEmptyDescription>Change a filter, or clear them to see every one.</p>
                  </div>
                  <div hlmEmptyContent>
                    <button
                      hlmBtn
                      variant="outline"
                      size="sm"
                      type="button"
                      data-testid="clear-filters"
                      (click)="clearFilters()"
                    >
                      <ng-icon name="lucideX" aria-hidden="true" />
                      Clear the filters
                    </button>
                  </div>
                </div>
              } @else if (everyone()) {
                <div hlmEmpty data-testid="conversations-empty">
                  <div hlmEmptyHeader>
                    <div hlmEmptyMedia variant="icon">
                      <ng-icon name="lucideMessagesSquare" aria-hidden="true" />
                    </div>
                    <div hlmEmptyTitle>Nobody has talked to an agent yet</div>
                    <p hlmEmptyDescription>
                      Every conversation in the company will be listed here.
                    </p>
                  </div>
                </div>
              } @else {
                <div hlmEmpty data-testid="conversations-empty">
                  <div hlmEmptyHeader>
                    <div hlmEmptyMedia variant="icon">
                      <ng-icon name="lucideMessagesSquare" aria-hidden="true" />
                    </div>
                    <div hlmEmptyTitle>Talk to an agent</div>
                    <p hlmEmptyDescription>
                      @if (usableAgents().length > 0) {
                        Pick one to start. Before your first message goes, you see which account it
                        uses on each system and who pays.
                      } @else if (agentsLoaded()) {
                        No agent is shared with you yet. Create one of your own, or ask the owner of
                        an agent to share it with you or your group.
                      } @else {
                        Your conversations with agents will be listed here.
                      }
                    </p>
                  </div>
                  @if (member()) {
                    <div hlmEmptyContent>
                      @if (usableAgents().length > 0) {
                        <ul class="flex w-full flex-col gap-2" aria-label="Agents you may talk to">
                          @for (a of usableAgents(); track a.id) {
                            <li>
                              <a
                                class="bg-card hover:bg-muted/60 focus-visible:ring-ring/50 flex min-w-0 items-center gap-3 rounded-lg border px-3 py-2.5 text-start outline-none focus-visible:ring-3"
                                data-testid="talk-to-agent"
                                [routerLink]="['/c', companyId, 'conversations', 'new']"
                                [queryParams]="{ agentId: a.id }"
                              >
                                <span
                                  class="bg-primary text-primary-foreground flex size-8 shrink-0 items-center justify-center rounded-[9px] text-xs font-bold"
                                  aria-hidden="true"
                                  >{{ initialsOf(a.name) }}</span
                                >
                                <span class="flex min-w-0 flex-1 flex-col">
                                  <span class="text-sm font-semibold">Talk to {{ a.name }}</span>
                                  @if (a.description) {
                                    <span class="text-muted-foreground truncate text-xs">{{
                                      a.description
                                    }}</span>
                                  }
                                </span>
                                <ng-icon
                                  name="lucideMessageSquare"
                                  class="text-muted-foreground shrink-0"
                                  aria-hidden="true"
                                />
                              </a>
                            </li>
                          }
                        </ul>
                      } @else if (agentsLoaded()) {
                        <a
                          hlmBtn
                          variant="outline"
                          size="sm"
                          [routerLink]="['/c', companyId, 'agents', 'new']"
                        >
                          <ng-icon name="lucidePlus" aria-hidden="true" />
                          Create an agent
                        </a>
                      }
                    </div>
                  }
                </div>
              }
            } @else {
              @for (group of groups(); track group.id) {
                @if (group.heading) {
                  <h2
                    class="text-muted-foreground flex items-center gap-2 px-4 pt-3 pb-2 text-[0.8125rem] leading-[1.125rem] font-semibold @2xl:px-5"
                    [id]="'conversations-' + group.id"
                    [attr.data-testid]="group.id + '-heading'"
                  >
                    {{ group.heading }}
                    @if (group.count) {
                      <span class="font-mono text-xs font-medium">{{ group.count }}</span>
                    }
                  </h2>
                }
                <ul
                  class="divide-y"
                  [class.border-t]="group.heading"
                  [attr.data-testid]="group.id"
                  [attr.aria-labelledby]="group.heading ? 'conversations-' + group.id : null"
                  [attr.aria-label]="group.heading ? null : 'Conversations'"
                >
                  @for (c of group.rows; track c.id) {
                    <li>
                      <app-conversation-row
                        [conversation]="c"
                        [companyId]="companyId"
                        [mine]="isMine(c)"
                        [everyone]="everyone()"
                        [selectable]="!!openId()"
                        [selected]="c.id === openId()"
                      />
                    </li>
                  }
                </ul>
                @if (group.list.moreFailed()) {
                  <app-error-state
                    class="block p-4"
                    [error]="group.list.error()"
                    heading="Couldn't load more"
                    (retry)="group.list.retry()"
                  />
                } @else if (group.list.hasMore()) {
                  <div class="flex justify-center border-t p-3">
                    <app-load-more [list]="group.list" />
                  </div>
                }
              }
            }
          </div>
        </div>
      </section>

      <app-conversation-filter
        [open]="filtering()"
        [fields]="filterFields()"
        [bySubject]="bySubject()"
        [owner]="owner()"
        [everyone]="everyone()"
        (changed)="navigate($event)"
        (cleared)="clearFilters()"
        (closed)="filtering.set(false)"
      />
    }

    <!-- The conversation that is open: over the list, or beside it. -->
    <div
      class="flex min-h-0 min-w-0 flex-col"
      [class]="beside() ? '[grid-area:1/2]' : '[grid-area:1/1]'"
      [class.hidden]="!openId()"
    >
      <router-outlet />
    </div>
  `,
})
export class Conversations {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly caller = inject(CallerPrincipal);
  protected readonly current = inject(CurrentCompany);
  private readonly route = inject(ActivatedRoute);

  /** The conversation open beside or over the list. */
  protected readonly openId = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(() => this.openOf()),
    ),
    { initialValue: this.openOf() },
  );
  /** Room for the list beside a conversation. */
  protected readonly beside = mediaQuery(THREE_COLUMNS);
  /** The list is in view. */
  protected readonly shown = computed(() => this.beside() || !this.openId());
  /** The list was in view once: a link to a conversation does not read it behind it. */
  protected readonly seen = linkedSignal<boolean, boolean>({
    source: this.shown,
    computation: (shown, before) => shown || !!before?.value,
  });
  protected readonly filtering = signal(false);
  /** A skeleton inside the list's sheet. */
  protected readonly bare = 'block [&>div]:rounded-none [&>div]:border-0';

  // --- The URL's query (`withComponentInputBinding`) ----------------------------------------
  /** `everyone`: the Owner reads every conversation; otherwise their own. */
  readonly who = input<string | undefined>(undefined);
  /** `subjects`: the subjects with their counts; otherwise the conversations. */
  readonly view = input<string | undefined>(undefined);
  readonly agentId = input<string | undefined>(undefined);
  readonly state = input<string | undefined>(undefined);
  readonly waitingOn = input<string | undefined>(undefined);
  readonly subjectSystemId = input<string | undefined>(undefined);
  readonly subjectKey = input<string | undefined>(undefined);
  readonly triggerId = input<string | undefined>(undefined);
  readonly personId = input<string | undefined>(undefined);

  /** A member who may work: a Viewer starts and edits nothing (ADR-0077). */
  protected readonly member = computed(() => mayWork(this.current.access()));
  protected readonly viewer = computed(() => isViewer(this.current.access()));
  protected readonly owner = computed(() => this.current.access().role === 'OWNER');
  protected readonly everyone = computed(() => this.owner() && this.who() === 'everyone');
  protected readonly bySubject = computed(() => this.view() === 'subjects');

  protected readonly filters = computed<ConversationFilters>(() => {
    const f = filtersOf({
      agentId: this.agentId(),
      state: this.state(),
      waitingOn: this.waitingOn(),
      subjectSystemId: this.subjectSystemId(),
      subjectKey: this.subjectKey(),
      triggerId: this.triggerId(),
      personId: this.personId(),
    });
    // A person is a filter of "Everyone's" only.
    return this.everyone() ? f : { ...f, personId: undefined };
  });
  protected readonly filtered = computed(() => filterCount(this.filters()) > 0);

  /** The pill the URL's state and waiting pick. */
  protected readonly show = computed(() => showOf(this.filters()));

  /** What the list asks the API for. */
  private readonly listParams = computed<ListParams | undefined>(
    () => {
      const companyId = this.current.id();
      if (!companyId || !this.seen() || this.bySubject()) return undefined;
      const filters = this.filters();
      if (!this.owner() || this.everyone()) return { companyId, ...filters };
      // The Owner's "Mine": the API answers everyone's unless it names their principal.
      const me = this.caller.id();
      return me ? { companyId, ...filters, personId: me } : undefined;
    },
    // Another conversation opened with the same filters is no other list.
    { equal: (a, b) => a === b || (!!a && !!b && sameParams({ ...a }, { ...b })) },
  );

  protected readonly conversations = pagedResource<ConversationSummary, ListParams>({
    params: () => this.listParams(),
    load: (params, cursor) =>
      this.api.invoke(listConversations, { ...params, limit: PAGE_SIZE, cursor }),
  });

  /** Whether what waits on a person leads the list: while it shows all, or the open ones. */
  private readonly pinWanted = computed(() => this.show() === 'all' || this.show() === 'open');

  /**
   * The conversations that wait on a person, read on their own (`waitingOn=PERSON`) to lead the
   * list. Should they fail to load, the list stays one, newest first.
   */
  private readonly needsPerson = pagedResource<ConversationSummary, ListParams>({
    params: () => {
      const params = this.listParams();
      return params && this.pinWanted() ? { ...params, waitingOn: 'PERSON' } : undefined;
    },
    load: (params, cursor) =>
      this.api.invoke(listConversations, { ...params, limit: PAGE_SIZE, cursor }),
  });

  /** Those that lead the list: what waits on the reader in "Mine", on any person in "Everyone's". */
  private readonly pinnedRows = computed(() =>
    this.pinWanted() && !this.needsPerson.failed()
      ? this.needsPerson.items().filter((c) => this.leads(c))
      : [],
  );

  /**
   * The rest, newest first. While the pinned section has more to load, one that belongs there waits
   * for its "Load more" rather than show here.
   */
  private readonly restRows = computed(() => {
    const pinned = new Set(this.pinnedRows().map((c) => c.id));
    const more = pinned.size > 0 && this.needsPerson.hasMore();
    return this.conversations.items().filter((c) => !pinned.has(c.id) && !(more && this.leads(c)));
  });

  protected readonly listLoading = computed(
    () => this.conversations.firstLoad() || (this.pinWanted() && this.needsPerson.firstLoad()),
  );

  /** The list's parts: what needs the reader, then everything else; one without names where nothing leads. */
  protected readonly groups = computed(() => {
    const pinned = {
      id: 'pinned',
      heading: this.everyone() ? 'Needs a person' : 'Needs you',
      count: this.needsCount(),
      rows: this.pinnedRows(),
      list: this.needsPerson,
    };
    const leads = pinned.rows.length > 0;
    const rest = {
      id: 'rest',
      heading: leads ? 'Everything else' : '',
      count: '',
      rows: this.restRows(),
      list: this.conversations,
    };
    return [pinned, rest].filter((group) => group.rows.length > 0 || group.list.hasMore());
  });
  private readonly needsCount = computed(
    () => `${this.pinnedRows().length}${this.needsPerson.hasMore() ? '+' : ''}`,
  );

  /**
   * The pills; with how many need the reader and how many work, as the whole list last said it: a
   * pill that narrows the list does not know of the others.
   */
  private readonly counts = linkedSignal<
    { readonly known: boolean; readonly needs: string; readonly works: number },
    { readonly needs: string; readonly works: number }
  >({
    source: () => ({
      known: this.pinWanted() && !this.listLoading() && !this.bySubject(),
      needs: this.needsCount(),
      works: this.conversations.items().filter((c) => c.waitingOn === 'AGENT').length,
    }),
    computation: (now, before) => (now.known ? now : (before?.value ?? { needs: '0', works: 0 })),
  });
  protected readonly showOptions = computed<readonly SegmentedOption[]>(() => {
    const { needs, works } = this.counts();
    return SHOW_FILTERS.map(({ value, label }) => {
      if (value === 'person') {
        return {
          value,
          label: this.everyone() ? 'Needs a person' : label,
          count: needs === '0' ? undefined : needs,
        };
      }
      return { value, label, count: value === 'agent' && works ? `${works}` : undefined };
    });
  });

  protected readonly subjects = pagedResource<Subject, { companyId: string }>({
    params: () => {
      const companyId = this.current.id();
      return companyId && this.seen() && this.bySubject() ? { companyId } : undefined;
    },
    load: ({ companyId }, cursor) =>
      this.api.invoke(listSubjects, { companyId, limit: PAGE_SIZE, cursor }),
  });

  /** The agents the reader sees: the filter's choices, and those they may talk to. */
  private readonly agents = resource({
    params: () => (this.seen() ? this.current.id() : undefined),
    loader: ({ params: companyId }) => this.api.invoke(listAgents, { companyId, limit: 100 }),
  });
  protected readonly agentsLoaded = computed(() => this.agents.hasValue());
  private readonly agentOptions = computed(() =>
    this.agents.hasValue() ? (this.agents.value()?.items ?? []) : [],
  );
  protected readonly usableAgents = computed(() =>
    this.agentOptions().filter((a) => a.usableByMe && a.status !== 'PAUSED'),
  );

  /** The triggers the reader sees (package 4): a filter only when there is one. */
  private readonly triggers = resource({
    params: () => (this.seen() ? this.current.id() : undefined),
    loader: ({ params: companyId }) => this.api.invoke(listTriggers, { companyId, limit: 100 }),
  });
  private readonly triggerOptions = computed(() =>
    this.triggers.hasValue() ? (this.triggers.value()?.items ?? []) : [],
  );

  /** The members, for "Everyone's" person filter: those with a principal in the company. */
  private readonly members = resource({
    params: () => (this.seen() && this.everyone() ? this.current.id() : undefined),
    loader: ({ params: companyId }) => this.api.invoke(listMembers, { companyId, limit: 200 }),
  });
  private readonly memberOptions = computed(() =>
    (this.members.hasValue() ? (this.members.value()?.items ?? []) : [])
      .filter((m): m is typeof m & { principalId: string } => !!m.principalId)
      .sort((a, b) => a.displayName.localeCompare(b.displayName)),
  );

  /** What the sheet narrows by; a trigger only when there is one. */
  protected readonly filterFields = computed<readonly FilterField[]>(() => {
    const f = this.filters();
    const agents = this.agentOptions();
    const triggers = this.triggerOptions();
    const members = this.memberOptions().map((m) => ({ id: m.principalId, name: m.displayName }));
    return [
      { param: 'agentId', label: 'Agent', any: 'Any agent', value: f.agentId, options: agents },
      ...(triggers.length > 0 || f.triggerId
        ? [
            {
              param: 'triggerId',
              label: 'Trigger',
              any: 'Any, or none',
              value: f.triggerId,
              options: triggers,
            },
          ]
        : []),
      ...(this.everyone()
        ? [
            {
              param: 'personId',
              label: 'Person',
              any: 'Everyone',
              value: f.personId,
              options: members,
            },
          ]
        : []),
    ];
  });

  /** What narrows the list besides the pills, each a tap away from being gone. */
  protected readonly chips = computed<readonly FilterChip[]>(() => {
    const key = this.filters().subjectKey;
    return [
      ...(this.everyone()
        ? [{ label: 'Everyone’s', name: 'who', clear: { who: null, personId: null } }]
        : []),
      ...(this.bySubject() ? [{ label: 'By issue', name: 'view', clear: { view: null } }] : []),
      ...this.filterFields()
        .filter((field) => field.value)
        .map((field) => ({
          label: field.options.find((o) => o.id === field.value)?.name ?? field.label,
          name: field.label.toLowerCase(),
          clear: { [field.param]: null },
        })),
      ...(key
        ? [
            {
              label: key,
              name: 'subject',
              mono: true,
              clear: { subjectSystemId: null, subjectKey: null },
            },
          ]
        : []),
    ];
  });

  constructor() {
    const refresh = () => {
      if (!this.shown()) return;
      for (const list of [this.conversations, this.needsPerson]) {
        if (!list.firstLoad() && !list.loadingMore() && !list.refreshing()) list.refresh();
      }
    };
    pollWhileVisible(refresh, POLL_MS);
    // Back from a conversation: what it waits on and what was said last may have changed there.
    let wasShown = this.shown();
    effect(() => {
      const shown = this.shown();
      if (shown && !wasShown) untracked(refresh);
      wasShown = shown;
    });
  }

  protected initialsOf(name: string): string {
    return initials(name);
  }

  /** Whether it leads the list: it waits on its person, the reader in "Mine". */
  private leads(c: ConversationSummary): boolean {
    return c.state === 'OPEN' && c.waitingOn === 'PERSON' && (this.everyone() || this.isMine(c));
  }

  /** Whether it waits on the reader: their own, or a trigger's they wrote. */
  protected isMine(c: ConversationSummary): boolean {
    const me = this.caller.id();
    if (!me) return !this.everyone();
    return (c.personPrincipalId ?? c.trigger?.authorPrincipalId) === me;
  }

  protected subjectCounts(s: Subject): string {
    return `${plural(s.conversations, 'conversation')} · ${s.open} open`;
  }

  protected subjectKeyOf(s: Subject): string {
    return `${s.systemId ?? ''}:${s.key}`;
  }

  protected setShow(value: string): void {
    const show = SHOW_FILTERS.find((s) => s.value === value);
    this.navigate({ state: show?.state ?? null, waitingOn: show?.waitingOn ?? null, view: null });
  }

  protected showSubject(s: Subject): void {
    this.navigate({ view: null, subjectSystemId: s.systemId ?? null, subjectKey: s.key });
  }

  protected clearFilters(): void {
    this.navigate(Object.fromEntries(LIST_PARAMS.map((p) => [p, null])));
  }

  private openOf(): string | null {
    return this.route.snapshot.firstChild?.params['conversationId'] ?? null;
  }

  protected navigate(queryParams: Record<string, string | null>): void {
    void this.router.navigate([], { queryParams, queryParamsHandling: 'merge', replaceUrl: true });
  }
}
