import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  resource,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleAlert, lucideShieldCheck, lucideTrash2 } from '@ng-icons/lucide';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmAlertDialogImports } from '@spartan-ng/helm/alert-dialog';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import {
  getAgentAccessReview,
  markAgentAccessReviewed,
  removeAgentAccess,
} from '../../../api/generated/functions';
import type {
  AccessReview,
  AccessReviewItem,
  AccessReviewRemovalRequest,
  AccessReviewUsage,
  Agent,
} from '../../../api/generated/models';
import { problemMessage, toProblem } from '../../../api/problem';
import { Notify } from '../../../core/notify';
import { ErrorState } from '../../../shared/error-state';
import { ACCESS_LABELS, plural, TOOL_MODE_LABELS } from '../../../shared/labels';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { Time } from '../../../shared/time';

const PROBLEMS = {
  AGENT_NOT_EDITABLE: 'Only the agent’s owner and the company’s admins can do this.',
  AGENT_VERSION_CHANGED:
    'The agent changed since you opened its review. Look at it again, then mark it as reviewed.',
  VIEWER_READ_ONLY: 'A Viewer reads the review; an owner or admin removes and marks.',
  'status:404': 'The agent no longer lists this. Reload the page.',
};

/** What to look at first: never used, then not lately, then unknown, then the least used. */
const ORDER: Record<AccessReviewUsage, number> = {
  NEVER_USED: 0,
  NOT_IN_90_DAYS: 1,
  NOT_RECORDED: 2,
  USED: 3,
};

const UNUSED: Partial<Record<AccessReviewUsage, string>> = {
  NEVER_USED: 'Never used',
  NOT_IN_90_DAYS: 'Not used in 90 days',
};

export interface AccessReviewRow {
  readonly key: string;
  readonly item: AccessReviewItem;
  /** The system, the tool, the repository or the host, by its name. */
  readonly name: string;
  /** Its system and its mode or access; what a system holds. */
  readonly detail: string;
  /** What is known of its use: "42 calls", "Never used", "Never pushed to", "Usage not recorded". */
  readonly headline: string;
  /** Whether the headline is a warning: a tool, or a system's tools, never used or not lately. */
  readonly warns: boolean;
  /** What its last use is called, before the time; null without one. */
  readonly lastLabel: string | null;
  /** What is not known, after the last use. */
  readonly note: string;
  /** Counted in "N of M unused": a tool never used or not in 90 days, never anything else. */
  readonly flagged: boolean;
  readonly removal: AccessReviewRemovalRequest;
}

/**
 * The review's items as rows, named from the agent, the unused ones first. Only a tool is ever
 * counted as unused: every call of it is recorded. A repository's reads are not, so one without a
 * push says so and is never called unused; a system is shown with its tools' calls together, so
 * that it can be removed whole, and is not counted beside them.
 */
export function accessReviewRows(agent: Agent, review: AccessReview): AccessReviewRow[] {
  const systems = new Map(agent.systems.map((s) => [s.systemId, s]));
  const repositories = new Map(agent.repositories.map((r) => [r.repositoryId, r]));
  const rows = review.items.map((item): AccessReviewRow => {
    const system = item.systemId ? systems.get(item.systemId) : undefined;
    const uses = item.recentUses ?? 0;
    const unused = UNUSED[item.usage];
    const last = item.lastUsedAt ? 'Last used' : null;
    switch (item.kind) {
      case 'SYSTEM': {
        const tools = system?.tools.length ?? 0;
        const repos = agent.repositories.filter((r) => r.systemId === item.systemId).length;
        const holds = [
          tools ? plural(tools, 'tool') : null,
          repos ? plural(repos, 'repository', 'repositories') : null,
        ].filter(Boolean);
        return {
          key: `SYSTEM:${item.systemId}`,
          item,
          name: system?.name ?? 'System',
          detail: `Whole system · ${holds.length ? holds.join(', ') : 'no tools or repositories'}`,
          headline:
            item.usage === 'NOT_RECORDED'
              ? 'Usage not recorded'
              : (unused ?? `${plural(uses, 'call')} of its tools`),
          warns: !!unused,
          lastLabel: last,
          note:
            item.usage === 'NOT_RECORDED'
              ? repos
                ? 'No tools: it serves its repositories only'
                : 'It gives the agent nothing'
              : last
                ? ''
                : 'No call of its tools on record',
          flagged: false,
          removal: { kind: 'SYSTEM', systemId: item.systemId },
        };
      }
      case 'TOOL': {
        const tool = system?.tools.find((t) => t.name === item.tool);
        return {
          key: `TOOL:${item.systemId}:${item.tool}`,
          item,
          name: tool?.title || item.tool || '',
          // A tool that needs two approvers says so (ADR-0124): a removal leaves the others' as they are.
          detail: [
            system?.name,
            item.mode === 'ASK' && tool?.twoApprovers
              ? 'Needs two approvers'
              : item.mode
                ? TOOL_MODE_LABELS[item.mode]
                : null,
          ]
            .filter(Boolean)
            .join(' · '),
          headline: unused ?? plural(uses, 'call'),
          warns: !!unused,
          lastLabel: last,
          note: last ? '' : 'No use on record',
          flagged: !!unused,
          removal: { kind: 'TOOL', systemId: item.systemId, tool: item.tool },
        };
      }
      case 'REPOSITORY': {
        const repository = item.repositoryId ? repositories.get(item.repositoryId) : undefined;
        // Pushes are recorded and reads are not: without a push it may still be read every night.
        const pushes = item.recentUses != null;
        return {
          key: `REPOSITORY:${item.repositoryId}`,
          item,
          name: repository?.name ?? 'Repository',
          detail: [system?.name, item.access ? ACCESS_LABELS[item.access] : null]
            .filter(Boolean)
            .join(' · '),
          headline:
            item.usage === 'USED'
              ? plural(uses, 'push', 'pushes')
              : !pushes
                ? 'Usage not recorded'
                : item.lastUsedAt
                  ? 'No push in 90 days'
                  : 'Never pushed to',
          warns: false,
          lastLabel: item.lastUsedAt ? 'Last push' : null,
          note: 'Reads are not recorded',
          flagged: false,
          removal: { kind: 'REPOSITORY', repositoryId: item.repositoryId },
        };
      }
      case 'HOST':
        return {
          key: `HOST:${item.host}`,
          item,
          name: item.host ?? '',
          detail: 'Network host',
          headline: 'Usage not recorded',
          warns: false,
          lastLabel: null,
          note: 'Tinfirm does not see a sandbox’s traffic',
          flagged: false,
          removal: { kind: 'HOST', host: item.host },
        };
    }
  });
  return rows.sort(
    (a, b) =>
      ORDER[a.item.usage] - ORDER[b.item.usage] ||
      (a.item.recentUses ?? 0) - (b.item.recentUses ?? 0) ||
      a.name.localeCompare(b.name),
  );
}

/**
 * The access review of an agent (ADR-0128), for whoever may edit it: each system, tool, repository
 * and network host with what is known of its use in the last 90 days and when it was last used,
 * the unused tools first and marked; Remove, which asks first and names the triggers that use the
 * agent; and "Mark as reviewed" of the version shown, with when the review is due and who reviewed
 * last. A removal is a narrowing: it reaches everyone at once, and the page reads the agent again.
 */
@Component({
  selector: 'app-access-review-panel',
  imports: [
    RouterLink,
    NgIcon,
    HlmAlertImports,
    HlmAlertDialogImports,
    HlmButton,
    HlmSpinner,
    ErrorState,
    ListSkeleton,
    Time,
  ],
  providers: [provideIcons({ lucideCircleAlert, lucideShieldCheck, lucideTrash2 })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section
      id="access-review"
      class="bg-card flex flex-col gap-4 rounded-xl border p-4 sm:p-5"
      aria-labelledby="access-review-title"
      data-testid="access-review"
    >
      <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div class="flex min-w-0 flex-col gap-0.5">
          <h2 class="text-base font-bold" id="access-review-title">Access review</h2>
          <p class="text-muted-foreground text-xs text-pretty">
            What {{ agent().name }} can reach and how much it used each in the last 90 days, from
            the audit log. Remove what it does not need: a prompt-injected agent can use everything
            listed here.
          </p>
        </div>
        @if (review(); as r) {
          <button
            hlmBtn
            size="sm"
            type="button"
            class="self-start sm:shrink-0"
            [variant]="r.due ? 'default' : 'outline'"
            data-testid="mark-reviewed"
            [disabled]="busy()"
            (click)="markReviewed()"
          >
            @if (marking()) {
              <hlm-spinner aria-hidden="true" />
            } @else {
              <ng-icon name="lucideShieldCheck" aria-hidden="true" />
            }
            Mark as reviewed
          </button>
        }
      </div>

      @if (reviewRes.isLoading() && !review()) {
        <app-list-skeleton [rows]="3" />
      } @else if (reviewRes.error() && !review()) {
        <app-error-state
          [error]="reviewRes.error()"
          heading="Couldn’t load the access review"
          (retry)="reviewRes.reload()"
        />
      } @else if (review(); as r) {
        <p
          class="rounded-lg border px-3 py-2 text-sm"
          [class.border-warning]="r.due"
          role="status"
          data-testid="access-review-state"
        >
          @if (r.due && r.dueAt) {
            <span class="font-semibold"
              >A review is due since <app-time [value]="r.dueAt" mode="day" />.</span
            >
          } @else if (r.dueAt) {
            <span class="font-semibold"
              >Next review due <app-time [value]="r.dueAt" mode="day" />.</span
            >
          } @else {
            <span class="font-semibold">Nothing to review: the agent reaches nothing.</span>
          }
          <span class="text-muted-foreground">
            @if (r.lastReviewedAt) {
              Last reviewed <app-time [value]="r.lastReviewedAt" />
              @if (r.lastReviewedByName) {
                by {{ r.lastReviewedByName }}.
              }
            } @else {
              Never reviewed.
            }
            Reviews are due every {{ r.intervalDays }} days.
          </span>
        </p>

        @if (rows().length > 0) {
          <p class="text-sm" data-testid="access-review-summary">
            @if (flagged() > 0) {
              <span class="text-warning font-semibold"
                >{{ flagged() }} of {{ tools() }}
                {{ tools() === 1 ? 'tool' : 'tools' }} unused</span
              >
              <span class="text-muted-foreground"> in the last 90 days, or ever.</span>
            } @else if (tools() > 0) {
              <span class="text-muted-foreground">Every tool was used in the last 90 days.</span>
            }
            <span class="text-muted-foreground">
              Every tool call is recorded. A repository’s reads and a sandbox’s traffic are not, so
              those rows say what is known.</span
            >
          </p>
          <ul class="flex flex-col divide-y rounded-lg border">
            @for (row of rows(); track row.key) {
              <li
                class="flex min-w-0 flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:gap-4"
                [attr.data-item]="row.key"
                [attr.data-usage]="row.item.usage"
              >
                <span class="flex min-w-0 flex-1 flex-col">
                  <span class="truncate text-sm font-semibold" [title]="row.name">{{
                    row.name
                  }}</span>
                  <span class="text-muted-foreground truncate text-xs">{{ row.detail }}</span>
                </span>
                <span class="flex items-center justify-between gap-3 sm:justify-end">
                  <span class="flex flex-col sm:items-end sm:text-right">
                    <span
                      class="text-sm font-bold tabular-nums"
                      [class.text-warning]="row.warns"
                      [class.text-muted-foreground]="row.item.usage === 'NOT_RECORDED'"
                      >{{ row.headline }}</span
                    >
                    <span class="text-muted-foreground text-xs">
                      @if (row.lastLabel && row.item.lastUsedAt) {
                        {{ row.lastLabel }} <app-time [value]="row.item.lastUsedAt" />
                        @if (row.note) {
                          ·
                        }
                      }
                      {{ row.note }}
                    </span>
                  </span>
                  <button
                    hlmBtn
                    variant="ghost"
                    size="sm"
                    type="button"
                    class="shrink-0"
                    [attr.aria-label]="'Remove ' + row.name"
                    [disabled]="busy()"
                    (click)="askRemove(row)"
                  >
                    <ng-icon name="lucideTrash2" aria-hidden="true" />
                    Remove
                  </button>
                </span>
              </li>
            }
          </ul>
        }
      }
    </section>

    <hlm-alert-dialog [state]="pending() ? 'open' : 'closed'" (closed)="pending.set(null)">
      <hlm-alert-dialog-content *hlmAlertDialogPortal="let ctx">
        <hlm-alert-dialog-header>
          <h2 hlmAlertDialogTitle>Remove {{ pending()?.name }} from {{ agent().name }}?</h2>
          <p hlmAlertDialogDescription>
            Everyone who uses the agent loses it from their next turn, and so does every trigger.
            Nobody has to accept. Adding it back later asks each of them again.
          </p>
        </hlm-alert-dialog-header>
        @if (review(); as r) {
          <div class="flex flex-col gap-1.5 text-sm" data-testid="removal-triggers">
            @if (r.triggers.length + r.hiddenTriggers === 0) {
              <p class="text-muted-foreground">No trigger uses this agent.</p>
            } @else {
              <p class="font-semibold">
                {{ triggerCount(r) }} this agent. Check that none needs {{ pending()?.name }}.
              </p>
              <ul class="flex flex-col gap-1">
                @for (t of r.triggers; track t.id) {
                  <li>
                    <a
                      class="text-primary font-semibold underline underline-offset-4"
                      [routerLink]="['/c', companyId(), 'triggers', t.id]"
                      >{{ t.name }}</a
                    >
                    @if (t.status === 'PAUSED') {
                      <span class="text-muted-foreground"> · paused</span>
                    }
                  </li>
                }
                @if (r.hiddenTriggers > 0) {
                  <li class="text-muted-foreground">
                    {{ r.triggers.length > 0 ? 'and ' : '' }}{{ r.hiddenTriggers }}
                    {{ r.triggers.length > 0 ? 'more ' : '' }}of other people, which you do not see.
                    An admin sees them all.
                  </li>
                }
              </ul>
            }
          </div>
        }
        @if (removeError(); as message) {
          <div hlmAlert variant="destructive" data-testid="removal-error">
            <ng-icon name="lucideCircleAlert" aria-hidden="true" />
            <p hlmAlertDescription>{{ message }}</p>
          </div>
        }
        <hlm-alert-dialog-footer>
          <button hlmAlertDialogCancel [disabled]="busy()">Cancel</button>
          <button
            hlmAlertDialogAction
            variant="destructive"
            data-testid="confirm-removal"
            [disabled]="busy()"
            (click)="remove()"
          >
            @if (removing()) {
              <hlm-spinner aria-hidden="true" />
            }
            Remove
          </button>
        </hlm-alert-dialog-footer>
      </hlm-alert-dialog-content>
    </hlm-alert-dialog>
  `,
})
export class AccessReviewPanel {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  readonly companyId = input.required<string>();
  readonly agent = input.required<Agent>();
  /** Something was removed: the agent has a new version, and its page reads it again. */
  readonly changed = output<void>();

  /** Read once per agent: a new version of the same agent comes back from the action itself. */
  private readonly agentId = computed(() => this.agent().id);
  protected readonly reviewRes = resource({
    params: () => this.agentId(),
    loader: ({ params: agentId }) =>
      this.api.invoke(getAgentAccessReview, { companyId: this.companyId(), agentId }),
  });
  protected readonly review = computed<AccessReview | undefined>(() =>
    this.reviewRes.hasValue() ? this.reviewRes.value() : undefined,
  );
  protected readonly rows = computed(() => {
    const review = this.review();
    return review ? accessReviewRows(this.agent(), review) : [];
  });
  protected readonly flagged = computed(() => this.rows().filter((row) => row.flagged).length);
  protected readonly tools = computed(
    () => this.rows().filter((row) => row.item.kind === 'TOOL').length,
  );

  protected readonly marking = signal(false);
  protected readonly removing = signal(false);
  protected readonly busy = computed(() => this.marking() || this.removing());
  protected readonly pending = signal<AccessReviewRow | null>(null);
  protected readonly removeError = signal<string | null>(null);

  protected triggerCount(review: AccessReview): string {
    const count = review.triggers.length + review.hiddenTriggers;
    return count === 1 ? '1 trigger uses' : `${count} triggers use`;
  }

  protected askRemove(row: AccessReviewRow): void {
    this.removeError.set(null);
    this.pending.set(row);
  }

  protected async remove(): Promise<void> {
    const row = this.pending();
    if (!row || this.busy()) return;
    this.removing.set(true);
    this.removeError.set(null);
    try {
      const review = await this.api.invoke(removeAgentAccess, {
        companyId: this.companyId(),
        agentId: this.agent().id,
        body: row.removal,
      });
      this.reviewRes.set(review);
      this.pending.set(null);
      this.notify.success(`${row.name} removed`, 'It is gone for everyone from their next turn.');
      this.changed.emit();
    } catch (error) {
      this.removeError.set(problemMessage(error, PROBLEMS));
    } finally {
      this.removing.set(false);
    }
  }

  protected async markReviewed(): Promise<void> {
    const shown = this.review();
    if (!shown || this.busy()) return;
    this.marking.set(true);
    try {
      // The version these rows show: the server refuses to record a review of another one.
      const review = await this.api.invoke(markAgentAccessReviewed, {
        companyId: this.companyId(),
        agentId: this.agent().id,
        body: { version: shown.version },
      });
      this.reviewRes.set(review);
      this.notify.success(
        'Marked as reviewed',
        review.dueAt
          ? `The next review is due in ${review.intervalDays} days.`
          : 'The agent reaches nothing.',
      );
    } catch (error) {
      this.notify.error('Couldn’t mark it as reviewed', error, PROBLEMS);
      if (toProblem(error).code === 'AGENT_VERSION_CHANGED') {
        // What it can reach changed meanwhile: show that, here and on the page.
        this.reviewRes.reload();
        this.changed.emit();
      }
    } finally {
      this.marking.set(false);
    }
  }
}
