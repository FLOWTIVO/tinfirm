import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  model,
  output,
  viewChild,
} from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import type { ExternalSystem } from '../../../api/generated/models';
import { PANEL } from '../../../shared/place/panel';
import { SystemForm } from './system-form';

/** Changes a system: its form (`app-system-form`) over the page. The host gets the saved system. */
@Component({
  selector: 'app-system-dialog',
  imports: [HlmButton, HlmSpinner, SystemForm, ...PANEL],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      testId="system-dialog"
      [open]="open()"
      [heading]="'Change ' + system().name"
      (closed)="open.set(false)"
    >
      @if (open()) {
        <app-system-form [system]="system()" (saved)="open.set(false); saved.emit($event)" />
      }
      <button
        panelFoot
        hlmBtn
        variant="outline"
        type="button"
        class="max-md:flex-1"
        (click)="open.set(false)"
      >
        Cancel
      </button>
      <button
        panelFoot
        hlmBtn
        type="submit"
        form="system-form"
        class="max-md:flex-1"
        data-testid="system-save"
        [disabled]="busy()"
      >
        @if (busy()) {
          <hlm-spinner aria-hidden="true" />
        }
        Save
      </button>
    </app-panel>
  `,
})
export class SystemDialog {
  readonly open = model(false);
  readonly system = input.required<ExternalSystem>();
  readonly saved = output<ExternalSystem>();

  private readonly fields = viewChild(SystemForm);
  protected readonly busy = computed(() => this.fields()?.busy() ?? false);
}
