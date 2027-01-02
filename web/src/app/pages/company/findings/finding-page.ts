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
import { provideIcons } from '@ng-icons/core';
import {
  lucideBot,
  lucideList,
  lucideMessagesSquare,
  lucideScrollText,
  lucideUser,
  lucideZap,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { HlmTextarea } from '@spartan-ng/helm/textarea';
import { Api } from '../../../api/generated/api';
import {
  getRunFinding,
  listRunReviewRules,
  listSystems,
  setRunFindingStatus,
} from '../../../api/generated/functions';
import type { AuditEvent, RunFindingStatus } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { loadAll } from '../../../core/company-data';
import { CurrentCompany } from '../../../core/current-company';
import { InboxCounts } from '../../../core/inbox-counts';
import { LicenceState } from '../../../core/licence';
import { mediaQuery, THREE_COLUMNS } from '../../../core/media-query';
import { Notify } from '../../../core/notify';
import { can } from '../../../core/permissions';
import { AuditEntry, type AuditQuickFilter } from '../../../shared/audit-entry';
import { longTime, shortId, targetView } from '../../../shared/audit-event-view';
import { auditSentence } from '../../../shared/audit-words';
import { ErrorAlert } from '../../../shared/error-alert';
import { ErrorState } from '../../../shared/error-state';
import { Folded } from '../../../shared/place/folded';
import { Notice } from '../../../shared/place/notice';
import { PANEL } from '../../../shared/place/panel';
import { Fact, ROWS } from '../../../shared/place/rows';
import { THING } from '../../../shared/place/thing-page';
import { formatAbsolute, Time } from '../../../shared/time';
import { FindingDecisions } from './finding-decisions';
import { factRows, namesSystem } from './finding-facts';
import {
  agentLabel,
  RULE_GLYPHS,
  ruleIcon,
  SEVERITY_LABELS,
  SEVERITY_TONES,
  STATUS_LABELS,
} from './findings-view';

const NOTE_MAX = 500;

/** What the panel asks before a finding is decided, or its note is changed. */
type Asked = RunFindingStatus | 'NOTE';

const ASKED: Record<Asked, { heading: string; text: string; action: string }> = {
  CONFIRMED: {
    heading: 'Confirm the finding',
    text: 'Confirmed means that it was a real problem. Say what you did about it, if you like.',
    action: 'Confirm',
  },
  FALSE_POSITIVE: {
    heading: 'Not a problem?',
    text: 'The finding leaves the open ones. Its rule still checks every run.',
    action: 'Not a problem',
  },
  OPEN: {
    heading: 'Open it again?',
    text: 'The finding goes back to the open ones.',
    action: 'Open it again',
  },
  NOTE: { heading: 'Change the note', text: 'The decision stays as it is.', action: 'Save' },
};

/**
 * One finding of the security review of runs (ADR-0125), beside the list from 90rem: what the rule
 * looks for, the run with its agent and trigger, the facts the rule kept, and the audit entries it
 * rests on. At its foot it is confirmed or set aside, with a note. The conversation's run is a link
 * only when the server named the conversation's key: the reader may open it.
 */
@Component({
  selector: 'app-finding-page',
  imports: [
    RouterLink,
    HlmButton,
    HlmFieldImports,
    HlmSkeleton,
    HlmSpinner,
    HlmTextarea,
    AuditEntry,
    ErrorAlert,
    ErrorState,
    Fact,
    Folded,
    Notice,
    PANEL,
    ROWS,
    THING,
    Time,
  ],
  providers: [
    provideIcons({
      ...RULE_GLYPHS,
      lucideBot,
      lucideList,
      lucideMessagesSquare,
      lucideScrollText,
      lucideUser,
      lucideZap,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    @let company = ['/c', companyId()];
    <app-thing-page
      backLabel="the findings"
      [heading]="view()?.finding?.ruleTitle ?? 'Finding'"
      [back]="[...company, 'findings']"
      [beside]="beside()"
    >
      @if (view(); as v) {
        <app-tile thingLead [icon]="v.icon" [tone]="v.tone" />
      }
      @if (view(); as v) {
        <ng-container thingState>
          <span class="truncate" data-testid="finding-agent">{{ v.agent }}</span>
          · <app-time mode="short" [value]="v.finding.runEndedAt" />
        </ng-container>
      }

      <div class="mx-auto flex w-full max-w-[42.5rem] flex-col gap-5 p-4 md:px-5 md:py-5">
        @if (!licensed()) {
          <p class="text-muted-foreground text-sm" data-testid="findings-edition">
            Findings need a Pro licence.
          </p>
        } @else if (finding.isLoading() && !view()) {
          <div class="flex flex-col gap-3" aria-busy="true">
            <span class="sr-only" role="status">Loading the finding…</span>
            <hlm-skeleton class="h-14 w-full rounded-[14px]" />
            <hlm-skeleton class="h-40 w-full rounded-[14px]" />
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
          @if (v.decided; as decided) {
            <app-notice
              data-testid="finding-decided"
              [tone]="f.status === 'CONFIRMED' ? 'good' : 'muted'"
              [heading]="decided"
            >
              @if (f.note) {
                <span class="wrap-anywhere whitespace-pre-line">{{ f.note }}</span>
              }
              <button
                noticeAction
                hlmBtn
                variant="link"
                size="sm"
                type="button"
                class="h-auto! p-0! max-md:-my-3 max-md:min-h-11"
                data-testid="change-note"
                (click)="ask('NOTE')"
              >
                {{ f.note ? 'Change the note' : 'Add a note' }}
              </button>
            </app-notice>
          }
          <app-notice data-testid="finding-severity" [tone]="v.tone">
            <strong class="font-semibold">{{ v.severity }}.</strong> {{ v.about }}
          </app-notice>

          <section class="flex flex-col gap-2" aria-labelledby="finding-run-title">
            <h2 id="finding-run-title" [class]="sectionTitle">The run</h2>
            <app-sheet card>
              <ul class="divide-y">
                <li data-testid="finding-run">
                  @if (f.conversationKey) {
                    <a
                      app-setting
                      icon="lucideMessagesSquare"
                      [name]="f.conversationKey"
                      [value]="v.ended"
                      [routerLink]="[
                        ...company,
                        'conversations',
                        f.conversationId,
                        'runs',
                        f.runId,
                      ]"
                    ></a>
                  } @else {
                    <div
                      app-setting
                      wrap
                      icon="lucideMessagesSquare"
                      value="You cannot open it or its run. The finding shows nothing of what was said."
                      [name]="'Conversation ' + short(f.conversationId)"
                      [opens]="false"
                      [title]="f.conversationId"
                    ></div>
                  }
                </li>
                <li data-testid="finding-trigger">
                  @if (f.triggerId) {
                    <a
                      app-setting
                      icon="lucideZap"
                      name="Started by a trigger"
                      [value]="f.triggerName || 'Trigger ' + short(f.triggerId)"
                      [routerLink]="[...company, 'triggers', f.triggerId]"
                    ></a>
                  } @else {
                    <div
                      app-setting
                      icon="lucideUser"
                      name="Started by a person"
                      value="In a conversation of their own"
                      [opens]="false"
                    ></div>
                  }
                </li>
                <li>
                  <a
                    app-setting
                    icon="lucideBot"
                    value="Pause it, or change what it may use"
                    data-testid="finding-agent-link"
                    [name]="v.agent"
                    [routerLink]="[...company, 'agents', f.agentId]"
                  ></a>
                </li>
              </ul>
            </app-sheet>
          </section>

          <section class="flex flex-col gap-2" aria-labelledby="finding-facts-title">
            <h2 id="finding-facts-title" [class]="sectionTitle">What the rule saw</h2>
            <app-sheet card class="px-4 py-2.5">
              @if (v.facts.length === 0) {
                <p class="text-muted-foreground py-1 text-sm">The rule kept no facts.</p>
              } @else {
                <dl data-testid="finding-facts">
                  @for (fact of v.facts; track fact.key) {
                    <div app-fact [name]="fact.label" [attr.data-fact]="fact.key">
                      @if (fact.items; as items) {
                        @if (items.length === 0) {
                          —
                        } @else {
                          <ul>
                            @for (item of items; track $index) {
                              <li>{{ item }}</li>
                            }
                          </ul>
                        }
                      } @else {
                        {{ fact.value }}
                      }
                    </div>
                  }
                </dl>
              }
            </app-sheet>
          </section>

          <section class="flex flex-col gap-2" aria-labelledby="finding-evidence-title">
            <h2 id="finding-evidence-title" [class]="sectionTitle">In the audit log</h2>
            <app-sheet card>
              <ul class="divide-y">
                @for (row of v.events; track row.event.id) {
                  <li data-testid="evidence-event">
                    <button
                      app-setting
                      type="button"
                      icon="lucideScrollText"
                      aria-haspopup="dialog"
                      [name]="row.sentence"
                      [value]="row.time"
                      (click)="entry.set(row.event)"
                    ></button>
                  </li>
                } @empty {
                  <li class="text-muted-foreground px-4 py-3 text-sm" data-testid="no-evidence">
                    {{ f.evidenceEventIds.length }}
                    {{ f.evidenceEventIds.length === 1 ? 'entry is' : 'entries are' }} named, and
                    none can be shown here.
                  </li>
                }
                <li>
                  <a
                    app-setting
                    icon="lucideList"
                    name="Every entry of this run"
                    data-testid="finding-audit-link"
                    [routerLink]="[...company, 'audit']"
                    [queryParams]="{ targetType: 'run', targetId: f.runId }"
                  ></a>
                </li>
              </ul>
            </app-sheet>
          </section>

          <app-folded
            data-testid="finding-rule"
            [heading]="'About the rule: version ' + f.ruleVersion"
          >
            <dl class="ps-6">
              <div app-fact name="Rule">
                <span class="font-mono text-[0.8125rem]">{{ f.ruleId }}</span>
              </div>
              @for (fact of v.thresholds; track fact.key) {
                <div app-fact [name]="fact.label">{{ fact.items?.join(', ') ?? fact.value }}</div>
              }
              <div app-fact name="Found">
                {{ v.detected
                }}{{ f.jobId ? ', by a check of past runs' : ', after the run ended' }}
              </div>
              @if (v.ruleNow; as version) {
                <div app-fact name="Since then">The rule is now version {{ version }}.</div>
              }
            </dl>
          </app-folded>
        }
      </div>

      @if (view(); as v) {
        <ng-container thingFoot>
          <span class="text-muted-foreground flex-1 text-[0.8125rem] max-md:hidden">
            Everyone who sees findings sees your decision.
          </span>
          @for (to of v.decisions; track to; let last = $last) {
            <button
              hlmBtn
              type="button"
              class="max-md:h-[46px] max-md:flex-1"
              [variant]="last && v.open ? 'default' : 'outline'"
              [attr.data-testid]="'decide-' + to"
              (click)="ask(to)"
            >
              {{ asked[to].action }}
            </button>
          }
        </ng-container>
      }
    </app-thing-page>
    <app-audit-entry
      filterable
      [event]="entry()"
      (filterBy)="showOnly($event)"
      (closed)="entry.set(null)"
    />

    @let question = asked[asking() ?? last];
    <app-panel
      width="narrow"
      testId="decide-finding"
      [open]="asking() !== null"
      [heading]="question.heading"
      [description]="question.text"
      (closed)="asking.set(null)"
    >
      <form
        id="decide-finding-form"
        class="flex flex-col gap-3"
        (submit)="$event.preventDefault(); save()"
      >
        <div hlmField>
          <label hlmFieldLabel for="finding-note">Note</label>
          <textarea
            hlmTextarea
            rows="3"
            class="min-h-20 max-md:text-base"
            id="finding-note"
            aria-describedby="finding-note-hint"
            [attr.maxlength]="noteMax"
            [value]="note()"
            (input)="note.set($any($event.target).value)"
          ></textarea>
          <p hlmFieldDescription id="finding-note-hint">
            Optional. It stays with the finding, so write nothing of what was said in the
            conversation.
          </p>
        </div>
        <app-error-alert [message]="saveError()" testId="status-error" />
      </form>
      <ng-container panelFoot>
        <button
          hlmBtn
          variant="outline"
          type="button"
          class="max-md:flex-1"
          (click)="asking.set(null)"
        >
          Cancel
        </button>
        <button
          hlmBtn
          type="submit"
          form="decide-finding-form"
          class="max-md:flex-1"
          data-testid="save-status"
          [disabled]="saving()"
        >
          @if (saving()) {
            <hlm-spinner aria-hidden="true" />
          }
          {{ question.action }}
        </button>
      </ng-container>
    </app-panel>
  `,
})
export class FindingPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly current = inject(CurrentCompany);
  private readonly licence = inject(LicenceState);
  private readonly notify = inject(Notify);
  private readonly inbox = inject(InboxCounts);
  private readonly list = inject(FindingDecisions, { optional: true });

  /** From the route. */
  readonly findingId = input.required<string>();

  protected readonly noteMax = NOTE_MAX;
  protected readonly asked = ASKED;
  protected readonly short = shortId;
  protected readonly beside = mediaQuery(THREE_COLUMNS);
  protected readonly sectionTitle =
    'text-muted-foreground text-[0.8125rem] leading-[1.125rem] font-semibold';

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

  /** The rules, for what the finding's rule looks for. */
  private readonly ruleList = resource({
    params: () => this.scope(),
    loader: ({ params: companyId }) => this.api.invoke(listRunReviewRules, { companyId }),
  });

  /** The systems' names, only for a finding whose facts name one by its id. */
  private readonly systemList = resource({
    params: () =>
      this.finding.hasValue() && namesSystem(this.finding.value()?.facts)
        ? this.scope()
        : undefined,
    loader: ({ params: companyId }) =>
      loadAll((cursor) => this.api.invoke(listSystems, { companyId, limit: 100, cursor })),
  });
  private readonly systems = computed(
    () =>
      new Map(
        (this.systemList.hasValue() ? (this.systemList.value() ?? []) : []).map((s) => [
          s.id,
          s.name,
        ]),
      ),
  );

  protected readonly view = computed(() => {
    const finding = this.finding.hasValue() ? this.finding.value() : undefined;
    if (!finding) return null;
    const rules = this.ruleList.hasValue() ? (this.ruleList.value() ?? []) : [];
    const rule = rules.find(({ id }) => id === finding.ruleId);
    const who = finding.statusByName ?? (finding.statusBy ? 'someone who is gone' : null);
    const others: Record<RunFindingStatus, readonly RunFindingStatus[]> = {
      OPEN: ['FALSE_POSITIVE', 'CONFIRMED'],
      CONFIRMED: ['FALSE_POSITIVE', 'OPEN'],
      FALSE_POSITIVE: ['OPEN', 'CONFIRMED'],
    };
    return {
      finding,
      icon: ruleIcon(finding.ruleId),
      severity: SEVERITY_LABELS[finding.severity],
      tone: SEVERITY_TONES[finding.severity],
      about: rule?.description ?? 'The rule that found it is gone.',
      agent: agentLabel(finding),
      ended: `Its run ended ${formatAbsolute(finding.runEndedAt)}`,
      detected: formatAbsolute(finding.detectedAt),
      facts: factRows(finding.facts, (id) => this.systems().get(id) ?? null),
      thresholds: factRows(rule?.thresholds),
      ruleNow: rule && rule.version !== finding.ruleVersion ? rule.version : null,
      events: (finding.evidenceEvents ?? []).map((event) => ({
        event,
        sentence: auditSentence(event, targetView(event)),
        time: longTime(event.occurredAt),
      })),
      open: finding.status === 'OPEN',
      decisions: others[finding.status],
      decided:
        finding.status === 'OPEN'
          ? null
          : `${STATUS_LABELS[finding.status]}${who ? `, says ${who}` : ''}${
              finding.statusAt ? `, ${formatAbsolute(finding.statusAt)}` : ''
            }`,
    };
  });

  // --- What the audit log holds ----------------------------------------------------------------------

  /** The entry open in a panel. */
  protected readonly entry = signal<AuditEvent | null>(null);

  /** "Show only" on an entry: the log itself, filtered so. */
  protected showOnly(filter: AuditQuickFilter): void {
    void this.router.navigate(['/c', this.companyId(), 'audit'], { queryParams: filter });
  }

  // --- Deciding -----------------------------------------------------------------------------------

  /** What the panel asks; `last` keeps its words while it closes. */
  protected readonly asking = signal<Asked | null>(null);
  protected last: Asked = 'CONFIRMED';
  protected readonly note = signal('');
  protected readonly saving = signal(false);
  protected readonly saveError = signal<string | null>(null);

  protected ask(asked: Asked): void {
    this.last = asked;
    this.note.set(this.view()?.finding.note ?? '');
    this.saveError.set(null);
    this.asking.set(asked);
  }

  protected async save(): Promise<void> {
    const companyId = this.scope();
    const asked = this.asking();
    const before = this.view()?.finding;
    if (!companyId || !asked || !before || this.saving()) return;
    const status = asked === 'NOTE' ? before.status : asked;
    this.saving.set(true);
    this.saveError.set(null);
    try {
      const saved = await this.api.invoke(setRunFindingStatus, {
        companyId,
        findingId: before.id,
        body: { status, note: this.note().trim() || null },
      });
      // The answer may leave the audit entries out: keep those already read.
      this.finding.set({
        ...saved,
        evidenceEvents: saved.evidenceEvents ?? before.evidenceEvents,
      });
      this.asking.set(null);
      // An open serious finding is in the inbox: its count follows the status.
      if (saved.severity === 'HIGH') this.inbox.refresh();
      this.list?.made.update((n) => n + 1);
      this.notify.success(
        asked === 'NOTE'
          ? 'The note is saved'
          : {
              OPEN: 'The finding is open again',
              CONFIRMED: 'Confirmed',
              FALSE_POSITIVE: 'Set aside',
            }[asked],
      );
      // Decided over the list, the finding gives way to the next one there.
      if (before.status === 'OPEN' && status !== 'OPEN' && !this.beside()) {
        void this.router.navigate(['/c', companyId, 'findings'], {
          queryParamsHandling: 'preserve',
        });
      }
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
