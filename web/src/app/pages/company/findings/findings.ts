import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  resource,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink, RouterOutlet } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideListFilter,
  lucideShieldCheck,
  lucideSlidersHorizontal,
  lucideX,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { Api } from '../../../api/generated/api';
import {
  getRunReviewStatus,
  listAgents,
  listRunFindings,
  listRunReviewRules,
} from '../../../api/generated/functions';
import type { RunFinding, RunFindingStatus } from '../../../api/generated/models';
import { loadAll } from '../../../core/company-data';
import { CurrentCompany } from '../../../core/current-company';
import { LicenceState } from '../../../core/licence';
import { listAndPage } from '../../../core/list-and-page';
import { mediaQuery, PHONE_SCREEN } from '../../../core/media-query';
import { pagedResource, sameParams } from '../../../core/paged-resource';
import { can } from '../../../core/permissions';
import { Session } from '../../../core/session';
import { ErrorState } from '../../../shared/error-state';
import { formatCount } from '../../../shared/governance-labels';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { LoadMore } from '../../../shared/load-more';
import { ListAndPageFrame } from '../../../shared/place/list-and-page-frame';
import { Notice } from '../../../shared/place/notice';
import { PANEL } from '../../../shared/place/panel';
import { PlacePage } from '../../../shared/place/place-page';
import { ROWS } from '../../../shared/place/rows';
import { Segmented, type SegmentedOption } from '../../../shared/segmented';
import { FindingDecisions } from './finding-decisions';
import {
  agentLabel,
  anyFilter,
  type FindingFilters,
  filtersFromQuery,
  filtersToQuery,
  RULE_GLYPHS,
  ruleIcon,
  sameFilters,
  SEVERITIES,
  SEVERITY_LABELS,
  SEVERITY_TONES,
  STATUS_LABELS,
  STATUSES,
} from './findings-view';

/** What the list says when it has nothing of a status. */
const NONE: Record<RunFindingStatus, { title: string; text: string }> = {
  OPEN: {
    title: 'Nothing to look at',
    text: 'Every run is checked when it ends. What looks wrong shows up here, and what is serious also in the inbox of the owners and admins.',
  },
  CONFIRMED: { title: 'Nothing confirmed', text: 'A finding you confirm stays here.' },
  FALSE_POSITIVE: {
    title: 'Nothing set aside',
    text: 'A finding that was not a problem stays here.',
  },
};

/**
 * The findings of the security review of runs (ADR-0125): the runs a rule matched, newest first, of
 * one status at a time, narrowed by severity, agent and rule; the filters stay in the URL. An open
 * finding stands beside the list from 90rem. Whoever reads the audit log reads this page. What is
 * checked, and a rule run over past runs, is a page of its own. Without the licence's `RUN_REVIEW`
 * the page says what it needs and asks the server nothing.
 */
@Component({
  selector: 'app-findings',
  imports: [
    RouterLink,
    RouterOutlet,
    NgIcon,
    HlmButton,
    HlmEmptyImports,
    HlmFieldImports,
    HlmNativeSelectImports,
    ErrorState,
    ListAndPageFrame,
    ListSkeleton,
    LoadMore,
    Notice,
    PANEL,
    PlacePage,
    ROWS,
    Segmented,
  ],
  providers: [
    FindingDecisions,
    provideIcons({
      ...RULE_GLYPHS,
      lucideListFilter,
      lucideShieldCheck,
      lucideSlidersHorizontal,
      lucideX,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    @let to = ['/c', companyId(), 'findings'];
    <app-list-and-page [at]="at">
      <app-place-page
        list
        id="security"
        [heading]="narrow() ? 'Findings' : undefined"
        [beside]="narrow()"
      >
        @if (licensed() && canView() && !narrow()) {
          <div pageActions class="flex shrink-0 items-center gap-1 md:gap-2.5">
            <button
              hlmBtn
              type="button"
              class="max-md:text-xl"
              aria-haspopup="dialog"
              data-testid="open-filter"
              aria-label="Filter"
              [variant]="phone() ? 'ghost' : 'outline'"
              [size]="phone() ? 'icon' : 'sm'"
              (click)="filtering.set(true)"
            >
              <ng-icon name="lucideListFilter" aria-hidden="true" />
              <span class="max-md:hidden">Filter</span>
            </button>
            <a
              hlmBtn
              class="max-md:text-xl"
              data-testid="open-checks"
              aria-label="What is checked"
              [variant]="phone() ? 'ghost' : 'outline'"
              [size]="phone() ? 'icon' : 'sm'"
              [routerLink]="[...to, 'checks']"
            >
              <ng-icon name="lucideSlidersHorizontal" aria-hidden="true" />
              <span class="max-md:hidden">What is checked</span>
            </a>
          </div>
        }
        @if (licensed() && canView()) {
          <app-segmented
            pageBar
            scroll
            inputId="findings-status"
            label="Show"
            data-testid="finding-status-pills"
            [options]="pills()"
            [value]="filters().status"
            (valueChange)="setFilter('status', $event)"
          />
        }
        @if (chips().length > 0) {
          <ul pageBar class="flex flex-wrap gap-2" aria-label="Filters">
            @for (chip of chips(); track chip.key) {
              <li>
                <button
                  type="button"
                  class="bg-primary/10 text-primary hover:bg-primary/15 focus-visible:ring-ring/50 inline-flex h-9 max-w-full items-center gap-1.5 rounded-full ps-3.5 pe-3 text-[0.8125rem] font-semibold outline-none focus-visible:ring-3 md:h-8"
                  [attr.data-testid]="chip.key + '-chip'"
                  [attr.aria-label]="'Stop filtering by ' + chip.label"
                  (click)="setFilter(chip.key, null)"
                >
                  <span class="truncate">{{ chip.label }}</span>
                  <ng-icon name="lucideX" size="14" aria-hidden="true" />
                </button>
              </li>
            }
          </ul>
        }

        @if (!canView()) {
          <p class="text-muted-foreground p-4 text-sm" data-testid="findings-forbidden">
            Only owners and admins can see the findings.
          </p>
        } @else if (!licensed()) {
          <app-sheet>
            <div hlmEmpty data-testid="findings-edition">
              <div hlmEmptyHeader>
                <div hlmEmptyMedia variant="icon">
                  <ng-icon name="lucideShieldCheck" aria-hidden="true" />
                </div>
                <h2 hlmEmptyTitle>Findings need a Pro licence</h2>
                <p hlmEmptyDescription>
                  They check every run for an agent that does what it was not asked to. Every tool
                  call, denial and request is recorded in the audit log without it.
                </p>
              </div>
              @if (instanceAdmin()) {
                <div hlmEmptyContent>
                  <a hlmBtn variant="outline" routerLink="/admin/licence">See the licence</a>
                </div>
              }
            </div>
          </app-sheet>
        } @else {
          @if (skipped(); as count) {
            <div class="empty:hidden max-md:p-4 max-md:pb-3">
              <app-notice brief tone="warn" role="status" data-testid="runs-skipped">
                {{ count === 1 ? '1 run is' : formatted(count) + ' runs are' }} not checked.
                <a
                  noticeAction
                  hlmBtn
                  variant="link"
                  size="sm"
                  class="h-auto! p-0! max-md:-my-3 max-md:min-h-11"
                  data-testid="check-skipped"
                  [routerLink]="[...to, 'checks']"
                  [queryParams]="{ past: '' }"
                  >Check {{ count === 1 ? 'it' : 'them' }}</a
                >
              </app-notice>
            </div>
          }
          @if (findings.firstLoad()) {
            <app-list-skeleton class="max-md:p-4" [rows]="4" />
          } @else if (findings.failed()) {
            <app-error-state
              class="max-md:p-4"
              [error]="findings.error()"
              heading="Couldn't load the findings"
              [messages]="{ 'status:403': 'Only owners and admins can see the findings.' }"
              (retry)="findings.retry()"
            />
          } @else if (findings.empty()) {
            <app-sheet>
              <div hlmEmpty data-testid="findings-empty">
                <div hlmEmptyHeader>
                  <div hlmEmptyMedia variant="icon">
                    <ng-icon name="lucideShieldCheck" aria-hidden="true" />
                  </div>
                  <h2 hlmEmptyTitle>{{ none().title }}</h2>
                  <p hlmEmptyDescription>{{ none().text }}</p>
                </div>
                @if (filtered()) {
                  <div hlmEmptyContent>
                    <button
                      hlmBtn
                      variant="outline"
                      type="button"
                      data-testid="clear-filters"
                      (click)="clear()"
                    >
                      Clear the filters
                    </button>
                  </div>
                }
              </div>
            </app-sheet>
          } @else {
            <app-sheet>
              <app-row-group label="Findings, newest first">
                @for (row of rows(); track row.finding.id) {
                  <li data-testid="finding" [attr.data-finding]="row.finding.id">
                    <a
                      app-row
                      queryParamsHandling="preserve"
                      [heading]="row.finding.ruleTitle"
                      [time]="row.finding.runEndedAt"
                      [selected]="narrow() && at.openId() === row.finding.id"
                      [routerLink]="[...to, row.finding.id]"
                    >
                      <app-tile rowLead [icon]="row.icon" [tone]="row.tone" />
                      <ng-container rowOver>{{ row.agent }}</ng-container>
                      <app-state rowNote data-testid="finding-severity" [tone]="row.tone">{{
                        row.severity
                      }}</app-state>
                      @if (row.decided; as by) {
                        <span rowNote>· by {{ by }}</span>
                      }
                    </a>
                  </li>
                }
              </app-row-group>
              <div
                class="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-2 border-t px-4 py-3.5 text-[0.8125rem] @2xl:px-4.5"
              >
                @if (findings.moreFailed()) {
                  <span class="text-destructive" role="alert">Couldn't load more.</span>
                }
                @if (findings.hasMore()) {
                  <app-load-more
                    [list]="findings"
                    buttonClass="max-md:h-11 max-md:w-full"
                    testId="load-more"
                  />
                } @else {
                  <span data-testid="findings-end">Every run is checked when it ends.</span>
                }
              </div>
            </app-sheet>
          }
        }
      </app-place-page>
      <router-outlet />
    </app-list-and-page>

    <app-panel
      heading="Filter"
      width="narrow"
      testId="finding-filters"
      [open]="filtering()"
      (closed)="filtering.set(false)"
    >
      <div class="flex flex-col gap-4">
        <div hlmField>
          <label hlmFieldLabel for="finding-severity">How serious</label>
          <hlm-native-select
            class="w-full"
            selectId="finding-severity"
            selectClass="max-md:h-11"
            [value]="filters().severity ?? ''"
            (valueChange)="setFilter('severity', $event)"
          >
            <option value="" [selected]="!filters().severity">Any</option>
            @for (severity of severities; track severity) {
              <option [value]="severity" [selected]="filters().severity === severity">
                {{ severityLabels[severity] }}
              </option>
            }
          </hlm-native-select>
        </div>
        <div hlmField>
          <label hlmFieldLabel for="finding-agent">Agent</label>
          <hlm-native-select
            class="w-full"
            selectId="finding-agent"
            selectClass="max-md:h-11"
            [value]="filters().agentId ?? ''"
            (valueChange)="setFilter('agentId', $event)"
          >
            <option value="" [selected]="!filters().agentId">Any</option>
            @for (agent of agents(); track agent.id) {
              <option [value]="agent.id" [selected]="filters().agentId === agent.id">
                {{ agent.name }}
              </option>
            }
            @if (unknownAgent(); as id) {
              <option [value]="id" selected>{{ agentName(id) }}</option>
            }
          </hlm-native-select>
        </div>
        <div hlmField>
          <label hlmFieldLabel for="finding-rule">Rule</label>
          <hlm-native-select
            class="w-full"
            selectId="finding-rule"
            selectClass="max-md:h-11"
            [value]="filters().ruleId ?? ''"
            (valueChange)="setFilter('ruleId', $event)"
          >
            <option value="" [selected]="!filters().ruleId">Any</option>
            @for (rule of rules(); track rule.id) {
              <option [value]="rule.id" [selected]="filters().ruleId === rule.id">
                {{ rule.title }}
              </option>
            }
            @if (unknownRule(); as id) {
              <option [value]="id" selected>{{ id }}</option>
            }
          </hlm-native-select>
        </div>
      </div>
      <ng-container panelFoot>
        <button
          hlmBtn
          variant="outline"
          type="button"
          data-testid="filter-clear"
          [disabled]="!filtered()"
          (click)="clear()"
        >
          Clear
        </button>
        <button hlmBtn type="button" class="max-md:flex-1" (click)="filtering.set(false)">
          Show findings
        </button>
      </ng-container>
    </app-panel>
  `,
})
export class Findings {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly current = inject(CurrentCompany);
  private readonly licence = inject(LicenceState);
  private readonly decisions = inject(FindingDecisions);
  protected readonly instanceAdmin = inject(Session).isInstanceAdmin;

  protected readonly at = listAndPage('findingId');
  protected readonly phone = mediaQuery(PHONE_SCREEN);
  /** The list stands beside an open finding. */
  protected readonly narrow = computed(() => this.at.beside() && !!this.at.openId());

  // The filters, from the URL's query (component input binding).
  readonly status = input<string>();
  readonly severity = input<string>();
  readonly agentId = input<string>();
  readonly ruleId = input<string>();

  protected readonly severities = SEVERITIES;
  protected readonly severityLabels = SEVERITY_LABELS;
  protected readonly filtering = signal(false);

  protected readonly companyId = this.current.id;
  protected readonly canView = computed(() => can.viewAudit(this.current.access()));
  /** The review of runs: Pro and Enterprise (ADR-0125). */
  protected readonly licensed = computed(() => this.licence.has('RUN_REVIEW'));
  /** The company to read for, once the reader may, the licence holds the feature and the list shows. */
  private readonly scope = computed(() =>
    this.canView() && this.licensed() && this.at.seen() ? this.current.id() : undefined,
  );

  protected readonly filters = computed<FindingFilters>(
    () =>
      filtersFromQuery({
        status: this.status(),
        severity: this.severity(),
        agentId: this.agentId(),
        ruleId: this.ruleId(),
      }),
    { equal: sameFilters },
  );
  protected readonly filtered = computed(() => anyFilter(this.filters()));

  private readonly listParams = computed(
    () => {
      const companyId = this.scope();
      return companyId ? { companyId, ...this.filters() } : undefined;
    },
    { equal: sameParams },
  );

  protected readonly findings = pagedResource<RunFinding, { companyId: string } & FindingFilters>({
    params: () => this.listParams(),
    load: (params, cursor) => this.api.invoke(listRunFindings, { ...params, limit: 50, cursor }),
  });

  /** The statuses; the one that shows says how many there are. */
  protected readonly pills = computed<SegmentedOption[]>(() => {
    const n = this.findings.items().length;
    const count = n > 0 ? `${formatCount(n)}${this.findings.hasMore() ? '+' : ''}` : undefined;
    return STATUSES.map((value) => ({
      value,
      label: STATUS_LABELS[value],
      count: value === this.filters().status ? count : undefined,
    }));
  });

  protected readonly rows = computed(() =>
    this.findings.items().map((finding) => ({
      finding,
      icon: ruleIcon(finding.ruleId),
      tone: SEVERITY_TONES[finding.severity],
      severity: SEVERITY_LABELS[finding.severity],
      agent: agentLabel(finding),
      decided: finding.status === 'OPEN' ? null : finding.statusByName,
    })),
  );

  protected readonly none = computed(() =>
    this.filtered()
      ? { title: 'No finding matches', text: 'Change the filters, or clear them.' }
      : NONE[this.filters().status],
  );

  private readonly ruleList = resource({
    params: () => this.scope(),
    loader: ({ params: companyId }) => this.api.invoke(listRunReviewRules, { companyId }),
  });
  protected readonly rules = computed(() =>
    this.ruleList.hasValue() ? (this.ruleList.value() ?? []) : [],
  );
  /** A rule the URL names that the server no longer lists: still shown as chosen. */
  protected readonly unknownRule = computed(() => {
    const id = this.filters().ruleId;
    return id && this.ruleList.hasValue() && !this.rules().some((r) => r.id === id) ? id : null;
  });

  private readonly agentList = resource({
    params: () => this.scope(),
    loader: ({ params: companyId }) =>
      loadAll((cursor) => this.api.invoke(listAgents, { companyId, limit: 100, cursor })),
  });
  protected readonly agents = computed(() =>
    [...(this.agentList.hasValue() ? (this.agentList.value() ?? []) : [])].sort((a, b) =>
      a.name.localeCompare(b.name),
    ),
  );
  /** An agent the URL names that is not listed (deleted since): still shown as chosen. */
  protected readonly unknownAgent = computed(() => {
    const id = this.filters().agentId;
    return id && this.agentList.hasValue() && !this.agents().some((a) => a.id === id) ? id : null;
  });
  protected agentName(id: string): string {
    return (
      this.agents().find((agent) => agent.id === id)?.name ??
      agentLabel(this.findings.items().find((f) => f.agentId === id) ?? { agentId: id })
    );
  }

  /** The filters in use beside the status, each taken away with one press. */
  protected readonly chips = computed(() => {
    const { severity, agentId, ruleId } = this.filters();
    const chips: { key: keyof FindingFilters; label: string }[] = [];
    if (severity) chips.push({ key: 'severity', label: SEVERITY_LABELS[severity] });
    if (agentId) chips.push({ key: 'agentId', label: this.agentName(agentId) });
    if (ruleId) {
      const title = this.rules().find((rule) => rule.id === ruleId)?.title;
      chips.push({ key: 'ruleId', label: title ?? ruleId });
    }
    return chips;
  });

  /** How far the review is: the runs it gave up on are said above the list. */
  private readonly reviewStatus = resource({
    params: () => this.scope(),
    loader: ({ params: companyId }) => this.api.invoke(getRunReviewStatus, { companyId }),
  });
  protected readonly skipped = computed(() =>
    this.reviewStatus.hasValue() ? (this.reviewStatus.value()?.runsSkipped ?? 0) : 0,
  );
  protected formatted(n: number): string {
    return formatCount(n);
  }

  constructor() {
    // A finding decided beside the list moves to another of its pills.
    effect(() => {
      if (this.decisions.made() > 0) untracked(() => this.findings.refresh());
    });
  }

  protected setFilter(key: keyof FindingFilters, value: string | null | undefined): void {
    this.applyFilters(filtersFromQuery({ ...this.filters(), [key]: value || undefined }));
  }

  protected clear(): void {
    this.applyFilters({ status: this.filters().status });
  }

  private applyFilters(filters: FindingFilters): void {
    void this.router.navigate([], {
      queryParams: filtersToQuery(filters),
      queryParamsHandling: 'merge',
    });
  }
}
