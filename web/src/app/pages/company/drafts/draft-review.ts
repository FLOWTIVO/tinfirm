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
  output,
  resource,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideArrowLeft,
  lucideBot,
  lucideCheck,
  lucideGitBranch,
  lucideGlobe,
  lucideKeyRound,
  lucideMessagesSquare,
  lucidePlug,
  lucideTrash2,
  lucideUndo2,
  lucideUserRoundKey,
  lucideX,
  lucideZap,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import {
  getAgent,
  getTriggerSettings,
  listMyAccounts,
  previewTrigger,
} from '../../../api/generated/functions';
import type {
  AgentSettingsRequest,
  Draft,
  TriggerCreateRequest,
  TriggerPreviewRequest,
} from '../../../api/generated/models';
import { CallerPrincipal } from '../../../core/caller-principal';
import { isRetryable } from '../../../core/submission-key';
import { askOnEveryWrite, settingsRequest } from '../../../shared/agent-settings-model';
import { Folded } from '../../../shared/place/folded';
import { Notice } from '../../../shared/place/notice';
import { Fact, Setting } from '../../../shared/place/rows';
import { Tile } from '../../../shared/place/tile';
import { Time } from '../../../shared/time';
import { SYSTEM_KIND_ICONS } from '../systems/system-kinds';
import { previewRequest } from '../triggers/trigger-draft';
import { triggerFailure } from '../triggers/trigger-errors';
import { TriggerOpenEvents } from '../triggers/trigger-open-events';
import { TriggerPreviewPanel } from '../triggers/trigger-preview-panel';
import { changeView, DraftChange, isChange, mergedAgent } from './draft-change';
import { DraftDesk } from './draft-desk';
import {
  agentReach,
  agentRows,
  asksFirst,
  type FactRow,
  reachAfter,
  type ReachRow,
  serverRows,
  triggerRows,
} from './draft-facts';
import { mergedTrigger, settingsPrefill } from './draft-prefill';
import { type FactsWanted, factsWanted, NO_FACTS, readFacts } from './draft-reads';
import {
  DRAFT_KIND_ICONS,
  DRAFT_KIND_LABELS,
  draftedAgentOf,
  draftedBy,
  draftEditor,
  draftLink,
  draftLinkText,
  lostDependencies,
  nextToReview,
  waitsFor,
} from './drafts';
import { LongText } from './long-text';

/** The parts of an agent that say what it reaches. */
const REACHES = ['systems', 'repositories', 'hosts'];

/** How many tools of one line show before the rest is folded. */
const SHOWN_TOOLS = 6;

let nextId = 0;

/**
 * One draft for the person it was proposed to (ADR-0127, ADR-0130, ADR-0132, ADR-0139, ADR-0146), on
 * the drafts page and in a sheet beside a conversation: who proposed it and why, in the drafter's
 * words as theirs; what it makes or changes, what an agent could reach and which of its calls ask
 * first, its instructions in full, when a trigger fires with who acts and who pays as its save would
 * bind them now, and a change against the agent or trigger as it is. The actions stay at its foot:
 * **Apply**, which waits while the server would refuse it and says why, **Edit first**, which opens
 * the real editor filled from the draft, and **Discard**. Decided, it says what came of it, what to
 * do with it now, and leads to the next one.
 */
@Component({
  selector: 'app-draft-review',
  imports: [
    RouterLink,
    NgIcon,
    HlmButton,
    HlmSpinner,
    DraftChange,
    Fact,
    Folded,
    LongText,
    Notice,
    Setting,
    Tile,
    Time,
    TriggerOpenEvents,
    TriggerPreviewPanel,
  ],
  providers: [
    provideIcons({
      ...SYSTEM_KIND_ICONS,
      lucideArrowLeft,
      lucideBot,
      lucideCheck,
      lucideGitBranch,
      lucideGlobe,
      lucideKeyRound,
      lucideMessagesSquare,
      lucidePlug,
      lucideTrash2,
      lucideUndo2,
      lucideUserRoundKey,
      lucideX,
      lucideZap,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 min-w-0 flex-1 flex-col' },
  template: `
    @let d = draft();
    @let open = d.state === 'PROPOSED';
    <article
      class="flex min-h-0 min-w-0 flex-1 flex-col"
      data-testid="draft-review"
      [attr.data-draft]="d.id"
      [attr.data-state]="d.state"
      [attr.aria-labelledby]="ids.title"
    >
      <header class="flex min-h-15 shrink-0 items-center gap-2 border-b px-1 md:min-h-16 md:px-2.5">
        @if (back(); as to) {
          <a
            hlmBtn
            variant="ghost"
            size="icon"
            class="shrink-0 text-xl"
            aria-label="Back to drafts"
            title="Drafts"
            data-testid="drafts-back"
            [routerLink]="to"
          >
            <ng-icon name="lucideArrowLeft" aria-hidden="true" />
          </a>
        }
        <app-tile [class]="back() ? 'max-md:hidden' : 'ms-2.5'" [icon]="icon()" />
        <div class="min-w-0 flex-1">
          <h2
            class="focus-visible:ring-ring/50 truncate rounded-sm text-base leading-[1.375rem] font-bold tracking-tight outline-none focus-visible:ring-3 lg:text-[1.0625rem]"
            tabindex="-1"
            [attr.aria-level]="back() ? 1 : null"
            [id]="ids.title"
            [title]="d.title"
          >
            {{ d.title }}
          </h2>
          <p
            class="text-muted-foreground truncate text-[0.8125rem] leading-[1.125rem]"
            data-testid="draft-what"
          >
            @if (open) {
              {{ label() }}, {{ d.source === 'IMPORT' ? 'from your file' : 'drafted by ' + by() }}
            } @else {
              {{ d.state === 'APPLIED' ? 'Applied' : 'Discarded' }}
              <app-time [value]="d.decidedAt ?? d.createdAt" />
            }
          </p>
        </div>
      </header>

      <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-testid="page-body">
        <div class="mx-auto flex w-full max-w-[42.5rem] flex-col gap-5 p-4 md:px-5 md:py-5">
          @if (!open) {
            <div
              class="flex flex-col items-center gap-2 px-3 pt-5 text-center outline-none md:pt-7"
              role="status"
              tabindex="-1"
              data-testid="draft-outcome"
              [id]="ids.outcome"
            >
              <span
                class="flex size-13 items-center justify-center rounded-full text-[1.625rem]"
                aria-hidden="true"
                [class]="
                  d.state === 'APPLIED'
                    ? 'bg-success/10 text-success'
                    : 'bg-muted text-muted-foreground'
                "
              >
                <ng-icon [name]="d.state === 'APPLIED' ? 'lucideCheck' : 'lucideX'" />
              </span>
              <strong class="text-lg leading-[1.5625rem] font-bold text-pretty wrap-anywhere">{{
                outcome().title
              }}</strong>
              @if (outcome().note; as text) {
                <span
                  class="text-muted-foreground max-w-80 text-sm leading-[1.3125rem] text-pretty wrap-anywhere"
                  >{{ text }}</span
                >
              }
            </div>
            @if (error(); as message) {
              <app-notice tone="fail" role="alert" data-testid="draft-error">{{
                message
              }}</app-notice>
            }
            @if (d.state === 'APPLIED' && link(); as to) {
              <ul class="divide-y overflow-hidden rounded-[14px] border" aria-label="What is next">
                @for (system of unconnected(); track system.id) {
                  <li>
                    <a
                      app-setting
                      icon="lucideKeyRound"
                      tone="human"
                      data-testid="draft-next-connect"
                      [name]="'Connect your ' + system.name + ' account'"
                      [value]="'It cannot use ' + system.name + ' for you without it'"
                      [routerLink]="['/c', companyId(), 'accounts']"
                      [fragment]="'system-' + system.id"
                    ></a>
                  </li>
                }
                @if (d.kind === 'AGENT') {
                  <li>
                    <a
                      app-setting
                      icon="lucideMessagesSquare"
                      name="Try it in a conversation"
                      data-testid="draft-try"
                      [routerLink]="['/c', companyId(), 'conversations', 'new']"
                      [queryParams]="{ agentId: d.objectId }"
                    ></a>
                  </li>
                }
                <li>
                  <a
                    app-setting
                    data-testid="draft-open"
                    [icon]="icon()"
                    [name]="linkText()"
                    [routerLink]="to"
                  ></a>
                </li>
              </ul>
            }
          }

          @if (d.source === 'IMPORT') {
            @if (d.note) {
              <section
                class="bg-muted rounded-[14px] px-3.5 py-3"
                data-testid="draft-note"
                [attr.aria-labelledby]="ids.note"
              >
                <h3 [class]="quiet" [id]="ids.note">What to know first</h3>
                <ul class="list-disc space-y-1 ps-4 pt-1 text-sm leading-[1.3125rem]">
                  @for (line of noteLines(d.note); track $index) {
                    <li class="text-pretty wrap-anywhere">{{ line }}</li>
                  }
                </ul>
              </section>
            }
          } @else if (d.note) {
            <figure
              class="bg-muted flex flex-col gap-1 rounded-[14px] px-3.5 py-3"
              data-testid="draft-note"
            >
              <figcaption [class]="quiet">Why, in {{ possessive() }} words</figcaption>
              <blockquote
                class="text-sm leading-[1.3125rem] text-pretty wrap-anywhere whitespace-pre-line"
              >
                {{ d.note }}
              </blockquote>
            </figure>
          }

          @if (rows().length > 0) {
            <section class="flex flex-col gap-2" [attr.aria-labelledby]="ids.rows">
              <h3 [class]="quiet" [id]="ids.rows">What it is</h3>
              <dl class="rounded-[14px] border px-3.5 py-1.5" data-testid="draft-rows">
                @for (row of rows(); track row.key) {
                  <div app-fact [name]="row.label">
                    <span class="whitespace-pre-line" [attr.data-field]="row.key">{{
                      row.text
                    }}</span>
                  </div>
                }
              </dl>
            </section>
          }

          @if (open && isTrigger()) {
            @if (previewed() || preview.isLoading() || previewProblem()) {
              <app-trigger-preview-panel
                [preview]="previewed()"
                [loading]="preview.isLoading()"
                [problem]="previewProblem()"
                hint="Asking what its runs would act with…"
                [reader]="caller.id()"
                [titled]="false"
              />
            }
            @if (previewed()?.openToAnyone; as who) {
              <app-trigger-open-events
                [open]="who"
                [agentName]="agentName()"
                [fixable]="d.kind === 'TRIGGER'"
                [(acknowledged)]="acknowledged"
                (askEveryWrite)="askEveryWrite()"
              />
            }
          }

          @if (open && change(); as c) {
            <section class="flex flex-col gap-2" [attr.aria-labelledby]="ids.change">
              <h3 [class]="quiet" [id]="ids.change" data-testid="change-target">
                What changes on
                @if (link(); as to) {
                  <a
                    class="text-foreground focus-visible:ring-ring/50 rounded-sm underline underline-offset-4 outline-none focus-visible:ring-3"
                    [routerLink]="to"
                    >{{ c.targetName }}</a
                  >
                } @else {
                  {{ c.targetName }}
                }
              </h3>
              <app-draft-change [change]="c" />
            </section>
          } @else if (open && reading()) {
            <p class="text-muted-foreground text-sm" data-testid="change-reading">
              Reading what it changes…
            </p>
          }

          @if (reach(); as list) {
            <section class="flex flex-col gap-2" [attr.aria-labelledby]="ids.reach">
              <h3 [class]="quiet" [id]="ids.reach">
                {{ change() ? 'What it may do afterwards' : 'What it may do' }}
              </h3>
              @if (list.length > 0) {
                <ul class="divide-y rounded-[14px] border" data-testid="draft-reach">
                  @for (row of list; track row.key) {
                    <li
                      class="flex min-w-0 items-start gap-3 px-3.5 py-2.5"
                      [attr.data-reach]="row.key"
                    >
                      <ng-icon
                        class="text-muted-foreground mt-0.5 shrink-0 text-lg"
                        aria-hidden="true"
                        [name]="row.icon"
                      />
                      <div class="min-w-0 flex-1 text-[0.8125rem] leading-[1.1875rem]">
                        <p class="text-sm leading-5 font-semibold wrap-anywhere">
                          {{ row.name }}
                          @if (row.detail) {
                            <span class="text-muted-foreground text-[0.8125rem] font-normal">{{
                              row.detail
                            }}</span>
                          }
                        </p>
                        @for (line of row.lines; track line.label) {
                          @if (line.tone === 'note') {
                            <p class="text-muted-foreground text-pretty">{{ line.label }}</p>
                          } @else {
                            @let key = row.key + line.label;
                            @let all = unfolded().includes(key);
                            <p class="text-pretty" [attr.data-tone]="line.tone">
                              <span
                                class="font-semibold"
                                [class]="line.tone === 'warn' ? 'text-warning' : 'text-foreground'"
                                >{{ line.label }}:</span
                              >
                              <span class="text-muted-foreground">
                                {{
                                  (all ? line.items : line.items.slice(0, shownTools)).join(', ')
                                }}</span
                              >
                              @if (!all && line.items.length > shownTools) {
                                <button
                                  type="button"
                                  class="text-primary focus-visible:ring-ring/50 rounded-sm font-semibold underline-offset-2 outline-none hover:underline focus-visible:ring-3"
                                  data-testid="draft-more-tools"
                                  (click)="unfold(key)"
                                >
                                  &ngsp;and {{ line.items.length - shownTools }} more
                                </button>
                              }
                            </p>
                          }
                        }
                      </div>
                      @if (asksFirst(row)) {
                        <span
                          class="bg-human-soft text-human shrink-0 rounded-full px-2.5 py-0.5 text-xs leading-[1.125rem] font-semibold"
                          >Asks first</span
                        >
                      }
                    </li>
                  }
                </ul>
              } @else {
                <p class="text-muted-foreground text-sm text-pretty" data-testid="draft-reach-none">
                  It reaches no system, repository or network host: it only talks and works in its
                  own workspace.
                </p>
              }
            </section>
          }

          @if (instructions(); as text) {
            <section class="flex flex-col gap-2" [attr.aria-labelledby]="ids.text">
              <h3 [class]="quiet" [id]="ids.text">
                {{ d.kind === 'TRIGGER' ? 'What it says to the agent' : 'Its instructions' }}
              </h3>
              <app-long-text data-testid="draft-instructions" [text]="text" />
            </section>
          } @else if (d.kind === 'AGENT' && d.state !== 'APPLIED') {
            <p class="text-muted-foreground text-sm" data-testid="draft-no-instructions">
              It has no instructions yet. Edit it first to write them.
            </p>
          }

          @if (open && !hold()) {
            <app-notice data-testid="draft-applies">{{ applies() }}</app-notice>
          }

          <div class="flex flex-col gap-1.5">
            <p
              class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] text-pretty wrap-anywhere"
              data-testid="draft-from"
            >
              {{ by() }}
              @if (d.fileName) {
                · <span data-testid="draft-file">{{ d.fileName }}</span>
              }
              · <app-time [value]="d.createdAt" />
              @if (showConversation() && d.conversationId) {
                ·
                <a
                  class="hover:text-foreground focus-visible:ring-ring/50 rounded-sm underline underline-offset-2 outline-none focus-visible:ring-3"
                  [routerLink]="['/c', companyId(), 'conversations', d.conversationId]"
                  >{{ d.conversationTitle ?? 'Its conversation' }}</a
                >
              }
            </p>
            @if (d.kind !== 'CONNECT_ACCOUNT') {
              <app-folded heading="The request as it is sent" data-testid="draft-request">
                <pre
                  class="bg-code mt-1 max-h-80 overflow-auto rounded-[10px] border p-3 font-mono text-xs wrap-anywhere whitespace-pre-wrap"
                  >{{ json() }}</pre>
              </app-folded>
            }
          </div>
        </div>
      </div>

      <footer
        class="flex shrink-0 flex-col gap-2.5 border-t px-4 pt-2.5 pb-4 max-md:[&_[hlmBtn]]:h-[46px] md:px-5 md:py-3"
        data-testid="draft-actions"
      >
        @if (open) {
          @if (error(); as message) {
            <p class="text-destructive text-sm text-pretty" role="alert" data-testid="draft-error">
              {{ message }}
            </p>
          } @else if (hold(); as h) {
            <p
              class="text-[0.8125rem] leading-[1.125rem] text-pretty"
              [class]="holdTone()"
              [id]="ids.hold"
              [attr.data-testid]="h.id"
            >
              {{ h.text }}
              @if (h.first; as first) {
                <button
                  type="button"
                  class="text-primary focus-visible:ring-ring/50 rounded-sm font-semibold underline underline-offset-2 outline-none focus-visible:ring-3"
                  data-testid="draft-first"
                  (click)="opened.emit(first)"
                >
                  Review it
                </button>
              }
            </p>
          }
          <div class="flex items-center gap-2.5">
            <button
              hlmBtn
              variant="ghost"
              type="button"
              class="text-destructive hover:text-destructive max-md:text-foreground max-md:border-input shrink-0 max-md:w-[46px] max-md:border max-md:p-0 md:me-auto"
              data-testid="draft-discard"
              [disabled]="desk.busy() !== null"
              (click)="desk.discard(d)"
            >
              <span class="inline-flex text-lg md:hidden" aria-hidden="true"
                ><ng-icon name="lucideTrash2"
              /></span>
              <span class="max-md:sr-only">Discard</span>
            </button>
            @if (d.kind === 'CONNECT_ACCOUNT') {
              <button
                hlmBtn
                variant="outline"
                type="button"
                class="max-md:flex-1"
                data-testid="draft-connected"
                [disabled]="desk.busy() !== null || !!hold()"
                (click)="desk.recordConnected(d)"
              >
                @if (desk.busy() === d.id) {
                  <hlm-spinner aria-hidden="true" />
                }
                I connected it
              </button>
              <a
                hlmBtn
                class="max-md:flex-1"
                data-testid="draft-connect"
                [routerLink]="['/c', companyId(), 'accounts']"
                [fragment]="'system-' + d.body['systemId']"
                >Connect it</a
              >
            } @else {
              @if (editor(); as to) {
                <a
                  hlmBtn
                  variant="outline"
                  class="max-md:flex-1"
                  data-testid="draft-edit"
                  [routerLink]="to"
                  [queryParams]="{ draftId: d.id }"
                  >Edit first</a
                >
              }
              <button
                hlmBtn
                type="button"
                class="max-md:flex-1"
                data-testid="draft-apply"
                [attr.aria-describedby]="hold() ? ids.hold : null"
                [disabled]="desk.busy() !== null || !!hold()"
                (click)="apply()"
              >
                @if (desk.busy() === d.id) {
                  <hlm-spinner aria-hidden="true" />
                }
                {{ unrecorded() ? 'Mark as applied' : 'Apply' }}
              </button>
            }
          </div>
        } @else {
          <div class="flex items-center justify-end gap-2.5">
            @if (d.state === 'DISCARDED') {
              <button
                hlmBtn
                variant="ghost"
                type="button"
                class="max-md:px-3 md:me-auto"
                data-testid="draft-restore"
                [disabled]="desk.busy() !== null"
                (click)="desk.restore(d)"
              >
                @if (desk.busy() === d.id) {
                  <hlm-spinner aria-hidden="true" />
                } @else {
                  <ng-icon name="lucideUndo2" aria-hidden="true" />
                }
                Restore
              </button>
            }
            <a
              hlmBtn
              variant="outline"
              data-testid="draft-all"
              [class]="next() ? '' : 'max-md:flex-1'"
              [routerLink]="['/c', companyId(), 'drafts']"
              >All drafts</a
            >
            @if (next(); as n) {
              <button
                hlmBtn
                type="button"
                class="max-md:flex-1"
                data-testid="draft-next"
                [attr.aria-label]="'Next draft: ' + n.title"
                [title]="n.title"
                (click)="opened.emit(n)"
              >
                Next draft
              </button>
            }
          </div>
        }
      </footer>
    </article>
  `,
})
export class DraftReview {
  private readonly api = inject(Api);
  protected readonly desk = inject(DraftDesk);
  protected readonly caller = inject(CallerPrincipal);

  readonly companyId = input.required<string>();
  readonly draft = input.required<Draft>();
  /** With a link to the conversation it was drafted in; off beside that conversation. */
  readonly showConversation = input(true);
  /** The way back to the list, where the review is a screen of its own. */
  readonly back = input<readonly unknown[] | null>(null);
  /** The person goes on to another draft: the next one, or the one this needs first. */
  readonly opened = output<Draft>();

  protected readonly shownTools = SHOWN_TOOLS;
  protected readonly asksFirst = asksFirst;
  protected readonly quiet =
    'text-muted-foreground text-[0.8125rem] leading-[1.125rem] font-semibold';
  protected readonly ids = (() => {
    const n = nextId++;
    const id = (part: string) => `draft-review-${n}-${part}`;
    return {
      title: id('title'),
      outcome: id('outcome'),
      note: id('note'),
      reach: id('reach'),
      change: id('change'),
      text: id('text'),
      rows: id('rows'),
      hold: id('hold'),
    };
  })();

  private readonly draftId = computed(() => this.draft().id);
  protected readonly icon = computed(() => DRAFT_KIND_ICONS[this.draft().kind]);
  protected readonly label = computed(() => DRAFT_KIND_LABELS[this.draft().kind]);
  protected readonly by = computed(() => draftedBy(this.draft()));
  protected readonly possessive = computed(() =>
    this.draft().source === 'CLIENT' ? `${this.by()}’s` : 'the assistant’s',
  );
  protected readonly isTrigger = computed(
    () => this.draft().kind === 'TRIGGER' || this.draft().kind === 'TRIGGER_CHANGE',
  );
  protected readonly error = computed(() => this.desk.errors()[this.draft().id] ?? null);
  protected readonly lost = computed(() => lostDependencies(this.draft(), this.desk.drafts()));
  protected readonly waits = computed(() => waitsFor(this.draft(), this.desk.drafts()));
  protected readonly next = computed(() => nextToReview(this.draft(), this.desk.drafts()));
  protected readonly link = computed(() => draftLink(this.companyId(), this.draft()));
  protected readonly linkText = computed(() => draftLinkText(this.draft()));

  // --- What the review reads -----------------------------------------------------------------------

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    const injector = inject(Injector);
    let last: string | null = null;
    // A draft decided here says what came of it where the buttons were; another one opened from here
    // starts at its title. What the person does elsewhere on the page keeps the focus.
    effect(() => {
      const { id, state } = this.draft();
      const now = `${id}|${state}`;
      const before = last;
      last = now;
      if (before === null || before === now) return;
      const active = document.activeElement;
      if (active !== document.body && !this.host.nativeElement.contains(active)) return;
      const target =
        before.startsWith(`${id}|`) && state !== 'PROPOSED' ? this.ids.outcome : this.ids.title;
      afterNextRender(() => document.getElementById(target)?.focus(), { injector });
    });
  }

  /** Which names the draft needs: read again only when that changes, not when the drafts are read. */
  private readonly factsWanted = computed(() => {
    const d = this.draft();
    const wanted = d.state === 'APPLIED' ? null : factsWanted(this.companyId(), d);
    return wanted && JSON.stringify(wanted);
  });
  private readonly factsRes = resource({
    params: () => this.factsWanted() ?? undefined,
    loader: ({ params }) => readFacts(this.api, JSON.parse(params) as FactsWanted),
  });
  private readonly factsRead = computed(() => this.factsRes.hasValue() || !!this.factsRes.error());
  private readonly facts = computed(() =>
    this.factsRes.hasValue() ? (this.factsRes.value() ?? NO_FACTS) : NO_FACTS,
  );

  /** Applied already, but the draft's record failed: only that is left, whatever else would hold Apply. */
  protected readonly unrecorded = computed(() => this.desk.unrecorded(this.draft()));

  /** Counts the applies here: what a change changes is read again, applied or refused. */
  private readonly attempts = signal(0);

  private readonly targetWanted = computed(() => {
    const d = this.draft();
    return d.state === 'PROPOSED' && isChange(d) && !this.unrecorded()
      ? `${this.companyId()}|${d.id}|${this.attempts()}`
      : null;
  });
  /** What a change changes, read now as the person may read it. */
  private readonly targetRes = resource({
    params: () => this.targetWanted() ?? undefined,
    loader: () => this.desk.readTarget(untracked(this.draft)),
  });
  private readonly target = computed(() =>
    this.targetRes.hasValue() ? this.targetRes.value() : undefined,
  );
  protected readonly change = computed(() =>
    this.targetWanted() && this.factsRead()
      ? changeView(this.draft(), this.target(), this.facts())
      : null,
  );
  protected readonly reading = computed(() => !!this.targetWanted() && !this.change());

  // --- A trigger, as its save would bind it ----------------------------------------------------------

  /** Everything the preview's request is made of, but the person's own choice below. */
  private readonly planWanted = computed(() => {
    const d = this.draft();
    if (d.state !== 'PROPOSED' || this.unrecorded()) return null;
    if (this.waits().length > 0 || this.lost().length > 0) return null;
    if (d.kind === 'TRIGGER') {
      const made = d.dependsOn.map((id) => this.desk.find(id)?.objectId ?? null);
      return JSON.stringify([this.companyId(), d.id, made]);
    }
    const target = this.target();
    if (d.kind !== 'TRIGGER_CHANGE' || !target || !('trigger' in target)) return null;
    // One the person may not edit is refused before anything else, and its preview too.
    if (this.change()?.blocked) return null;
    return JSON.stringify([this.companyId(), d.id, target.trigger.updatedAt]);
  });
  private readonly planRes = resource({
    params: () => this.planWanted() ?? undefined,
    loader: async (): Promise<TriggerPreviewRequest> => {
      const d = untracked(this.draft);
      const target = untracked(this.target);
      if (d.kind === 'TRIGGER' || !target || !('trigger' in target)) {
        const body = await this.desk.prepared(d);
        return { triggerId: null, draft: body as unknown as TriggerCreateRequest };
      }
      const { trigger } = target;
      const settings = await this.api.invoke(getTriggerSettings, {
        companyId: untracked(this.companyId),
        triggerId: trigger.id,
      });
      return previewRequest(mergedTrigger(d.body, trigger, settings), trigger.id);
    },
  });
  /** "Ask before every write", chosen here for a new trigger: its settings instead of the draft's. */
  private readonly settings = linkedSignal<string, AgentSettingsRequest | null>({
    source: this.draftId,
    computation: () => null,
  });
  private readonly plan = computed<TriggerPreviewRequest | null>(() => {
    const plan = this.planRes.hasValue() ? this.planRes.value() : undefined;
    if (!plan || !this.planWanted()) return null;
    const settings = this.settings();
    return settings ? { ...plan, draft: { ...plan.draft, settings } } : plan;
  });

  protected readonly preview = resource({
    params: () => this.plan() ?? undefined,
    loader: ({ params: body }) =>
      this.api.invoke(previewTrigger, { companyId: untracked(this.companyId), body }),
  });
  protected readonly previewed = computed(() =>
    this.preview.hasValue() ? (this.preview.value() ?? null) : null,
  );
  private readonly previewError = computed(() => this.planRes.error() ?? this.preview.error());
  /** Why its save would be refused as it stands, in the trigger editor's words. */
  protected readonly previewProblem = computed(() => {
    const error = this.previewError();
    return error ? triggerFailure(error).message : null;
  });
  protected readonly acknowledged = linkedSignal({
    source: this.draftId,
    computation: () => false,
  });
  protected readonly agentName = computed(() => {
    const target = this.target();
    if (target && 'trigger' in target) return target.trigger.agentName ?? null;
    const d = this.draft();
    if (d.kind !== 'TRIGGER') return null;
    return (
      draftedAgentOf(d, this.desk.drafts())?.title ??
      this.facts().names.get(String(d.body['agentId'])) ??
      null
    );
  });
  private readonly ackMissing = computed(
    () => !!this.previewed()?.openToAnyone?.acknowledgementMissing && !this.acknowledged(),
  );

  // --- What it says ----------------------------------------------------------------------------------

  protected readonly unfolded = linkedSignal<string, readonly string[]>({
    source: this.draftId,
    computation: () => [],
  });

  protected readonly reach = computed<readonly ReachRow[] | null>(() => {
    const d = this.draft();
    if (!this.factsRead()) return null;
    if (d.kind === 'AGENT') return d.state === 'APPLIED' ? null : agentReach(d.body, this.facts());
    // A change of what an agent reaches says what that comes to, not only the difference.
    const target = this.change() && !this.change()!.blocked ? this.target() : undefined;
    return target && 'agent' in target && REACHES.some((key) => Array.isArray(d.body[key]))
      ? reachAfter(mergedAgent(d, target.agent, this.facts()))
      : null;
  });
  protected readonly rows = computed<readonly FactRow[]>(() => {
    const d = this.draft();
    if (d.state === 'APPLIED') return [];
    const facts = this.facts();
    switch (d.kind) {
      case 'AGENT':
        return agentRows(d.body, facts);
      case 'TRIGGER':
        return triggerRows(d.body, facts, this.agentName());
      case 'PERSONAL_SERVER':
        return serverRows(d.body);
      default:
        return [];
    }
  });
  protected readonly instructions = computed(() => {
    const d = this.draft();
    if (d.state === 'APPLIED') return null;
    const text = d.kind === 'AGENT' ? d.body['instructions'] : null;
    const told = d.kind === 'TRIGGER' ? d.body['instruction'] : null;
    return typeof (text ?? told) === 'string' ? ((text ?? told) as string).trim() || null : null;
  });
  protected readonly json = computed(() => JSON.stringify(this.draft().body, null, 2));

  /** What came of it, and what that means. */
  protected readonly outcome = computed<{ title: string; note: string | null }>(() => {
    const d = this.draft();
    if (d.state === 'DISCARDED') return { title: 'Discarded', note: 'Nothing changed.' };
    // No name: who adjusted it in the editor first may have given it another one.
    switch (d.kind) {
      case 'AGENT': {
        const shared = ['shareGroupIds', 'sharePrincipalIds'].some(
          (key) => Array.isArray(d.body[key]) && d.body[key].length > 0,
        );
        return {
          title: 'The agent is ready',
          note: shared
            ? 'You and everyone it is shared with can use it.'
            : 'Only you see it until you share it.',
        };
      }
      case 'TRIGGER':
        return {
          title: 'The trigger is on',
          note:
            d.body['shadow'] === true
              ? 'It runs in shadow mode, where it writes nothing.'
              : 'It fires from now on. You can pause it at any time.',
        };
      case 'PERSONAL_SERVER':
        return {
          title: 'The server is added',
          note: 'It is among your accounts, where you sign in to it.',
        };
      case 'CONNECT_ACCOUNT':
        return { title: 'Your account is connected', note: null };
      case 'TRIGGER_CHANGE':
        return { title: 'The trigger is changed', note: d.title };
      default:
        return { title: 'The agent is changed', note: d.title };
    }
  });

  /** An applied agent's systems where the person has no account it could act with yet. */
  private readonly accounts = resource({
    params: () => {
      const d = this.draft();
      const systems = d.body['systems'];
      return d.kind === 'AGENT' && d.state === 'APPLIED' && Array.isArray(systems) && systems.length
        ? this.companyId()
        : undefined;
    },
    loader: ({ params: companyId }) => this.api.invoke(listMyAccounts, { companyId }),
  });
  protected readonly unconnected = computed(() => {
    if (!this.accounts.hasValue()) return [];
    const wanted = (this.draft().body['systems'] as { systemId?: unknown }[]).map((s) =>
      String(s.systemId),
    );
    return this.accounts
      .value()!
      .items.filter((a) => a.binding === 'CONNECT' && wanted.includes(a.system.id))
      .map((a) => a.system);
  });

  // --- What the person does ----------------------------------------------------------------------------

  protected readonly editor = computed(() => {
    const d = this.draft();
    if (this.unrecorded()) return null;
    // An editor needs the agent a trigger starts, and the right to edit what a change changes.
    if (this.waits().length > 0 || this.lost().length > 0) return null;
    if (isChange(d) && (this.reading() || this.change()?.blocked)) return null;
    return draftEditor(this.companyId(), d);
  });
  /** Why Apply waits, with the draft to review first where there is one. */
  protected readonly hold = computed<{ id: string; text: string; first?: Draft } | null>(() => {
    if (this.unrecorded()) return null;
    const d = this.draft();
    const quoted = (titles: readonly string[]) => titles.map((t) => `“${t}”`).join(' and ');
    if (this.lost().length > 0) {
      return {
        id: 'draft-lost',
        text: `It needs ${quoted(this.lost())}, which was discarded, so it cannot be applied. Restore that one, or ask ${d.source === 'CLIENT' ? this.by() : 'the assistant'} for a new draft.`,
      };
    }
    const waits = this.waits();
    if (waits.length > 0) {
      return {
        id: 'draft-waits',
        text: `It needs ${quoted(waits.map((w) => w.title))} first.`,
        first: waits[0],
      };
    }
    if (this.change()?.blocked) return { id: 'change-blocked', text: this.change()!.blocked! };
    if (this.reading()) return { id: 'draft-reading', text: 'Reading what it changes…' };
    if (this.isTrigger()) {
      const error = this.previewError();
      // A server that could not answer refuses nothing: Apply asks it again.
      if (error && isRetryable(error)) return null;
      if (error) {
        return {
          id: 'draft-refused',
          text: 'Tinfirm would refuse it as it stands: the reason is above. Edit it first to fix that.',
        };
      }
      if (!this.previewed() || this.preview.isLoading()) {
        return { id: 'draft-previewing', text: 'Checking who acts and who pays…' };
      }
      if (this.ackMissing()) {
        return {
          id: 'draft-open-events',
          text: 'Anyone can drive it: tick “I understand” above, or have every write ask first.',
        };
      }
    }
    return null;
  });
  /** Orange only while the person's own tick is what it waits for. */
  protected readonly holdTone = computed(() => {
    switch (this.hold()?.id) {
      case 'draft-open-events':
        return 'text-human font-semibold';
      case 'draft-lost':
      case 'change-blocked':
      case 'draft-refused':
        return 'text-destructive';
      default:
        return 'text-muted-foreground';
    }
  });
  /** What Apply does, once nothing holds it. */
  protected readonly applies = computed(() => {
    if (this.unrecorded()) {
      return isChange(this.draft())
        ? 'The change was saved already. Only its draft is not marked as applied yet.'
        : 'It was made already. Only its draft is not marked as applied yet.';
    }
    switch (this.draft().kind) {
      case 'AGENT':
        return 'It is made as yours, as if you saved it in Tinfirm’s editor.';
      case 'TRIGGER':
        return this.draft().body['shadow'] === true
          ? 'It starts as yours as soon as you apply it, in shadow mode: it writes nothing.'
          : 'It starts as yours as soon as you apply it. You can pause it at any time.';
      case 'PERSONAL_SERVER':
        return 'It is added for you alone. You sign in to it on Accounts.';
      case 'CONNECT_ACCOUNT':
        return 'You type any token or password on Accounts, never here.';
      default:
        return 'It is changed as you, as if you saved it in Tinfirm’s editor.';
    }
  });

  protected noteLines(note: string): string[] {
    return note.split('\n');
  }

  protected unfold(key: string): void {
    this.unfolded.update((keys) => [...keys, key]);
  }

  protected async apply(): Promise<void> {
    const d = this.draft();
    const plan = this.plan();
    await this.desk.apply(d, {
      body:
        d.kind === 'TRIGGER' && plan
          ? (plan.draft as unknown as Record<string, unknown>)
          : undefined,
      acknowledge: this.isTrigger() && this.acknowledged(),
      shown: this.target(),
    });
    if (isChange(d)) this.attempts.update((n) => n + 1);
  }

  /** Every write of the agent asks the trigger's team first: the preview is read again with it. */
  protected async askEveryWrite(): Promise<void> {
    const plan = this.plan();
    if (!plan) return;
    const agent = await this.api
      .invoke(getAgent, { companyId: this.companyId(), agentId: plan.draft.agentId })
      .catch(() => null);
    if (!agent) return;
    this.settings.set(
      settingsRequest(askOnEveryWrite(agent, settingsPrefill(plan.draft.settings ?? null))),
    );
  }
}
