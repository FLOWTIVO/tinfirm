import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { CopyButton } from '../copy-button';

/**
 * A value to take elsewhere, such as an address or a secret (ADR-0146): in full, to select or to
 * copy with the button at its end. `label` names it for the button, `labelledBy` for the value.
 */
@Component({
  selector: 'app-copy-line',
  imports: [CopyButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'bg-muted/50 flex items-center gap-2 rounded-lg border py-1.5 ps-3 pe-1.5' },
  template: `
    <code
      class="min-w-0 flex-1 font-mono text-[0.8125rem] break-all select-all"
      [attr.aria-labelledby]="labelledBy() || null"
      [attr.data-testid]="testId() || null"
      >{{ value() }}</code
    >
    <app-copy-button [value]="value()" [ariaLabel]="'Copy ' + label()" />
  `,
})
export class CopyLine {
  readonly value = input.required<string>();
  /** "the delivery URL". */
  readonly label = input.required<string>();
  readonly labelledBy = input('');
  readonly testId = input('');
}
