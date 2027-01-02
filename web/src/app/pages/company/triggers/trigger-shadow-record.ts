import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { Trigger, TriggerProposalCounts } from '../../../api/generated/models';
import { plural } from '../../../shared/words';

/** What its record says beside "12 of 15": how many nobody marked yet (ADR-0126, decision 9). */
export function proposalRecord(counts: TriggerProposalCounts | null | undefined): string {
  if (!counts || counts.total === 0) return 'It has recorded no proposal yet.';
  const unmarked = counts.total - counts.marked;
  if (counts.marked === 0) {
    return `It recorded ${plural(counts.total, 'proposal')}; none is marked yet.`;
  }
  return unmarked === 0
    ? ''
    : `${plural(unmarked, 'proposal is', 'proposals are')} not marked yet.`;
}

/**
 * A trigger's shadow mode (ADR-0126) above its firings: its record ("12 of 15 proposals were what
 * people then did"), what the mode means, and who ends it. The page's own actions switch it.
 */
@Component({
  selector: 'app-trigger-shadow-record',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block rounded-[14px] px-3.5 py-3 text-sm leading-5',
    role: 'note',
    'data-testid': 'trigger-shadow-card',
    '[class]': "trigger().shadow ? 'bg-primary/10' : 'bg-muted'",
  },
  template: `
    @let t = trigger();
    @if (marked(); as counts) {
      <p data-testid="trigger-shadow-matched">
        <strong class="pe-1 text-lg">{{ counts.matched }} of {{ counts.marked }}</strong>
        <span class="text-muted-foreground">proposals were what people then did</span>
      </p>
      <div class="bg-card my-2 h-1 overflow-hidden rounded-full" aria-hidden="true">
        <div class="bg-primary h-full rounded-full" [style.width.%]="share()"></div>
      </div>
    }
    @if (record(); as text) {
      <p class="font-medium text-pretty" data-testid="trigger-shadow-record">{{ text }}</p>
    }
    <p class="text-pretty" data-testid="trigger-shadow-text">
      @if (t.shadow) {
        It works on live events and writes nothing outside Tinfirm: each write is a proposal in its
        conversation, for you to compare with what people did.
      } @else {
        This is its record from shadow mode, which is off now.
      }
    </p>
    @if (t.proposals) {
      <p
        class="text-muted-foreground pt-1 text-xs text-pretty"
        data-testid="trigger-shadow-record-note"
      >
        Once a conversation’s content is removed, its proposals leave the count.
      </p>
    }
    @if (t.shadow && !t.rights.leavesShadow) {
      <p class="text-muted-foreground pt-1 text-xs" data-testid="shadow-author-only">
        Only {{ t.authorName ?? 'its author' }} takes it out of shadow mode.
      </p>
    }
  `,
})
export class TriggerShadowRecord {
  readonly trigger = input.required<Trigger>();

  protected readonly record = computed(() => proposalRecord(this.trigger().proposals));
  protected readonly marked = computed(() => {
    const counts = this.trigger().proposals;
    return counts && counts.marked > 0 ? counts : null;
  });
  protected readonly share = computed(() => {
    const counts = this.marked();
    return counts ? (100 * counts.matched) / counts.marked : 0;
  });
}
