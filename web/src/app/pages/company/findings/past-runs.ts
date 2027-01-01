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
import { provideIcons } from '@ng-icons/core';
import { lucideHistory } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import {
  cancelRunReviewJob,
  listRunReviewJobs,
  listRunReviewRules,
  startRunReviewJob,
} from '../../../api/generated/functions';
import type { RunReviewJob } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { pollWhileVisible } from '../../../core/polling';
import { ErrorAlert } from '../../../shared/error-alert';
import { formatCount } from '../../../shared/governance-labels';
import { Field } from '../../../shared/place/field';
import { Folded } from '../../../shared/place/folded';
import { PANEL } from '../../../shared/place/panel';
import { ROWS } from '../../../shared/place/rows';
import { Segmented } from '../../../shared/segmented';
import { formatAbsolute, formatDay } from '../../../shared/time';
import { JOB_PERIODS, JOB_STATUS_LABELS, jobActive, jobPeriod } from './findings-view';

/** How often the jobs are read again while one is queued or running. */
const JOBS_POLL_MS = 5000;

/** The latest jobs that show without unfolding the rest. */
const SHOWN = 2;

const counted = (n: number, one: string, many: string) =>
  `${formatCount(n)} ${n === 1 ? one : many}`;

/**
 * A rule run over past runs (ADR-0125), in the page "What is checked": a panel picks the rule and the
 * period, and the latest such jobs stand under it with what they found. One runs at a time, and can
 * be stopped.
 */
@Component({
  selector: 'app-past-runs',
  imports: [
    HlmButton,
    HlmNativeSelectImports,
    HlmSpinner,
    ErrorAlert,
    Field,
    Folded,
    PANEL,
    ROWS,
    Segmented,
  ],
  providers: [provideIcons({ lucideHistory })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block', 'data-testid': 'review-jobs' },
  template: `
    <section class="flex flex-col gap-2" aria-labelledby="past-runs-title">
      <h2
        id="past-runs-title"
        class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] font-semibold"
      >
        Runs from the past
      </h2>
      <app-error-alert [message]="cancelError()" testId="cancel-error" />
      <app-sheet card>
        <ul class="divide-y" aria-live="polite">
          <li>
            <button
              app-setting
              type="button"
              icon="lucideHistory"
              name="Run a rule over past runs"
              data-testid="open-past-runs"
              [value]="standing()"
              (click)="openPanel()"
            ></button>
          </li>
          @for (row of latest(); track row.job.id) {
            <li data-testid="review-job" [attr.data-status]="row.job.status">
              <div
                app-setting
                wrap
                [name]="row.rule"
                [value]="row.text"
                [tone]="row.job.status === 'FAILED' ? 'fail' : 'muted'"
                [opens]="false"
              >
                @if (row.active) {
                  <hlm-spinner settingLead class="text-muted-foreground" aria-hidden="true" />
                }
                @if (row.active) {
                  <button
                    settingEnd
                    hlmBtn
                    variant="outline"
                    size="sm"
                    type="button"
                    class="max-md:h-10"
                    data-testid="cancel-job"
                    [disabled]="cancelling() === row.job.id"
                    (click)="cancel(row.job)"
                  >
                    Stop
                  </button>
                }
              </div>
            </li>
          }
        </ul>
      </app-sheet>
      @if (older().length > 0) {
        <app-folded heading="Earlier" [count]="older().length">
          <app-sheet card>
            <ul class="divide-y">
              @for (row of older(); track row.job.id) {
                <li data-testid="review-job" [attr.data-status]="row.job.status">
                  <div app-setting wrap [name]="row.rule" [value]="row.text" [opens]="false"></div>
                </li>
              }
            </ul>
          </app-sheet>
        </app-folded>
      }
    </section>

    <app-panel
      heading="Check past runs"
      width="narrow"
      testId="past-runs"
      description="Every run that ended in the time you pick is checked against the rule as it is now."
      [open]="opened()"
      (closed)="opened.set(false)"
    >
      <form
        id="past-runs-form"
        class="flex flex-col gap-4"
        (submit)="$event.preventDefault(); start()"
      >
        <app-field for="job-rule" label="Rule">
          <hlm-native-select
            selectId="job-rule"
            selectClass="max-md:h-11"
            [value]="rule()"
            (valueChange)="chosenRule.set($event ?? '')"
          >
            @for (r of rules(); track r.id) {
              <option [value]="r.id" [selected]="rule() === r.id">{{ r.title }}</option>
            }
          </hlm-native-select>
          <ng-container fieldHint>{{ about() }}</ng-container>
        </app-field>
        <app-field group for="job-period" label="Runs of the last">
          <app-segmented
            inputId="job-period"
            labelledBy="job-period-label"
            [options]="periods"
            [(value)]="days"
          />
        </app-field>
        @if (active()) {
          <p class="text-muted-foreground text-[0.8125rem]" data-testid="job-active">
            A rule is running over past runs already. Wait until it is done, or stop it.
          </p>
        }
        <app-error-alert [message]="startError()" testId="job-error" />
      </form>
      <ng-container panelFoot>
        <button
          hlmBtn
          variant="outline"
          type="button"
          class="max-md:flex-1"
          (click)="opened.set(false)"
        >
          Cancel
        </button>
        <button
          hlmBtn
          type="submit"
          form="past-runs-form"
          class="max-md:flex-1"
          data-testid="start-job"
          [disabled]="starting() || !rule() || active()"
        >
          @if (starting()) {
            <hlm-spinner aria-hidden="true" />
          }
          Check them
        </button>
      </ng-container>
    </app-panel>
  `,
})
export class PastRuns {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);

  /** Opens with the panel: the list of findings leads here for the runs that are not checked. */
  readonly asked = input(false, { transform: booleanAttribute });

  protected readonly periods = JOB_PERIODS;

  private readonly ruleList = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) => this.api.invoke(listRunReviewRules, { companyId }),
  });
  protected readonly rules = computed(() =>
    this.ruleList.hasValue() ? (this.ruleList.value() ?? []) : [],
  );
  private readonly jobList = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) => this.api.invoke(listRunReviewJobs, { companyId }),
  });
  private readonly jobs = computed<readonly RunReviewJob[]>(() =>
    this.jobList.hasValue() ? (this.jobList.value() ?? []) : [],
  );
  protected readonly active = computed(() => this.jobs().some(jobActive));

  private readonly rows = computed(() => {
    const titles = new Map(this.rules().map((rule) => [rule.id, rule.title]));
    return this.jobs().map((job) => {
      const active = jobActive(job);
      const found = [
        `${counted(job.runsChecked, 'run', 'runs')} checked`,
        counted(job.findingsRaised, 'finding', 'findings'),
        ...(job.runsFailed > 0 ? [`${formatCount(job.runsFailed)} could not be checked`] : []),
      ].join(', ');
      const by = `${formatAbsolute(job.requestedAt)}${job.requestedByName ? ` by ${job.requestedByName}` : ''}`;
      return {
        job,
        active,
        rule: titles.get(job.ruleId) ?? job.ruleId,
        text: `${JOB_STATUS_LABELS[job.status]}: ${found}. Runs from ${formatDay(job.from)} to ${formatDay(job.to)}. Started ${by}.${job.failure ? ` ${job.failure}` : ''}`,
      };
    });
  });
  protected readonly latest = computed(() => this.rows().slice(0, SHOWN));
  protected readonly older = computed(() => this.rows().slice(SHOWN));

  /** How the last one stands, in the line that starts another. */
  protected readonly standing = computed(() => {
    const last = this.jobs()[0];
    if (!last) return 'Not done yet';
    if (jobActive(last)) return 'One is running now';
    return `Last on ${formatDay(last.requestedAt)}, ${counted(last.findingsRaised, 'finding', 'findings')}`;
  });

  // --- Starting one --------------------------------------------------------------------------------

  protected readonly opened = linkedSignal(() => this.asked());
  protected readonly chosenRule = signal('');
  /** The rule chosen, else the first one listed. */
  protected readonly rule = computed(() => this.chosenRule() || this.rules()[0]?.id || '');
  protected readonly about = computed(
    () => this.rules().find((rule) => rule.id === this.rule())?.description ?? '',
  );
  protected readonly days = signal('90');
  protected readonly starting = signal(false);
  protected readonly startError = signal<string | null>(null);

  protected openPanel(): void {
    this.startError.set(null);
    this.opened.set(true);
  }

  protected async start(): Promise<void> {
    const companyId = this.current.id();
    const ruleId = this.rule();
    if (!companyId || !ruleId || this.starting() || this.active()) return;
    this.starting.set(true);
    this.startError.set(null);
    try {
      await this.api.invoke(startRunReviewJob, {
        companyId,
        body: { ruleId, ...jobPeriod(Number(this.days())) },
      });
      this.opened.set(false);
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

  // --- Stopping one --------------------------------------------------------------------------------

  protected readonly cancelling = signal<string | null>(null);
  protected readonly cancelError = signal<string | null>(null);

  protected async cancel(job: RunReviewJob): Promise<void> {
    const companyId = this.current.id();
    if (!companyId || this.cancelling()) return;
    this.cancelling.set(job.id);
    this.cancelError.set(null);
    try {
      await this.api.invoke(cancelRunReviewJob, { companyId, jobId: job.id });
      this.notify.success('The check of past runs is stopped');
    } catch (error) {
      this.cancelError.set(
        problemMessage(error, {
          'status:403': 'Only owners and admins can stop it.',
          'status:404': 'There is no such check in this company.',
        }),
      );
    } finally {
      this.cancelling.set(null);
      this.jobList.reload();
    }
  }

  constructor() {
    // While one is queued or running: its counts.
    pollWhileVisible(() => {
      if (this.active() && !this.jobList.isLoading()) this.jobList.reload();
    }, JOBS_POLL_MS);
  }
}
