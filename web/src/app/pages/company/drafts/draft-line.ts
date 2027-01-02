import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { provideIcons } from '@ng-icons/core';
import { lucideBot, lucidePlug, lucideUserRoundKey, lucideZap } from '@ng-icons/lucide';
import type { Draft } from '../../../api/generated/models';
import { StateText } from '../../../shared/place/state-text';
import { Tile } from '../../../shared/place/tile';
import { Time } from '../../../shared/time';
import { DRAFT_KIND_ICONS, DRAFT_KIND_LABELS, lostDependencies, waitsFor } from './drafts';

/**
 * One draft in a list: its title, and under it what it makes or changes and what it waits for, or
 * what came of it. The place that lists it makes it a link or a button that opens its review.
 */
@Component({
  selector: 'app-draft-line',
  imports: [StateText, Tile, Time],
  providers: [provideIcons({ lucideBot, lucidePlug, lucideUserRoundKey, lucideZap })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-w-0 flex-1 items-center gap-3 text-start' },
  template: `
    @let d = draft();
    <app-tile [icon]="icon()" [off]="d.state !== 'PROPOSED'" />
    <span class="flex min-w-0 flex-1 flex-col">
      <span
        class="line-clamp-2 text-[0.9375rem] leading-5 font-semibold wrap-anywhere"
        [class.text-muted-foreground]="d.state !== 'PROPOSED'"
        >{{ d.title }}</span
      >
      <span
        class="text-muted-foreground line-clamp-2 pt-0.5 text-[0.8125rem] leading-[1.125rem] wrap-anywhere"
      >
        @switch (d.state) {
          @case ('APPLIED') {
            <app-state tone="good" data-testid="draft-applied">Applied</app-state>
            <app-time [value]="d.decidedAt ?? d.createdAt" />
          }
          @case ('DISCARDED') {
            <app-state data-testid="draft-discarded">Discarded</app-state>
            <app-time [value]="d.decidedAt ?? d.createdAt" />
          }
          @default {
            @if (failed()) {
              <app-state tone="fail">Refused</app-state> open it to see why
            } @else {
              {{ label() }}{{ after() ? ', ' + after() : '' }}
            }
          }
        }
      </span>
    </span>
  `,
})
export class DraftLine {
  readonly draft = input.required<Draft>();
  /** Every draft of the place, for what this one waits for. */
  readonly drafts = input.required<readonly Draft[]>();
  /** Its last Apply was refused. */
  readonly failed = input(false);

  protected readonly icon = computed(() => DRAFT_KIND_ICONS[this.draft().kind]);
  protected readonly label = computed(() => DRAFT_KIND_LABELS[this.draft().kind]);
  protected readonly after = computed(() => {
    const lost = lostDependencies(this.draft(), this.drafts());
    if (lost.length > 0) return `needs “${lost[0]}”, which was discarded`;
    const waits = waitsFor(this.draft(), this.drafts());
    return waits.length > 0 ? `after “${waits[0].title}”` : null;
  });
}
