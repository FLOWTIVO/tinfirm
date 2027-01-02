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
import { NgTemplateOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideArrowLeftRight,
  lucideCalendarClock,
  lucideEye,
  lucideEyeOff,
  lucideLogIn,
  lucideMessageSquare,
  lucidePause,
  lucidePencil,
  lucidePlay,
  lucideRss,
  lucideTrash2,
  lucideWebhook,
  lucideZap,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import {
  acceptTriggerWidening,
  deleteTrigger,
  enterTriggerShadow,
  getAgent,
  getTrigger,
  getTriggerSettings,
  leaveTriggerShadow,
  pauseTrigger,
  resumeTrigger,
  updateTrigger,
} from '../../../api/generated/functions';
import type { Trigger, TriggerFiring } from '../../../api/generated/models';
import { hasProblemCode, problemMessage, toProblem } from '../../../api/problem';
import { CallerPrincipal } from '../../../core/caller-principal';
import { CurrentCompany } from '../../../core/current-company';
import { focusFragmentWhenReady } from '../../../core/fragment-focus';
import { InboxCounts } from '../../../core/inbox-counts';
import { ListChanges } from '../../../core/list-changes';
import { mediaQuery, PHONE_SCREEN, THREE_COLUMNS } from '../../../core/media-query';
import { Notify } from '../../../core/notify';
import { ConfirmDialog } from '../../../shared/confirm-dialog';
import { ErrorAlert } from '../../../shared/error-alert';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { MemoryNotesPanel, type MemoryOwner } from '../../../shared/memory-notes';
import { ActionsMenu, type MenuAction } from '../../../shared/place/actions-menu';
import { Notice } from '../../../shared/place/notice';
import { StateText } from '../../../shared/place/state-text';
import { THING, type ThingTab } from '../../../shared/place/thing-page';
import { Tile } from '../../../shared/place/tile';
import { Time } from '../../../shared/time';
import { NotFound } from '../../not-found';
import { ReassignDialog } from './reassign-dialog';
import { RunNowDialog } from './run-now-dialog';
import { TriggerAccountsTab } from './trigger-accounts-tab';
import { TriggerFacts } from './trigger-facts';
import { TriggerFirings } from './trigger-firings';
import {
  OUTCOME_LABELS,
  PAUSED_REASON_FIX,
  PAUSED_REASON_LABELS,
  sourceText,
  WAITING_REASON_LABELS,
} from './trigger-labels';
import { TriggerRuleTab } from './trigger-rule-tab';
import { TriggerShadowRecord } from './trigger-shadow-record';
import { SOURCE_ICONS, triggerAsks, triggerState } from './trigger-state';
import { TriggerWideningCard } from './trigger-widening-card';

type Tab = 'firings' | 'rule' | 'accounts' | 'memory';

const TABS: readonly Tab[] = ['firings', 'rule', 'accounts', 'memory'];

/** What the reader may do with the trigger; each is a button, or a line of the menu. */
type Action =
  | 'accept'
  | 'change-first'
  | 'sign-in'
  | 'accept-version'
  | 'run-now'
  | 'edit-trigger'
  | 'pause-trigger'
  | 'resume-trigger'
  | 'enter-shadow'
  | 'leave-shadow'
  | 'reassign-trigger'
  | 'delete-trigger';

/**
 * A trigger (plan §7's W5 row; the package 4 contract, §5.1, §5.3, §5.6 and §5.11; ADR-0146),
 * `triggers/:triggerId`, for its author, its team and admins (anyone else gets the not-found page):
 * its firings, its rule, whom it acts as and who pays, and its memory's notes (ADR-0063), each a
 * tab. What it waits for stands above its firings: why it is paused and what fixes it, a new version
 * of its agent, rounds used up, its record in shadow mode (ADR-0126); and the answer is the page's
 * main button, which is Run now while nothing waits. The rest stands under the three dots, as far as
 * `rights` go. A trigger reassigned to the reader (paused `TO_ACCEPT`) opens on its rule with its
 * acceptance (`acceptTriggerWidening`): its accounts, its payer and, where its open events would
 * write without approval, the reader's acknowledgement, which resumes it (H2).
 */
@Component({
  selector: 'app-trigger-page',
  imports: [
    NgTemplateOutlet,
    RouterLink,
    NgIcon,
    HlmButton,
    HlmSpinner,
    ActionsMenu,
    ConfirmDialog,
    ErrorAlert,
    ErrorState,
    ListSkeleton,
    MemoryNotesPanel,
    NotFound,
    Notice,
    ReassignDialog,
    RunNowDialog,
    StateText,
    Tile,
    Time,
    TriggerAccountsTab,
    TriggerFacts,
    TriggerFirings,
    TriggerRuleTab,
    TriggerShadowRecord,
    TriggerWideningCard,
    ...THING,
  ],
  providers: [
    provideIcons({
      lucideArrowLeftRight,
      lucideCalendarClock,
      lucideEye,
      lucideEyeOff,
      lucideLogIn,
      lucideMessageSquare,
      lucidePause,
      lucidePencil,
      lucidePlay,
      lucideRss,
      lucideTrash2,
      lucideWebhook,
      lucideZap,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    @let companyId = current.id() ?? '';
    @let t = trigger();
    @if (notFound()) {
      <app-not-found />
    } @else {
      <ng-template #mainActions>
        @for (action of main(); track action) {
          @switch (action) {
            @case ('change-first') {
              <a
                hlmBtn
                variant="outline"
                class="max-md:flex-1"
                data-testid="change-first"
                [routerLink]="['/c', companyId, 'triggers', triggerId(), 'edit']"
                >Change it first</a
              >
            }
            @case ('accept') {
              <button
                hlmBtn
                type="button"
                class="max-md:flex-1"
                data-testid="accept-trigger"
                [disabled]="busy() || (!!ackNeeded() && !acceptAck())"
                (click)="acceptReassigned()"
              >
                @if (pending() === 'accept') {
                  <hlm-spinner aria-hidden="true" />
                }
                Accept and resume
              </button>
            }
            @case ('sign-in') {
              <a
                hlmBtn
                class="max-md:flex-1"
                data-testid="sign-in-again"
                [routerLink]="['/c', companyId, 'accounts']"
              >
                <ng-icon name="lucideLogIn" aria-hidden="true" />
                Sign in again
              </a>
            }
            @case ('accept-version') {
              <button
                hlmBtn
                type="button"
                class="max-md:flex-1"
                data-testid="accept-trigger-version"
                [disabled]="busy()"
                (click)="acceptVersion()"
              >
                @if (pending() === 'accept-version') {
                  <hlm-spinner aria-hidden="true" />
                }
                Accept version {{ t?.currentVersion }}
              </button>
            }
            @case ('edit-trigger') {
              <a
                hlmBtn
                variant="outline"
                class="max-md:flex-1"
                data-testid="edit-trigger"
                [routerLink]="['/c', companyId, 'triggers', triggerId(), 'edit']"
              >
                <ng-icon name="lucidePencil" aria-hidden="true" />
                Edit
              </a>
            }
            @default {
              <button
                hlmBtn
                type="button"
                class="max-md:flex-1"
                [variant]="$last && action !== 'leave-shadow' ? 'default' : 'outline'"
                [attr.data-testid]="action"
                [disabled]="busy()"
                (click)="pick(action)"
              >
                @if (pending() === action) {
                  <hlm-spinner aria-hidden="true" />
                } @else if (icons[action]; as icon) {
                  <ng-icon aria-hidden="true" [name]="icon" />
                }
                {{ labels[action] }}
              </button>
            }
          }
        }
      </ng-template>

      <app-thing-page
        backLabel="triggers"
        [heading]="t?.name ?? 'Trigger'"
        [back]="['/c', companyId, 'triggers']"
        [beside]="beside()"
        [tabs]="t ? tabs() : []"
        [tab]="shown()"
        (tabChange)="openTab($event)"
      >
        @if (t) {
          <app-tile thingLead [icon]="sourceIcons[t.source]" [off]="t.status === 'PAUSED'" />
        }
        @if (t && state(); as s) {
          <ng-container thingState>
            <app-state [tone]="s.tone" [attr.data-testid]="'trigger-' + s.id">{{
              s.word
            }}</app-state>
            <span class="truncate" data-testid="trigger-meta"
              >· {{ sourceText(t.source, t.systemName) }} · {{ t.agentName ?? 'its agent' }}</span
            >
          </ng-container>
        }
        @if (t) {
          <ng-container thingActions>
            @if (!phone()) {
              <ng-container [ngTemplateOutlet]="mainActions" />
            }
            <app-actions-menu
              testId="trigger-actions"
              [heading]="t.name"
              [actions]="menu()"
              [busy]="!!pending() && !main().includes(pending()!)"
              (picked)="pick($event)"
            />
          </ng-container>
        }

        @if (loading()) {
          <app-list-skeleton class="block p-4" [rows]="5" />
        } @else if (loadError(); as error) {
          <app-error-state
            class="block p-4"
            heading="Couldn't load the trigger"
            [error]="error"
            (retry)="reload()"
          />
        } @else if (t) {
          @if (actionError(); as message) {
            <div class="p-4 pb-0">
              <app-error-alert testId="trigger-action-error" [message]="message" />
            </div>
          }
          @if (shown() === 'firings' || (shown() === 'rule' && accepting())) {
            <div class="flex flex-col gap-3 px-4 pt-4 empty:hidden">
              @if (lastRun(); as f) {
                <app-notice
                  data-testid="run-now-result"
                  [tone]="f.outcome === 'FAILED' ? 'fail' : f.conversationId ? 'good' : 'muted'"
                  [heading]="
                    'Run now' +
                    (f.subjectKey ? ' on ' + f.subjectKey : '') +
                    ': ' +
                    outcomeLabels[f.outcome]
                  "
                >
                  @if (f.conversationId; as conversationId) {
                    <a
                      noticeAction
                      hlmBtn
                      variant="outline"
                      size="sm"
                      [routerLink]="['/c', companyId, 'conversations', conversationId]"
                      >Open its conversation</a
                    >
                  }
                </app-notice>
              }
              @if (t.status === 'PAUSED' && t.pausedReason; as reason) {
                <app-notice
                  data-testid="paused-notice"
                  [tone]="pausedNeedsMe() ? 'human' : 'muted'"
                  [heading]="
                    accepting() ? 'It is handed over to you' : 'Paused: ' + pausedLabels[reason]
                  "
                >
                  @if (accepting()) {
                    <p data-testid="accept-reassigned">
                      It stays paused until you accept it. From then on it acts and pays as shown
                      below{{
                        t.wideningPending
                          ? ', with version ' +
                            t.currentVersion +
                            ' of ' +
                            (t.agentName ?? 'its agent')
                          : ''
                      }}.
                    </p>
                  } @else {
                    <p>{{ pausedFix[reason] }}</p>
                    @if (reason === 'TO_ACCEPT') {
                      <p data-testid="to-accept-waits">
                        Waiting for {{ t.authorName ?? 'its new author' }} to accept it.
                      </p>
                    }
                  }
                  @if (t.pausedAt; as at) {
                    <p class="text-muted-foreground text-xs">Since <app-time [value]="at" /></p>
                  }
                </app-notice>
              } @else if (t.waitingReason; as reason) {
                <app-notice
                  data-testid="waiting-notice"
                  [tone]="state()?.tone === 'human' ? 'human' : 'warn'"
                  [heading]="waitingLabels[reason]"
                >
                  It fires nothing meanwhile, and goes on by itself once that is fixed.
                  @if (t.waitingSince; as at) {
                    Since <app-time [value]="at" />.
                  }
                </app-notice>
              }
              @if (t.wideningPending && t.pausedReason !== 'TO_ACCEPT') {
                <app-trigger-widening-card
                  [trigger]="t"
                  [widening]="settings()?.widening ?? null"
                  [agent]="agent()"
                  [canAccept]="isAuthor()"
                />
              }
              @if (t.shadow || t.proposals) {
                <app-trigger-shadow-record [trigger]="t" />
              }
            </div>
          }
          @switch (shown()) {
            @case ('firings') {
              <p
                class="px-4 pt-4 pb-1 text-[0.9375rem] leading-[1.375rem] text-pretty lg:hidden"
                data-testid="trigger-sentence"
              >
                {{ t.sentence }}
              </p>
              @if (t.status === 'ACTIVE' && t.schedule?.nextRunAt; as next) {
                <p
                  class="text-muted-foreground px-4 pt-3 text-[0.8125rem]"
                  data-testid="next-firing"
                >
                  Next: <app-time mode="absolute" [value]="next" />
                </p>
              }
              <app-trigger-firings
                [companyId]="companyId"
                [triggerId]="t.id"
                [revision]="firingsRevision()"
                [canRun]="t.rights.runs"
                [openConversations]="t.openConversations ?? 0"
                (wentOn)="onFired($event)"
              />
            }
            @case ('rule') {
              @if (accepting()) {
                <h2 class="text-muted-foreground px-4 pt-4 pb-2 text-[0.8125rem] font-semibold">
                  What you take over
                </h2>
              }
              <app-trigger-rule-tab
                [class.border-t]="accepting()"
                [companyId]="companyId"
                [trigger]="t"
                [agent]="agent()"
                [writesAs]="sourceHolder()"
                [busy]="busy()"
                (reviewChange)="setReview($event)"
              />
              @if (accepting()) {
                <app-trigger-accounts-tab
                  class="border-t"
                  [companyId]="companyId"
                  [trigger]="t"
                  [agent]="agent()"
                  [reader]="caller.id()"
                />
                @if (ackNeeded(); as message) {
                  <div class="flex flex-col gap-2 border-t px-4 py-4 text-sm">
                    <p class="text-pretty" role="alert" data-testid="accept-ack-needed">
                      {{ message }}
                    </p>
                    <label class="flex min-h-11 items-start gap-2.5 md:min-h-0">
                      <input
                        type="checkbox"
                        class="accent-primary mt-0.5 size-4 shrink-0"
                        id="trigger-accept-acknowledge"
                        [checked]="acceptAck()"
                        (change)="acceptAck.set($any($event.target).checked)"
                      />
                      <span
                        ><span class="font-semibold">I understand</span
                        ><span class="text-muted-foreground"
                          >: anyone who may write at its source drives the agent, which then writes
                          without asking with these accounts.</span
                        ></span
                      >
                    </label>
                  </div>
                }
              }
            }
            @case ('accounts') {
              <app-trigger-accounts-tab
                [companyId]="companyId"
                [trigger]="t"
                [agent]="agent()"
                [reader]="caller.id()"
                (handOver)="pick('reassign-trigger')"
              />
            }
            @case ('memory') {
              <div class="p-4">
                <app-memory-notes
                  [companyId]="companyId"
                  [owner]="memoryOwner()"
                  [agent]="agent()"
                />
              </div>
            }
          }
        }

        @if (t && shown() === 'firings') {
          <app-trigger-facts
            thingAside
            [companyId]="companyId"
            [trigger]="t"
            [reader]="caller.id()"
          />
        }
        @if (t && phone() && main().length > 0) {
          <div thingFoot class="flex min-w-0 flex-1 gap-2.5">
            <ng-container [ngTemplateOutlet]="mainActions" />
          </div>
        }
      </app-thing-page>

      @if (t) {
        <app-run-now-dialog [(open)]="runOpen" [trigger]="t" (fired)="onFired($event)" />
        @if (t.rights.reassigns) {
          <app-reassign-dialog
            [(open)]="reassignOpen"
            [trigger]="t"
            (reassigned)="onReassigned($event)"
          />
        }

        <app-confirm-dialog
          confirmLabel="Pause"
          confirmTestId="confirm-pause"
          [heading]="'Pause ' + t.name + '?'"
          [open]="asking() === 'pause'"
          [destructive]="false"
          [busy]="busy()"
          (confirm)="pause()"
          (closed)="asking.set(null)"
        >
          It starts nothing, its conversations take no new turn and nothing is written back until
          {{ t.rights.resumes ? 'it is resumed' : 'its author or an admin resumes it' }}. What
          happens in the meantime never fires it.

          <label confirmDetails class="flex items-start gap-2.5 text-sm">
            <input
              type="checkbox"
              class="accent-primary mt-0.5 size-4 shrink-0"
              data-testid="stop-running"
              [checked]="stopRunning()"
              (change)="stopRunning.set($any($event.target).checked)"
            />
            <span>
              Also stop the turns running now
              <span class="text-muted-foreground block text-xs"
                >Their conversations stay and can go on later</span
              >
            </span>
          </label>
        </app-confirm-dialog>

        <app-confirm-dialog
          heading="Leave shadow mode?"
          confirmLabel="Leave shadow mode"
          cancelLabel="Stay"
          confirmTestId="leave-shadow-confirmed"
          testId="leave-shadow-confirm"
          [open]="asking() === 'leave-shadow'"
          [destructive]="false"
          [busy]="busy()"
          (confirm)="leaveShadow()"
          (closed)="asking.set(null)"
        >
          From now on the conversations it starts write for real, with the accounts chosen for it.
          Those that started in shadow mode stay as they are.
          @if (t.proposals; as p) {
            @if (p.marked) {
              {{ p.matched }} of {{ p.marked }} proposals were what people then did.
            }
          }
        </app-confirm-dialog>

        <app-confirm-dialog
          confirmLabel="Delete"
          confirmTestId="confirm-delete"
          [heading]="'Delete ' + t.name + '?'"
          [open]="asking() === 'delete'"
          [busy]="busy()"
          (confirm)="remove()"
          (closed)="asking.set(null)"
        >
          Its rule goes, its open conversations end, and what they have not written back is dropped.
          The conversations it started stay, to read. This cannot be undone.
        </app-confirm-dialog>
      }
    }
  `,
})
export class TriggerPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly notify = inject(Notify);
  private readonly inbox = inject(InboxCounts);
  private readonly list = inject(ListChanges);
  protected readonly current = inject(CurrentCompany);
  protected readonly caller = inject(CallerPrincipal);
  protected readonly phone = mediaQuery(PHONE_SCREEN);
  /** The list stands beside the page. */
  protected readonly beside = mediaQuery(THREE_COLUMNS);

  readonly triggerId = input.required<string>();
  /** `?tab=`: the part that is open, where it is not the one that waits for the reader. */
  readonly tab = input<string | undefined>();

  protected readonly outcomeLabels = OUTCOME_LABELS;
  protected readonly pausedLabels = PAUSED_REASON_LABELS;
  protected readonly pausedFix = PAUSED_REASON_FIX;
  protected readonly waitingLabels = WAITING_REASON_LABELS;
  protected readonly sourceText = sourceText;
  protected readonly sourceIcons = SOURCE_ICONS;
  protected readonly labels = LABELS;
  protected readonly icons = ICONS;

  private readonly params = computed(() => {
    const companyId = this.current.id();
    return companyId ? { companyId, triggerId: this.triggerId() } : undefined;
  });

  private readonly triggerRes = resource({
    params: () => this.params(),
    loader: ({ params }) => this.api.invoke(getTrigger, params),
  });
  /** The trigger as last answered: a read, or the answer of an action; another one starts anew. */
  protected readonly trigger = linkedSignal<string, Trigger | null>({
    source: () => this.triggerId(),
    computation: () => null,
  });

  private readonly settingsRes = resource({
    params: () => {
      const t = this.trigger();
      const params = this.params();
      return params && t?.wideningPending ? params : undefined;
    },
    loader: ({ params }) => this.api.invoke(getTriggerSettings, params),
  });
  protected readonly settings = computed(() =>
    this.settingsRes.hasValue() ? (this.settingsRes.value() ?? null) : null,
  );
  /** The agent: what a new version adds, and the names of its systems and of its memory's notes. */
  private readonly agentId = computed(() => this.trigger()?.agentId);
  private readonly agentRes = resource({
    params: () => {
      const companyId = this.current.id();
      const agentId = this.agentId();
      return companyId && agentId ? { companyId, agentId } : undefined;
    },
    loader: ({ params }) => this.api.invoke(getAgent, params),
  });
  protected readonly agent = computed(() =>
    this.agentRes.hasValue() ? (this.agentRes.value() ?? null) : null,
  );

  protected readonly memoryOwner = computed<MemoryOwner>(() => ({
    kind: 'trigger',
    triggerId: this.triggerId(),
  }));

  protected readonly loading = computed(() => this.triggerRes.isLoading() && !this.trigger());
  protected readonly loadError = computed(() =>
    this.trigger() ? undefined : this.triggerRes.error(),
  );
  protected readonly notFound = computed(() => toProblem(this.triggerRes.error()).status === 404);

  /** What the reader's inbox asks about it. */
  private readonly ask = computed(
    () => triggerAsks(this.inbox.items()).get(this.triggerId()) ?? null,
  );
  protected readonly state = computed(() => {
    const t = this.trigger();
    return t ? triggerState(t, this.ask()) : null;
  });

  protected readonly sourceHolder = computed(() => {
    const t = this.trigger();
    const row = t?.accounts.find((a) => a.systemId === t.systemId);
    if (!row) return 'its account';
    if (row.holderPrincipalId === this.caller.id()) return 'you';
    return row.credentialName
      ? `${row.holderName ?? 'its service account'} with ${row.credentialName}`
      : (row.holderName ?? 'its holder');
  });
  /** Whether the reader is the trigger's author: only they accept it, or a new version (H2). */
  protected readonly isAuthor = computed(() => {
    const me = this.caller.id();
    return me !== null && me === this.trigger()?.authorPrincipalId;
  });
  /** It was handed over to the reader, who accepts it. */
  protected readonly accepting = computed(
    () =>
      this.trigger()?.status === 'PAUSED' &&
      this.trigger()?.pausedReason === 'TO_ACCEPT' &&
      this.isAuthor(),
  );
  /**
   * Orange where the reader is the one to act: their own broken account, an author to replace, a
   * trigger handed over to them.
   */
  protected readonly pausedNeedsMe = computed(() => {
    const t = this.trigger();
    if (!t) return false;
    if (t.pausedReason === 'AUTHOR_LEFT') return t.rights.reassigns;
    if (t.pausedReason === 'TO_ACCEPT') return this.isAuthor();
    if (t.pausedReason === 'USER' || t.pausedReason === 'SYSTEM_PAUSED') return false;
    return t.rights.edits;
  });

  // --- The tabs ----------------------------------------------------------------------------------

  private readonly fragment = toSignal(inject(ActivatedRoute).fragment);
  /** The part that shows while the address names none: a link of the inbox names it by its anchor. */
  private readonly firstTab = computed<Tab>(() => {
    if (this.fragment() === 'memory') return 'memory';
    return this.accepting() && this.fragment() !== 'firings' ? 'rule' : 'firings';
  });
  protected readonly shown = computed<Tab>(
    () => TABS.find((tab) => tab === this.tab()) ?? this.firstTab(),
  );
  protected readonly tabs = computed<readonly ThingTab[]>(() => {
    const notes = this.inbox
      .items()
      .find(
        (i) => i.trigger?.reason === 'MEMORY_REVIEW' && i.trigger.triggerId === this.triggerId(),
      );
    return [
      { id: 'firings', label: 'Firings' },
      { id: 'rule', label: 'Rule' },
      { id: 'accounts', label: 'Accounts' },
      {
        id: 'memory',
        label: 'Memory',
        count: notes ? (notes.trigger?.count ?? 1) : undefined,
        needs: !!notes,
      },
    ];
  });

  protected openTab(tab: string): void {
    void this.router.navigate([], {
      queryParams: { tab },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  // --- The actions -------------------------------------------------------------------------------

  /** Everything the reader may do now, in the menu's order. */
  private readonly allowed = computed<readonly Action[]>(() => {
    const t = this.trigger();
    if (!t) return [];
    const paused = t.status === 'PAUSED';
    const actions: [Action, boolean | undefined][] = [
      // A mention or a delivery fires the other kinds.
      ['run-now', !paused && t.rights.runs && (t.source === 'TRACKER' || t.source === 'SCHEDULE')],
      ['edit-trigger', t.rights.edits],
      ['pause-trigger', !paused && t.rights.pauses],
      ['resume-trigger', paused && t.rights.resumes && t.pausedReason !== 'TO_ACCEPT'],
      ['enter-shadow', !t.shadow && t.rights.entersShadow],
      ['leave-shadow', t.shadow && t.rights.leavesShadow],
      ['reassign-trigger', t.rights.reassigns],
      ['delete-trigger', t.rights.deletes],
    ];
    return actions.filter(([, may]) => may).map(([action]) => action);
  });

  /** The page's main button, after the one that comes before it, if any: the answer to what waits. */
  protected readonly main = computed<readonly Action[]>(() => {
    const t = this.trigger();
    if (!t) return [];
    const may = (...actions: Action[]) => actions.filter((a) => this.allowed().includes(a));
    if (this.accepting()) return [...(t.rights.edits ? ['change-first' as const] : []), 'accept'];
    if (t.status === 'PAUSED') {
      if (t.pausedReason === 'AUTHOR_LEFT' && t.rights.reassigns) return ['reassign-trigger'];
      return this.signsInAgain() ? ['sign-in'] : may('resume-trigger');
    }
    if (this.signsInAgain()) return ['sign-in'];
    if (this.shown() === 'rule' || this.shown() === 'accounts') return may('edit-trigger');
    if (this.shown() === 'memory' && this.phone()) return [];
    if (t.wideningPending && this.isAuthor()) {
      return [...(this.phone() ? [] : may('run-now')), 'accept-version'];
    }
    return may('leave-shadow', 'run-now');
  });
  /** It waits for the reader to sign in to an account of their own again. */
  private readonly signsInAgain = computed(() => {
    const t = this.trigger();
    const me = this.caller.id();
    return (
      !!t &&
      (t.pausedReason === 'ACCOUNT_BROKEN' || t.waitingReason === 'RECONNECT_YOURS') &&
      t.accounts.some((a) => a.status === 'RECONNECT_YOURS' && a.holderPrincipalId === me)
    );
  });
  protected readonly menu = computed<readonly MenuAction[]>(() =>
    this.allowed()
      .filter((action) => !this.main().includes(action))
      .map((id) => ({
        id,
        label: LABELS[id],
        icon: ICONS[id] ?? '',
        note: id === 'enter-shadow' ? 'It proposes, and writes nothing' : undefined,
        danger: id === 'delete-trigger',
        disabled: this.busy(),
      })),
  );

  protected readonly runOpen = signal(false);
  protected readonly reassignOpen = signal(false);
  /** The step being confirmed. */
  protected readonly asking = signal<'pause' | 'leave-shadow' | 'delete' | null>(null);
  protected readonly stopRunning = signal(false);
  protected readonly busy = signal(false);
  protected readonly pending = signal<Action | null>(null);
  protected readonly actionError = this.ofTrigger<string | null>(null);
  protected readonly lastRun = this.ofTrigger<TriggerFiring | null>(null);
  protected readonly firingsRevision = signal(0);
  /** A handed over trigger's acceptance refused for its open events: the message, and the tick. */
  protected readonly ackNeeded = this.ofTrigger<string | null>(null);
  protected readonly acceptAck = this.ofTrigger(false);

  constructor() {
    effect(() => {
      const t = this.triggerRes.hasValue() ? this.triggerRes.value() : undefined;
      if (t) untracked(() => this.trigger.set(t));
    });
    // The inbox's notes to review land on the memory (`#memory`), rounds that wait on `#firings`.
    focusFragmentWhenReady(() => !!this.trigger());
  }

  /** State of the trigger that is open: another one opened beside the list starts without it. */
  private ofTrigger<T>(first: T) {
    return linkedSignal<string, T>({
      source: () => this.triggerId(),
      computation: () => first,
    });
  }

  protected reload(): void {
    this.triggerRes.reload();
  }

  protected pick(action: string): void {
    this.actionError.set(null);
    switch (action as Action) {
      case 'run-now':
        return this.runOpen.set(true);
      case 'edit-trigger':
        void this.router.navigate(['/c', this.current.id(), 'triggers', this.triggerId(), 'edit']);
        return;
      case 'pause-trigger':
        this.stopRunning.set(false);
        return this.asking.set('pause');
      case 'resume-trigger':
        return void this.resume();
      case 'enter-shadow':
        return void this.enterShadow();
      case 'leave-shadow':
        return this.asking.set('leave-shadow');
      case 'reassign-trigger':
        return this.reassignOpen.set(true);
      case 'delete-trigger':
        return this.asking.set('delete');
    }
  }

  private async act(name: Action, fn: () => Promise<Trigger | void>): Promise<boolean> {
    if (this.busy()) return false;
    this.busy.set(true);
    this.pending.set(name);
    this.actionError.set(null);
    try {
      const t = await fn();
      if (t) this.trigger.set(t);
      this.list.changed('triggers');
      return true;
    } catch (error) {
      this.actionError.set(
        problemMessage(error, {
          TRIGGER_PAUSED: stillPaused(toProblem(error).detail),
        }),
      );
      // The server may have paused it again for its reason; show what it is now.
      this.triggerRes.reload();
      return false;
    } finally {
      this.busy.set(false);
      this.pending.set(null);
      this.asking.set(null);
    }
  }

  protected async pause(): Promise<void> {
    const params = this.params();
    if (!params) return;
    const ok = await this.act('pause-trigger', () =>
      this.api.invoke(pauseTrigger, { ...params, body: { stopRunning: this.stopRunning() } }),
    );
    if (ok) this.notify.success('Trigger paused', 'It fires nothing until it is resumed.');
  }

  private async resume(): Promise<void> {
    const params = this.params();
    if (!params) return;
    const ok = await this.act('resume-trigger', () => this.api.invoke(resumeTrigger, params));
    if (ok) {
      this.notify.success('Trigger resumed', 'What changed while it was paused fires nothing.');
    }
  }

  private async enterShadow(): Promise<void> {
    const params = this.params();
    if (!params) return;
    const ok = await this.act('enter-shadow', () => this.api.invoke(enterTriggerShadow, params));
    this.firingsRevision.update((n) => n + 1);
    if (ok) {
      this.notify.success(
        'Shadow mode is on',
        'Its conversations write nothing outside Tinfirm; each write is recorded as a proposal.',
      );
    }
  }

  protected async leaveShadow(): Promise<void> {
    const params = this.params();
    if (!params) return;
    const ok = await this.act('leave-shadow', () => this.api.invoke(leaveTriggerShadow, params));
    this.firingsRevision.update((n) => n + 1);
    if (ok) {
      this.notify.success(
        'Shadow mode is off',
        'The conversations it starts from now on act with its accounts.',
      );
    }
  }

  protected async setReview(review: boolean): Promise<void> {
    const params = this.params();
    const t = this.trigger();
    if (!params || !t) return;
    await this.act('edit-trigger', () =>
      this.api.invoke(updateTrigger, { ...params, body: { results: { ...t.results, review } } }),
    );
  }

  protected async remove(): Promise<void> {
    const params = this.params();
    if (!params) return;
    const ok = await this.act('delete-trigger', () => this.api.invoke(deleteTrigger, params));
    if (ok) {
      this.notify.success('Trigger deleted', 'Its open conversations ended.');
      void this.router.navigate(['/c', params.companyId, 'triggers']);
    }
  }

  protected onFired(firing: TriggerFiring): void {
    this.lastRun.set(firing);
    this.firingsRevision.update((n) => n + 1);
    this.list.changed('triggers');
    this.triggerRes.reload();
  }

  /** The author accepts the new version of its agent that the page shows (§3.3, H2). */
  protected async acceptVersion(): Promise<void> {
    const params = this.params();
    const version = this.trigger()?.currentVersion;
    if (!params || version === undefined) return;
    const ok = await this.act('accept-version', () =>
      this.api.invoke(acceptTriggerWidening, { ...params, body: { version } }),
    );
    if (ok) {
      this.notify.success('Version accepted', 'The trigger’s runs use it from their next turn.');
    }
  }

  /**
   * The new author accepts a trigger handed over to them (H2): its accounts, its payer, the agent's
   * version shown and, once asked for, the open events' acknowledgement; it then resumes through
   * the gate, which may still refuse (nothing is accepted then).
   */
  protected async acceptReassigned(): Promise<void> {
    const params = this.params();
    const t = this.trigger();
    if (!params || !t) return;
    let needed: string | null = null;
    const ok = await this.act('accept', async () => {
      try {
        return await this.api.invoke(acceptTriggerWidening, {
          ...params,
          body: { version: t.currentVersion, acknowledgeOpenEvents: this.acceptAck() },
        });
      } catch (error) {
        if (!hasProblemCode(error, 'OPEN_EVENTS_NOT_ACKNOWLEDGED')) throw error;
        needed = problemMessage(error);
        return undefined;
      }
    });
    this.ackNeeded.set(needed);
    if (needed) {
      if (this.shown() !== 'rule') this.openTab('rule');
      setTimeout(() => document.getElementById('trigger-accept-acknowledge')?.focus());
    } else if (ok) {
      this.acceptAck.set(false);
      this.notify.success('Trigger accepted', 'It is yours now, and it runs again.');
    }
  }

  protected onReassigned(t: Trigger): void {
    this.trigger.set(t);
    this.list.changed('triggers');
    this.notify.success(
      'Trigger handed over',
      `${t.authorName ?? 'The new author'} is its author now. It stays paused until they accept it.`,
    );
  }
}

const LABELS: Record<Action, string> = {
  accept: 'Accept and resume',
  'change-first': 'Change it first',
  'sign-in': 'Sign in again',
  'accept-version': 'Accept the new version',
  'run-now': 'Run now',
  'edit-trigger': 'Edit',
  'pause-trigger': 'Pause',
  'resume-trigger': 'Resume',
  'enter-shadow': 'Put in shadow mode',
  'leave-shadow': 'Leave shadow mode',
  'reassign-trigger': 'Hand over',
  'delete-trigger': 'Delete',
};

const ICONS: Partial<Record<Action, string>> = {
  'run-now': 'lucidePlay',
  'edit-trigger': 'lucidePencil',
  'pause-trigger': 'lucidePause',
  'resume-trigger': 'lucidePlay',
  'enter-shadow': 'lucideEyeOff',
  'leave-shadow': 'lucideEye',
  'reassign-trigger': 'lucideArrowLeftRight',
  'delete-trigger': 'lucideTrash2',
};

/** A refused resume: what still holds, as the gate said it. */
function stillPaused(detail: string | undefined): string {
  const text = detail?.trim();
  return text
    ? `It stays paused: ${text.replace(/^./, (c) => c.toLowerCase())}`
    : 'It stays paused: what paused it still holds. Fix that first.';
}
