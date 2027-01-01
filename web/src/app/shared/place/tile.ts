import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import { NgIcon } from '@ng-icons/core';
import { initials } from '../forms';
import { type Tone, TONE_GROUND, TONE_TEXT } from './state-text';

/**
 * The square at the start of a row: an agent's initials on green (`agent`), a person's in a soft
 * circle (`person`), or the icon of any other thing (`icon`, one the host provides).
 */
@Component({
  selector: 'app-tile',
  imports: [NgIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex shrink-0 items-center justify-center text-[0.8125rem] font-semibold select-none',
    'aria-hidden': 'true',
    '[class]': 'look()',
  },
  template: `
    @if (icon(); as name) {
      <ng-icon class="text-lg" [name]="name" />
    } @else {
      {{ letters() }}
    }
  `,
})
export class Tile {
  readonly agent = input<string>();
  readonly person = input<string>();
  readonly icon = input<string>();
  readonly tone = input<Tone>();
  /** Of something that is off: a paused agent, a suspended person. */
  readonly off = input(false, { transform: booleanAttribute });
  readonly small = input(false, { transform: booleanAttribute });

  protected readonly letters = computed(() => initials(this.agent() ?? this.person() ?? ''));
  protected readonly look = computed(() => {
    const size = this.small() ? 'size-8' : 'size-9';
    if (this.person()) return `${size} rounded-full bg-secondary`;
    const tone = this.tone();
    if (tone) return `${size} rounded-[10px] ${TONE_GROUND[tone]} ${TONE_TEXT[tone]}`;
    return this.agent() && !this.off()
      ? `${size} rounded-[10px] bg-primary text-primary-foreground`
      : `${size} rounded-[10px] bg-secondary ${this.off() ? 'text-muted-foreground' : ''}`;
  });
}
