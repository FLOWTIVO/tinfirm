import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideCircleAlert,
  lucideCircleCheck,
  lucideCircleX,
  lucideInfo,
  lucideTriangleAlert,
} from '@ng-icons/lucide';
import { type Tone, TONE_GROUND, TONE_TEXT } from './state-text';

const ICONS: Record<Tone, string> = {
  human: 'lucideCircleAlert',
  agent: 'lucideInfo',
  good: 'lucideCircleCheck',
  fail: 'lucideCircleX',
  warn: 'lucideTriangleAlert',
  muted: 'lucideInfo',
};

/**
 * A tinted box for what must be read before the rest: in orange only what the reader must act on.
 * Its heading, its words, and what to do about it (`noticeAction`) at its end.
 */
@Component({
  selector: 'app-notice',
  imports: [NgIcon],
  providers: [
    provideIcons({
      lucideCircleAlert,
      lucideCircleCheck,
      lucideCircleX,
      lucideInfo,
      lucideTriangleAlert,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'flex flex-wrap items-start gap-x-3 gap-y-2.5 rounded-[14px] px-3.5 py-3 text-sm leading-5',
    role: 'note',
    '[class]': 'ground()',
    '[attr.data-tone]': 'tone()',
  },
  template: `
    <ng-icon class="mt-px shrink-0 text-lg" aria-hidden="true" [class]="ink()" [name]="icon()" />
    <div class="min-w-0 text-pretty" [class]="brief() ? 'flex-[1_1_9rem]' : 'flex-[1_1_14rem]'">
      @if (heading(); as text) {
        <p class="font-semibold">{{ text }}</p>
      }
      <ng-content />
    </div>
    <div class="flex shrink-0 flex-wrap gap-2 empty:hidden">
      <ng-content select="[noticeAction]" />
    </div>
  `,
})
export class Notice {
  readonly tone = input<Tone>('muted');
  readonly heading = input('');
  /** A few words: what to do about it stays beside them on a phone. */
  readonly brief = input(false, { transform: booleanAttribute });
  protected readonly icon = computed(() => ICONS[this.tone()]);
  protected readonly ground = computed(() => TONE_GROUND[this.tone()]);
  protected readonly ink = computed(() => TONE_TEXT[this.tone()]);
}
