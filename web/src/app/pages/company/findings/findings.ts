import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  resource,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleAlert, lucideHistory, lucideShieldCheck, lucideX } from '@ng-icons/lucide';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import {
  listAgents,
  listRunFindings,
  cancelRunReviewJob,
  getRunReviewStatus,
  listRunReviewJobs,
  listRunReviewRules,
  startRunReviewJob,
} from '../../../api/generated/functions';
import type { RunFinding, RunReviewJob } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { loadAll } from '../../../core/company-data';
import { CurrentCompany } from '../../../core/current-company';
import { LicenceState } from '../../../core/licence';
import { Notify } from '../../../core/notify';
import { pagedResource, sameParams } from '../../../core/paged-resource';
import { can } from '../../../core/permissions';
import { pollWhileVisible } from '../../../core/polling';
import { EditionBadge } from '../../../shared/edition-badge';
import { ErrorState } from '../../../shared/error-state';
import { formatCount } from '../../../shared/governance-labels';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { PageHeader } from '../../../shared/page-header';
import { formatAbsolute, formatDay } from '../../../shared/time';
import { CallChecks } from './call-checks';
import {
  agentLabel,
  anyFilter,
  type FindingFilters,
  filtersFromQuery,
  filtersToQuery,
  JOB_PERIODS,
  JOB_STATUS_LABELS,
  jobActive,
  jobPeriod,
  sameFilters,
  SEVERITIES,
  SEVERITY_LABELS,
  SEVERITY_TONES,
  STATUS_LABELS,
  STATUS_TONES,
  STATUSES,
} from './findings-view';

/** How often the jobs are read again while one is queued or running. */
const JOBS_POLL_MS = 5000;

const CHIP =
  'inline-flex h-6 shrink-0 items-center rounded-full border px-2.5 text-xs font-semibold whitespace-nowrap';

/**
 * The findings of the security review of runs (ADR-0125): the runs a rule matched, newest first,
 * filtered by status, severity, agent and rule, the filters kept in the URL; the model that checks
 * unusual calls before they run (ADR-0142); and a rule run over past runs, with the latest such
 * jobs. Whoever reads the audit log reads this page. A finding names ids and facts, never content;
 * its page links to the conversation only when the server says the reader may open it. Without the licence's `RUN_REVIEW` the page says what it needs and asks
 * the server nothing.
 */
@Component({
  selector: 'app-findings',
  imports: [
    RouterLink,
    NgIcon,
    HlmAlertImports,
    HlmButton,
    HlmEmptyImports,
    HlmNativeSelectImports,
    HlmSpinner,
    EditionBadge,
    ErrorState,
    ListSkeleton,
    PageHeader,
    CallChecks,
  ],
  providers: [provideIcons({ lucideCircleAlert, lucideHistory, lucideShieldCheck, lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex flex-col gap-4">
      <app-page-header
        title="Findings"
        description="Runs that look as if an agent did what it was not asked to. Rules check each run after it ends, from the audit log."
      />

      @if (!canView()) {
        <p class="text-muted-foreground text-sm" data-testid="findings-forbidden">
          Only owners and admins can see the findings.
        </p>
      } @else if (!licensed()) {
        <p
          class="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-pretty"
          data-testid="findings-edition"
        >
          <app-edition-badge feature="RUN_REVIEW" />
          <span class="min-w-0 flex-1"
            >Every tool call, denial and request is still recorded in the audit log. Checking runs
            against rules, and the findings, need a Pro licence.</span
          >
        </p>
      } @else {
        @if (skipped(); as count) {
          <div hlmAlert role="status" data-testid="runs-skipped">
            <ng-icon name="lucideCircleAlert" aria-hidden="true" />
            <p hlmAlertDescription>
              {{ count === 1 ? '1 run' : formatted(count) + ' runs' }} could not be reviewed: the
              check failed three times and was given up. {{ count === 1 ? 'It has' : 'They have' }}
              no findings. Running a rule over the period checks
              {{ count === 1 ? 'it' : 'them' }} again.
            </p>
          </div>
        }
        <section class="bg-card overflow-clip rounded-xl border" aria-labelledby="findings-title">
          <h2 id="findings-title" class="sr-only">Findings</h2>
          <div
            class="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm"
            data-testid="finding-filters"
          >
            <div class="flex items-center gap-2">
              <label class="text-muted-foreground shrink-0" for="finding-status">Status</label>
              <hlm-native-select
                selectId="finding-status"
                [value]="filters().status ?? ''"
                (valueChange)="setFilter('status', $event)"
              >
                <option value="" [selected]="!filters().status">Any</option>
                @for (status of statuses; track status) {
                  <option [value]="status" [selected]="filters().status === status">
                    {{ statusLabels[status] }}
                  </option>
                }
              </hlm-native-select>
            </div>
            <div class="flex items-center gap-2">
              <label class="text-muted-foreground shrink-0" for="finding-severity">Severity</label>
              <hlm-native-select
                selectId="finding-severity"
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
            <div class="flex items-center gap-2">
              <label class="text-muted-foreground shrink-0" for="finding-agent">Agent</label>
              <hlm-native-select
                selectId="finding-agent"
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
                  <option [value]="id" selected>An agent · {{ id.slice(0, 8) }}</option>
                }
              </hlm-native-select>
            </div>
            <div class="flex items-center gap-2">
              <label class="text-muted-foreground shrink-0" for="finding-rule">Rule</label>
              <hlm-native-select
                selectId="finding-rule"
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
            @if (filtered()) {
              <button
                hlmBtn
                variant="ghost"
                size="sm"
                type="button"
                class="max-sm:h-11"
                data-testid="clear-filters"
                (click)="applyFilters({})"
              >
                <ng-icon name="lucideX" aria-hidden="true" />
                Clear
              </button>
            }
          </div>

          @if (findings.firstLoad()) {
            <div class="border-t p-4">
              <app-list-skeleton [rows]="4" />
            </div>
          } @else if (findings.failed()) {
            <div class="border-t p-4">
              <app-error-state
                [error]="findings.error()"
                heading="Couldn't load the findings"
                [messages]="{ 'status:403': 'Only owners and admins can see the findings.' }"
                (retry)="findings.retry()"
              />
            </div>
          } @else if (findings.empty()) {
            <div class="border-t p-4">
              <div hlmEmpty class="border border-dashed" data-testid="findings-empty">
                <div hlmEmptyHeader>
                  <div hlmEmptyMedia variant="icon">
                    <ng-icon name="lucideShieldCheck" aria-hidden="true" />
                  </div>
                  @if (filtered()) {
                    <div hlmEmptyTitle>No finding matches</div>
                    <p hlmEmptyDescription>Change the filters, or clear them.</p>
                  } @else {
                    <div hlmEmptyTitle>No findings</div>
                    <p hlmEmptyDescription>
                      No run matched a rule. Each run is checked within minutes of its end.
                    </p>
                  }
                </div>
              </div>
            </div>
          } @else {
            <ul class="m-0 list-none divide-y border-t p-0" aria-label="Findings, newest first">
              @for (row of rows(); track row.finding.id) {
                <li data-testid="finding" [attr.data-finding]="row.finding.id">
                  <a
                    class="hover:bg-accent/60 focus-visible:ring-ring/50 flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-sm outline-none focus-visible:ring-[3px]"
                    [routerLink]="['/c', companyId(), 'findings', row.finding.id]"
                  >
                    <span [class]="row.severityTone" data-testid="finding-severity">{{
                      row.severity
                    }}</span>
                    <span class="min-w-0 flex-1 basis-56">
                      <span class="block truncate font-semibold">{{ row.finding.ruleTitle }}</span>
                      <span class="text-muted-foreground block truncate text-[0.8125rem]"
                        >{{ row.agent }} · run ended {{ row.ended }}</span
                      >
                    </span>
                    <span [class]="row.statusTone" data-testid="finding-status">{{
                      row.status
                    }}</span>
                  </a>
                </li>
              }
            </ul>
            <div
              class="text-muted-foreground flex items-center justify-center border-t px-4 py-3 text-xs"
            >
              @if (findings.moreFailed()) {
                <span class="text-destructive me-3" role="alert">Couldn't load more.</span>
              }
              @if (findings.hasMore()) {
                <button
                  hlmBtn
                  variant="outline"
                  size="sm"
                  type="button"
                  class="max-sm:h-11 max-sm:w-full"
                  data-testid="load-more"
                  [disabled]="findings.loadingMore()"
                  (click)="findings.loadMore()"
                >
                  @if (findings.loadingMore()) {
                    <hlm-spinner aria-hidden="true" />
                  }
                  Load more
                </button>
              } @else {
                <span data-testid="findings-end"
                  >{{ count(findings.items().length) }}
                  {{ findings.items().length === 1 ? 'finding' : 'findings' }}</span
                >
              }
            </div>
          }
        </section>

        <app-call-checks />

        <section
          class="bg-card rounded-xl border"
          aria-labelledby="review-jobs-title"
          data-testid="review-jobs"
        >
          <div class="px-4 pt-4 pb-3.5 sm:px-5">
            <h2 class="text-base font-bold" id="review-jobs-title">Run a rule over past runs</h2>
            <p class="text-muted-foreground mt-0.5 text-sm text-pretty">
              Checks every run that ended in the period against the rule as it is now. A run that
              already has a finding of the rule keeps it. One at a time.
            </p>
          </div>
          <form
            class="flex flex-wrap items-end gap-3 border-t px-4 py-4 sm:px-5"
            data-testid="job-form"
            (submit)="$event.preventDefault(); start()"
          >
            <div class="flex min-w-0 flex-col gap-1.5 text-sm">
              <label class="font-medium" for="job-rule">Rule</label>
              <hlm-native-select
                selectId="job-rule"
                [value]="jobRule()"
                (valueChange)="jobRuleChoice.set($event ?? '')"
              >
                @for (rule of rules(); track rule.id) {
                  <option [value]="rule.id" [selected]="jobRule() === rule.id">
                    {{ rule.title }}
                  </option>
                }
              </hlm-native-select>
            </div>
            <div class="flex min-w-0 flex-col gap-1.5 text-sm">
              <label class="font-medium" for="job-period">Period</label>
              <hlm-native-select
                selectId="job-period"
                [value]="'' + jobDays()"
                (valueChange)="setJobDays($event)"
              >
                @for (period of periods; track period.days) {
                  <option [value]="period.days" [selected]="jobDays() === period.days">
                    {{ period.label }}
                  </option>
                }
              </hlm-native-select>
            </div>
            <button
              hlmBtn
              type="submit"
              class="max-sm:h-11 max-sm:w-full"
              data-testid="start-job"
              [disabled]="starting() || !jobRule() || activeJob()"
            >
              @if (starting()) {
                <hlm-spinner aria-hidden="true" />
              } @else {
                <ng-icon name="lucideHistory" aria-hidden="true" />
              }
              Run the rule
            </button>
          </form>
          @if (jobRuleDescription(); as description) {
            <p
              class="text-muted-foreground m-0 px-4 pb-4 text-[0.8125rem] text-pretty sm:px-5"
              data-testid="job-rule-description"
            >
              {{ description }}
            </p>
          }
          @if (startError(); as message) {
            <div class="px-4 pb-4 sm:px-5">
              <div hlmAlert variant="destructive" role="alert" data-testid="job-error">
                <ng-icon name="lucideCircleAlert" aria-hidden="true" />
                <p hlmAlertDescription>{{ message }}</p>
              </div>
            </div>
          }
          @if (jobRows().length > 0) {
            <ul
              class="m-0 list-none divide-y border-t p-0"
              aria-label="Latest jobs"
              aria-live="polite"
            >
              @for (row of jobRows(); track row.job.id) {
                <li
                  class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-sm sm:px-5"
                  data-testid="review-job"
                  [attr.data-status]="row.job.status"
                >
                  <span class="${CHIP}" [class.text-muted-foreground]="!row.active">
                    @if (row.active) {
                      <hlm-spinner class="me-1.5 size-3" aria-hidden="true" />
                    }
                    {{ row.status }}
                  </span>
                  <span class="min-w-0 flex-1 basis-56">
                    <span class="block truncate font-semibold">{{ row.rule }}</span>
                    <span class="text-muted-foreground block text-[0.8125rem] text-pretty"
                      >{{ row.period }} · {{ row.counts }}</span
                    >
                    @if (row.job.failure) {
                      <span class="text-destructive block text-[0.8125rem] text-pretty">{{
                        row.job.failure
                      }}</span>
                    }
                  </span>
                  <span class="text-muted-foreground text-xs">{{ row.requested }}</span>
                  @if (row.active) {
                    <button
                      hlmBtn
                      variant="outline"
                      size="sm"
                      type="button"
                      class="max-sm:h-11"
                      data-testid="cancel-job"
                      [disabled]="cancelling() === row.job.id"
                      (click)="cancel(row.job)"
                    >
                      Cancel
                    </button>
                  }
                </li>
              }
            </ul>
          }
        </section>
      }
    </div>
  `,
})
export class Findings {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly current = inject(CurrentCompany);
  private readonly licence = inject(LicenceState);
  private readonly notify = inject(Notify);

  // The filters, from the URL's query (component input binding).
  readonly status = input<string>();
  readonly severity = input<string>();
  readonly agentId = input<string>();
  readonly ruleId = input<string>();

  protected readonly statuses = STATUSES;
  protected readonly severities = SEVERITIES;
  protected readonly statusLabels = STATUS_LABELS;
  protected readonly severityLabels = SEVERITY_LABELS;
  protected readonly periods = JOB_PERIODS;

  protected readonly companyId = this.current.id;
  protected readonly canView = computed(() => can.viewAudit(this.current.access()));
  /** The review of runs: Pro and Enterprise (ADR-0125). */
  protected readonly licensed = computed(() => this.licence.has('RUN_REVIEW'));
  /** The company to read for, once the reader may and the licence holds the feature. */
  private readonly scope = computed(() =>
    this.canView() && this.licensed() ? this.current.id() : undefined,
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

  protected readonly rows = computed(() =>
    this.findings.items().map((finding) => ({
      finding,
      severity: SEVERITY_LABELS[finding.severity],
      severityTone: `${CHIP} ${SEVERITY_TONES[finding.severity]}`,
      status: STATUS_LABELS[finding.status],
      statusTone: `${CHIP} ${STATUS_TONES[finding.status]}`,
      agent: agentLabel(finding),
      ended: formatAbsolute(finding.runEndedAt),
    })),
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

  protected setFilter(key: keyof FindingFilters, value: string | null | undefined): void {
    this.applyFilters(filtersFromQuery({ ...this.filters(), [key]: value || undefined }));
  }

  protected applyFilters(filters: FindingFilters): void {
    void this.router.navigate([], {
      queryParams: filtersToQuery(filters),
      queryParamsHandling: 'merge',
    });
  }

  protected count(n: number): string {
    return formatCount(n);
  }

  // ---- a rule over past runs -------------------------------------------------------------------

  private readonly jobList = resource({
    params: () => this.scope(),
    loader: ({ params: companyId }) => this.api.invoke(listRunReviewJobs, { companyId }),
  });
  private readonly jobs = computed<readonly RunReviewJob[]>(() =>
    this.jobList.hasValue() ? (this.jobList.value() ?? []) : [],
  );
  protected readonly activeJob = computed(() => this.jobs().some(jobActive));
  protected readonly jobRows = computed(() => {
    const titles = new Map(this.rules().map((rule) => [rule.id, rule.title]));
    return this.jobs().map((job) => ({
      job,
      active: jobActive(job),
      status: JOB_STATUS_LABELS[job.status],
      rule: `${titles.get(job.ruleId) ?? job.ruleId} · v${job.ruleVersion}`,
      period: `${formatDay(job.from)} to ${formatDay(job.to)}`,
      counts:
        `${formatCount(job.runsChecked)} ${job.runsChecked === 1 ? 'run' : 'runs'} checked, ${formatCount(job.findingsRaised)} ${job.findingsRaised === 1 ? 'finding' : 'findings'} raised` +
        (job.runsFailed > 0 ? `, ${formatCount(job.runsFailed)} could not be checked` : ''),
      requested: job.requestedByName
        ? `${job.requestedByName}, ${formatAbsolute(job.requestedAt)}`
        : formatAbsolute(job.requestedAt),
    }));
  });

  protected readonly jobRuleChoice = signal('');
  /** The rule chosen, else the first one listed. */
  protected readonly jobRule = computed(() => this.jobRuleChoice() || this.rules()[0]?.id || '');
  protected readonly jobRuleDescription = computed(
    () => this.rules().find((rule) => rule.id === this.jobRule())?.description ?? null,
  );
  protected readonly jobDays = signal(90);
  protected setJobDays(value: string | null | undefined): void {
    const days = Number(value);
    if (JOB_PERIODS.some((period) => period.days === days)) this.jobDays.set(days);
  }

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

  protected readonly cancelling = signal<string | null>(null);

  protected async cancel(job: RunReviewJob): Promise<void> {
    const companyId = this.scope();
    if (!companyId || this.cancelling()) return;
    this.cancelling.set(job.id);
    this.startError.set(null);
    try {
      await this.api.invoke(cancelRunReviewJob, { companyId, jobId: job.id });
      this.notify.success('The job is cancelled');
    } catch (error) {
      this.startError.set(
        problemMessage(error, {
          'status:403': 'Only owners and admins can cancel a job.',
          'status:404': 'There is no such job in this company.',
        }),
      );
    } finally {
      this.cancelling.set(null);
      this.jobList.reload();
    }
  }

  protected readonly starting = signal(false);
  protected readonly startError = signal<string | null>(null);

  constructor() {
    // While a job is queued or running: its counts, and the findings it raises.
    pollWhileVisible(() => {
      if (!this.activeJob() || this.jobList.isLoading()) return;
      this.jobList.reload();
      this.findings.refresh();
    }, JOBS_POLL_MS);
  }

  protected async start(): Promise<void> {
    const companyId = this.scope();
    const ruleId = this.jobRule();
    if (!companyId || !ruleId || this.starting()) return;
    this.starting.set(true);
    this.startError.set(null);
    try {
      await this.api.invoke(startRunReviewJob, {
        companyId,
        body: { ruleId, ...jobPeriod(this.jobDays()) },
      });
      this.notify.success('The rule is running over past runs');
    } catch (error) {
      this.startError.set(
        problemMessage(error, {
          'status:403': 'Only owners and admins can run a rule over past runs.',
        }),
      );
    } finally {
      this.starting.set(false);
      this.jobList.reload();
    }
  }
}
