import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** What a state means to the reader: `human` only where they must act (the Scarce Orange Rule). */
export type Tone = 'human' | 'agent' | 'good' | 'fail' | 'warn' | 'muted';

/** The text colour of each tone. */
export const TONE_TEXT: Record<Tone, string> = {
  human: 'text-human',
  agent: 'text-primary',
  good: 'text-success',
  fail: 'text-destructive',
  warn: 'text-warning',
  muted: 'text-muted-foreground',
};

/** The soft ground of each tone, for a tile, a pill or a notice. */
export const TONE_GROUND: Record<Tone, string> = {
  human: 'bg-human-soft',
  agent: 'bg-primary/10',
  good: 'bg-success/10',
  fail: 'bg-destructive/10',
  warn: 'bg-warning/10',
  muted: 'bg-muted',
};

/** A state in a few words with a dot in its colour: the start of a row's last line, or under a title. */
@Component({
  selector: 'app-state',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'shrink-0 font-semibold whitespace-nowrap',
    '[class]': 'text[tone()]',
    '[attr.data-tone]': 'tone()',
  },
  template: `<span
      class="me-1.5 inline-block size-[7px] rounded-full bg-current align-[1px]"
      aria-hidden="true"
    ></span
    ><ng-content />`,
})
export class StateText {
  readonly tone = input<Tone>('muted');
  protected readonly text = TONE_TEXT;
}
