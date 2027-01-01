import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import type { SegmentedOption } from '../segmented';

/**
 * One of a few values of a row, as a pill that opens the browser's own list (ADR-0146): what a tool
 * may do, a person's role. The pill shows the value alone, so a long list of rows stays quiet.
 */
@Component({
  selector: 'app-choice-pill',
  imports: [HlmNativeSelectImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block shrink-0', '[attr.data-value]': 'value()' },
  template: `
    <label class="sr-only" [for]="inputId()">{{ label() }}</label>
    <hlm-native-select
      size="sm"
      selectClass="w-auto rounded-full ps-3.5 pe-8 text-[0.8125rem] font-semibold max-md:h-10"
      [selectId]="inputId()"
      [value]="value()"
      [disabled]="disabled()"
      (valueChange)="value.set($event ?? '')"
    >
      @for (option of options(); track option.value) {
        <option
          [value]="option.value"
          [disabled]="!!option.disabled"
          [selected]="option.value === value()"
        >
          {{ option.label }}
        </option>
      }
    </hlm-native-select>
  `,
})
export class ChoicePill {
  readonly options = input.required<readonly SegmentedOption[]>();
  readonly value = model<string>('');
  readonly inputId = input.required<string>();
  /** What is chosen, and of what: "Get an issue on Jira". */
  readonly label = input.required<string>();
  readonly disabled = input(false);
}
