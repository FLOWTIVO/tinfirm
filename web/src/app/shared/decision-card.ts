import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronRight, lucideTriangleAlert } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { HlmTextarea } from '@spartan-ng/helm/textarea';
import { Api } from '../api/generated/api';
import { decideDecision } from '../api/generated/functions';
import type {
  AgentRepositoryAccess,
  DecideRequest,
  Decision,
  DecisionApproval,
  DecisionScope,
} from '../api/generated/models';
import { hasProblemCode, toProblem } from '../api/problem';
import { Notify } from '../core/notify';
import { SubmissionKey } from '../core/submission-key';
import { Markdown } from './markdown';
import { OwnAnswer } from './own-answer';
import { Notice } from './place/notice';
import { Fact } from './place/rows';
import { Segmented, type SegmentedOption } from './segmented';
import { ShadowBadge } from './shadow-badge';
import { Time } from './time';
import { capitalised } from './words';

/** A button of an open decision: what it sends. */
export interface DecisionAction {
  /** Unique per button, and the suffix of its test id. */
  readonly id: string;
  readonly outcome: 'ANSWERED' | 'APPROVED' | 'DENIED';
  readonly scope?: DecisionScope;
  readonly label: string;
  readonly primary: boolean;
  /** Sent only with a note: a result sent back says why (the package 4 contract, §5.8). */
  readonly needsText?: boolean;
}

/** The longest answer or note the card sends. */
const MAX_TEXT = 20000;

export const DECISION_KIND_LABELS: Record<Decision['kind'], string> = {
  QUESTION: 'Question',
  APPROVAL: 'Approval',
};

/** The card's label: a question, an approval, or the review of a trigger's result. */
export function decisionKindLabel(d: Decision): string {
  return d.subject?.type === 'RESULT' ? 'Review' : DECISION_KIND_LABELS[d.kind];
}

/**
 * Who decides it, as the server says (never derived here): a trigger's team, the person, or for a
 * trigger's question its author and team in Tinfirm and anyone on the issue (package 4, §5.8).
 */
export function approverText(d: Decision): string {
  if (d.twoApprovers) {
    // ADR-0124: two different people, neither of them the person who started the conversation.
    const left = (d.approvals?.length ?? 0) >= 1 ? 'a second approver' : 'two approvers';
    return d.approverGroupName
      ? `${left} of the team ${d.approverGroupName}`
      : `${left} among the company’s Owners and Admins`;
  }
  if (d.approverGroupName) return `the team ${d.approverGroupName}`;
  if (d.approverName) return d.approverName;
  if (d.kind === 'QUESTION' && !d.approverPrincipalId && !d.approverGroupId) {
    return 'an answer from the trigger’s author or team, or on the issue';
  }
  return 'its approver';
}

/**
 * What a call that needs two approvers (ADR-0124) says of its approvals: who approved so far, or,
 * once decided, both approvers. Null for a decision of one approver.
 */
export function approvalsText(d: Decision): string | null {
  if (!d.twoApprovers) return null;
  const names = (d.approvals ?? []).map((a) => a.name ?? 'A member');
  if (d.status !== 'OPEN') {
    // A denied or cancelled one may still name an approval that released nothing: not said here.
    return d.outcome === 'APPROVED' && names.length >= 2
      ? `Approved by ${names[0]} and ${names[1]}.`
      : null;
  }
  const rule =
    'Needs two approvers, neither of them the person who started the conversation. It is decided here in Tinfirm.';
  if (names.length < 1) return `${rule} 0 of 2 so far.`;
  const who = d.approvals?.[0]?.mine ? 'you' : names[0];
  return `${rule} 1 of 2: ${who} approved; a second person has 3 days from then.`;
}

/**
 * Why a decision was cancelled, for its card. A call that needs two approvers whose conversation
 * went into shadow mode (ADR-0126, decision 4) is said in words: whoever approved it reads that
 * nothing ran and nobody is waited for, where the take-back stood. Any other cause as the server
 * gives it.
 */
export function cancelledText(d: Decision): string | null {
  if (d.status !== 'CANCELLED' || !d.cancelCause) return null;
  if (d.cancelCause === 'SHADOW_MODE') {
    return d.twoApprovers
      ? 'Its conversation is in shadow mode: the call did not run and is kept as a proposal. No second approver is waited for, and there is no approval left to take back.'
      : 'Its conversation is in shadow mode: the call did not run and is kept as a proposal.';
  }
  return d.cancelCause;
}

/**
 * Whether the reader may take back their approval of a call that needs two approvers, as the
 * server says (`mayTakeBack`, never derived here): it is open, their approval counts, and they are
 * still one of its approvers (ADR-0124, decision 5).
 */
export function mayTakeBack(d: Decision): boolean {
  return d.status === 'OPEN' && !d.mayDecide && !!d.twoApprovers && !!d.mayTakeBack;
}

/** The reader's own approval among those that count; null when the server marks none as theirs. */
export function ownApproval(d: Decision): DecisionApproval | null {
  return (d.approvals ?? []).find((a) => a.mine) ?? null;
}

/**
 * The one action of a member who approved: a denial, which takes their approval back and decides
 * the decision for everyone.
 */
export const TAKE_BACK_ACTION: DecisionAction = {
  id: 'TAKE_BACK',
  outcome: 'DENIED',
  label: 'Take it back and deny the call',
  primary: false,
};

/** What the agent wants, after its name: "asks", "wants to comment on SHOP-241"… */
export function decisionTitle(d: Decision): string {
  const agent = d.agentName ?? 'The agent';
  const open = d.status === 'OPEN';
  if (d.kind === 'QUESTION') return `${agent} ${open ? 'asks' : 'asked'}`;
  const wants = open ? 'wants' : 'wanted';
  const s = d.subject;
  switch (s?.type) {
    case 'TOOL_CALL':
      return s.what
        ? `${agent} ${wants} to ${s.what}`
        : `${agent} ${wants} to call ${s.tool ?? s.name ?? 'a tool'}${s.systemName ? ` on ${s.systemName}` : ''}`;
    case 'REPOSITORY':
      return `${agent} ${wants} repository ${s.repositoryName ?? ''}`.trimEnd();
    case 'HOST':
      return `${agent} ${wants} to reach ${s.host ?? 'a network host'}`;
    case 'CHANGE_REQUEST':
      return `${agent} ${wants} to open a change request${s.repositoryName ? ` on ${s.repositoryName}` : ''}`;
    case 'RESULT':
      return open
        ? `${agent}’s result waits for a review before anything is written`
        : `${agent}’s result was reviewed`;
    default:
      return `${agent} ${wants} your approval`;
  }
}

/** What the card shows once decided: the outcome, with the scope of a repository or a host. */
export function decidedLabel(d: Decision): string {
  if (d.status === 'CANCELLED' || !d.outcome) return 'Cancelled';
  if (d.outcome === 'ANSWERED') return 'Answered';
  if (d.subject?.type === 'RESULT')
    return d.outcome === 'DENIED' ? 'Sent back' : 'Approved, written';
  if (d.outcome === 'DENIED') return 'Denied';
  return d.scope === 'AGENT' ? 'Allowed for the agent, for good' : 'Approved';
}

/** "Comment on SHOP-241": a tool call in words, as the start of a sentence. */
export function toolCallWhat(s: {
  what?: string | null;
  tool?: string | null;
  name?: string | null;
}): string {
  const what = s.what ?? `call ${s.tool ?? s.name ?? 'a tool'}`;
  return capitalised(what);
}

/** What an approval asks, as the start of a sentence: "Comment on SHOP-241". Null for a question. */
function askText({ kind, subject: s }: Decision): string | null {
  if (kind === 'QUESTION') return null;
  switch (s?.type) {
    case 'TOOL_CALL':
      return toolCallWhat(s);
    case 'REPOSITORY':
      return `Use the repository ${s.repositoryName ?? ''}`.trimEnd();
    case 'HOST':
      return `Reach the network host ${s.host ?? ''}`.trimEnd();
    case 'CHANGE_REQUEST':
      return `Open a change request on ${s.repositoryName ?? 'a repository'}`;
    case 'RESULT':
      return 'Write this result to the issue';
    default:
      return 'Go on';
  }
}

/** The arguments tools take the text they write in. */
const WRITTEN = ['body', 'comment', 'text', 'message', 'description', 'content'];

/** The text a tool call would write, when one of its arguments is that; the whole call says the rest. */
export function writtenText(args: unknown): string | null {
  if (!args || typeof args !== 'object') return null;
  for (const name of WRITTEN) {
    const value = (args as Record<string, unknown>)[name];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return null;
}

/** A tool call's arguments as the card shows them: pretty JSON. */
export function prettyArguments(args: unknown): string | null {
  if (args === null || args === undefined) return null;
  if (typeof args === 'string') {
    try {
      return JSON.stringify(JSON.parse(args), null, 2);
    } catch {
      return args;
    }
  }
  return JSON.stringify(args, null, 2);
}

/**
 * The buttons of an open decision (plan §4.1): a question is answered; an approval is approved or
 * denied; a repository or a host is allowed for this conversation or, only for whoever may edit
 * the agent, for the agent for good.
 */
export function decisionActions(d: Decision, agentEditable: boolean): DecisionAction[] {
  if (d.kind === 'QUESTION') {
    return [{ id: 'ANSWERED', outcome: 'ANSWERED', label: 'Send answer', primary: true }];
  }
  const type = d.subject?.type;
  if (type === 'RESULT') {
    return [
      { id: 'APPROVED', outcome: 'APPROVED', label: 'Approve and write it', primary: true },
      { id: 'DENIED', outcome: 'DENIED', label: 'Send back', primary: false, needsText: true },
    ];
  }
  if (type === 'REPOSITORY' || type === 'HOST') {
    return [
      {
        id: 'APPROVED-CONVERSATION',
        outcome: 'APPROVED',
        scope: 'CONVERSATION',
        label: 'Allow for this conversation',
        primary: true,
      },
      ...(agentEditable
        ? [
            {
              id: 'APPROVED-AGENT',
              outcome: 'APPROVED' as const,
              scope: 'AGENT' as const,
              label: `Allow for ${d.agentName ?? 'the agent'}, for good`,
              primary: false,
            },
          ]
        : []),
      { id: 'DENIED', outcome: 'DENIED', label: 'Deny', primary: false },
    ];
  }
  return [
    { id: 'APPROVED', outcome: 'APPROVED', label: 'Approve', primary: true },
    { id: 'DENIED', outcome: 'DENIED', label: 'Deny', primary: false },
  ];
}

const ACCESS_OPTIONS: readonly SegmentedOption[] = [
  { value: 'READ', label: 'Read only' },
  { value: 'WRITE', label: 'Read and write' },
];

/**
 * A decision of a conversation (plan §4.1) as a card answerable in place, in the inbox and in the
 * conversation: a question with its options and a free answer; an approval by its subject: a tool
 * call with what it does, its system and the account it runs as, its arguments folded; a
 * repository (read or write) or a network host for this conversation or the agent for good; a
 * change request on a repository; a trigger's result to review before it is written (package 4).
 * Approve or deny with a note. Without `mayDecide` it reads "Waiting for …", naming the person or
 * the trigger's team; a team's approval is decided here, never through an AI client (package 6's
 * `DECIDE_IN_APP`). To the member whose approval of a call that needs two approvers counts
 * (`mayTakeBack`, ADR-0124) it says that they approved and when, that it waits for a second
 * approver, and offers one action: take the approval back, which denies the call for everyone,
 * with a note or none. Decided, it loses its orange and shows the outcome and an approved call's
 * result. Each submission carries one `Idempotency-Key`, kept when the same one is sent again.
 *
 * `appearance="inline"` is the whole of an open item, for a host that draws only its head (the
 * inbox, ADR-0146): what is asked in a line, the facts, what it would write as it is sent, and at the
 * foot, in reach of a thumb, the actions with the host's own before them (`decisionFoot`). Send says
 * what it lacks instead of waiting disabled.
 *
 * In a conversation with a message box (`OwnAnswer`, ADR-0145) a question's card has no box of its
 * own: "My own answer" hands the page's over, and what is written there is sent from here.
 */
@Component({
  selector: 'app-decision-card',
  imports: [
    NgTemplateOutlet,
    RouterLink,
    NgIcon,
    HlmButton,
    HlmSpinner,
    HlmTextarea,
    Fact,
    Markdown,
    Notice,
    Segmented,
    ShadowBadge,
    Time,
  ],
  providers: [provideIcons({ lucideChevronRight, lucideTriangleAlert })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    @let d = decision();
    @let open = d.status === 'OPEN';
    @let s = d.subject;
    @let agent = d.agentName ?? 'the agent';
    <ng-template #ownApprovalBlock>
      <div class="flex flex-col gap-2.5" data-testid="decision-own-approval">
        <p class="text-[0.8125rem] text-pretty">
          @if (own(); as mine) {
            You approved this call <app-time [value]="mine.approvedAt" />.
          } @else {
            You approved this call.
          }
          It waits for {{ approver() }}, and nothing runs until then.
        </p>
        <div>
          <button
            hlmBtn
            variant="outline"
            size="sm"
            type="button"
            class="max-md:h-11"
            data-testid="take-back-open"
            [attr.aria-expanded]="takingBack()"
            [attr.aria-controls]="takeBackId()"
            [disabled]="busy()"
            (click)="toggleTakeBack()"
          >
            Take back my approval…
          </button>
        </div>
        @if (takingBack()) {
          <div
            class="flex flex-col gap-2.5"
            role="group"
            aria-label="Take back my approval"
            data-testid="take-back-step"
            [id]="takeBackId()"
          >
            <p
              class="focus-visible:ring-ring/50 rounded-sm text-[0.8125rem] text-pretty outline-none focus-visible:ring-3"
              tabindex="-1"
              data-testid="take-back-hint"
              [id]="takeBackHintId()"
            >
              Taking your approval back denies the call for everyone: it does not run,
              {{ agent }} is told, and nobody else can approve it. It does not go back to waiting
              for two approvers; to run it after all, {{ agent }} has to ask again.
            </p>
            <div class="flex flex-col gap-1.5">
              <label class="text-muted-foreground text-xs font-semibold" [for]="textId()">
                Note for {{ agent }}
                <span class="font-normal">(optional)</span>
              </label>
              <textarea
                #takeBackText
                hlmTextarea
                rows="2"
                class="max-h-60 min-h-16 [field-sizing:content]"
                [id]="textId()"
                [attr.maxlength]="maxText"
                [value]="text()"
                [disabled]="busy()"
                (input)="text.set(takeBackText.value)"
              ></textarea>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <button
                hlmBtn
                variant="destructive"
                size="sm"
                type="button"
                class="h-auto min-h-8 whitespace-normal max-md:min-h-11"
                [attr.data-testid]="'decide-' + takeBackAction.id"
                [attr.aria-describedby]="takeBackHintId()"
                [disabled]="busy()"
                (click)="send(takeBackAction)"
              >
                @if (busy() && sending() === takeBackAction.id) {
                  <hlm-spinner class="size-3.5" aria-hidden="true" />
                }
                {{ takeBackAction.label }}
              </button>
              <button
                hlmBtn
                variant="ghost"
                size="sm"
                type="button"
                class="max-md:h-11"
                data-testid="take-back-cancel"
                [disabled]="busy()"
                (click)="toggleTakeBack()"
              >
                Keep my approval
              </button>
            </div>
          </div>
        }
      </div>
    </ng-template>
    @if (inline()) {
      <div
        class="flex min-w-0 flex-auto flex-col"
        data-testid="decision"
        data-appearance="inline"
        [attr.data-decision-id]="d.id"
        [attr.data-kind]="d.kind"
        [attr.data-subject]="s?.type ?? null"
        [attr.data-status]="d.status"
      >
        <div
          class="mx-auto flex w-full max-w-[42.5rem] flex-auto flex-col gap-3.5 px-4 pb-5 text-[0.9375rem] leading-[1.45] md:px-5"
        >
          @if (d.purgedAt) {
            <p class="text-muted-foreground text-sm" data-testid="decision-purged">
              Its texts were removed <app-time [value]="d.purgedAt" /> by the company’s retention;
              what was decided stays.
            </p>
          }
          @if (d.question) {
            <div>
              <p class="sr-only">Question:</p>
              <app-markdown
                [class]="oneLine() ? 'block text-[1.0625rem] leading-6 font-bold text-pretty' : ''"
                [text]="d.question"
              />
            </div>
          } @else if (wants(); as ask) {
            <h2
              class="text-[1.0625rem] leading-6 font-bold text-pretty wrap-anywhere"
              data-testid="decision-what"
            >
              {{ ask }}
            </h2>
          }
          @if (s) {
            <div class="flex min-w-0 flex-col gap-3.5" data-testid="decision-request">
              @if (d.warning) {
                <app-notice
                  tone="warn"
                  heading="Tinfirm held this call."
                  data-testid="decision-warning"
                  >{{ d.warning }}</app-notice
                >
              }
              @if (s.type === 'TOOL_CALL' || d.reason || everySubdomainOf()) {
                <dl class="rounded-[14px] border px-3.5 py-1.5">
                  @if (s.type === 'TOOL_CALL') {
                    <div app-fact name="Tool">
                      <code class="font-mono text-[0.8125rem]">{{ s.name ?? s.tool }}</code>
                    </div>
                    <div app-fact name="System">
                      <span data-testid="decision-system">{{ s.systemName ?? 'Its system' }}</span>,
                      as
                      <span data-testid="decision-account">{{
                        bindingText() ?? s.accountText ?? 'the account this conversation uses there'
                      }}</span>
                    </div>
                  }
                  @if (everySubdomainOf(); as domain) {
                    <div app-fact name="Which">Every subdomain of {{ domain }}</div>
                  }
                  @if (d.reason) {
                    <div app-fact name="Why">
                      <span class="whitespace-pre-line" data-testid="decision-reason"
                        >“{{ d.reason }}”</span
                      >
                    </div>
                  }
                </dl>
              }
              @if (s.type === 'RESULT') {
                @if (s.summary) {
                  <section class="rounded-[14px] border px-3.5 py-3">
                    <h3 [class]="boxHeading">Its result</h3>
                    <app-markdown
                      class="text-sm"
                      data-testid="decision-summary"
                      [text]="s.summary"
                    />
                  </section>
                }
                <section class="rounded-[14px] border px-3.5 py-3">
                  <h3 [class]="boxHeading">
                    {{ open ? 'Would be written to the issue' : 'To be written to the issue' }}
                  </h3>
                  @if (writes().length > 0) {
                    <ol class="flex flex-col divide-y" data-testid="decision-writes">
                      @for (write of writes(); track $index) {
                        <li class="py-2 first:pt-0 last:pb-0">
                          <app-markdown class="text-sm" [text]="write" />
                        </li>
                      }
                    </ol>
                  } @else {
                    <p class="text-muted-foreground text-sm">Nothing</p>
                  }
                </section>
              }
              @if (toolArguments(); as args) {
                <section class="rounded-[14px] border px-3.5 py-3">
                  @if (written(); as text) {
                    <h3 [class]="boxHeading">What it would write</h3>
                    <!-- As it is sent, never as markup: nothing in it may hide from who approves it. -->
                    <p
                      class="max-h-72 overflow-y-auto pb-2 text-sm break-words whitespace-pre-wrap"
                      data-testid="decision-written"
                      [textContent]="text"
                    ></p>
                  }
                  <button
                    type="button"
                    class="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 -ms-1 inline-flex min-h-7 items-center gap-1.5 rounded-md px-1 text-[0.8125rem] font-semibold outline-none focus-visible:ring-3 max-md:min-h-11"
                    data-testid="decision-arguments-toggle"
                    [attr.aria-expanded]="argumentsOpen()"
                    [attr.aria-controls]="argumentsId()"
                    (click)="argumentsOpen.set(!argumentsOpen())"
                  >
                    <ng-icon
                      name="lucideChevronRight"
                      size="14"
                      class="transition-transform motion-reduce:transition-none"
                      [class.rotate-90]="argumentsOpen()"
                      aria-hidden="true"
                    />
                    {{ argumentsOpen() ? 'Hide' : 'Show' }}
                    {{ written() ? 'the whole call' : 'the arguments' }}
                  </button>
                  @if (argumentsOpen()) {
                    <pre
                      class="bg-code m-0 mt-1.5 max-h-60 overflow-auto rounded-lg border px-3 py-2.5 font-mono text-xs break-all whitespace-pre-wrap"
                      data-testid="decision-arguments"
                      [id]="argumentsId()"
                      >{{ args }}</pre>
                  }
                </section>
              }
            </div>
          }

          @if (approvals(); as given) {
            <p class="text-sm font-semibold" data-testid="decision-approvals">{{ given }}</p>
          }

          @if (!open) {
            @if (d.answer || d.note) {
              <p data-testid="decision-answer">
                <span class="text-muted-foreground">{{ d.decidedByName ?? 'Someone' }}:</span>
                {{ d.answer ?? d.note }}
              </p>
            }
            @if (d.result) {
              <div data-testid="decision-result">
                <p class="text-muted-foreground m-0 text-[0.8125rem] font-semibold">
                  The call ran; its result:
                </p>
                <app-markdown class="text-sm" [text]="d.result" />
              </div>
            }
            @if (d.status === 'CANCELLED' && d.cancelCause) {
              <p class="text-muted-foreground text-sm" data-testid="decision-cancelled">
                {{ cancelled() }}
              </p>
            }
          } @else if (d.mayDecide) {
            @if (options().length > 0) {
              <div
                class="flex flex-col gap-2"
                role="group"
                data-testid="decision-options"
                [attr.aria-label]="'Answers ' + agent + ' offers: pick one'"
              >
                @for (option of options(); track option) {
                  <button
                    type="button"
                    [class]="optionRow"
                    [attr.aria-pressed]="selected() === option"
                    [disabled]="busy()"
                    (click)="pick(option)"
                  >
                    <span [class]="optionMark" aria-hidden="true"></span>
                    <span class="min-w-0 break-words">{{ option }}</span>
                  </button>
                }
                <button
                  type="button"
                  data-testid="own-answer"
                  [class]="optionRow"
                  [attr.aria-pressed]="ownWords()"
                  [disabled]="busy()"
                  (click)="openText(true)"
                >
                  <span [class]="optionMark" aria-hidden="true"></span>
                  My own answer
                </button>
              </div>
            }
            @if (s?.type === 'REPOSITORY') {
              <div class="flex flex-col gap-1.5">
                <span
                  class="text-muted-foreground text-[0.8125rem] font-semibold"
                  [id]="accessLabelId()"
                  >Access</span
                >
                <app-segmented
                  [inputId]="'decision-access-' + d.id"
                  [labelledBy]="accessLabelId()"
                  [options]="accessOptions"
                  [value]="access()"
                  [disabled]="busy()"
                  (valueChange)="setAccess($event)"
                />
              </div>
            }
            @if (textOpen()) {
              <div class="flex flex-col gap-1.5">
                <label
                  class="text-muted-foreground text-[0.8125rem] font-semibold"
                  [for]="textId()"
                >
                  {{ inlineTextLabel() }}
                  @if (textOptional() && !ownWords()) {
                    <span class="font-normal">(optional)</span>
                  }
                </label>
                <textarea
                  #inlineText
                  hlmTextarea
                  rows="2"
                  class="max-h-60 min-h-20 [field-sizing:content]"
                  [id]="textId()"
                  [attr.maxlength]="maxText"
                  [attr.aria-describedby]="missing() ? missingId() : null"
                  [value]="text()"
                  [disabled]="busy()"
                  (input)="setText(inlineText.value)"
                ></textarea>
              </div>
            } @else if (d.kind !== 'QUESTION' || selected() !== null) {
              <button
                type="button"
                class="text-primary focus-visible:ring-ring/50 -ms-1 inline-flex min-h-7 items-center self-start rounded-md px-1 text-sm font-semibold outline-none hover:underline focus-visible:ring-3 max-md:min-h-11"
                data-testid="decision-add-text"
                (click)="openText(false)"
              >
                {{ d.kind === 'QUESTION' ? 'Add to the answer' : 'Add a note for ' + agent }}
              </button>
            }
            <p class="text-muted-foreground text-[0.8125rem] text-pretty">
              <span data-testid="decision-hint">{{ inlineHint() }}</span>
              @if (d.approverGroupName && !d.twoApprovers) {
                <span data-testid="decision-team">
                  For the team {{ d.approverGroupName }}: whoever decides first decides for
                  everyone. A team’s approval is decided here in Tinfirm, never through an AI
                  client.</span
                >
              }
            </p>
          } @else if (takesBack()) {
            <ng-container [ngTemplateOutlet]="ownApprovalBlock" />
          } @else {
            <p class="text-muted-foreground text-sm" data-testid="decision-read-only">
              Waiting for {{ approver() }}.
            </p>
          }
        </div>
        @if (open && d.mayDecide) {
          <div
            class="bg-card sticky bottom-0 mt-auto flex flex-wrap items-center gap-2.5 border-t px-4 pt-3 pb-4 max-md:[&_[hlmBtn]]:h-auto max-md:[&_[hlmBtn]]:min-h-[46px] max-md:[&_[hlmBtn]]:flex-auto max-md:[&_[hlmBtn]]:whitespace-normal md:justify-end md:px-5 md:py-3"
            data-testid="decision-foot"
          >
            @if (missing(); as message) {
              <p
                class="text-destructive basis-full text-sm font-semibold md:flex-1 md:basis-auto"
                role="alert"
                data-testid="decision-missing"
                [id]="missingId()"
              >
                {{ message }}
              </p>
            }
            <ng-content select="[decisionFoot]" />
            @for (action of footActions(); track action.id) {
              <button
                hlmBtn
                type="button"
                [variant]="action.primary ? 'default' : 'outline'"
                [attr.data-testid]="'decide-' + action.id"
                [disabled]="busy()"
                (click)="send(action)"
              >
                @if (busy() && sending() === action.id) {
                  <hlm-spinner class="size-3.5" aria-hidden="true" />
                }
                {{ action.label }}
              </button>
            }
          </div>
        }
      </div>
    } @else {
      <article
        class="bg-card focus-visible:ring-ring/50 flex flex-col gap-2.5 rounded-[14px] border px-3.5 py-3 outline-none focus-visible:ring-3"
        tabindex="-1"
        data-testid="decision"
        [class]="open && d.mayDecide ? 'border-human/45' : ''"
        [attr.data-decision-id]="d.id"
        [attr.data-kind]="d.kind"
        [attr.data-subject]="s?.type ?? null"
        [attr.data-status]="d.status"
        [attr.aria-labelledby]="titleId()"
      >
        <h3
          class="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm font-normal"
          [id]="titleId()"
        >
          <span class="font-semibold" [class.text-human]="open && d.mayDecide">{{
            kindLabel()
          }}</span>
          @if (asks()) {
            <span class="text-muted-foreground text-[0.8125rem]"
              >· asked <app-time [value]="d.createdAt"
            /></span>
          } @else {
            <span class="text-muted-foreground min-w-0 break-words">· {{ title() }}</span>
          }
          @if (!open) {
            <span
              class="bg-muted text-muted-foreground inline-flex h-5 items-center rounded-full px-2 text-xs font-semibold"
              data-testid="decision-status"
              >{{ statusLabel() }}</span
            >
          }
        </h3>
        @if (!asks() || showConversation()) {
          <p
            class="text-muted-foreground -mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs"
          >
            @if (showConversation()) {
              <a
                class="hover:text-foreground flex min-w-0 items-baseline gap-1.5 font-medium underline-offset-2 hover:underline"
                data-testid="decision-conversation"
                [routerLink]="['/c', companyId(), 'conversations', d.conversationId]"
              >
                <span class="shrink-0 font-mono">{{ d.conversationKey }}</span>
                <span class="truncate">{{ d.conversationTitle }}</span>
              </a>
              @if (d.conversationShadow) {
                <app-shadow-badge />
              }
            }
            @if (showConversation() && !asks()) {
              <span aria-hidden="true">·</span>
            }
            @if (!asks()) {
              <span>{{ open ? 'waiting since ' : '' }}<app-time [value]="d.createdAt" /></span>
            }
          </p>
        }

        @if (d.purgedAt) {
          <p class="text-muted-foreground text-xs" data-testid="decision-purged">
            Its texts were removed <app-time [value]="d.purgedAt" /> by the company’s retention;
            what was decided stays.
          </p>
        }

        @if (d.question) {
          <div>
            <p class="sr-only">Question:</p>
            <app-markdown
              class="text-[0.9375rem] leading-snug"
              [class.font-semibold]="asks()"
              [text]="d.question"
            />
          </div>
        }

        @if (s) {
          <dl
            class="flex flex-col gap-2 rounded-md border p-3 text-[0.8125rem]"
            data-testid="decision-request"
          >
            @switch (s.type) {
              @case ('TOOL_CALL') {
                <div class="flex flex-col gap-0.5">
                  <dt class="text-muted-foreground text-xs font-semibold">What</dt>
                  <dd data-testid="decision-what">{{ s.what ?? s.tool ?? s.name }}</dd>
                </div>
                @if (s.systemName) {
                  <div class="flex flex-col gap-0.5">
                    <dt class="text-muted-foreground text-xs font-semibold">System</dt>
                    <dd data-testid="decision-system">{{ s.systemName }}</dd>
                  </div>
                }
                <div class="flex flex-col gap-0.5">
                  <dt class="text-muted-foreground text-xs font-semibold">Runs as</dt>
                  <dd data-testid="decision-account">
                    {{
                      bindingText() ??
                        (s.systemName ?? 'Its system') +
                          ': the account this conversation uses there'
                    }}
                  </dd>
                </div>
                @if (toolArguments(); as args) {
                  <div>
                    <dt class="sr-only">Arguments</dt>
                    <dd>
                      <details class="group">
                        <summary
                          class="text-muted-foreground cursor-pointer text-xs font-semibold select-none"
                        >
                          The arguments {{ d.agentName ?? 'the agent' }} gave
                          <code class="font-mono">{{ s.name ?? s.tool }}</code>
                        </summary>
                        <pre
                          class="bg-code m-0 mt-1 max-h-60 overflow-auto rounded px-2 py-1.5 font-mono text-xs break-all whitespace-pre-wrap"
                          data-testid="decision-arguments"
                          >{{ args }}</pre>
                      </details>
                    </dd>
                  </div>
                }
              }
              @case ('REPOSITORY') {
                <div class="flex flex-col gap-0.5">
                  <dt class="text-muted-foreground text-xs font-semibold">Repository</dt>
                  <dd
                    class="font-mono text-xs font-semibold break-all"
                    data-testid="decision-repository"
                  >
                    {{ s.repositoryName }}
                  </dd>
                </div>
              }
              @case ('HOST') {
                <div class="flex flex-col gap-0.5">
                  <dt class="text-muted-foreground text-xs font-semibold">Network host</dt>
                  <dd>
                    @if (s.host; as host) {
                      <code
                        class="font-mono text-xs font-semibold break-all"
                        data-testid="decision-host"
                        >{{ host }}</code
                      >
                      @if (host.startsWith('*.')) {
                        <span class="text-muted-foreground text-xs">
                          every subdomain of {{ host.slice(2) }}</span
                        >
                      }
                    }
                  </dd>
                </div>
              }
              @case ('RESULT') {
                @if (s.summary) {
                  <div class="flex flex-col gap-0.5">
                    <dt class="text-muted-foreground text-xs font-semibold">Its result</dt>
                    <dd data-testid="decision-summary">
                      <app-markdown class="text-[0.8125rem]" [text]="s.summary" />
                    </dd>
                  </div>
                }
                <div class="flex flex-col gap-0.5">
                  <dt class="text-muted-foreground text-xs font-semibold">
                    {{ open ? 'Would be written to the issue' : 'To be written to the issue' }}
                  </dt>
                  <dd>
                    @if (writes().length > 0) {
                      <ol class="flex flex-col gap-1.5" data-testid="decision-writes">
                        @for (write of writes(); track $index) {
                          <li class="bg-muted/50 rounded px-2 py-1.5">
                            <app-markdown class="text-[0.8125rem]" [text]="write" />
                          </li>
                        }
                      </ol>
                    } @else {
                      <span class="text-muted-foreground">Nothing</span>
                    }
                  </dd>
                </div>
              }
              @case ('CHANGE_REQUEST') {
                <div class="flex flex-col gap-0.5">
                  <dt class="text-muted-foreground text-xs font-semibold">Change request on</dt>
                  <dd
                    class="font-mono text-xs font-semibold break-all"
                    data-testid="decision-repository"
                  >
                    {{ s.repositoryName }}
                  </dd>
                </div>
              }
            }
            @if (d.warning) {
              <div class="flex flex-col gap-0.5">
                <dt class="text-warning text-xs font-semibold">Tinfirm held this call</dt>
                <dd class="break-words" data-testid="decision-warning">{{ d.warning }}</dd>
              </div>
            }
            @if (d.reason) {
              <div class="flex flex-col gap-0.5">
                <dt class="text-muted-foreground text-xs font-semibold">
                  Why: {{ d.agentName ?? 'the agent' }} says
                </dt>
                <dd class="break-words whitespace-pre-line" data-testid="decision-reason">
                  {{ d.reason }}
                </dd>
              </div>
            }
          </dl>
        }

        @if (approvals(); as given) {
          <p class="text-xs font-semibold" data-testid="decision-approvals">{{ given }}</p>
        }

        @if (!open) {
          @if (options().length > 0) {
            <ul
              class="flex flex-wrap gap-2"
              data-testid="decision-options"
              aria-label="Options offered"
            >
              @for (option of options(); track option) {
                <li
                  class="inline-flex min-h-8 max-w-full items-center rounded-full border px-3.5 py-1 text-[0.8125rem]"
                  [class.text-muted-foreground]="option !== d.option"
                  [class.font-semibold]="option === d.option"
                >
                  {{ option }}
                </li>
              }
            </ul>
          }
          @if (d.answer || d.note) {
            <p class="text-[0.8125rem]" data-testid="decision-answer">
              <span class="text-muted-foreground">{{ d.decidedByName ?? 'Someone' }}:</span>
              {{ d.answer ?? d.note }}
            </p>
          }
          @if (d.result) {
            <div class="text-[0.8125rem]" data-testid="decision-result">
              <p class="text-muted-foreground m-0 text-xs font-semibold">
                The call ran; its result:
              </p>
              <app-markdown class="text-[0.8125rem]" [text]="d.result" />
            </div>
          }
          @if (d.status === 'CANCELLED' && d.cancelCause) {
            <p class="text-muted-foreground text-xs" data-testid="decision-cancelled">
              {{ cancelled() }}
            </p>
          }
        } @else if (d.mayDecide) {
          @if (d.kind === 'QUESTION' && (options().length > 0 || handsOver())) {
            <div
              class="flex flex-col gap-2"
              role="group"
              data-testid="decision-options"
              [attr.aria-label]="'Answers ' + (d.agentName ?? 'the agent') + ' offers: pick one'"
            >
              @for (option of options(); track option) {
                <button
                  type="button"
                  [class]="optionRow"
                  [attr.aria-pressed]="selected() === option"
                  [disabled]="busy()"
                  (click)="pick(option)"
                >
                  <span [class]="optionMark" aria-hidden="true"></span>
                  <span class="min-w-0 break-words">{{ option }}</span>
                </button>
              }
              @if (handsOver()) {
                <!-- Written where every message is: the page has one box to write in. -->
                <button
                  type="button"
                  data-testid="own-answer"
                  [class]="optionRow"
                  [attr.aria-pressed]="writing()"
                  [disabled]="busy()"
                  (click)="writeOwn()"
                >
                  <span [class]="optionMark" aria-hidden="true"></span>
                  {{ options().length > 0 ? 'My own answer' : 'Write the answer' }}
                </button>
              }
            </div>
          }
          @if (s?.type === 'REPOSITORY') {
            <div class="flex flex-col gap-1.5">
              <span class="text-muted-foreground text-xs font-semibold" [id]="accessLabelId()"
                >Access</span
              >
              <app-segmented
                [inputId]="'decision-access-' + d.id"
                [labelledBy]="accessLabelId()"
                [options]="accessOptions"
                [value]="access()"
                [disabled]="busy()"
                (valueChange)="setAccess($event)"
              />
            </div>
          }
          @if (!handsOver() || selected() !== null) {
            <div class="flex flex-col gap-1.5">
              <label class="text-muted-foreground text-xs font-semibold" [for]="textId()">
                {{ textLabel() }}
                @if (textOptional()) {
                  <span class="font-normal">(optional)</span>
                }
              </label>
              <textarea
                #textInput
                hlmTextarea
                rows="2"
                class="max-h-60 min-h-16 [field-sizing:content]"
                [id]="textId()"
                [attr.maxlength]="maxText"
                [value]="text()"
                [disabled]="busy()"
                (input)="text.set(textInput.value)"
              ></textarea>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              @for (action of actions(); track action.id) {
                <button
                  hlmBtn
                  size="sm"
                  type="button"
                  class="h-auto min-h-8 whitespace-normal max-md:min-h-11"
                  [variant]="action.primary ? 'default' : 'outline'"
                  [attr.data-testid]="'decide-' + action.id"
                  [disabled]="
                    busy() ||
                    (action.outcome === 'ANSWERED' && !ready()) ||
                    (!!action.needsText && !text().trim())
                  "
                  (click)="send(action)"
                >
                  @if (busy() && sending() === action.id) {
                    <hlm-spinner class="size-3.5" aria-hidden="true" />
                  }
                  {{ action.label }}
                </button>
              }
              @if (d.kind === 'QUESTION' && options().length > 0 && !ready()) {
                <span class="text-muted-foreground text-xs"
                  >Pick an option or write an answer.</span
                >
              }
              @if (actionNeedsText() && !text().trim()) {
                <span class="text-muted-foreground text-xs" data-testid="decision-needs-note"
                  >Sending it back needs a note: what should change.</span
                >
              }
              <p class="text-muted-foreground w-full text-xs" data-testid="decision-hint">
                {{ hint() }}
              </p>
              @if (d.approverGroupName && !d.twoApprovers) {
                <p class="text-muted-foreground w-full text-xs" data-testid="decision-team">
                  For the team {{ d.approverGroupName }}: whoever decides first decides for
                  everyone. A team’s approval is decided here in Tinfirm, never through an AI
                  client.
                </p>
              }
            </div>
          }
        } @else if (takesBack()) {
          <ng-container [ngTemplateOutlet]="ownApprovalBlock" />
        } @else {
          @if (options().length > 0) {
            <ul
              class="flex flex-wrap gap-2"
              data-testid="decision-options"
              aria-label="Options offered"
            >
              @for (option of options(); track option) {
                <li
                  class="text-muted-foreground inline-flex min-h-8 max-w-full items-center rounded-full border px-3.5 py-1 text-[0.8125rem]"
                >
                  {{ option }}
                </li>
              }
            </ul>
          }
          <p class="text-muted-foreground text-xs" data-testid="decision-read-only">
            Waiting for {{ approver() }}.
          </p>
        }
      </article>
    }
  `,
})
export class DecisionCard {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  /** The conversation's message box, where the card stands in one; null elsewhere. */
  private readonly box = inject(OwnAnswer, { optional: true });

  readonly decision = input.required<Decision>();
  readonly companyId = input.required<string>();
  /** Whether the reader may edit the agent (`Agent.editableByMe`): "for good" needs it. */
  readonly agentEditable = input(false);
  /** The account a tool call runs as, from the conversation's binding: "Jira: your own account". */
  readonly bindingText = input<string | null>(null);
  /** Names and links the conversation, for a card outside its page (the inbox). */
  readonly showConversation = input(false);
  /** `inline`: the body alone, for a host that draws the frame and the title (the inbox). */
  readonly appearance = input<'card' | 'inline'>('card');
  /** Decided through the card; the parent re-reads what changed. */
  readonly decided = output<Decision>();
  /** Someone decided it first, or it was cancelled; the parent re-reads. */
  readonly outdated = output<void>();

  protected readonly maxText = MAX_TEXT;
  protected readonly accessOptions = ACCESS_OPTIONS;
  protected readonly optionRow =
    'group/option hover:bg-accent focus-visible:ring-ring/50 aria-pressed:border-primary flex min-h-11 w-full min-w-0 items-center gap-3 rounded-xl border px-3.5 py-2 text-start text-[0.9375rem] leading-snug outline-none focus-visible:ring-3 disabled:opacity-50';
  protected readonly optionMark =
    'border-input group-aria-pressed/option:border-primary size-[18px] shrink-0 rounded-full border-[1.5px] group-aria-pressed/option:border-[6px]';
  protected readonly boxHeading = 'text-muted-foreground pb-1 text-[0.8125rem] font-semibold';
  protected readonly inline = computed(() => this.appearance() === 'inline');
  /** Inline: whether the tool call's arguments are unfolded. */
  protected readonly argumentsOpen = signal(false);
  /** Inline: what Send lacks, once pressed without it. */
  protected readonly missing = signal<string | null>(null);
  protected readonly text = signal('');
  /** The option the person picked; a second click on it clears the pick. */
  protected readonly selected = signal<string | null>(null);
  /** The access an approved repository gets: the one asked for, unless the person picks another. */
  protected readonly access = linkedSignal<AgentRepositoryAccess>(
    () => this.decision().subject?.access ?? this.decision().access ?? 'READ',
  );
  protected readonly busy = signal(false);
  /** One `Idempotency-Key` per submission, kept for the same submission sent again. */
  private readonly submission = new SubmissionKey();
  /** The `id` of the action being sent. */
  protected readonly sending = signal<string | null>(null);

  protected readonly titleId = computed(() => `decision-${this.decision().id}`);
  protected readonly textId = computed(() => `decision-text-${this.decision().id}`);
  protected readonly accessLabelId = computed(() => `decision-access-label-${this.decision().id}`);
  protected readonly optionsLabelId = computed(() => `decision-options-${this.decision().id}`);
  protected readonly argumentsId = computed(() => `decision-arguments-${this.decision().id}`);
  protected readonly missingId = computed(() => `decision-missing-${this.decision().id}`);
  /** Inline: what is asked, as a question while it is open; null for a question of the agent's. */
  protected readonly wants = computed(() => {
    const d = this.decision();
    const ask = askText(d);
    return ask && d.status === 'OPEN' ? `${ask}?` : ask;
  });
  /** Inline: a question of one line leads the card in bold. */
  protected readonly oneLine = computed(() => !this.decision().question?.trim().includes('\n'));
  /** The domain of a host that stands for every one under it. */
  protected readonly everySubdomainOf = computed(() => {
    const { subject } = this.decision();
    return subject?.type === 'HOST' && subject.host?.startsWith('*.')
      ? subject.host.slice(2)
      : null;
  });
  /** Inline: the text a call would write, out of its arguments. */
  protected readonly written = computed(() => writtenText(this.decision().subject?.arguments));
  /** Inline: the reader answers a question in words of their own, rather than with an option. */
  protected readonly ownWords = signal(false);
  /** Inline: the reader adds words to an option, or a note to a decision. */
  private readonly adding = signal(false);
  protected readonly textOpen = computed(
    () =>
      this.adding() ||
      this.ownWords() ||
      (this.decision().kind === 'QUESTION' && this.options().length === 0),
  );
  protected readonly inlineTextLabel = computed(() => {
    const d = this.decision();
    if (d.kind === 'QUESTION') {
      return this.options().length > 0 && !this.ownWords() ? 'Add to the answer' : 'Your answer';
    }
    return d.twoApprovers
      ? `Note for ${d.agentName ?? 'the agent'}, with a denial`
      : `Note for ${d.agentName ?? 'the agent'}`;
  });
  protected readonly inlineHint = computed(() => {
    const d = this.decision();
    const agent = d.agentName ?? 'The agent';
    if (d.twoApprovers) return this.hint();
    return d.subject?.type === 'TOOL_CALL'
      ? `Approved, the call runs now as that account and ${agent} gets its result. Denied, ${agent} is told and goes on without it.`
      : this.hint();
  });
  protected readonly options = computed<readonly string[]>(() => this.decision().options ?? []);
  /** An open question: its card leads with the question, not with who asks. */
  protected readonly asks = computed(
    () => this.decision().kind === 'QUESTION' && this.decision().status === 'OPEN',
  );
  /** The reader's own words go in the page's message box, not in a box of the card's own. */
  protected readonly handsOver = computed(
    () => this.decision().kind === 'QUESTION' && !!this.box?.available(),
  );
  /** The message box takes the answer to this question now. */
  protected readonly writing = computed(() => this.box?.to()?.decisionId === this.decision().id);
  protected readonly writes = computed<readonly string[]>(
    () => this.decision().subject?.writes ?? [],
  );
  protected readonly kindLabel = computed(() => decisionKindLabel(this.decision()));
  protected readonly approver = computed(() => approverText(this.decision()));
  protected readonly approvals = computed(() => approvalsText(this.decision()));
  protected readonly cancelled = computed(() => cancelledText(this.decision()));
  /** Whether the reader approved it and may take the approval back (`mayTakeBack`). */
  protected readonly takesBack = computed(() => mayTakeBack(this.decision()));
  protected readonly own = computed(() => ownApproval(this.decision()));
  protected readonly takeBackAction = TAKE_BACK_ACTION;
  /**
   * Whether the reader opened the take-back: its consequence, a note and the action. Folded again
   * when the card is given another decision, or the same one with another approval of theirs (after
   * a lapse and a new approval) or none to take back, so that no denial is one press away unasked.
   */
  protected readonly takingBack = linkedSignal({
    source: () => this.takeBackOf(),
    computation: () => false,
  });
  /** Which approval the take-back is of: unchanged by a read that answers the same again. */
  private readonly takeBackOf = computed(() => {
    const d = this.decision();
    return `${d.id} ${mayTakeBack(d)} ${ownApproval(d)?.approvedAt ?? ''}`;
  });
  protected readonly takeBackId = computed(() => `decision-take-back-${this.decision().id}`);
  protected readonly takeBackHintId = computed(
    () => `decision-take-back-hint-${this.decision().id}`,
  );
  protected readonly title = computed(() => decisionTitle(this.decision()));
  protected readonly toolArguments = computed(() =>
    prettyArguments(this.decision().subject?.arguments),
  );
  protected readonly statusLabel = computed(() => decidedLabel(this.decision()));
  protected readonly actions = computed(() =>
    decisionActions(this.decision(), this.agentEditable()),
  );
  /** Inline: the main action stands last, at the thumb. */
  protected readonly footActions = computed(() => [...this.actions()].reverse());
  protected readonly textLabel = computed(() => {
    if (this.decision().twoApprovers) return 'Note for the agent, with a denial';
    if (this.decision().subject?.type === 'RESULT') return 'Note for the agent';
    if (this.decision().kind !== 'QUESTION') return 'Note for the agent';
    return this.options().length > 0 ? 'Add an answer' : 'Your answer';
  });
  protected readonly textOptional = computed(
    () => this.decision().kind !== 'QUESTION' || this.options().length > 0,
  );
  /** A question needs an option or an answer; an approval is ready at once. */
  protected readonly ready = computed(
    () => this.decision().kind !== 'QUESTION' || this.selected() !== null || !!this.text().trim(),
  );
  protected readonly actionNeedsText = computed(() => this.actions().some((a) => a.needsText));
  protected readonly hint = computed(() => {
    const d = this.decision();
    const agent = d.agentName ?? 'The agent';
    if (d.kind === 'QUESTION') {
      return `Your answer is posted in the conversation as your message, and ${agent} goes on once no question is open.`;
    }
    if (d.twoApprovers) {
      return `Your approval is one of two: the call runs once two people approved it, with the account above, and ${agent} gets its result. One denial ends it, and a note goes with a denial only.`;
    }
    switch (d.subject?.type) {
      case 'TOOL_CALL':
        return `Approved, the call runs now with the account above and ${agent} gets its result; denied, it is told and goes on without it.`;
      case 'REPOSITORY':
      case 'HOST':
        return `For this conversation, its next turns have it; for good, every conversation with ${agent} does. Denied, it is told.`;
      case 'RESULT':
        return `Approved, exactly what is shown above is written to the issue; sent back, ${agent} gets your note and works on it again.`;
      default:
        return `Approved, the change request opens; denied, ${agent} is told and goes on.`;
    }
  });

  constructor() {
    // Answered elsewhere, or gone: the message box takes messages again.
    effect(() => {
      const d = this.decision();
      if (d.status !== 'OPEN') untracked(() => this.box?.release(d.id));
    });
    inject(DestroyRef).onDestroy(() => this.box?.release(untracked(this.decision).id));
  }

  protected setAccess(value: string): void {
    if (value === 'READ' || value === 'WRITE') this.access.set(value);
  }

  protected pick(option: string): void {
    this.selected.set(this.selected() === option ? null : option);
    this.missing.set(null);
    this.ownWords.set(false);
    // What was written already stays in view: it is sent with the option.
    if (this.text().trim()) this.adding.set(true);
    this.box?.release(this.decision().id);
  }

  /** "My own answer": the page's message box takes it, and sends it as this card does. */
  protected writeOwn(): void {
    const d = this.decision();
    if (this.writing()) {
      this.box?.release(d.id);
      return;
    }
    this.selected.set(null);
    this.box?.to.set({
      decisionId: d.id,
      question: d.question ?? '',
      send: async (text) => {
        // The message box takes longer messages than an answer may be: nothing is cut unseen.
        if (text.length > MAX_TEXT) {
          this.notify.warning('This answer is too long', 'An answer takes 20,000 characters.');
          return false;
        }
        this.text.set(text);
        const sent = await this.send(this.actions()[0]);
        this.text.set('');
        return sent;
      },
    });
  }

  /** Inline: opens the field for words of the reader's own: the answer itself, or beside one. */
  protected openText(own: boolean): void {
    if (own) this.selected.set(null);
    this.ownWords.set(own);
    this.adding.set(!own);
    this.missing.set(null);
    afterNextRender(() => document.getElementById(this.textId())?.focus(), {
      injector: this.injector,
    });
  }

  protected setText(value: string): void {
    this.text.set(value);
    this.missing.set(null);
  }

  /**
   * Opens or folds the take-back. Opened, the focus goes to what it does, which a screen reader then
   * reads, with the note and the action next in order; folded by "Keep my approval", back to the
   * button that opened it.
   */
  protected toggleTakeBack(): void {
    const open = !this.takingBack();
    this.takingBack.set(open);
    afterNextRender(
      () =>
        this.host.nativeElement
          .querySelector<HTMLElement>(
            open ? '[data-testid=take-back-hint]' : '[data-testid=take-back-open]',
          )
          ?.focus(),
      { injector: this.injector },
    );
  }

  /** Sends the decision; whether the server took it. */
  protected async send(action: DecisionAction): Promise<boolean> {
    const d = this.decision();
    const text = this.text().trim().slice(0, MAX_TEXT);
    const option = this.selected();
    if (this.busy()) return false;
    // The card's buttons wait disabled; inline, they say what is missing.
    if (action.outcome === 'ANSWERED' && option === null && !text) {
      this.missing.set(
        this.options().length > 0 ? 'Pick an option or write an answer.' : 'Write an answer first.',
      );
      return false;
    }
    if (action.needsText && !text) {
      if (this.inline()) this.openText(false);
      this.missing.set('Sending it back needs a note: what should change.');
      return false;
    }
    const body: DecideRequest = {};
    if (action.outcome === 'ANSWERED') {
      if (option !== null) body.option = option;
      if (text) body.answer = text;
    } else {
      body.outcome = action.outcome;
      // An approval of a call that needs two approvers takes no note; a denial does (ADR-0124).
      if (text && !(d.twoApprovers && action.outcome === 'APPROVED')) body.note = text;
      if (action.scope) body.scope = action.scope;
      if (action.outcome === 'APPROVED' && d.subject?.type === 'REPOSITORY') {
        body.access = this.access();
      }
    }
    this.busy.set(true);
    this.sending.set(action.id);
    try {
      const updated = await this.api.invoke(decideDecision, {
        companyId: this.companyId(),
        decisionId: d.id,
        'Idempotency-Key': this.submission.keyFor({ decisionId: d.id, body }),
        body,
      });
      this.submission.settle();
      this.text.set('');
      this.selected.set(null);
      this.takingBack.set(false);
      this.decided.emit(updated);
      return true;
    } catch (error) {
      this.submission.settle(error);
      this.notify.error("Couldn't send the decision", error);
      // Someone decided it first; or, for a take-back, the reader is no longer one of its approvers
      // (out of the team, another role, suspended) or may no longer see it: the parent reads again,
      // and the action goes with what the server then says.
      if (
        hasProblemCode(error, 'DECISION_DECIDED') ||
        hasProblemCode(error, 'DECISION_ALREADY_APPROVED') ||
        (action.id === TAKE_BACK_ACTION.id &&
          (hasProblemCode(error, 'CONVERSATION_BOUND') ||
            hasProblemCode(error, 'PRINCIPAL_SUSPENDED') ||
            toProblem(error).status === 404))
      ) {
        this.outdated.emit();
      }
      return false;
    } finally {
      this.busy.set(false);
      this.sending.set(null);
    }
  }
}
