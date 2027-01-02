import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { provideIcons } from '@ng-icons/core';
import {
  lucideCircleX,
  lucideHand,
  lucideMessageSquarePlus,
  lucideMessageSquareReply,
  lucideSkipForward,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { continueTriggerRounds, listTriggerFirings } from '../../../api/generated/functions';
import type { TriggerFiring, TriggerFiringOutcome } from '../../../api/generated/models';
import { Notify } from '../../../core/notify';
import { pagedResource } from '../../../core/paged-resource';
import { dayHeading } from '../../../shared/audit-event-view';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { LoadMore } from '../../../shared/load-more';
import { Notice } from '../../../shared/place/notice';
import { ROWS } from '../../../shared/place/rows';
import { type Tone, TONE_TEXT } from '../../../shared/place/state-text';
import { plural } from '../../../shared/words';
import { OUTCOME_LABELS } from './trigger-labels';

const PAGE_SIZE = 20;

/** What fired it, after what it happened to: "SHOP-241 moved to Ready". */
function happened(f: TriggerFiring): string {
  switch (f.event) {
    case 'CREATED':
      return 'created';
    case 'UPDATED':
      return 'changed';
    case 'STATUS_ENTERED':
      return f.value ? `moved to ${f.value}` : 'moved';
    case 'LABEL_ADDED':
      return f.value ? `got the label ${f.value}` : 'got a label';
    case 'LABEL_REMOVED':
      return f.value ? `lost the label ${f.value}` : 'lost a label';
    case 'ASSIGNED':
      return 'assigned';
    case 'MENTIONED':
      return 'mentioned the trigger’s account';
    case 'COMMENTED':
      return 'commented on';
    case 'CHANGE_REQUEST_OPENED':
      return 'opened';
    case 'CHANGE_REQUEST_UPDATED':
      return 'got new commits';
    case 'CLOSED':
      return 'closed';
    default:
      return f.value ?? '';
  }
}

/** A firing's name in the list: "SHOP-241 created", "Run now on SHOP-230", "On schedule". */
export function firingText(f: TriggerFiring): string {
  if (f.manualBy) return f.subjectKey ? `Run now on ${f.subjectKey}` : 'Run now';
  if (f.event === 'SCHEDULE') return 'On schedule';
  const text = [f.subjectKey, happened(f)].filter(Boolean).join(' ') || 'A delivery';
  return f.heardTriggerId
    ? `${text}, by the agent of ${f.heardTriggerName ?? 'another trigger'}`
    : text;
}

const LOOKS: Record<TriggerFiringOutcome, { icon: string; tone: Tone }> = {
  STARTED: { icon: 'lucideMessageSquarePlus', tone: 'good' },
  CONTINUED: { icon: 'lucideMessageSquareReply', tone: 'good' },
  SKIPPED_OPEN: { icon: 'lucideSkipForward', tone: 'muted' },
  SKIPPED_MISSED: { icon: 'lucideSkipForward', tone: 'muted' },
  SKIPPED_CHAIN: { icon: 'lucideSkipForward', tone: 'muted' },
  SKIPPED_RATE: { icon: 'lucideSkipForward', tone: 'muted' },
  SKIPPED_AGENT_PAUSED: { icon: 'lucideSkipForward', tone: 'muted' },
  SKIPPED_ROUNDS: { icon: 'lucideHand', tone: 'muted' },
  FAILED: { icon: 'lucideCircleX', tone: 'fail' },
};

/** The firings of one day, newest first. */
interface FiringDay {
  readonly key: string;
  readonly heading: string;
  readonly firings: readonly TriggerFiring[];
}

/**
 * A trigger's firings by day, newest first (the package 4 contract, §3.11): on which issue and by
 * which event, run now, what came of it (started or continued a conversation, which the row opens, or why it was
 * skipped). A firing that other agents' rounds used up waits for a person, who lets it go on in the
 * notice above the list (ADR-0140).
 */
@Component({
  selector: 'app-trigger-firings',
  imports: [
    NgTemplateOutlet,
    RouterLink,
    HlmButton,
    HlmSpinner,
    ErrorState,
    ListSkeleton,
    LoadMore,
    Notice,
    ...ROWS,
  ],
  providers: [
    provideIcons({
      lucideCircleX,
      lucideHand,
      lucideMessageSquarePlus,
      lucideMessageSquareReply,
      lucideSkipForward,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: '@container block', id: 'firings', tabindex: '-1' },
  template: `
    @for (f of waiting(); track f.id) {
      <div class="px-4 pt-4" [class.pb-4]="$last">
        <app-notice
          tone="human"
          [heading]="'Go on with ' + (f.subjectKey ?? 'it') + '?'"
          [attr.data-waiting]="f.id"
        >
          Two agents answered each other there as often as this trigger allows. It waits for a
          person, as its rule says.
          <button
            noticeAction
            hlmBtn
            size="sm"
            type="button"
            data-testid="go-on"
            [attr.aria-label]="'Let it go on on ' + f.subjectKey"
            [disabled]="goingOn() !== null"
            (click)="goOn(f)"
          >
            @if (goingOn() === f.id) {
              <hlm-spinner aria-hidden="true" />
            }
            Let it go on
          </button>
          @if (f.conversationId; as conversationId) {
            <a
              noticeAction
              hlmBtn
              variant="outline"
              size="sm"
              [routerLink]="['/c', companyId(), 'conversations', conversationId]"
              >Read it first</a
            >
          }
        </app-notice>
      </div>
    }
    @if (firings.firstLoad()) {
      <app-list-skeleton class="block p-4" [rows]="3" />
    } @else if (firings.failed()) {
      <app-error-state
        class="block p-4"
        heading="Couldn't load its firings"
        [error]="firings.error()"
        (retry)="firings.retry()"
      />
    } @else if (firings.empty()) {
      <p class="text-muted-foreground px-4 py-6 text-sm text-pretty" data-testid="firings-empty">
        It has not fired yet. Changes made before it was created or last resumed never fire it.
      </p>
    } @else {
      @for (day of days(); track day.key) {
        <app-row-group [heading]="day.heading">
          @if ($first && openConversations()) {
            <a
              groupAction
              class="text-primary rounded-sm underline-offset-2 hover:underline"
              data-testid="trigger-conversations"
              [routerLink]="['/c', companyId(), 'conversations']"
              [queryParams]="{ triggerId: triggerId() }"
              >{{ plural(openConversations(), 'open conversation') }}</a
            >
          }
          @for (f of day.firings; track f.id) {
            <li [attr.data-firing]="f.id" [attr.data-outcome]="f.outcome">
              <ng-template #inside>
                <app-tile
                  rowLead
                  [icon]="looks[f.outcome].icon"
                  [tone]="toneOf(f) === 'muted' ? undefined : toneOf(f)"
                />
              </ng-template>
              @if (f.conversationId; as conversationId) {
                <a
                  app-row
                  [heading]="firingText(f)"
                  [time]="f.createdAt"
                  [routerLink]="['/c', companyId(), 'conversations', conversationId]"
                >
                  <ng-container rowLead [ngTemplateOutlet]="inside" />
                  <span rowNote [class]="tones[toneOf(f)]">{{ outcomeText(f) }}</span>
                </a>
              } @else {
                <div app-row [heading]="firingText(f)" [time]="f.createdAt">
                  <ng-container rowLead [ngTemplateOutlet]="inside" />
                  <span rowNote [class]="tones[toneOf(f)]">{{ outcomeText(f) }}</span>
                </div>
              }
            </li>
          }
        </app-row-group>
      }
      @if (firings.moreFailed()) {
        <app-error-state
          class="block p-4"
          heading="Couldn't load more"
          [error]="firings.error()"
          (retry)="firings.retry()"
        />
      } @else if (firings.hasMore()) {
        <div class="flex justify-center border-t p-3"><app-load-more [list]="firings" /></div>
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
  /** How many of its conversations are open, for the link above the list. */
  readonly openConversations = input(0);
  /** Rounds that a person let go on: the page reads the trigger again. */
  readonly wentOn = output<TriggerFiring>();

  protected readonly plural = plural;
  protected readonly firingText = firingText;
  protected readonly looks = LOOKS;
  protected readonly tones = TONE_TEXT;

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

  /** Those the reader lets go on. */
  protected readonly waiting = computed(() =>
    this.canRun() ? this.firings.items().filter((f) => f.waitsForPerson) : [],
  );

  protected readonly days = computed<readonly FiringDay[]>(() => {
    const days: { key: string; heading: string; firings: TriggerFiring[] }[] = [];
    for (const f of this.firings.items()) {
      const date = new Date(f.createdAt);
      const key = date.toDateString();
      let day = days.find((d) => d.key === key);
      if (!day) days.push((day = { key, heading: dayHeading(date).label, firings: [] }));
      day.firings.push(f);
    }
    return days;
  });

  /** The firing being let go on; null when none is. */
  protected readonly goingOn = signal<string | null>(null);

  protected toneOf(f: TriggerFiring): Tone {
    return f.waitsForPerson && this.canRun() ? 'human' : LOOKS[f.outcome].tone;
  }

  protected outcomeText(f: TriggerFiring): string {
    const outcome =
      f.outcome === 'SKIPPED_ROUNDS' && !f.waitsForPerson
        ? 'Waited for a person'
        : OUTCOME_LABELS[f.outcome];
    return [
      f.reason ? `${outcome}: ${f.reason}` : outcome,
      ...(f.chainDepth > 0 ? [`chain ${f.chainDepth} of 3`] : []),
    ].join(' · ');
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
}
