import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideBell,
  lucideBookOpen,
  lucideBot,
  lucideBrain,
  lucideCheck,
  lucideFile,
  lucideHistory,
  lucideKeyRound,
  lucideLogIn,
  lucideMessagesSquare,
  lucideOctagonPause,
  lucidePlug,
  lucideScrollText,
  lucideServer,
  lucideSettings2,
  lucideShieldAlert,
  lucideShieldCheck,
  lucideSparkles,
  lucideTrash2,
  lucideUser,
  lucideUsers,
  lucideWrench,
  lucideZap,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { Api } from '../api/generated/api';
import type { ListCompanyAuditEvents$Params } from '../api/generated/fn/audit/list-company-audit-events';
import { listCompanyAuditEvents, listInstanceAuditEvents } from '../api/generated/functions';
import type { AuditEvent } from '../api/generated/models';
import { pagedResource } from '../core/paged-resource';
import { AuditEntry, type AuditQuickFilter } from './audit-entry';
import {
  actorView,
  clockTime,
  dayGroups,
  type DayHeading,
  type PrincipalKind,
  targetView,
} from './audit-event-view';
import { auditIcon, auditSentence } from './audit-words';
import { ErrorState } from './error-state';
import { ListSkeleton } from './list-skeleton';
import { LoadMore } from './load-more';
import { ROWS } from './place/rows';

export type AuditScope = { kind: 'company'; companyId: string } | { kind: 'instance' };

/** The company log's filters, as the API takes them (the instance's has none). */
export type CompanyAuditQuery = Omit<
  ListCompanyAuditEvents$Params,
  'companyId' | 'limit' | 'cursor'
>;

const PAGE_SIZE = 50;

const numbers = new Intl.NumberFormat('en-GB');

/** "Today", "Yesterday", "Monday 12 Oct". */
function dayWords({ label, date }: DayHeading): string {
  return label === 'Today' || label === 'Yesterday' ? label : `${date} ${label}`.trim();
}

/**
 * The entries of an audit log, newest first, under their days: who, what they did in plain words
 * and when, with the entry's number where there is room. An entry opens in a panel
 * (`app-audit-entry`) with its ids, what is stored and its hashes.
 */
@Component({
  selector: 'app-audit-log',
  imports: [
    HlmButton,
    HlmEmptyImports,
    NgIcon,
    AuditEntry,
    ErrorState,
    ListSkeleton,
    LoadMore,
    ROWS,
  ],
  providers: [
    provideIcons({
      lucideBell,
      lucideBookOpen,
      lucideBot,
      lucideBrain,
      lucideCheck,
      lucideFile,
      lucideHistory,
      lucideKeyRound,
      lucideLogIn,
      lucideMessagesSquare,
      lucideOctagonPause,
      lucidePlug,
      lucideScrollText,
      lucideServer,
      lucideSettings2,
      lucideShieldAlert,
      lucideShieldCheck,
      lucideSparkles,
      lucideTrash2,
      lucideUser,
      lucideUsers,
      lucideWrench,
      lucideZap,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    @if (events.firstLoad()) {
      <app-list-skeleton class="block max-md:p-4" [rows]="6" />
    } @else if (events.failed()) {
      <app-error-state
        class="block max-md:p-4"
        [error]="events.error()"
        heading="Couldn't load the audit log"
        [messages]="{ 'status:403': 'Only owners and admins can see the audit log.' }"
        (retry)="events.retry()"
      />
    } @else if (events.empty()) {
      <app-sheet>
        <div hlmEmpty data-testid="audit-empty">
          <div hlmEmptyHeader>
            <div hlmEmptyMedia variant="icon">
              <ng-icon name="lucideHistory" aria-hidden="true" />
            </div>
            @if (filtered()) {
              <h2 hlmEmptyTitle>No entry matches</h2>
              <p hlmEmptyDescription>Change the filters, or clear them to see every entry.</p>
            } @else {
              <h2 hlmEmptyTitle>No entries yet</h2>
              <p hlmEmptyDescription>What people and agents do shows up here at once.</p>
            }
          </div>
          @if (filtered()) {
            <div hlmEmptyContent>
              <button hlmBtn variant="outline" type="button" (click)="clear.emit()">
                Clear the filters
              </button>
            </div>
          }
        </div>
      </app-sheet>
    } @else {
      <app-sheet class="[--row-meta:11rem] [--row-note:0rem]">
        @for (group of groups(); track group.key) {
          <app-row-group [heading]="day(group.heading)">
            @for (row of group.events; track row.event.id) {
              <li data-testid="audit-event" [attr.data-action]="row.event.action">
                <button
                  app-row
                  type="button"
                  aria-haspopup="dialog"
                  [heading]="row.sentence"
                  (click)="opened.set(row.event)"
                >
                  <app-tile rowLead [icon]="row.icon" />
                  <ng-container rowOver>{{ row.actor }}</ng-container>
                  <span rowMeta class="me-6 font-mono text-xs" title="The entry’s number">{{
                    row.event.seq
                  }}</span>
                  <time
                    rowTime
                    class="@2xl:font-mono @2xl:text-xs @2xl:tabular-nums"
                    [attr.datetime]="row.event.occurredAt"
                    >{{ row.time.slice(0, 5)
                    }}<span class="hidden @2xl:inline">{{ row.time.slice(5) }}</span></time
                  >
                </button>
              </li>
            }
          </app-row-group>
        }
        <div
          class="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-2 border-t px-4 py-3.5 text-[0.8125rem] @2xl:px-4.5"
        >
          @if (events.moreFailed()) {
            <span class="text-destructive" role="alert">Couldn't load more.</span>
          }
          @if (events.hasMore()) {
            <app-load-more [list]="events" buttonClass="max-md:h-11" testId="load-more" />
          } @else {
            <span data-testid="audit-end">{{ end() }}</span>
          }
        </div>
      </app-sheet>
    }

    <app-audit-entry
      [event]="opened()"
      [principalKinds]="principalKinds()"
      [instance]="instance()"
      [filterable]="filterable()"
      (filterBy)="opened.set(null); filterBy.emit($event)"
      (closed)="opened.set(null)"
    />
  `,
})
export class AuditLog {
  private readonly api = inject(Api);

  /** Which log to show; undefined keeps the list idle (e.g. while the company id resolves). */
  readonly scope = input<AuditScope>();
  /** The company log's filters; a change reads the list again from its newest entry. */
  readonly query = input<CompanyAuditQuery>({});
  /** Whether filters are set, for the words of an empty list and its "Clear the filters". */
  readonly filtered = input(false);
  /** Whether the log can be filtered: an opened entry offers what to show only (`filterBy`). */
  readonly filterable = input(false);
  /** Which principals are members and which service accounts, where the page knows it. */
  readonly principalKinds = input<ReadonlyMap<string, PrincipalKind>>(new Map());
  readonly filterBy = output<AuditQuickFilter>();
  /** "Clear the filters", from an empty list. */
  readonly clear = output<void>();

  protected readonly day = dayWords;
  protected readonly opened = signal<AuditEvent | null>(null);

  protected readonly events = pagedResource<
    AuditEvent,
    { scope: AuditScope; query: CompanyAuditQuery }
  >({
    params: () => {
      const scope = this.scope();
      return scope ? { scope, query: this.query() } : undefined;
    },
    load: ({ scope, query }, cursor) =>
      scope.kind === 'company'
        ? this.api.invoke(listCompanyAuditEvents, {
            ...query,
            companyId: scope.companyId,
            limit: PAGE_SIZE,
            cursor,
          })
        : this.api.invoke(listInstanceAuditEvents, { limit: PAGE_SIZE, cursor }),
  });

  protected readonly instance = computed(() => this.scope()?.kind === 'instance');

  /** The names the loaded entries gave their targets, by id: for the page's chips. */
  readonly targetNames = computed(() => {
    const names = new Map<string, string>();
    for (const event of this.events.items()) {
      if (event.targetId && event.targetName) names.set(event.targetId, event.targetName);
    }
    return names as ReadonlyMap<string, string>;
  });

  /** The loaded entries as rows, by day. */
  protected readonly groups = computed(() =>
    dayGroups(
      this.events.items().map((event) => ({
        event,
        occurredAt: event.occurredAt,
        time: clockTime(event.occurredAt),
        actor: actorView(event.actor).name,
        icon: auditIcon(event.action),
        sentence: auditSentence(event, targetView(event, this.principalKinds(), this.instance())),
      })),
    ),
  );

  /** At the end of the list: how many there are, and that nothing comes before. */
  protected readonly end = computed(() => {
    const count = this.events.items().length;
    const entries = count === 1 ? '1 entry' : `${numbers.format(count)} entries`;
    return this.filtered()
      ? `${entries}, every one that matches.`
      : `${entries}. Nothing was recorded before.`;
  });

  /** Re-reads the newest entries, e.g. after an export, which the log records. */
  refresh(): void {
    this.events.refresh();
  }
}
