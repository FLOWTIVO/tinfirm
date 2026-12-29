import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideBot,
  lucideChevronRight,
  lucideCircleAlert,
  lucideCircleCheck,
  lucideCircleX,
  lucidePlug,
  lucideUserRoundKey,
  lucideZap,
} from '@ng-icons/lucide';
import type { Draft } from '../../../api/generated/models';
import { Time } from '../../../shared/time';
import { DRAFT_KIND_ICONS, DRAFT_KIND_LABELS, lostDependencies, waitsFor } from './drafts';

/**
 * One draft in a list, in two lines: its title, what it makes or changes, and what it waits for or
 * what came of it. The place that lists it makes it a link or a button that opens its review.
 */
@Component({
  selector: 'app-draft-line',
  imports: [NgIcon, Time],
  providers: [
    provideIcons({
      lucideBot,
      lucideChevronRight,
      lucideCircleAlert,
      lucideCircleCheck,
      lucideCircleX,
      lucidePlug,
      lucideUserRoundKey,
      lucideZap,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-w-0 flex-1 items-center gap-3 text-start' },
  template: `
    @let d = draft();
    <span
      class="bg-secondary text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-[10px]"
      aria-hidden="true"
    >
      <ng-icon size="16" [name]="icon()" />
    </span>
    <span class="flex min-w-0 flex-1 flex-col">
      <span
        class="truncate text-sm leading-snug font-semibold"
        [class.text-muted-foreground]="d.state !== 'PROPOSED'"
        >{{ d.title }}</span
      >
      <span class="text-muted-foreground truncate text-xs leading-normal">
        {{ label() }}
        @if (d.state === 'PROPOSED' && after(); as text) {
          · {{ text }}
        } @else if (d.decidedAt) {
          · <app-time [value]="d.decidedAt" />
        }
      </span>
    </span>
    @switch (d.state) {
      @case ('APPLIED') {
        <ng-icon name="lucideCircleCheck" class="text-success shrink-0" aria-hidden="true" />
        <span class="sr-only" data-testid="draft-applied">Applied</span>
      }
      @case ('DISCARDED') {
        <ng-icon name="lucideCircleX" class="text-muted-foreground shrink-0" aria-hidden="true" />
        <span class="sr-only" data-testid="draft-discarded">Discarded</span>
      }
      @default {
        @if (failed()) {
          <ng-icon name="lucideCircleAlert" class="text-destructive shrink-0" aria-hidden="true" />
          <span class="sr-only">Refused: open it to see why</span>
        } @else {
          <ng-icon
            name="lucideChevronRight"
            class="text-muted-foreground shrink-0"
            aria-hidden="true"
          />
        }
      }
    }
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
