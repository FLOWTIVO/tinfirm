import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';

/**
 * The most runs at a time Tinfirm sets (archived v1 CONVENTIONS §14.8; D12 of the Kubernetes
 * runner analysis).
 */
export const MAX_CAPACITY = 1000;

/**
 * Desired values to offer for a host with this ceiling: 1–16, as a host with Docker allows, and up
 * to the ceiling of a host with a VM per run, which may have more.
 */
export function capacityValues(ceiling: number): readonly number[] {
  const top = Math.min(MAX_CAPACITY, Math.max(16, ceiling));
  return Array.from({ length: top }, (_, i) => i + 1);
}

/**
 * Picks how many runs a host takes at a time: 1–16 (more on a host whose machine allows more), or
 * its machine's own limit (the ceiling, `--max-concurrent-runs`). A value above the ceiling stays
 * possible, since it applies up to the ceiling; the page says so. Emits on every change; the page
 * saves it.
 */
@Component({
  selector: 'app-capacity-select',
  imports: [HlmNativeSelectImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block shrink-0' },
  template: `
    <label class="sr-only" [for]="selectId()">{{ label() }}</label>
    <hlm-native-select
      selectClass="w-auto"
      [selectId]="selectId()"
      [value]="value() === null ? '' : '' + value()"
      (valueChange)="pick($event)"
    >
      <option value="" [selected]="value() === null">Its limit, {{ ceiling() }}</option>
      @for (n of values(); track n) {
        <option [value]="n" [selected]="value() === n">{{ n }}</option>
      }
    </hlm-native-select>
  `,
})
export class CapacitySelect {
  readonly selectId = input.required<string>();
  /** Its name for a screen reader: "Runs at a time on office". */
  readonly label = input.required<string>();
  /** The machine's limit. */
  readonly ceiling = input.required<number>();
  /** The desired value; null uses the machine's limit. */
  readonly value = input<number | null>(null);
  readonly valueChange = output<number | null>();

  protected readonly values = computed(() => capacityValues(this.ceiling()));

  protected pick(raw: string | null | undefined): void {
    const value = raw ? Number(raw) : null;
    if (value !== null && !this.values().includes(value)) return;
    if (value !== this.value()) this.valueChange.emit(value);
  }
}
