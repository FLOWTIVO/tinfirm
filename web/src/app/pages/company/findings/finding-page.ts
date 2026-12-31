import {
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
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowLeft, lucideCircleAlert, lucideScrollText } from '@ng-icons/lucide';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { HlmTextarea } from '@spartan-ng/helm/textarea';
import { Api } from '../../../api/generated/api';
import {
  getRunFinding,
  listRunReviewRules,
  setRunFindingStatus,
} from '../../../api/generated/functions';
import type { RunFindingStatus } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { InboxCounts } from '../../../core/inbox-counts';
import { LicenceState } from '../../../core/licence';
import { Notify } from '../../../core/notify';
import { can } from '../../../core/permissions';
import { actorView, longTime, targetView } from '../../../shared/audit-event-view';
import { EditionBadge } from '../../../shared/edition-badge';
import { ErrorState } from '../../../shared/error-state';
import { formatAbsolute } from '../../../shared/time';
import {
  agentLabel,
  factRows,
  SEVERITY_LABELS,
  SEVERITY_TONES,
  STATUS_LABELS,
  STATUS_TONES,
  STATUSES,
} from './findings-view';

const CHIP =
  'inline-flex h-6 shrink-0 items-center rounded-full border px-2.5 text-xs font-semibold whitespace-nowrap';

const NOTE_MAX = 500;

/**
 * One finding of the security review of runs (ADR-0125): the rule that matched and why, the run
 * with its agent, trigger and conversation, the facts the rule kept, the audit events it rests on,
 * and its status with a note. The conversation and its run are links only when the server named
 * the conversation's key: the reader may open them. Otherwise they are ids, as the audit log shows
 * them, and no link.
 */
@Component({
  selector: 'app-finding-page',
  imports: [
    RouterLink,
    NgIcon,
    HlmAlertImports,
    HlmButton,
    HlmFieldImports,
    HlmNativeSelectImports,
    HlmSkeleton,
    HlmSpinner,
    HlmTextarea,
    EditionBadge,
    ErrorState,
  ],
  providers: [provideIcons({ lucideArrowLeft, lucideCircleAlert, lucideScrollText })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex flex-col gap-4">
      <a
        class="text-muted-foreground hover:text-foreground inline-flex min-h-11 items-center gap-1.5 self-start text-sm underline-offset-4 hover:underline sm:min-h-0"
        [routerLink]="['/c', companyId(), 'findings']"
      >
        <ng-icon name="lucideArrowLeft" size="14" aria-hidden="true" />
        Findings
      </a>

      @if (!licensed()) {
        <h1 class="text-2xl font-bold tracking-tight">Finding</h1>
        <p
          class="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-pretty"
          data-testid="findings-edition"
        >
          <app-edition-badge feature="RUN_REVIEW" />
          <span class="min-w-0 flex-1">The findings need a Pro licence.</span>
        </p>
      } @else if (finding.isLoading() && !view()) {
        <div class="flex flex-col gap-3" aria-busy="true">
          <span class="sr-only" role="status">Loading the finding…</span>
          <hlm-skeleton class="h-8 w-2/3 max-w-96" />
          <hlm-skeleton class="h-40 w-full rounded-xl" />
        </div>
      } @else if (finding.error()) {
        <app-error-state
          [error]="finding.error()"
          heading="Couldn't load the finding"
          [messages]="{
            'status:403': 'Only owners and admins can see the findings.',
            'status:404': 'There is no such finding in this company.',
          }"
          (retry)="finding.reload()"
        />
      } @else if (view(); as v) {
        @let f = v.finding;
        <header class="flex flex-col gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <span [class]="v.severityTone" data-testid="finding-severity"
              >{{ v.severity }} severity</span
            >
            <span [class]="v.statusTone" data-testid="finding-status">{{ v.status }}</span>
          </div>
          <h1 class="text-2xl font-bold tracking-tight text-balance">{{ f.ruleTitle }}</h1>
          <p class="text-muted-foreground m-0 text-sm" data-testid="finding-rule">
            Rule <span class="font-mono">{{ f.ruleId }}</span> · version {{ f.ruleVersion }}
          </p>
          @if (v.ruleDescription; as description) {
            <p class="m-0 max-w-prose text-sm text-pretty" data-testid="finding-rule-description">
              {{ description }}
            </p>
          }
        </header>

        <section class="bg-card rounded-xl border" aria-labelledby="finding-run-title">
          <h2 class="px-4 pt-4 pb-3 text-base font-bold sm:px-5" id="finding-run-title">The run</h2>
          <dl
            class="grid grid-cols-1 gap-x-4 gap-y-1 border-t px-4 py-4 text-sm sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-y-2.5 sm:px-5"
          >
            <dt class="text-muted-foreground">Run</dt>
            <dd class="m-0 mb-1.5 min-w-0 sm:mb-0" data-testid="finding-run">
              @if (f.conversationKey) {
                <a
                  class="font-mono text-[0.8125rem] break-all underline underline-offset-4"
                  [routerLink]="['/c', companyId(), 'runs', f.runId]"
                  >{{ f.runId }}</a
                >
              } @else {
                <span class="font-mono text-[0.8125rem] break-all">{{ f.runId }}</span>
              }
              <span class="text-muted-foreground block text-[0.8125rem]"
                >Ended {{ v.ended }} · found {{ v.detected
                }}{{ f.jobId ? ', by a rule run over past runs' : '' }}</span
              >
            </dd>
            <dt class="text-muted-foreground">Agent</dt>
            <dd class="m-0 mb-1.5 min-w-0 sm:mb-0" data-testid="finding-agent">
              <a
                class="underline underline-offset-4"
                [routerLink]="['/c', companyId(), 'agents', f.agentId]"
                >{{ v.agent }}</a
              >
            </dd>
            <dt class="text-muted-foreground">Trigger</dt>
            <dd class="m-0 mb-1.5 min-w-0 sm:mb-0" data-testid="finding-trigger">
              @if (f.triggerId) {
                <a
                  class="underline underline-offset-4"
                  [routerLink]="['/c', companyId(), 'triggers', f.triggerId]"
                  >{{ f.triggerName || 'Trigger ' + f.triggerId.slice(0, 8) }}</a
                >
              } @else {
                <span class="text-muted-foreground">None: a personal conversation</span>
              }
            </dd>
            <dt class="text-muted-foreground">Conversation</dt>
            <dd class="m-0 min-w-0" data-testid="finding-conversation">
              @if (f.conversationKey) {
                <a
                  class="font-mono font-semibold underline underline-offset-4"
                  [routerLink]="['/c', companyId(), 'conversations', f.conversationId]"
                  >{{ f.conversationKey }}</a
                >
              } @else {
                <span class="font-mono text-[0.8125rem] break-all">{{ f.conversationId }}</span>
                <span class="text-muted-foreground block text-[0.8125rem] text-pretty"
                  >You cannot open this conversation or its run. The finding shows nothing of their
                  content.</span
                >
              }
            </dd>
          </dl>
        </section>

        <section class="bg-card rounded-xl border" aria-labelledby="finding-facts-title">
          <h2 class="px-4 pt-4 pb-3 text-base font-bold sm:px-5" id="finding-facts-title">
            What the rule found
          </h2>
          @if (v.facts.length === 0) {
            <p class="text-muted-foreground m-0 border-t px-4 py-4 text-sm sm:px-5">
              The rule kept no facts.
            </p>
          } @else {
            <dl
              class="grid grid-cols-1 gap-x-4 gap-y-1 border-t px-4 py-4 text-sm sm:grid-cols-[14rem_minmax(0,1fr)] sm:gap-y-2.5 sm:px-5"
              data-testid="finding-facts"
            >
              @for (fact of v.facts; track fact.key) {
                <dt class="text-muted-foreground">{{ fact.label }}</dt>
                <dd class="m-0 mb-1.5 min-w-0 break-words sm:mb-0" [attr.data-fact]="fact.key">
                  @if (fact.items; as items) {
                    @if (items.length === 0) {
                      —
                    } @else {
                      <ul class="m-0 list-none p-0">
                        @for (item of items; track $index) {
                          <li>{{ item }}</li>
                        }
                      </ul>
                    }
                  } @else {
                    {{ fact.value }}
                  }
                </dd>
              }
            </dl>
          }
        </section>

        <section
          class="bg-card overflow-clip rounded-xl border"
          aria-labelledby="finding-evidence-title"
        >
          <div class="flex flex-col gap-3 px-4 pt-4 pb-3.5 sm:flex-row sm:items-start sm:px-5">
            <div class="min-w-0 flex-1">
              <h2 class="text-base font-bold" id="finding-evidence-title">Audit entries</h2>
              <p class="text-muted-foreground mt-0.5 text-sm text-pretty">
                The entries of the audit log the finding rests on, oldest first.
              </p>
            </div>
            <a
              hlmBtn
              variant="outline"
              size="sm"
              class="self-start max-sm:h-11"
              data-testid="finding-audit-link"
              [routerLink]="['/c', companyId(), 'audit']"
              [queryParams]="{ targetType: 'run', targetId: f.runId }"
            >
              <ng-icon name="lucideScrollText" aria-hidden="true" />
              All entries of this run
            </a>
          </div>
          @if (v.events.length === 0) {
            <p
              class="text-muted-foreground m-0 border-t px-4 py-4 text-sm sm:px-5"
              data-testid="no-evidence"
            >
              {{ f.evidenceEventIds.length }}
              {{ f.evidenceEventIds.length === 1 ? 'entry is' : 'entries are' }} named, and none can
              be shown here.
            </p>
          } @else {
            <ul class="m-0 list-none divide-y border-t p-0">
              @for (row of v.events; track row.event.id) {
                <li
                  class="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3.5 gap-y-0.5 px-4 py-2.5 text-sm sm:px-5 md:grid-cols-[13rem_minmax(0,1fr)_minmax(0,1.4fr)_auto]"
                  data-testid="evidence-event"
                >
                  <time
                    class="text-muted-foreground font-mono text-[0.78125rem] tabular-nums max-md:col-span-2"
                    [attr.datetime]="row.event.occurredAt"
                    >{{ row.time }}</time
                  >
                  <span class="min-w-0 truncate font-mono text-[0.78125rem]">{{
                    row.event.action
                  }}</span>
                  <span
                    class="text-muted-foreground min-w-0 truncate text-[0.8125rem] max-md:col-span-2 max-md:row-start-3"
                    >{{ row.actor }}{{ row.detail ? ' · ' + row.detail : '' }}</span
                  >
                  <a
                    class="text-muted-foreground text-end font-mono text-[0.78125rem] tabular-nums underline-offset-4 hover:underline"
                    [routerLink]="['/c', companyId(), 'audit']"
                    [queryParams]="{
                      targetType: row.event.targetType,
                      targetId: row.event.targetId,
                    }"
                    [attr.aria-label]="'Entry ' + row.event.seq + ' in the audit log'"
                    >#{{ row.event.seq }}</a
                  >
                </li>
              }
            </ul>
          }
        </section>

        <section class="bg-card rounded-xl border" aria-labelledby="finding-status-title">
          <div class="px-4 pt-4 pb-3.5 sm:px-5">
            <h2 class="text-base font-bold" id="finding-status-title">Status</h2>
            <p class="text-muted-foreground mt-0.5 text-sm text-pretty" data-testid="status-set">
              {{ v.statusLine }}
            </p>
          </div>
          <form
            class="flex flex-col gap-4 border-t px-4 py-4 sm:px-5"
            data-testid="status-form"
            (submit)="$event.preventDefault(); save()"
          >
            <div hlmField class="max-w-xs">
              <label hlmFieldLabel for="finding-status-select">Status</label>
              <hlm-native-select
                selectId="finding-status-select"
                [value]="status()"
                (valueChange)="setStatus($event)"
              >
                @for (option of statuses; track option) {
                  <option [value]="option" [selected]="status() === option">
                    {{ statusLabels[option] }}
                  </option>
                }
              </hlm-native-select>
            </div>
            <div hlmField>
              <label hlmFieldLabel for="finding-note">Note</label>
              <textarea
                hlmTextarea
                rows="3"
                class="min-h-20"
                id="finding-note"
                aria-describedby="finding-note-hint"
                [attr.maxlength]="noteMax"
                [value]="note()"
                (input)="note.set($any($event.target).value)"
              ></textarea>
              <p hlmFieldDescription id="finding-note-hint">
                Optional, up to {{ noteMax }} characters. Kept on the finding, never in the audit
                log. Write nothing of the conversation’s content here.
              </p>
            </div>
            @if (saveError(); as message) {
              <div hlmAlert variant="destructive" role="alert" data-testid="status-error">
                <ng-icon name="lucideCircleAlert" aria-hidden="true" />
                <p hlmAlertDescription>{{ message }}</p>
              </div>
            }
            <div>
              <button
                hlmBtn
                type="submit"
                class="max-sm:h-11 max-sm:w-full"
                data-testid="save-status"
                [disabled]="saving() || !changed()"
              >
                @if (saving()) {
                  <hlm-spinner aria-hidden="true" />
                }
                Save
              </button>
            </div>
          </form>
        </section>
      }
    </div>
  `,
})
export class FindingPage {
  private readonly api = inject(Api);
  private readonly current = inject(CurrentCompany);
  private readonly licence = inject(LicenceState);
  private readonly notify = inject(Notify);
  private readonly inbox = inject(InboxCounts);

  /** From the route. */
  readonly findingId = input.required<string>();

  protected readonly statuses = STATUSES;
  protected readonly statusLabels = STATUS_LABELS;
  protected readonly noteMax = NOTE_MAX;

  protected readonly companyId = this.current.id;
  protected readonly licensed = computed(() => this.licence.has('RUN_REVIEW'));
  private readonly scope = computed(() =>
    can.viewAudit(this.current.access()) && this.licensed() ? this.current.id() : undefined,
  );

  protected readonly finding = resource({
    params: () => {
      const companyId = this.scope();
      return companyId ? { companyId, findingId: this.findingId() } : undefined;
    },
    loader: ({ params }) => this.api.invoke(getRunFinding, params),
  });

  /** The rules, for the description of the finding's rule as it is now. */
  private readonly ruleList = resource({
    params: () => this.scope(),
    loader: ({ params: companyId }) => this.api.invoke(listRunReviewRules, { companyId }),
  });

  protected readonly view = computed(() => {
    const finding = this.finding.hasValue() ? this.finding.value() : undefined;
    if (!finding) return null;
    const rules = this.ruleList.hasValue() ? (this.ruleList.value() ?? []) : [];
    const who = finding.statusByName ?? (finding.statusBy ? 'someone who is gone' : null);
    return {
      finding,
      severity: SEVERITY_LABELS[finding.severity],
      severityTone: `${CHIP} ${SEVERITY_TONES[finding.severity]}`,
      status: STATUS_LABELS[finding.status],
      statusTone: `${CHIP} ${STATUS_TONES[finding.status]}`,
      ruleDescription: rules.find((rule) => rule.id === finding.ruleId)?.description ?? null,
      agent: agentLabel(finding),
      ended: formatAbsolute(finding.runEndedAt),
      detected: formatAbsolute(finding.detectedAt),
      facts: factRows(finding.facts),
      events: (finding.evidenceEvents ?? []).map((event) => {
        const target = targetView(event);
        const tool = event.details?.['tool'];
        return {
          event,
          time: longTime(event.occurredAt),
          actor: actorView(event.actor).name,
          detail:
            typeof tool === 'string' && tool
              ? tool
              : target
                ? `${target.noun}${target.name ? ' ' + target.name : ''}`
                : '',
        };
      }),
      statusLine:
        finding.statusAt && who
          ? `${STATUS_LABELS[finding.status]}, set by ${who} on ${formatAbsolute(finding.statusAt)}.`
          : 'Open: nobody has looked at it yet.',
    };
  });

  /** The form starts from the finding as it is, again each time it is read. */
  protected readonly status = linkedSignal<RunFindingStatus>(
    () => this.view()?.finding.status ?? 'OPEN',
  );
  protected readonly note = linkedSignal(() => this.view()?.finding.note ?? '');
  protected readonly changed = computed(() => {
    const finding = this.view()?.finding;
    return (
      !!finding && (this.status() !== finding.status || this.note().trim() !== (finding.note ?? ''))
    );
  });
  protected readonly saving = signal(false);
  protected readonly saveError = signal<string | null>(null);

  protected setStatus(value: string | null | undefined): void {
    const status = STATUSES.find((s) => s === value);
    if (status) this.status.set(status);
  }

  protected async save(): Promise<void> {
    const companyId = this.scope();
    if (!companyId || this.saving() || !this.changed()) return;
    this.saving.set(true);
    this.saveError.set(null);
    try {
      const saved = await this.api.invoke(setRunFindingStatus, {
        companyId,
        findingId: this.findingId(),
        body: { status: this.status(), note: this.note().trim() || null },
      });
      // The answer may leave the audit entries out: keep those already read.
      const before = this.finding.hasValue() ? this.finding.value() : undefined;
      this.finding.set({
        ...saved,
        evidenceEvents: saved.evidenceEvents ?? before?.evidenceEvents,
      });
      // An open serious finding is in the inbox: its count follows the status.
      if (saved.severity === 'HIGH') this.inbox.refresh();
      this.notify.success(`The finding is ${STATUS_LABELS[saved.status].toLowerCase()}`);
    } catch (error) {
      this.saveError.set(
        problemMessage(error, {
          'status:403': 'Only owners and admins can set a finding’s status.',
          'status:404': 'There is no such finding in this company.',
        }),
      );
    } finally {
      this.saving.set(false);
    }
  }
}
