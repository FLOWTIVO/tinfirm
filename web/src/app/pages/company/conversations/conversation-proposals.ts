import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  resource,
  signal,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCheck, lucideEyeOff, lucideX } from '@ng-icons/lucide';
import { Api } from '../../../api/generated/api';
import {
  listConversationProposals,
  markConversationProposal,
} from '../../../api/generated/functions';
import type {
  ConversationObservation,
  ConversationProposal,
  ProposalMark,
} from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { Time } from '../../../shared/time';
import { plural } from '../../../shared/words';

const ORIGIN_LABELS: Record<ConversationProposal['origin'], string> = {
  TOOL: 'Tool call',
  WRITE_BACK: 'The trigger’s result',
  PUSH: 'Push',
  CHANGE_REQUEST: 'Change request',
};

const WRITE_LABELS: Record<string, string> = {
  COMMENT: 'Comment',
  TRANSITION: 'Transition',
  LABEL_ADD: 'Add a label',
  LABEL_REMOVE: 'Remove a label',
  CLOSE: 'Close',
  ATTACHMENT: 'Attach a document',
  REMOTE_LINK: 'Link',
};

const EVENT_LABELS: Record<ConversationObservation['event'], string> = {
  COMMENTED: 'Commented',
  UPDATED: 'Changed the title, description or type',
  STATUS_ENTERED: 'Status entered',
  LABEL_ADDED: 'Label added',
  LABEL_REMOVED: 'Label removed',
  ASSIGNED: 'Assigned to the trigger’s account',
  CHANGE_REQUEST_OPENED: 'Change request opened',
  CHANGE_REQUEST_UPDATED: 'Change request updated',
  CLOSED: 'Closed',
};

/** What a proposal would have done, as its card's title: "Comment on SHOP-1", "`comment` on Jira". */
export function proposalTitle(p: ConversationProposal): string {
  if (p.origin === 'WRITE_BACK') {
    const what = WRITE_LABELS[p.tool] ?? p.tool;
    return p.target ? `${what} on ${p.target}` : what;
  }
  if (p.origin === 'PUSH' || p.origin === 'CHANGE_REQUEST') {
    return p.summary ?? `${ORIGIN_LABELS[p.origin]}${p.target ? ' of ' + p.target : ''}`;
  }
  return `${p.tool} on ${p.systemName ?? 'a removed system'}`;
}

/** What a push that was not carried out held: its branch, its commits and its head. */
export function pushText(a: Readonly<Record<string, unknown>>): string {
  const commits = typeof a['commits'] === 'number' ? a['commits'] : null;
  const head = typeof a['headSha'] === 'string' ? a['headSha'].slice(0, 12) : null;
  return [
    `Branch ${String(a['branch'] ?? '')}`,
    commits === null ? null : plural(commits, 'commit'),
    head ? `head ${head}` : null,
    'The commits were not kept.',
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * What would have been sent, for reading: a comment's text as it is, a transition's or a label's
 * value, anything else as indented JSON.
 */
export function proposalContent(p: ConversationProposal): string {
  const a = p.arguments ?? {};
  const keys = Object.keys(a);
  if (keys.length === 0) return '';
  if (p.origin === 'WRITE_BACK') {
    const parts = [a['value'], a['body'], a['url']].filter(
      (v): v is string => typeof v === 'string' && v.length > 0,
    );
    if (parts.length) return parts.join('\n\n');
  }
  if (p.origin === 'PUSH' || p.origin === 'CHANGE_REQUEST') return pushText(a);
  return JSON.stringify(a, null, 2);
}

/** "Status entered: Done", "Commented". */
export function observationTitle(o: ConversationObservation): string {
  const label = EVENT_LABELS[o.event] ?? o.event;
  return o.event !== 'COMMENTED' && o.value ? `${label}: ${o.value}` : label;
}

/**
 * A shadow conversation's proposals (ADR-0126, decisions 7 to 9;
 * `GET /conversations/{id}/proposals`): what the agent and its trigger would have written, in time
 * order, beside what the trigger's poll saw people do on the same subject afterwards. Tinfirm
 * compares nothing: the trigger's author and team mark each proposal "Matches what we did" or
 * "Does not match" (`markConversationProposal`), and may take a mark back; anyone else who sees
 * the conversation reads the marks.
 *
 * Inputs: the company and the conversation; `revision` is the conversation as the page last read
 * it. The server signals the conversation again when a proposal or an observation is stored, and
 * the lists are read again with it. Side by side from `lg`, one under the
 * other below.
 */
@Component({
  selector: 'app-conversation-proposals',
  imports: [NgIcon, Time],
  providers: [provideIcons({ lucideCheck, lucideEyeOff, lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <section
      class="bg-card flex min-w-0 flex-col gap-3 rounded-xl border border-dashed px-4 py-3 text-sm"
      aria-labelledby="proposals-title"
      data-testid="conversation-proposals"
    >
      <div class="flex items-start gap-2.5">
        <ng-icon
          name="lucideEyeOff"
          class="text-muted-foreground mt-0.5 shrink-0"
          aria-hidden="true"
        />
        <div class="flex min-w-0 flex-col gap-0.5">
          <h2 class="font-semibold" id="proposals-title">
            {{ test() ? 'What this test would have written' : 'Shadow mode: proposals' }}
          </h2>
          <p class="text-muted-foreground text-pretty">
            @if (test()) {
              Each write the agent would have made is listed here as it would have been sent. None
              was carried out.
            } @else {
              Nothing in this conversation is written outside Tinfirm. Each write the agent or its
              trigger would have made is listed here as it would have been sent. Compare it with
              what people did, and mark it.
            }
          </p>
        </div>
      </div>
      @if (loading()) {
        <p class="text-muted-foreground text-xs" role="status">Loading…</p>
      } @else if (loadError(); as message) {
        <p class="text-muted-foreground text-xs" data-testid="proposals-error">{{ message }}</p>
      } @else {
        <div class="grid min-w-0 gap-4" [class.lg:grid-cols-2]="!test()">
          <div class="flex min-w-0 flex-col gap-2">
            <h3 class="text-muted-foreground text-xs font-semibold">
              {{ test() ? 'Writes' : 'What it would have written' }} ({{ proposals().length }})
            </h3>
            @if (proposals().length === 0) {
              <p class="text-muted-foreground text-xs" data-testid="no-proposals">
                No write so far: the agent has only read.
              </p>
            } @else {
              <ol class="flex min-w-0 flex-col gap-2">
                @for (p of proposals(); track p.id) {
                  <li
                    class="flex min-w-0 flex-col gap-1.5 rounded-lg border px-3 py-2"
                    data-testid="proposal"
                    [attr.data-origin]="p.origin"
                    [attr.data-mark]="p.mark ?? ''"
                  >
                    <div class="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span class="font-medium break-words" data-testid="proposal-title">{{
                        title(p)
                      }}</span>
                      <span class="text-muted-foreground text-xs">
                        {{ origins[p.origin] }} · <app-time [value]="p.createdAt" />
                      </span>
                    </div>
                    @if (p.origin === 'TOOL' && p.summary) {
                      <p class="text-muted-foreground text-xs break-words">{{ p.summary }}</p>
                    }
                    @if (content(p); as text) {
                      <pre
                        class="bg-muted max-h-64 overflow-auto rounded-md px-2.5 py-2 font-mono text-xs break-words whitespace-pre-wrap"
                        data-testid="proposal-content"
                        tabindex="0"
                        [attr.aria-label]="'What would have been sent: ' + title(p)"
                        >{{ text }}</pre>
                    }
                    <p class="text-muted-foreground text-xs" data-testid="proposal-account">
                      @if (p.accountName) {
                        Would have run as {{ p.accountName }}.
                      } @else if (p.accountId) {
                        Would have run with an account that is gone now.
                      } @else {
                        Would have run without an account.
                      }
                      Not carried out.
                    </p>
                    @if (test()) {
                      <!-- A test is judged as a whole, beside the old result (ADR-0138). -->
                    } @else if (marks()) {
                      <div
                        class="flex flex-wrap items-center gap-1.5"
                        role="group"
                        [attr.aria-label]="'Mark: ' + title(p)"
                      >
                        <button
                          type="button"
                          class="inline-flex min-h-8 items-center gap-1 rounded-full border px-2.5 text-xs font-semibold"
                          [class]="
                            p.mark === 'MATCHES'
                              ? 'bg-foreground text-background border-foreground'
                              : 'bg-card hover:bg-muted'
                          "
                          data-testid="mark-matches"
                          [attr.aria-pressed]="p.mark === 'MATCHES'"
                          [disabled]="busy() === p.id"
                          (click)="mark(p, 'MATCHES')"
                        >
                          <ng-icon name="lucideCheck" size="12" aria-hidden="true" />
                          Matches what we did
                        </button>
                        <button
                          type="button"
                          class="inline-flex min-h-8 items-center gap-1 rounded-full border px-2.5 text-xs font-semibold"
                          [class]="
                            p.mark === 'DIFFERS'
                              ? 'bg-foreground text-background border-foreground'
                              : 'bg-card hover:bg-muted'
                          "
                          data-testid="mark-differs"
                          [attr.aria-pressed]="p.mark === 'DIFFERS'"
                          [disabled]="busy() === p.id"
                          (click)="mark(p, 'DIFFERS')"
                        >
                          <ng-icon name="lucideX" size="12" aria-hidden="true" />
                          Does not match
                        </button>
                        @if (p.mark && p.markedByName) {
                          <span class="text-muted-foreground text-xs">by {{ p.markedByName }}</span>
                        }
                      </div>
                    } @else if (p.mark) {
                      <p class="text-xs font-medium" data-testid="proposal-mark">
                        {{ p.mark === 'MATCHES' ? 'Matches what people did' : 'Does not match' }}
                        @if (p.markedByName) {
                          <span class="text-muted-foreground font-normal"
                            >, marked by {{ p.markedByName }}</span
                          >
                        }
                      </p>
                    } @else {
                      <p class="text-muted-foreground text-xs" data-testid="proposal-mark">
                        Not marked yet. The trigger’s author and team mark proposals.
                      </p>
                    }
                  </li>
                }
              </ol>
            }
          </div>
          @if (!test()) {
            <div class="flex min-w-0 flex-col gap-2">
              <h3 class="text-muted-foreground text-xs font-semibold">
                What people did{{ subjectKey() ? ' on ' + subjectKey() : '' }} ({{
                  observations().length
                }})
              </h3>
              @if (observations().length === 0) {
                <p class="text-muted-foreground text-xs text-pretty" data-testid="no-observations">
                  @if (tracked()) {
                    Nothing seen yet. Tinfirm lists what its poll of the tracker sees while this
                    conversation is open: comments, status changes, labels, change requests and the
                    close.
                  } @else {
                    Tinfirm sees what people do only for a trigger on a tracker’s issues and change
                    requests.
                  }
                </p>
              } @else {
                <ol class="flex min-w-0 flex-col gap-2">
                  @for (o of observations(); track $index) {
                    <li
                      class="flex min-w-0 flex-col gap-1 rounded-lg border px-3 py-2"
                      data-testid="observation"
                      [attr.data-event]="o.event"
                    >
                      <div class="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span class="font-medium break-words">{{ seen(o) }}</span>
                        <span class="text-muted-foreground text-xs">
                          @if (o.actor) {
                            {{ o.actor }} ·
                          }
                          <app-time [value]="o.at" />
                        </span>
                      </div>
                      @if (o.event === 'COMMENTED' && o.value) {
                        <p class="text-xs break-words whitespace-pre-wrap">{{ o.value }}</p>
                      }
                    </li>
                  }
                </ol>
              }
            </div>
          }
        </div>
      }
      @if (markError(); as message) {
        <p class="text-destructive text-xs" role="alert">{{ message }}</p>
      }
    </section>
  `,
})
export class ConversationProposals {
  private readonly api = inject(Api);

  readonly companyId = input.required<string>();
  readonly conversationId = input.required<string>();
  /** The subject's key, for the second column's heading; null without a subject. */
  readonly subjectKey = input<string | null>(null);
  /** Whether a tracker's poll watches the subject (`TRACKER_ISSUE`). */
  readonly tracked = input(false);
  /** The conversation is a test of its agent (ADR-0138): nobody did it beside, and no trigger asks. */
  readonly test = input(false);
  /** Changes when the conversation does: the lists are read again. */
  readonly revision = input<unknown>(null);

  protected readonly origins = ORIGIN_LABELS;
  protected readonly busy = signal<string | null>(null);
  protected readonly markError = signal<string | null>(null);
  /** Marks made here, until the next read answers them. */
  private readonly marked = signal<ReadonlyMap<string, ConversationProposal>>(new Map());

  protected readonly listed = resource({
    params: () => ({
      companyId: this.companyId(),
      conversationId: this.conversationId(),
      revision: this.revision(),
    }),
    loader: ({ params }) =>
      this.api.invoke(listConversationProposals, {
        companyId: params.companyId,
        conversationId: params.conversationId,
      }),
  });
  protected readonly loading = computed(() => this.listed.isLoading() && !this.listed.hasValue());
  protected readonly loadError = computed(() =>
    !this.listed.hasValue() && this.listed.error()
      ? `Couldn't load the proposals: ${problemMessage(this.listed.error())}`
      : null,
  );
  protected readonly proposals = computed<readonly ConversationProposal[]>(() => {
    const marked = this.marked();
    const rows = this.listed.hasValue() ? (this.listed.value()?.proposals ?? []) : [];
    return rows.map((p) => marked.get(p.id) ?? p);
  });
  protected readonly observations = computed<readonly ConversationObservation[]>(() =>
    this.listed.hasValue() ? (this.listed.value()?.observations ?? []) : [],
  );
  protected readonly marks = computed(() => this.listed.hasValue() && !!this.listed.value()?.marks);

  protected title(p: ConversationProposal): string {
    return proposalTitle(p);
  }

  protected content(p: ConversationProposal): string {
    return proposalContent(p);
  }

  protected seen(o: ConversationObservation): string {
    return observationTitle(o);
  }

  /** Marks the proposal; the same mark again takes it back. */
  protected async mark(p: ConversationProposal, mark: ProposalMark): Promise<void> {
    if (this.busy()) return;
    this.busy.set(p.id);
    this.markError.set(null);
    try {
      const updated = await this.api.invoke(markConversationProposal, {
        companyId: this.companyId(),
        conversationId: this.conversationId(),
        proposalId: p.id,
        body: { mark: p.mark === mark ? null : mark },
      });
      this.marked.update((m) => new Map(m).set(updated.id, updated));
    } catch (error) {
      this.markError.set(problemMessage(error));
    } finally {
      this.busy.set(null);
    }
  }
}
