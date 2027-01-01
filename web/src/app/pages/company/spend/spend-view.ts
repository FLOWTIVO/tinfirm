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
import { RouterLink } from '@angular/router';
import { NgTemplateOutlet } from '@angular/common';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideBox,
  lucideChevronDown,
  lucideKeyRound,
  lucideListTree,
  lucideMessagesSquare,
  lucideReceipt,
  lucideSlidersHorizontal,
  lucideTicket,
  lucideX,
  lucideZap,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { Api } from '../../../api/generated/api';
import {
  getModelSettings,
  getSpend$Csv,
  getSpend$Json,
  listAgents,
  listMembers,
  listServiceIdentities,
  listTriggers,
} from '../../../api/generated/functions';
import type {
  SpendAmounts,
  SpendDimension,
  SpendKey,
  SpendReport,
  SpendRow,
} from '../../../api/generated/models';
import { loadAll } from '../../../core/company-data';
import { CurrentCompany } from '../../../core/current-company';
import { mediaQuery, PHONE_SCREEN } from '../../../core/media-query';
import { Notify } from '../../../core/notify';
import { managesCompany } from '../../../core/permissions';
import { ErrorState } from '../../../shared/error-state';
import { saveFile } from '../../../shared/files/save-file';
import {
  formatCount,
  formatTokens,
  isoDay,
  SPEND_DIMENSION_LABELS,
  SPEND_SOURCE_LABELS,
  sourcesPhrase,
  spendKeyLabel,
  totalTokens,
  usagePhrase,
} from '../../../shared/governance-labels';
import { formatUsd, shortUsd } from '../../../shared/labels';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { type Column, Columns } from '../../../shared/place/columns';
import { Measure } from '../../../shared/place/measure';
import { Sheet } from '../../../shared/place/rows';
import { Tile } from '../../../shared/place/tile';
import { Segmented, type SegmentedOption } from '../../../shared/segmented';
import {
  type Bucket,
  bucketOf,
  bucketsOf,
  columnPhrase,
  filterCount,
  filterParams,
  nextGrouping,
  NO_FILTERS,
  periodPhrase,
  rangePhrase,
  rowKey,
  type SpendFilters,
} from './spend-data';
import { SpendFilter, type SpendScope, wholeMonth } from './spend-filter';

interface SpendQuery extends Partial<Omit<SpendFilters, 'source'>> {
  readonly companyId: string;
  readonly from: string;
  readonly to: string;
  readonly zone: string;
  readonly groupBy: SpendDimension[];
  readonly bucket: Bucket;
}

/** A filter that is set, as a chip that takes it away. */
interface FilterChip {
  readonly key: keyof SpendFilters;
  readonly label: string;
}

const PERSON: SegmentedOption = { value: 'payer', label: 'Person' };
/** The first grouping's choices: by person, agent, trigger, model, or over time. */
const FIRST: readonly SegmentedOption[] = [
  { value: 'agent', label: 'Agent' },
  { value: 'trigger', label: 'Trigger' },
  { value: 'model', label: 'Model' },
  { value: 'period', label: 'Time' },
];

const BUCKETS: readonly SegmentedOption[] = [
  { value: 'DAY', label: 'Days' },
  { value: 'WEEK', label: 'Weeks' },
  { value: 'MONTH', label: 'Months' },
];

const ROW_ICONS: Partial<Record<SpendDimension, string>> = {
  trigger: 'lucideZap',
  conversation: 'lucideMessagesSquare',
  model: 'lucideBox',
};

function browserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/**
 * What the agents' turns cost (the package 6 contract, §5.2; CONVENTIONS §15.12), as the answer to
 * three questions: how much, who or what spent it, and on which days. The total of a range of days
 * stands first; under it a row for each person, agent, trigger, model or period, with a bar of its
 * share, and under each row the parts of a second grouping. A row leads to its own spend.
 *
 * Everyone sees what they may (G1): a member their own and their triggers', an admin everyone's with
 * other people's personal conversations folded per person, the Owner every conversation by key.
 * The cost is the gateway's record of each turn, else Tinfirm's own count; a subscription's turns
 * show their tokens and no cost. The CSV of the same rows is audited.
 *
 * The page around it shows `range` and opens `filtering` from its head, and calls `exportCsv`.
 */
@Component({
  selector: 'app-spend-view',
  imports: [
    Columns,
    ErrorState,
    HlmButton,
    HlmEmptyImports,
    ListSkeleton,
    Measure,
    NgIcon,
    NgTemplateOutlet,
    RouterLink,
    Segmented,
    Sheet,
    SpendFilter,
    Tile,
  ],
  providers: [
    provideIcons({
      lucideBox,
      lucideChevronDown,
      lucideKeyRound,
      lucideListTree,
      lucideMessagesSquare,
      lucideReceipt,
      lucideSlidersHorizontal,
      lucideTicket,
      lucideX,
      lucideZap,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col md:gap-4' },
  template: `
    @let r = loaded();
    <app-sheet>
      <div
        class="flex items-end justify-between gap-x-7 gap-y-3 px-4 pt-3 @2xl:items-stretch @2xl:px-5 @2xl:py-3.5"
      >
        <div class="flex min-w-0 flex-col justify-between gap-2 @2xl:w-54 @2xl:shrink-0">
          <div>
            <p
              class="text-3xl leading-9 font-bold tracking-tight tabular-nums @2xl:text-[2.125rem] @2xl:leading-10"
              data-testid="spend-total"
            >
              {{ r ? usd(r.totals.costUsd) : '…' }}
            </p>
            <p class="text-muted-foreground mt-0.5 text-[0.8125rem] leading-[1.125rem]">
              {{ r ? usagePhrase(r.totals) : report.error() ? 'Not read' : 'Adding up' }}
            </p>
          </div>
          @if (wide()) {
            <p class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem]">
              @if (note(); as text) {
                {{ text }}
              } @else if (alert(); as a) {
                {{ a.text }}
                <a
                  class="text-primary font-semibold underline-offset-4 hover:underline"
                  data-testid="spend-alert"
                  [routerLink]="['/c', current.id(), 'budgets']"
                  [queryParams]="{ open: 'alerts' }"
                  >{{ a.link }}</a
                >
              }
            </p>
          }
        </div>
        @if (wide()) {
          <app-columns class="flex-1" [columns]="columns()" [label]="columnsLabel()" />
        } @else {
          <button
            hlmBtn
            variant="outline"
            type="button"
            class="h-10 shrink-0 ps-3.5 pe-3"
            aria-haspopup="dialog"
            data-testid="spend-range"
            (click)="filtering.set(true)"
          >
            {{ range() }}
            <ng-icon name="lucideChevronDown" class="text-muted-foreground" aria-hidden="true" />
          </button>
        }
      </div>
      @if (!wide()) {
        <div class="flex px-4 pt-3 pb-2.5"><ng-container [ngTemplateOutlet]="groupings" /></div>
      }
      @if (!wide() && chips().length > 0) {
        <div class="border-t px-4 py-2.5"><ng-container [ngTemplateOutlet]="picked" /></div>
      }
    </app-sheet>

    <ng-template #groupings>
      <app-segmented
        inputId="spend-group"
        label="Spend by"
        data-testid="spend-by"
        [options]="firstOptions()"
        [value]="first()"
        (valueChange)="setFirst($event)"
      />
    </ng-template>
    <ng-template #periods>
      <app-segmented
        inputId="spend-bucket"
        label="Per"
        [options]="buckets"
        [value]="bucket()"
        (valueChange)="setBucket($event)"
      />
    </ng-template>
    <ng-template #picked>
      <ul class="flex flex-wrap gap-2" aria-label="Filters" data-testid="spend-chips">
        @for (chip of chips(); track chip.key) {
          <li>
            <button
              type="button"
              class="bg-primary/10 text-primary hover:bg-primary/15 focus-visible:ring-ring/50 inline-flex h-9 max-w-full items-center gap-1.5 rounded-full ps-3.5 pe-3 text-[0.8125rem] font-semibold outline-none focus-visible:ring-3 md:h-8"
              [attr.data-testid]="'spend-chip-' + chip.key"
              [attr.aria-label]="'Stop filtering by ' + chip.label"
              (click)="unfilter(chip.key)"
            >
              <span class="truncate">{{ chip.label }}</span>
              <ng-icon name="lucideX" size="14" aria-hidden="true" />
            </button>
          </li>
        }
      </ul>
    </ng-template>

    @if (wide()) {
      <div class="flex flex-wrap items-center gap-2.5">
        <ng-container [ngTemplateOutlet]="groupings" />
        @if (usesPeriod()) {
          <ng-container [ngTemplateOutlet]="periods" />
        }
        <ng-container [ngTemplateOutlet]="picked" />
        <span class="ms-auto flex gap-2">
          <button
            hlmBtn
            variant="outline"
            type="button"
            aria-haspopup="dialog"
            data-testid="spend-then"
            (click)="filtering.set(true)"
          >
            <ng-icon name="lucideListTree" aria-hidden="true" />
            {{ then() ? 'Then by ' + lower(thenLabel()) : 'Then by' }}
          </button>
          <button
            hlmBtn
            variant="outline"
            type="button"
            aria-haspopup="dialog"
            data-testid="spend-filter"
            (click)="filtering.set(true)"
          >
            <ng-icon name="lucideSlidersHorizontal" aria-hidden="true" />
            Filter
          </button>
        </span>
      </div>
    }

    <app-sheet class="max-md:border-t">
      @if (!wide() && usesPeriod()) {
        <div class="flex flex-col gap-3 px-4 pt-3.5 pb-3">
          @if (first() === 'period') {
            <app-columns height="9.5rem" [columns]="columns()" [label]="columnsLabel()" />
          }
          <div class="flex"><ng-container [ngTemplateOutlet]="periods" /></div>
        </div>
      }
      @if (report.error()) {
        <app-error-state
          class="block p-4"
          [error]="report.error()"
          heading="Couldn't load the spend"
          (retry)="report.reload()"
        />
      } @else if (!r) {
        <app-list-skeleton class="[&>div]:rounded-none [&>div]:border-0" [rows]="5" />
      } @else if (r.rows.length === 0) {
        <div hlmEmpty data-testid="spend-empty">
          <div hlmEmptyHeader>
            <div hlmEmptyMedia variant="icon">
              <ng-icon name="lucideReceipt" aria-hidden="true" />
            </div>
            <div hlmEmptyTitle>Nothing spent on these days</div>
            <p hlmEmptyDescription>
              @if (chips().length > 0) {
                Nothing here matches the filters. Take one away to see more.
              } @else {
                No turn you may see ended on them.
              }
            </p>
          </div>
        </div>
      } @else {
        <div
          class="text-muted-foreground hidden items-center gap-x-3 border-b px-4.5 py-2 text-xs font-semibold @2xl:grid @2xl:grid-cols-[minmax(0,1fr)_var(--row-bar,17.5rem)_auto_var(--row-value,6.5rem)]"
          aria-hidden="true"
        >
          <span>{{
            r.groupBy[0] === 'period' ? periodLabel() : dimensionLabels[r.groupBy[0]]
          }}</span>
          <span class="mx-3">Share</span>
          <span class="flex [&>*]:w-20 [&>*]:text-end"><span>Turns</span><span>Tokens</span></span>
          <span class="text-end">Cost</span>
        </div>
        <ul
          class="divide-y transition-opacity [--row-value:6.5rem] max-md:border-t"
          data-testid="spend-table"
          [attr.aria-busy]="report.isLoading()"
          [class.opacity-60]="report.isLoading()"
        >
          @for (row of rows(); track row.id) {
            <li data-testid="spend-row">
              @if (row.link; as link) {
                <a
                  app-measure
                  [routerLink]="link"
                  [heading]="row.label"
                  [amount]="row.cost"
                  [share]="row.share"
                  [kind]="row.kind"
                  [note]="row.note"
                  [figures]="row.figures"
                  ><app-tile measureLead icon="lucideMessagesSquare"
                /></a>
              } @else if (row.opens) {
                <button
                  app-measure
                  type="button"
                  [heading]="row.label"
                  [mono]="row.key.dimension === 'model'"
                  [amount]="row.cost"
                  [share]="row.share"
                  [kind]="row.kind"
                  [note]="row.note"
                  [figures]="row.figures"
                  (click)="openRow(row)"
                >
                  <app-tile
                    measureLead
                    [agent]="row.agent"
                    [person]="row.person"
                    [icon]="row.icon"
                  />
                </button>
              } @else {
                <div
                  app-measure
                  [heading]="row.label"
                  [amount]="row.cost"
                  [share]="row.share"
                  [kind]="row.kind"
                  [note]="row.note"
                  [figures]="row.figures"
                >
                  @if (row.icon; as icon) {
                    <app-tile measureLead [icon]="icon" />
                  }
                </div>
              }
              @if (row.parts.length > 0) {
                <ul class="divide-y border-t" [attr.aria-label]="'Of ' + row.label">
                  @for (part of row.parts; track part.id) {
                    <li data-testid="spend-part">
                      @if (part.link; as link) {
                        <a
                          app-measure
                          under
                          [routerLink]="link"
                          [heading]="part.label"
                          [amount]="part.cost"
                          [share]="part.share"
                          [kind]="part.kind"
                          [note]="part.note"
                          [figures]="part.figures"
                        ></a>
                      } @else {
                        <div
                          app-measure
                          under
                          [heading]="part.label"
                          [amount]="part.cost"
                          [share]="part.share"
                          [kind]="part.kind"
                          [note]="part.note"
                          [figures]="part.figures"
                        ></div>
                      }
                    </li>
                  }
                </ul>
              }
            </li>
          }
          @if (onSubscriptions(); as tokens) {
            <li>
              <button
                app-measure
                type="button"
                heading="On members’ subscriptions"
                amount="No cost"
                data-testid="spend-subscriptions"
                [note]="tokens + ' tokens'"
                [figures]="['', tokens]"
                (click)="setFilters({ source: 'SUBSCRIPTION' })"
              >
                <app-tile measureLead icon="lucideTicket" />
              </button>
            </li>
          }
        </ul>
      }
    </app-sheet>
    <p
      class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty max-md:px-4 max-md:py-3"
      data-testid="spend-sources"
    >
      {{ sources() }}
    </p>

    <app-spend-filter
      [open]="filtering()"
      [scope]="scope()"
      [by]="first()"
      [people]="manages() && !mine() ? principals() : null"
      [agents]="agents()"
      [triggers]="triggers()"
      (applied)="apply($event)"
      (closed)="filtering.set(false)"
    />
  `,
})
export class SpendView {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  protected readonly current = inject(CurrentCompany);

  /**
   * The reader's own spend (`My spend`): of who manages the company only what they pay for, which is
   * this principal's; of a member what they may see, which is their own and their triggers'.
   */
  readonly mine = input(false, { transform: booleanAttribute });
  readonly payerId = input<string | null>(null);
  /** A line beside the total: the budget it counts against. */
  readonly note = input('');

  protected readonly dimensionLabels = SPEND_DIMENSION_LABELS;
  protected readonly buckets = BUCKETS;
  protected readonly usd = formatUsd;
  protected readonly wide = computed(() => !this.phone());
  private readonly phone = mediaQuery(PHONE_SCREEN);
  private readonly zone = browserZone();
  private readonly today = isoDay(new Date());
  protected readonly manages = computed(() => managesCompany(this.current.access()));

  // --- What is asked ---------------------------------------------------------------------------

  /** The sheet of the days and filters is open. */
  readonly filtering = signal(false);
  /** Of another company again the whole month: its people and agents are others. */
  protected readonly scope = linkedSignal<string | undefined, SpendScope>({
    source: () => this.current.id(),
    computation: () => wholeMonth(),
  });
  protected readonly firstOptions = computed(() => (this.mine() ? FIRST : [PERSON, ...FIRST]));
  protected readonly first = linkedSignal<SpendDimension>(() => (this.mine() ? 'agent' : 'payer'));
  protected readonly then = computed(() => {
    const then = this.scope().then;
    return then === this.first() ? '' : then;
  });
  protected readonly thenLabel = computed(() => {
    const then = this.then();
    return then ? SPEND_DIMENSION_LABELS[then] : '';
  });
  protected readonly bucket = signal<Bucket>('DAY');
  protected readonly usesPeriod = computed(
    () => this.first() === 'period' || this.then() === 'period',
  );
  /** "1 to 15 December": the days shown. */
  readonly range = computed(() => rangePhrase(this.scope().from, this.scope().to, this.today));

  protected setFirst(value: string): void {
    this.first.set(value as SpendDimension);
    // The same grouping twice is none, and it stays so when the first one changes again.
    this.scope.update((scope) => (scope.then === value ? { ...scope, then: '' } : scope));
  }

  protected setBucket(value: string): void {
    this.bucket.set(value as Bucket);
  }

  protected apply(scope: SpendScope): void {
    this.scope.set(scope);
    this.filtering.set(false);
  }

  protected setFilters(change: Partial<SpendFilters>): void {
    this.scope.update((scope) => ({ ...scope, filters: { ...scope.filters, ...change } }));
  }

  protected unfilter(key: keyof SpendFilters): void {
    this.setFilters({ [key]: NO_FILTERS[key] });
  }

  /** Shows what a row is made of: a person's agents, an agent's people, a trigger's days. */
  protected openRow(row: ShownRow): void {
    const next = nextGrouping(row.key.dimension, this.manages() && !this.mine());
    if (!next || !row.key.id) return;
    this.seen.update((names) => new Map(names).set(row.key.id!, row.label));
    this.scope.update((scope) => ({
      ...scope,
      then: '',
      filters: { ...scope.filters, [next.filter]: row.key.id! },
    }));
    this.first.set(next.by);
  }

  // --- The names of what is filtered by ------------------------------------------------------------

  /** The people and service accounts to filter by: admins only, who see everyone's spend. */
  private readonly people = resource({
    params: () => (this.manages() && !this.mine() ? this.current.id() : undefined),
    loader: async ({ params: companyId }) => {
      const [members, identities] = await Promise.all([
        loadAll((cursor) => this.api.invoke(listMembers, { companyId, limit: 100, cursor })),
        loadAll((cursor) =>
          this.api.invoke(listServiceIdentities, { companyId, limit: 100, cursor }),
        ),
      ]);
      return [
        ...members.flatMap((m) =>
          m.principalId ? [{ id: m.principalId, name: m.displayName, service: false }] : [],
        ),
        ...identities.map((i) => ({ id: i.id, name: i.name, service: true })),
      ].sort((a, b) => a.name.localeCompare(b.name));
    },
  });
  protected readonly principals = computed(() =>
    this.people.hasValue() ? (this.people.value() ?? []) : [],
  );
  private readonly agentList = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) =>
      loadAll((cursor) => this.api.invoke(listAgents, { companyId, limit: 100, cursor })),
  });
  protected readonly agents = computed(() =>
    this.agentList.hasValue() ? (this.agentList.value() ?? []) : [],
  );
  private readonly triggerList = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) =>
      loadAll((cursor) => this.api.invoke(listTriggers, { companyId, limit: 100, cursor })),
  });
  protected readonly triggers = computed(() =>
    this.triggerList.hasValue() ? (this.triggerList.value() ?? []) : [],
  );
  /** The names of the rows that were opened: a person who left is in no list. */
  private readonly seen = signal<ReadonlyMap<string, string>>(new Map());

  protected readonly chips = computed<FilterChip[]>(() => {
    const filters = this.scope().filters;
    const name = (id: string, list: readonly { id: string; name: string }[]) =>
      list.find((item) => item.id === id)?.name ?? this.seen().get(id) ?? '1 picked';
    const chips: FilterChip[] = [];
    const add = (key: keyof SpendFilters, label: (value: string) => string) => {
      if (filters[key].trim()) chips.push({ key, label: label(filters[key].trim()) });
    };
    add('payerId', (id) => name(id, this.principals()));
    add('actorId', (id) => `Acted: ${name(id, this.principals())}`);
    add('agentId', (id) => name(id, this.agents()));
    add('triggerId', (id) => name(id, this.triggers()));
    add('model', (model) => model);
    add('source', (source) => SPEND_SOURCE_LABELS[source as keyof typeof SPEND_SOURCE_LABELS]);
    return chips;
  });
  /** How many filters are set, for the page's filter button. */
  readonly filterCount = computed(() => filterCount(this.scope().filters));

  // --- The reports -----------------------------------------------------------------------------

  private query(groupBy: SpendDimension[], bucket: Bucket): SpendQuery | undefined {
    const companyId = this.current.id();
    if (!companyId) return undefined;
    // Of who manages the company, until it is known who they are here, nothing is asked.
    const own = this.mine() && this.manages();
    if (own && !this.payerId()) return undefined;
    const { from, to, filters } = this.scope();
    return {
      companyId,
      from,
      to,
      zone: this.zone,
      groupBy,
      bucket,
      ...filterParams(filters),
      ...(own ? { payerId: this.payerId()! } : {}),
    };
  }

  private report$(groupBy: () => SpendDimension[] | null, bucket: () => Bucket) {
    const params = computed(
      () => {
        const dimensions = groupBy();
        return dimensions ? this.query(dimensions, bucket()) : undefined;
      },
      { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
    );
    return resource({
      params: () => params(),
      loader: ({ params: query }) => this.api.invoke(getSpend$Json, query),
    });
  }

  protected readonly report = this.report$(
    () => [this.first()],
    () => this.bucket(),
  );
  /** The report shown: this company's last one while the next is read, none when that failed. */
  protected readonly loaded = linkedSignal<
    { companyId: string | undefined; report: SpendReport | null; failed: boolean },
    SpendReport | null
  >({
    source: () => ({
      companyId: this.current.id(),
      report: this.report.hasValue() ? (this.report.value() ?? null) : null,
      failed: !!this.report.error(),
    }),
    computation: ({ companyId, report, failed }, before) =>
      report ?? (!failed && before?.source.companyId === companyId ? before!.value : null),
  });
  /**
   * The rows of the second grouping, in a report of their own: the first's turns are no sum of them,
   * as one turn may use two models.
   */
  private readonly parts = this.report$(
    () => {
      const then = this.then();
      return then ? [this.first(), then] : null;
    },
    () => this.bucket(),
  );
  /** The days of the chart, where the rows are not the same days already. */
  private readonly chartBucket = computed(() =>
    this.first() === 'period' ? this.bucket() : bucketOf(this.scope().from, this.scope().to),
  );
  private readonly days = this.report$(
    () => (this.wide() && this.first() !== 'period' ? ['period'] : null),
    () => this.chartBucket(),
  );

  protected readonly columns = computed<Column[]>(() => {
    const report = this.first() === 'period' ? this.report : this.days;
    if (!report.hasValue()) return [];
    const bucket = this.chartBucket();
    const costs = new Map(
      (report.value()?.rows ?? []).map((row) => [row.keys[0]?.id ?? '', row.amounts.costUsd]),
    );
    const { from, to } = this.scope();
    return bucketsOf(from, to, bucket, this.today).map((day) => ({
      label: columnPhrase(day, bucket),
      value: costs.get(day) ?? 0,
      text: formatUsd(costs.get(day) ?? 0),
    }));
  });
  protected readonly columnsLabel = computed(() => {
    const columns = this.columns();
    const best = columns.reduce<Column | null>(
      (top, c) => (c.value > (top?.value ?? 0) ? c : top),
      null,
    );
    const per = { DAY: 'day', WEEK: 'week', MONTH: 'month' }[this.chartBucket()];
    return best
      ? `Cost per ${per}, the most on ${best.label}: ${best.text}`
      : `Cost per ${per}: nothing spent`;
  });
  protected readonly periodLabel = computed(() =>
    BUCKETS.find((b) => b.value === this.bucket())!.label.slice(0, -1),
  );

  protected readonly rows = computed<ShownRow[]>(() => {
    const report = this.loaded();
    if (!report) return [];
    const max = Math.max(0, ...report.rows.map((row) => row.amounts.costUsd));
    const parts = new Map<string, SpendRow[]>();
    if (this.then() && this.parts.hasValue()) {
      for (const row of this.parts.value()?.rows ?? []) {
        const id = rowKey(row);
        parts.set(id, [...(parts.get(id) ?? []), row]);
      }
    }
    const rows = report.rows.map((row) => {
      const id = rowKey(row);
      return {
        ...this.shownRow(id, row.keys[0], row.amounts, max),
        parts: (parts.get(id) ?? []).map((part, index) =>
          this.shownRow(`${id}:${index}`, part.keys[1], part.amounts, max),
        ),
      };
    });
    return report.groupBy[0] === 'period' ? rows.reverse() : rows;
  });

  private shownRow(id: string, key: SpendKey, amounts: SpendAmounts, max: number): ShownRow {
    const label =
      key.dimension === 'period' ? periodPhrase(key.id ?? '', this.bucket()) : spendKeyLabel(key);
    const person = key.dimension === 'payer' || key.dimension === 'actor';
    const service = person && !!this.principals().find((p) => p.id === key.id)?.service;
    const companyId = this.current.id();
    return {
      id,
      key,
      label,
      agent: key.dimension === 'agent' ? label : undefined,
      person: person && !service ? label : undefined,
      icon: service ? 'lucideKeyRound' : ROW_ICONS[key.dimension],
      kind: [service ? 'Service account' : '', sourcesPhrase(amounts)].filter(Boolean).join(' · '),
      cost: formatUsd(amounts.costUsd),
      share: max > 0 ? amounts.costUsd / max : 0,
      note: usagePhrase(amounts),
      figures: [formatCount(amounts.runs), formatTokens(totalTokens(amounts))],
      opens: !key.folded && !!key.id && nextGrouping(key.dimension, this.manages()) !== null,
      // A conversation the caller may open: opening it records an Owner's read.
      link:
        key.dimension === 'conversation' && !key.folded && key.id && companyId
          ? ['/c', companyId, 'conversations', key.id]
          : null,
      parts: [],
    };
  }

  protected readonly usagePhrase = usagePhrase;
  protected readonly lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

  /** The tokens of subscriptions, which have no cost: a row of its own under the others. */
  protected readonly onSubscriptions = computed(() => {
    const tokens = this.loaded()?.totals.subscriptionTokens ?? 0;
    return tokens > 0 && !this.scope().filters.source ? formatTokens(tokens) : null;
  });

  /** What the numbers are counted from. */
  protected readonly sources = computed(() => {
    const parts = [`Days in ${this.zone}; a turn counts on the day it ended.`];
    const totals = this.loaded()?.totals;
    if (totals && totals.relayCostUsd > 0) {
      parts.push(
        `${formatUsd(totals.relayCostUsd)} of it is Tinfirm’s own count, at the gateway’s prices, where the gateway kept no record.`,
      );
    }
    if (totals && totals.subscriptionTokens > 0) {
      parts.push('Turns on a subscription show the tokens their runner reported, and no cost.');
    }
    parts.push('A download is recorded in the audit log.');
    return parts.join(' ');
  });

  /** When the admins are told of the company's spend, beside the total of a wide screen. */
  private readonly settings = resource({
    params: () => (this.wide() && this.manages() && !this.mine() ? this.current.id() : undefined),
    loader: ({ params: companyId }) => this.api.invoke(getModelSettings, { companyId }),
  });
  protected readonly alert = computed(() => {
    if (!this.settings.hasValue()) return null;
    const monthly = this.settings.value()?.monthlyAlertUsd ?? null;
    return monthly === null
      ? { text: 'Nobody is told of a month’s spend.', link: 'Set an alert' }
      : { text: `Admins are told at ${shortUsd(monthly)} a month.`, link: 'Change' };
  });

  // --- The download ----------------------------------------------------------------------------

  readonly exporting = signal(false);

  /** The rows as CSV, with the second grouping's. */
  async exportCsv(): Promise<void> {
    const then = this.then();
    const params = this.query([this.first(), ...(then ? [then] : [])], this.bucket());
    if (!params || this.exporting()) return;
    this.exporting.set(true);
    try {
      const csv = await this.api.invoke(getSpend$Csv, params);
      saveFile(new Blob([csv], { type: 'text/csv' }), `spend-${params.from}-${params.to}.csv`);
    } catch (error) {
      this.notify.error('Couldn’t export the spend', error);
    } finally {
      this.exporting.set(false);
    }
  }
}

/** A row as the list draws it, with the rows of the second grouping under it. */
interface ShownRow {
  readonly id: string;
  readonly key: SpendKey;
  readonly label: string;
  readonly agent?: string;
  readonly person?: string;
  readonly icon?: string;
  /** What its name does not say: a service account, a cost with another source. */
  readonly kind: string;
  readonly cost: string;
  readonly share: number;
  readonly note: string;
  readonly figures: readonly string[];
  /** It leads to its own spend. */
  readonly opens: boolean;
  readonly link: string[] | null;
  readonly parts: readonly ShownRow[];
}
