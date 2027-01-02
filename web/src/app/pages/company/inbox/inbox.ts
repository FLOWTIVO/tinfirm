import { NgTemplateOutlet } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  linkedSignal,
  resource,
  signal,
  untracked,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideBell,
  lucideCheck,
  lucideCircleAlert,
  lucideEyeOff,
  lucideInbox,
  lucideListChecks,
  lucideX,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { Api } from '../../../api/generated/api';
import {
  continueConversationBinding,
  dismissInboxNotice,
  getAgent,
  getInbox,
  listMyAccounts,
  restoreInboxNotice,
} from '../../../api/generated/functions';
import type { Decision, InboxItem, MyAccount } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { InboxCounts } from '../../../core/inbox-counts';
import { without } from '../../../core/maps';
import { LIST_AND_ITEM, mediaQuery } from '../../../core/media-query';
import { isBreakGlass, isViewer, managesCompany, mayWork } from '../../../core/permissions';
import { pollWhileVisible } from '../../../core/polling';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { PANEL } from '../../../shared/place/panel';
import { PlacePage } from '../../../shared/place/place-page';
import { ROWS } from '../../../shared/place/rows';
import { Segmented, type SegmentedOption } from '../../../shared/segmented';
import { ShadowBadge } from '../../../shared/shadow-badge';
import { ViewerNotice } from '../../../shared/viewer-notice';
import { signInReturn } from '../../../shared/sign-in-result';
import { inboxLine } from './inbox-line';
import { InboxOpen } from './inbox-open';
import { InboxRow } from './inbox-row';
import {
  INBOX_GROUPS,
  INBOX_KIND_GROUPS,
  type InboxDoneView,
  type InboxGroup,
  type InboxReader,
  inboxBindingCard,
  inboxGroupOf,
  inboxItemKey,
  inboxRowView,
  sinceText,
  unlisted,
} from './inbox-words';

/** How often the inbox is read again while the page is visible. */
const POLL_MS = 15_000;

/** An item of a group as the page lists it: open, or collapsed once the reader settled it here. */
interface InboxEntry {
  readonly key: string;
  readonly item: InboxItem;
  readonly done: InboxDoneView | null;
  /** A notice the reader dismissed here: its line with Undo, in its place. */
  readonly dismissed: DismissedNotice | null;
}

/**
 * A notice the reader dismissed on this visit. `dismissing`: sent; `dismissed`: the server hides
 * it for them; `restoring`: Undo is sent, and its row is back already.
 */
interface DismissedNotice {
  readonly item: InboxItem;
  /** What it said, for its line and Undo's name. */
  readonly title: string;
  readonly state: 'dismissing' | 'dismissed' | 'restoring';
  /** Why Undo failed. */
  readonly error: string | null;
}

/** Whether it waits for the reader, and was not settled on this visit. */
const needsReader = ({ item, done }: InboxEntry) =>
  !done && INBOX_KIND_GROUPS[item.kind] === 'needs';

/**
 * The inbox, `/c/:companyId/inbox`, every member's home (plan §5, ADR-0146): what needs the reader
 * now, longest waiting first, then the turns that stopped, then notices. A row of pills shows all of
 * them or one group alone, with their counts (kept in `?show=`). Each item is a row (`InboxRow`):
 * what is answered or read here opens beside the list, where what waits longest is open already, or
 * over the list on a smaller screen (`InboxOpen`); any other row leads to the page that deals with
 * it. Between them, only while there is one, the calls that need two approvers which the reader
 * approved and may still take back (`APPROVAL_GIVEN`, ADR-0124), in no count of what needs them.
 *
 * An item the reader settles here collapses to a muted line of what was done, in its place, while the
 * inbox and the menu's badge are read again; beside the list it says so, and the reader goes on to
 * the next one themselves, so that no second click lands on an item they have not read. A notice
 * that only informs is dismissed for the reader alone: it collapses at once to a line with Undo, and
 * the server hides it until its condition changes. Back from a sign-in a Connect card started, the
 * waiting bindings of that system are continued.
 */
@Component({
  selector: 'app-inbox',
  imports: [
    NgTemplateOutlet,
    RouterLink,
    NgIcon,
    HlmButton,
    HlmEmptyImports,
    ErrorState,
    InboxOpen,
    InboxRow,
    ListSkeleton,
    PANEL,
    PlacePage,
    ROWS,
    Segmented,
    ShadowBadge,
    ViewerNotice,
  ],
  providers: [
    provideIcons({
      lucideBell,
      lucideCheck,
      lucideCircleAlert,
      lucideEyeOff,
      lucideInbox,
      lucideListChecks,
      lucideX,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)]',
    '[class]': "beside() ? 'grid-cols-[22.5rem_minmax(0,1fr)]' : 'grid-cols-[minmax(0,1fr)]'",
  },
  templateUrl: './inbox.html',
})
export class Inbox {
  private readonly api = inject(Api);
  private readonly badge = inject(InboxCounts);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  protected readonly current = inject(CurrentCompany);
  protected readonly signIn = signInReturn();

  /** `?show=`: the group the pills show alone (`needs`, `stopped`, `notices`); all without it. */
  readonly show = input<string | undefined>(undefined);

  protected readonly inbox = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) => this.api.invoke(getInbox, { companyId }),
  });

  private readonly items = computed<readonly InboxItem[]>(() =>
    this.inbox.hasValue() ? this.inbox.value().items : [],
  );

  /** The group shown alone, from the URL and then the pills. */
  protected readonly filter = linkedSignal(() => inboxGroupOf(this.show()));
  protected readonly roomy = mediaQuery(LIST_AND_ITEM);
  /** The key of the item the reader opened; one at a time. */
  private readonly openKey = signal<string | null>(null);
  /** What the reader settled here, by key: its row stays collapsed in its place. */
  private readonly done = signal<ReadonlyMap<string, { item: InboxItem; view: InboxDoneView }>>(
    new Map(),
  );
  /** The notices the reader dismissed here, by key: each keeps its line, with Undo, in its place. */
  private readonly dismissed = signal<ReadonlyMap<string, DismissedNotice>>(new Map());
  /** Why a notice could not be dismissed, by key: said in its row, which came back. */
  protected readonly dismissErrors = signal<ReadonlyMap<string, string>>(new Map());

  /** The reader's accounts, for the Connect cards: the token a system takes, sign-in, grants. */
  private readonly accounts = resource({
    params: () => {
      const companyId = this.current.id();
      return companyId && this.items().some((i) => i.kind === 'BINDING') ? companyId : undefined;
    },
    loader: ({ params: companyId }) => this.api.invoke(listMyAccounts, { companyId }),
  });

  /**
   * Whether the reader may edit each agent that asks for a repository or a host, for "for good":
   * the server's `editableByMe`, never derived.
   */
  private readonly editable = resource({
    params: () => {
      const companyId = this.current.id();
      const agentIds = [
        ...new Set(
          this.items()
            .map((i) => i.decision)
            .filter(
              (d): d is Decision =>
                !!d?.agentId && (d.subject?.type === 'REPOSITORY' || d.subject?.type === 'HOST'),
            )
            .map((d) => d.agentId!),
        ),
      ].sort();
      return companyId && agentIds.length > 0 ? { companyId, agentIds } : undefined;
    },
    loader: async ({ params }) => {
      const answers = await Promise.all(
        params.agentIds.map((agentId) =>
          this.api
            .invoke(getAgent, { companyId: params.companyId, agentId })
            .then((agent) => [agentId, agent.editableByMe] as const)
            .catch(() => [agentId, false] as const),
        ),
      );
      return new Map(answers);
    },
  });

  protected readonly works = computed(() => mayWork(this.current.access()));
  /** A Viewer sees their inbox but answers and decides nothing (ADR-0077). */
  protected readonly viewer = computed(() => isViewer(this.current.access()));

  protected readonly reader = computed<InboxReader>(() => {
    const access = this.current.access();
    return {
      admin: managesCompany(access),
      owner: isBreakGlass(access) || access.role === 'OWNER',
    };
  });

  /**
   * Each group's entries in the inbox's order, longest waiting first, one per key. An item the
   * reader settled or dismissed here keeps its place as its line once the inbox no longer lists
   * it; a dismissed notice whose Undo is under way shows as its row again.
   */
  protected readonly entries = computed(() => {
    const done = this.done();
    const dismissed = this.dismissed();
    const groups: Record<InboxGroup, InboxEntry[]> = {
      needs: [],
      turns: [],
      given: [],
      notices: [],
    };
    const listed = new Set<string>();
    const line = (d: DismissedNotice | undefined) => (d && d.state !== 'restoring' ? d : null);
    for (const item of this.items()) {
      const key = inboxItemKey(item);
      if (listed.has(key)) continue;
      listed.add(key);
      groups[INBOX_KIND_GROUPS[item.kind] ?? 'notices'].push({
        key,
        item,
        done: done.get(key)?.view ?? null,
        dismissed: line(dismissed.get(key)),
      });
    }
    const keep = (entry: InboxEntry) => {
      listed.add(entry.key);
      const list = groups[INBOX_KIND_GROUPS[entry.item.kind] ?? 'notices'];
      const at = list.findIndex((e) => e.item.since > entry.item.since);
      list.splice(at < 0 ? list.length : at, 0, entry);
    };
    for (const [key, { item, view }] of done) {
      if (!listed.has(key)) keep({ key, item, done: view, dismissed: null });
    }
    for (const [key, d] of dismissed) {
      if (!listed.has(key)) keep({ key, item: d.item, done: null, dismissed: line(d) });
    }
    return groups;
  });

  /** What waits in each group: its open entries, and those the inbox holds beyond its list. */
  protected readonly counts = computed<Record<InboxGroup, number>>(() => {
    const entries = this.entries();
    const counts = this.inbox.hasValue() ? this.inbox.value().counts : null;
    const count = (group: InboxGroup) =>
      entries[group].filter((e) => !e.done && !e.dismissed).length +
      (counts ? unlisted(group, this.items(), counts) : 0);
    return {
      needs: count('needs'),
      turns: count('turns'),
      given: count('given'),
      notices: count('notices'),
    };
  });

  protected readonly pills = computed<SegmentedOption[]>(() => {
    const counts = this.counts();
    return [
      { value: 'all', label: 'All' },
      // The reader's own approvals have a pill only while there is one, or theirs is the group shown.
      ...INBOX_GROUPS.filter(
        (g) => !g.rare || this.entries()[g.key].length > 0 || this.filter() === g.key,
      ).map((g) => ({ value: g.key, label: g.title, count: `${counts[g.key]}` })),
    ];
  });

  /** The groups shown: the one a pill picked, even empty; else each that holds anything. */
  protected readonly sections = computed(() => {
    const filter = this.filter();
    const entries = this.entries();
    return INBOX_GROUPS.filter((g) => (filter ? g.key === filter : entries[g.key].length > 0));
  });

  /** What the reader answers or reads here, in the list's order. */
  private readonly openable = computed(() =>
    this.sections()
      .flatMap((g) => this.entries()[g.key])
      .filter((e) => !inboxLine(e.item, this.reader()).link),
  );
  /** What still needs the reader and is answered here. */
  private readonly waiting = computed(() => this.openable().filter(needsReader));
  /**
   * Beside the list, the item that is open while the reader picked none: what waits longest, kept
   * while it is there, so that a newer read of the inbox never changes what they are reading.
   */
  private readonly first = linkedSignal<readonly InboxEntry[], string | null>({
    source: this.openable,
    computation: (entries, previous) => {
      const kept = entries.find((e) => e.key === previous?.value && !e.dismissed);
      return (kept ?? entries.find(needsReader))?.key ?? null;
    },
  });
  /** The open item: the one the reader picked, or beside the list the first. */
  protected readonly shown = computed<InboxEntry | null>(() => {
    const find = (key: string | null) =>
      this.openable().find((e) => e.key === key && !e.dismissed) ?? null;
    return find(this.openKey()) ?? (this.roomy() ? find(this.first()) : null);
  });
  /** The same as a list of none or one, for a component of its own for each item. */
  protected readonly shownAlone = computed(() => {
    const open = this.shown();
    return open && !open.done ? [open] : [];
  });
  /** The open item stands beside the list. */
  protected readonly beside = computed(() => this.roomy() && !!this.shown());
  /** The next item that needs the reader, after the open one. */
  protected readonly next = computed(() => {
    const open = this.shown();
    const waiting = this.waiting().filter((e) => e.key !== open?.key);
    return waiting.find((e) => !!open && e.item.since >= open.item.since) ?? waiting[0] ?? null;
  });
  /** The head of the open item. */
  protected readonly head = computed(() => {
    const open = this.shown();
    if (!open) return null;
    const line = inboxLine(open.item, this.reader());
    const told = open.item.kind === 'NOTIFICATION';
    return {
      ...line,
      heading: (!told && line.conversation?.title) || line.title,
      /** The title of the panel it opens in. */
      kind: told
        ? 'Message'
        : open.item.kind === 'APPROVAL_GIVEN'
          ? 'You approved'
          : (line.state?.label ?? line.over),
      since: sinceText(open.item),
    };
  });

  /** Nothing waits, and nothing was settled or dismissed here on this visit. */
  protected readonly empty = computed(
    () =>
      this.inbox.hasValue() &&
      this.items().length === 0 &&
      this.done().size === 0 &&
      this.dismissed().size === 0,
  );

  /** Whether a kind holds more than the inbox lists (at most 100 of each). */
  protected readonly truncated = computed(() => {
    if (!this.inbox.hasValue()) return false;
    const counts = this.inbox.value().counts;
    return INBOX_GROUPS.some((g) => unlisted(g.key, this.items(), counts) > 0);
  });

  /** What a sign-in started here came back with, once said. */
  protected readonly returned = signal<{ connected: boolean; message: string } | null>(null);

  constructor() {
    pollWhileVisible(() => {
      if (this.inbox.hasValue() && !this.inbox.isLoading()) this.inbox.reload();
    }, POLL_MS);

    // Back from a sign-in a Connect card started: continue the waiting bindings of that system.
    effect(() => {
      const result = this.signIn.result();
      const companyId = this.current.id();
      if (!companyId) return;
      untracked(() => {
        if (!result) {
          this.returned.set(null);
          return;
        }
        if (!result.connected || !result.systemId) {
          this.returned.set(result);
          return;
        }
        void this.continueAfterSignIn(companyId, result.systemId, result.message);
      });
    });
  }

  /** Shows one group alone, or all of them; kept in the URL. */
  protected pick(value: string): void {
    const group = INBOX_GROUPS.find((g) => g.key === value);
    this.filter.set(group?.key ?? null);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { show: group?.param ?? null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  /** Opens an item; beside the list the focus goes to its head, as a panel takes it by itself. */
  protected open(entry: InboxEntry): void {
    this.openKey.set(entry.key);
    if (this.roomy()) this.focusOpen();
  }

  protected close(): void {
    this.openKey.set(null);
  }

  protected bindingOf(item: InboxItem) {
    return item.kind === 'BINDING' && item.binding && item.conversation
      ? inboxBindingCard(item.binding, this.accountOf(item.binding.systemId))
      : null;
  }

  protected signInAvailable(item: InboxItem): boolean {
    const binding = item.binding;
    if (!binding) return false;
    return this.accountOf(binding.systemId)?.oauthAvailable ?? binding.oauthAvailable ?? false;
  }

  protected agentEditable(decision: Decision | null | undefined): boolean {
    if (!decision?.agentId || !this.editable.hasValue()) return false;
    return this.editable.value()?.get(decision.agentId) ?? false;
  }

  /**
   * The reader settled an item here: its row collapses to what was done, in its place, and the
   * inbox and the badge are read again. The focus, when it was in the row, goes to that line.
   */
  protected settle(entry: InboxEntry, view: InboxDoneView): void {
    const focused = this.hasFocus(entry.key) || !!this.openKey();
    this.done.update((done) => {
      const next = new Map(done).set(entry.key, { item: entry.item, view });
      // An approval taken back: the line "Approved, 1 of 2 … runs once a second person approves it"
      // of the same call, left by the approval on this visit, is no longer true.
      if (entry.item.kind === 'APPROVAL_GIVEN') {
        next.delete(inboxItemKey({ ...entry.item, kind: 'DECISION' }));
      }
      return next;
    });
    this.refresh();
    if (this.roomy() && this.shown()?.key === entry.key) {
      // It stays open and says what was done; the next one opens when the reader asks for it.
      this.openKey.set(entry.key);
      this.focusOpen();
      return;
    }
    this.close();
    if (focused) this.focusIn(entry.key, '[data-testid=inbox-done]');
  }

  protected refresh(): void {
    this.inbox.reload();
    this.badge.refresh();
  }

  /**
   * The reader dismissed a notice that only informs them: it collapses at once to a line with
   * Undo, in its place, while the server hides it for them alone (`PUT
   * /inbox/dismissals/{noticeKey}`) until its condition changes. Refused, its row is back, saying
   * why. The focus, when it was in the row, goes to Undo.
   */
  protected async dismiss(entry: InboxEntry): Promise<void> {
    const companyId = this.current.id();
    const noticeKey = entry.item.noticeKey;
    if (!companyId || !noticeKey || this.dismissed().has(entry.key)) return;
    const focused = this.hasFocus(entry.key) || this.openKey() === entry.key;
    const title = inboxRowView(entry.item, this.reader()).title;
    if (this.openKey() === entry.key) this.close();
    this.dismissErrors.update((errors) => without(errors, entry.key));
    this.dismissed.update((dismissed) =>
      new Map(dismissed).set(entry.key, {
        item: entry.item,
        title,
        state: 'dismissing',
        error: null,
      }),
    );
    if (focused) this.focusIn(entry.key, '[data-testid=inbox-dismissed-undo]');
    try {
      await this.api.invoke(dismissInboxNotice, { companyId, noticeKey });
    } catch (error) {
      this.dismissed.update((dismissed) => without(dismissed, entry.key));
      this.dismissErrors.update((errors) =>
        new Map(errors).set(entry.key, `Couldn't dismiss it: ${problemMessage(error)}`),
      );
      if (focused) this.focusIn(entry.key, '[data-testid=inbox-notice-dismiss]');
      return;
    }
    this.changeDismissed(entry.key, { state: 'dismissed' });
    this.inbox.reload();
  }

  /**
   * Undo: the notice's row is back at once, in its place, while the server shows it again
   * (`DELETE /inbox/dismissals/{noticeKey}`) and the inbox is read again. Refused, the line stays,
   * saying why.
   */
  protected async restore(entry: InboxEntry): Promise<void> {
    const companyId = this.current.id();
    const notice = this.dismissed().get(entry.key);
    const noticeKey = notice?.item.noticeKey;
    if (!companyId || !notice || !noticeKey || notice.state !== 'dismissed') return;
    const focused = this.hasFocus(entry.key);
    this.changeDismissed(entry.key, { state: 'restoring', error: null });
    if (focused) this.focusIn(entry.key, '[data-testid=inbox-notice-dismiss]');
    try {
      await this.api.invoke(restoreInboxNotice, { companyId, noticeKey });
    } catch (error) {
      this.changeDismissed(entry.key, {
        state: 'dismissed',
        error: `Couldn't undo: ${problemMessage(error)}`,
      });
      if (focused) this.focusIn(entry.key, '[data-testid=inbox-dismissed-undo]');
      return;
    }
    // The inbox lists it again before its row stops being kept here, so that it never blinks.
    try {
      this.inbox.set(await this.api.invoke(getInbox, { companyId }));
    } catch {
      this.inbox.reload();
    }
    this.dismissed.update((dismissed) => without(dismissed, entry.key));
  }

  private changeDismissed(key: string, change: Partial<DismissedNotice>): void {
    this.dismissed.update((dismissed) => {
      const notice = dismissed.get(key);
      return notice ? new Map(dismissed).set(key, { ...notice, ...change }) : dismissed;
    });
  }

  /** Focuses the head of the item beside the list, once it is drawn. */
  private focusOpen(): void {
    afterNextRender(
      () => this.host.nativeElement.querySelector<HTMLElement>('[data-testid=inbox-head]')?.focus(),
      { injector: this.injector },
    );
  }

  /** Whether the focus is in the entry's row, or nowhere: then it follows the row's change. */
  private hasFocus(key: string): boolean {
    const active = document.activeElement;
    return !active || active === document.body || !!this.entryElement(key)?.contains(active);
  }

  /** Focuses the element of the entry's row once it is drawn. */
  private focusIn(key: string, selector: string): void {
    afterNextRender(() => this.entryElement(key)?.querySelector<HTMLElement>(selector)?.focus(), {
      injector: this.injector,
    });
  }

  private entryElement(key: string): HTMLElement | undefined {
    return Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>('li[data-entry]')).find(
      (li) => li.dataset['entry'] === key,
    );
  }

  private accountOf(systemId: string): MyAccount | undefined {
    return this.accounts.hasValue()
      ? this.accounts.value()?.items.find((a) => a.system.id === systemId)
      : undefined;
  }

  private async continueAfterSignIn(
    companyId: string,
    systemId: string,
    message: string,
  ): Promise<void> {
    try {
      const inbox = this.inbox.hasValue()
        ? this.inbox.value()
        : await this.api.invoke(getInbox, { companyId });
      const waiting = inbox.items.filter(
        (i) => i.kind === 'BINDING' && i.binding?.systemId === systemId && i.conversation,
      );
      for (const item of waiting) {
        await this.api.invoke(continueConversationBinding, {
          companyId,
          conversationId: item.conversation!.id,
          systemId,
        });
      }
      this.returned.set({
        connected: true,
        message:
          waiting.length > 0
            ? `${message} ${waiting.length === 1 ? 'Its conversation goes on.' : `${waiting.length} conversations go on.`}`
            : message,
      });
    } catch (error) {
      this.returned.set({ connected: false, message: problemMessage(error) });
    }
    this.refresh();
  }
}
