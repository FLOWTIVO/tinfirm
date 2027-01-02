import { booleanAttribute, ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { ROWS } from '../../../shared/place/rows';
import type { Tone } from '../../../shared/place/state-text';

/**
 * A line of a system's Setup: what it is and how it stands; who may change it opens it, for anyone
 * else it only says so.
 */
@Component({
  selector: 'app-setup-row',
  imports: [...ROWS],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    @if (opens()) {
      <button
        app-setting
        type="button"
        [name]="name()"
        [value]="value()"
        [icon]="icon()"
        [tone]="tone()"
        [wrap]="wrap()"
        (click)="picked.emit()"
      ></button>
    } @else {
      <div
        app-setting
        [opens]="false"
        [name]="name()"
        [value]="value()"
        [icon]="icon()"
        [tone]="tone()"
        [wrap]="wrap()"
      ></div>
    }
  `,
})
export class SetupRow {
  readonly name = input.required<string>();
  readonly value = input('');
  /** One the host provides. */
  readonly icon = input.required<string>();
  readonly tone = input<Tone>('muted');
  readonly wrap = input(false, { transform: booleanAttribute });
  readonly opens = input(false, { transform: booleanAttribute });
  readonly picked = output<void>();
}
