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
import {
  lucideFolderGit2,
  lucideGlobe,
  lucidePlug,
  lucideShieldCheck,
  lucideTrash2,
} from '@ng-icons/lucide';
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
  AccessReviewRemovalRequest,
  Agent,
} from '../../../api/generated/models';
import { problemMessage, toProblem } from '../../../api/problem';
import { mediaQuery, WIDE_SCREEN } from '../../../core/media-query';
import { Notify } from '../../../core/notify';
import { canEditAgent } from '../../../core/permissions';
import { ConfirmDialog } from '../../../shared/confirm-dialog';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { Fold } from '../../../shared/place/fold';
import { Time } from '../../../shared/time';
import { type AccessGroup, accessGroups, reviewHeadline } from './agent-access-view';

const PROBLEMS = {
  AGENT_NOT_EDITABLE: 'Only the agent’s owner and the company’s admins can do this.',
  AGENT_VERSION_CHANGED:
    'The agent changed since you opened this. Look at it again, then mark it as reviewed.',
  VIEWER_READ_ONLY: 'A Viewer reads this; an owner or admin removes and marks.',
  'status:404': 'The agent no longer lists this. Reload the page.',
};

/**
 * What an agent may use (plan §4.3): a line for each system that unfolds its tools ("Allowed" or
 * "Asks you") and repositories, and one for the network hosts. For whoever may edit the agent it is
 * the access review too (ADR-0128): how much each was used in the last 90 days, the unused first
 * and marked; Remove, which asks first and names the triggers that use the agent; and "Mark as
 * reviewed" of the version shown, with when the review is due. A removal is a narrowing: it reaches
 * everyone at once, and the page reads the agent again.
 */
@Component({
  selector: 'app-agent-access',
  imports: [
    RouterLink,
    NgIcon,
    HlmButton,
    HlmSpinner,
    ConfirmDialog,
    ErrorState,
    Fold,
    ListSkeleton,
    Time,
  ],
  providers: [
    provideIcons({
      lucideFolderGit2,
      lucideGlobe,
      lucidePlug,
      lucideShieldCheck,
      lucideTrash2,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block divide-y border-b', 'data-testid': 'agent-access' },
  template: `
    @let r = review();
    @if (editable()) {
      <div class="flex flex-wrap items-center gap-x-3 gap-y-2.5 px-4 py-3.5 @2xl:px-4.5">
        @if (r) {
          <div class="flex min-w-0 flex-[1_1_11rem] flex-col" role="status">
            <p class="text-sm font-semibold" data-testid="access-review-summary">
              {{ headline() }}
            </p>
            <p
              class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] text-pretty"
              data-testid="access-review-state"
            >
              @if (unused()) {
                Remove what it does not need.
              }
              @if (r.due && r.dueAt) {
                <span class="text-human font-semibold"
                  >Review due since <app-time mode="day" [value]="r.dueAt" />.</span
                >
              } @else if (r.dueAt) {
                Review due <app-time mode="day" [value]="r.dueAt" />.
              }
              @if (r.lastReviewedAt) {
                Last reviewed <app-time mode="day" [value]="r.lastReviewedAt" />{{
                  r.lastReviewedByName ? ' by ' + r.lastReviewedByName : ''
                }}.
              } @else if (groups().length > 0) {
                Never reviewed.
              }
            </p>
          </div>
          @if (groups().length > 0) {
            <button
              hlmBtn
              variant="outline"
              type="button"
              class="shrink-0"
              data-testid="mark-reviewed"
              [title]="'Reviews are due every ' + r.intervalDays + ' days'"
              [disabled]="busy()"
              (click)="markReviewed()"
            >
              @if (marking()) {
                <hlm-spinner aria-hidden="true" />
              } @else {
                <ng-icon name="lucideShieldCheck" class="max-md:hidden!" aria-hidden="true" />
              }
              Mark as reviewed
            </button>
          }
        } @else if (reviewRes.error()) {
          <app-error-state
            class="block flex-1"
            [error]="reviewRes.error()"
            heading="Couldn’t load how much it uses"
            (retry)="reviewRes.reload()"
          />
        } @else {
          <app-list-skeleton class="block flex-1" [rows]="1" />
        }
      </div>
    }
    @if (agent().widening; as widening) {
      <p class="text-muted-foreground px-4 py-3 text-sm text-pretty @2xl:px-4.5">
        This is version {{ agent().version }}; your conversations use version
        {{ widening.acceptedVersion }} until you accept it.
      </p>
    }
    @for (group of groups(); track group.key) {
      <app-fold
        [icon]="iconOf(group)"
        [name]="group.name"
        [open]="wide() || $first"
        [attr.data-group]="group.key"
      >
        <ng-container foldValue
          >{{ group.value }}
          @if (group.warning) {
            <span class="text-warning font-semibold"> · {{ group.warning }}</span>
          }
        </ng-container>
        <ul class="divide-y border-t">
          @for (row of group.rows; track row.key) {
            <li class="flex min-h-14 items-center gap-3 py-2" [attr.data-item]="row.key">
              <span class="flex min-w-0 flex-1 flex-col">
                <span
                  class="text-sm leading-5 font-medium wrap-anywhere"
                  [class.font-mono]="row.mono"
                  [class.text-[0.8125rem]]="row.mono"
                  >{{ row.name }}</span
                >
                <span class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] text-pretty">
                  {{ row.kind }}
                  @if (row.usage?.unused && row.mode) {
                    · {{ row.mode }}
                  }
                  @if (row.usage; as usage) {
                    ·
                    <span data-usage [class]="usage.unused ? 'text-warning font-semibold' : ''">{{
                      usage.text + (usage.lastUsedAt ? ',' : '')
                    }}</span>
                    @if (usage.lastUsedAt; as last) {
                      last used <app-time [value]="last" />
                    }
                  }
                </span>
              </span>
              @if (row.usage?.unused ? null : row.mode; as mode) {
                <span
                  class="inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-xs font-semibold"
                  [class]="
                    mode === 'Allowed'
                      ? 'bg-primary/10 text-primary'
                      : 'bg-muted text-muted-foreground'
                  "
                  data-mode
                  >{{ mode }}</span
                >
              }
              @if (row.removal; as removal) {
                <button
                  hlmBtn
                  variant="ghost"
                  size="sm"
                  type="button"
                  class="-me-2 shrink-0"
                  [class]="row.usage?.unused ? 'text-destructive' : 'text-muted-foreground'"
                  [attr.aria-label]="'Remove ' + row.name"
                  [disabled]="busy()"
                  (click)="askRemove(row.name, removal)"
                >
                  @if (row.usage?.unused) {
                    Remove
                  } @else {
                    <ng-icon name="lucideTrash2" aria-hidden="true" />
                  }
                </button>
              }
            </li>
          } @empty {
            <li class="text-muted-foreground py-3 text-[0.8125rem]">
              It gives the agent no tool and no repository.
            </li>
          }
        </ul>
        @if (group.removal; as removal) {
          <button
            hlmBtn
            variant="ghost"
            size="sm"
            type="button"
            class="text-muted-foreground -ms-3"
            [attr.data-remove]="group.key"
            [disabled]="busy()"
            (click)="askRemove(group.name, removal)"
          >
            <ng-icon name="lucideTrash2" aria-hidden="true" />
            Remove all of {{ group.name }}
          </button>
        }
      </app-fold>
    } @empty {
      <p class="text-muted-foreground px-4 py-4 text-sm @2xl:px-4.5" data-testid="reaches-nothing">
        It uses no system: it works only in its workspace, which starts empty.
      </p>
    }
    @if (agent().hosts.length === 0) {
      <p class="text-muted-foreground px-4 py-3 text-[0.8125rem] text-pretty @2xl:px-4.5">
        No network host beyond its systems: a run asks when it needs one.
      </p>
    }

    <app-confirm-dialog
      heading="Remove “{{ pending()?.name }}”?"
      cancelLabel="Keep it"
      confirmLabel="Remove"
      confirmTestId="confirm-removal"
      errorTestId="removal-error"
      [open]="!!pending()"
      [busy]="busy()"
      [error]="removeError()"
      (confirm)="remove()"
      (closed)="pending.set(null)"
    >
      Everyone who uses {{ agent().name }} loses it from their next turn, and so does every trigger.
      Nobody has to accept. Adding it back asks each of them again.
      @if (r) {
        <div confirmDetails class="flex flex-col gap-1.5 text-sm" data-testid="removal-triggers">
          @if (triggers() === 0) {
            <p class="text-muted-foreground">No trigger uses this agent.</p>
          } @else {
            <p class="text-muted-foreground text-[0.8125rem] font-semibold">
              Triggers that use this agent
              <span class="font-mono font-medium">{{ triggers() }}</span>
            </p>
            <ul class="flex flex-col gap-1">
              @for (t of r.triggers; track t.id) {
                <li>
                  <a
                    class="font-medium underline-offset-4 hover:underline"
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
                  {{ r.triggers.length > 0 ? 'and ' : '' }}{{ r.hiddenTriggers }} you don’t see
                </li>
              }
            </ul>
          }
        </div>
      }
    </app-confirm-dialog>
  `,
})
export class AgentAccess {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  readonly companyId = input.required<string>();
  readonly agent = input.required<Agent>();
  /** Something was removed: the agent has a new version, and its page reads it again. */
  readonly changed = output<void>();

  protected readonly wide = mediaQuery(WIDE_SCREEN);
  protected readonly editable = computed(() => canEditAgent(this.agent()));

  /** Read once per agent: a new version of the same agent comes back from the action itself. */
  private readonly reviewed = computed(() => (this.editable() ? this.agent().id : undefined));
  protected readonly reviewRes = resource({
    params: () => this.reviewed(),
    loader: ({ params: agentId }) =>
      this.api.invoke(getAgentAccessReview, { companyId: this.companyId(), agentId }),
  });
  protected readonly review = computed<AccessReview | null>(() =>
    this.reviewRes.hasValue() ? (this.reviewRes.value() ?? null) : null,
  );
  protected readonly groups = computed(() => accessGroups(this.agent(), this.review()));
  protected readonly headline = computed(() => reviewHeadline(this.groups()));
  protected readonly unused = computed(() => this.groups().some((g) => !!g.warning));
  protected readonly triggers = computed(() => {
    const review = this.review();
    return review ? review.triggers.length + review.hiddenTriggers : 0;
  });

  protected readonly marking = signal(false);
  protected readonly removing = signal(false);
  protected readonly busy = computed(() => this.marking() || this.removing());
  protected readonly pending = signal<{
    readonly name: string;
    readonly removal: AccessReviewRemovalRequest;
  } | null>(null);
  protected readonly removeError = signal<string | null>(null);

  protected iconOf(group: AccessGroup): string {
    if (group.key === 'HOSTS') return 'lucideGlobe';
    return group.key === 'REPOSITORIES' ? 'lucideFolderGit2' : 'lucidePlug';
  }

  protected askRemove(name: string, removal: AccessReviewRemovalRequest): void {
    this.removeError.set(null);
    this.pending.set({ name, removal });
  }

  protected async remove(): Promise<void> {
    const pending = this.pending();
    if (!pending || this.busy()) return;
    this.removing.set(true);
    this.removeError.set(null);
    try {
      const review = await this.api.invoke(removeAgentAccess, {
        companyId: this.companyId(),
        agentId: this.agent().id,
        body: pending.removal,
      });
      this.reviewRes.set(review);
      this.pending.set(null);
      this.notify.success(
        `${pending.name} removed`,
        'It is gone for everyone from their next turn.',
      );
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
