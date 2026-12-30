import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { continueTriggerRounds, listTriggerFirings } from '../../../api/generated/functions';
import type { TriggerFiring } from '../../../api/generated/models';
import { Notify } from '../../../core/notify';
import { pagedResource } from '../../../core/paged-resource';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { Time } from '../../../shared/time';
import { EVENT_LABELS, fired, OUTCOME_LABELS } from './trigger-labels';

const PAGE_SIZE = 20;

/**
 * A trigger's firings, newest first (the package 4 contract, §3.11): when, on which issue and by
 * which event, run now by whom, what came of it (started or continued a conversation, or why it
 * was skipped), with a link to the conversation and its turn. A firing that other agents' rounds used up
 * waits for a person, who lets it go on here (ADR-0140).
 */
@Component({
  selector: 'app-trigger-firings',
  imports: [RouterLink, HlmButton, HlmSpinner, ErrorState, ListSkeleton, Time],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-3' },
  template: `
    @if (firings.firstLoad()) {
      <app-list-skeleton [rows]="2" />
    } @else if (firings.failed()) {
      <app-error-state
        [error]="firings.error()"
        heading="Couldn't load its firings"
        (retry)="firings.retry()"
      />
    } @else if (firings.empty()) {
      <p class="text-muted-foreground text-sm" data-testid="firings-empty">
        It has not fired yet. Changes made before it was created or last resumed never fire it.
      </p>
    } @else {
      <ul class="flex flex-col divide-y rounded-lg border" aria-label="Firings">
        @for (f of firings.items(); track f.id) {
          <li
            class="flex min-w-0 flex-col gap-1 px-3 py-2.5 text-sm sm:flex-row sm:items-baseline sm:gap-3"
            [attr.data-firing]="f.id"
            [attr.data-outcome]="f.outcome"
          >
            <span class="text-muted-foreground shrink-0 text-xs sm:w-28">
              <app-time [value]="f.createdAt" />
            </span>
            <span class="flex min-w-0 flex-1 flex-col gap-0.5">
              <span class="break-words">
                @if (f.subjectKey) {
                  <span class="font-mono text-xs font-semibold">{{ f.subjectKey }}</span> ·
                }
                {{ firedBy(f) }}
                @if (f.value) {
                  <span class="text-muted-foreground">({{ f.value }})</span>
                }
              </span>
              <span
                class="text-xs"
                [class]="
                  f.waitsForPerson
                    ? 'text-human'
                    : isFired(f)
                      ? 'text-success'
                      : f.outcome === 'FAILED'
                        ? 'text-destructive'
                        : 'text-muted-foreground'
                "
              >
                {{ outcomeText(f) }}{{ f.reason ? ': ' + f.reason : '' }}
                @if (f.chainDepth > 0) {
                  · chain {{ f.chainDepth }} of 3
                }
              </span>
            </span>
            @if (f.waitsForPerson && canRun()) {
              <button
                hlmBtn
                size="sm"
                type="button"
                class="shrink-0 self-start sm:self-center"
                [disabled]="goingOn() !== null"
                [attr.aria-label]="'Let it go on on ' + f.subjectKey"
                data-testid="go-on"
                (click)="goOn(f)"
              >
                @if (goingOn() === f.id) {
                  <hlm-spinner aria-hidden="true" />
                }
                Let it go on
              </button>
            }
            @if (f.conversationId) {
              <a
                class="text-primary shrink-0 text-xs font-semibold underline-offset-2 hover:underline"
                [routerLink]="['/c', companyId(), 'conversations', f.conversationId]"
                >Conversation</a
              >
            }
          </li>
        }
      </ul>
      @if (firings.moreFailed()) {
        <app-error-state
          [error]="firings.error()"
          heading="Couldn't load more"
          (retry)="firings.retry()"
        />
      } @else if (firings.hasMore()) {
        <button
          hlmBtn
          variant="outline"
          size="sm"
          type="button"
          class="self-center"
          [disabled]="firings.loadingMore()"
          (click)="firings.loadMore()"
        >
          @if (firings.loadingMore()) {
            <hlm-spinner aria-hidden="true" />
          }
          Load more
        </button>
      }
    }
  `,
})
export class TriggerFirings {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  readonly companyId = input.required<string>();
  readonly triggerId = input.required<string>();
  /** Changes on each firing the page knows of (run now), which reads the list again. */
  readonly revision = input(0);
  /** Whether the reader may run it, and so let rounds that are used up go on (ADR-0140). */
  readonly canRun = input(false);
  /** Rounds that a person let go on: the page reads the trigger again. */
  readonly wentOn = output<TriggerFiring>();

  protected readonly eventLabels = EVENT_LABELS;
  protected readonly outcomeLabels = OUTCOME_LABELS;

  protected readonly firings = pagedResource<
    TriggerFiring,
    { companyId: string; triggerId: string; revision: number }
  >({
    params: () => ({
      companyId: this.companyId(),
      triggerId: this.triggerId(),
      revision: this.revision(),
    }),
    load: ({ companyId, triggerId }, cursor) =>
      this.api.invoke(listTriggerFirings, { companyId, triggerId, limit: PAGE_SIZE, cursor }),
  });

  /** The firing being let go on; null when none is. */
  protected readonly goingOn = signal<string | null>(null);

  protected firedBy(f: TriggerFiring): string {
    if (f.manualBy) return 'Run now';
    if (!f.heardTriggerId) return EVENT_LABELS[f.event];
    return `${EVENT_LABELS[f.event]}, by the agent of ${f.heardTriggerName ?? 'another trigger'}`;
  }

  protected outcomeText(f: TriggerFiring): string {
    return f.outcome === 'SKIPPED_ROUNDS' && !f.waitsForPerson
      ? 'Waited for a person'
      : OUTCOME_LABELS[f.outcome];
  }

  protected async goOn(f: TriggerFiring): Promise<void> {
    if (this.goingOn()) return;
    this.goingOn.set(f.id);
    try {
      const firing = await this.api.invoke(continueTriggerRounds, {
        companyId: this.companyId(),
        triggerId: this.triggerId(),
        firingId: f.id,
      });
      this.notify.success(`It goes on with ${f.subjectKey ?? 'its work'}.`);
      this.wentOn.emit(firing);
    } catch (error) {
      this.notify.error('Couldn’t let it go on', error);
      // Someone else let it go on, or it cannot any more: the list says what holds now.
      this.firings.retry();
    } finally {
      this.goingOn.set(null);
    }
  }

  protected isFired(f: TriggerFiring): boolean {
    return fired(f.outcome);
  }
}
