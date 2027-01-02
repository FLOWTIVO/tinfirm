import { booleanAttribute, ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { HlmSwitchImports } from '@spartan-ng/helm/switch';
import { Setting } from './rows';

/**
 * A line of settings with a switch at its end, which the whole line turns: its name, one line of
 * what it does, led by its state where it has one (`switchNote`). The host keeps the value: what it
 * asks before a switch turns, and when it saves.
 */
@Component({
  selector: 'app-switch-row',
  imports: [HlmSwitchImports, Setting],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <label
      app-setting
      wrap
      [class]="disabled() ? 'cursor-not-allowed' : 'hover:bg-accent/50 cursor-pointer'"
      [for]="inputId()"
      [name]="name()"
      [opens]="false"
    >
      <span settingValue [id]="inputId() + '-note'"
        ><ng-content select="[switchNote]" />{{ note() }}</span
      >
      <hlm-switch
        settingEnd
        class="max-md:origin-right max-md:scale-125"
        [inputId]="inputId()"
        [aria-label]="label() || name()"
        [aria-describedby]="inputId() + '-note'"
        [checked]="on()"
        [disabled]="disabled()"
        (checkedChange)="turned.emit($event)"
      />
    </label>
  `,
})
export class SwitchRow {
  readonly inputId = input.required<string>();
  readonly name = input.required<string>();
  /** The switch's name to a screen reader, where the line's own says too little. */
  readonly label = input('');
  readonly note = input('');
  readonly on = input.required<boolean>();
  readonly disabled = input(false, { transform: booleanAttribute });
  readonly turned = output<boolean>();
}
