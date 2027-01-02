import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { HlmTextarea } from '@spartan-ng/helm/textarea';
import { ErrorAlert } from './error-alert';
import { Field } from './place/field';
import { PANEL } from './place/panel';

/**
 * A step that asks why (the package 6 contract, §5.4): stopping every agent, pausing a system,
 * suspending a member, setting a legal hold. The reason stays on the switch's row and never enters
 * the audit chain, which the note says. Whatever else the choice needs (a list, a checkbox) comes as
 * content before the reason, or after it with `afterReason`.
 */
@Component({
  selector: 'app-reason-dialog',
  imports: [ErrorAlert, Field, HlmButton, HlmSpinner, HlmTextarea, PANEL],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      width="narrow"
      [heading]="heading()"
      [description]="description() || undefined"
      [open]="open()"
      [testId]="testId()"
      (closed)="closed.emit()"
    >
      <form
        class="flex flex-col gap-4"
        novalidate
        [id]="testId() + '-form'"
        (submit)="$event.preventDefault(); go()"
      >
        <ng-content />
        <app-field
          [for]="testId() + '-reason'"
          [label]="label()"
          [hint]="(required() ? '' : 'Optional. ') + note()"
        >
          <textarea
            hlmTextarea
            rows="2"
            class="min-h-16"
            [attr.maxlength]="maxLength()"
            [attr.aria-required]="required() || null"
            [placeholder]="placeholder()"
            [id]="testId() + '-reason'"
            [value]="reason()"
            (input)="reason.set($any($event.target).value)"
          ></textarea>
        </app-field>
        <ng-content select="[afterReason]" />
        <app-error-alert [message]="error()" />
      </form>
      <button
        panelFoot
        hlmBtn
        variant="outline"
        type="button"
        class="max-md:flex-1"
        [disabled]="busy()"
        (click)="closed.emit()"
      >
        Cancel
      </button>
      <button
        panelFoot
        hlmBtn
        type="submit"
        class="max-md:flex-1"
        [attr.form]="testId() + '-form'"
        [variant]="destructive() ? 'destructive' : 'default'"
        [attr.data-testid]="testId() + '-confirm'"
        [disabled]="busy() || !valid()"
      >
        @if (busy()) {
          <hlm-spinner aria-hidden="true" />
        }
        {{ confirmLabel() }}
      </button>
    </app-panel>
  `,
})
export class ReasonDialog {
  readonly open = input(false);
  readonly heading = input.required<string>();
  readonly description = input<string>('');
  readonly label = input('Why');
  readonly placeholder = input('');
  readonly confirmLabel = input.required<string>();
  readonly destructive = input(true);
  readonly required = input(true);
  readonly busy = input(false);
  readonly error = input<string | null>(null);
  /** The dialog's `data-testid`, and the prefix of its controls' ids. */
  readonly testId = input('reason-dialog');
  /** Where the reason is kept, said under the field. */
  readonly note = input('Kept with the switch, never in the audit log.');
  readonly maxLength = input(500);

  readonly confirm = output<string>();
  readonly closed = output<void>();

  /** Empty again each time the dialog opens. */
  protected readonly reason = linkedSignal({ source: this.open, computation: () => '' });
  protected readonly valid = computed(() => !this.required() || this.reason().trim().length > 0);

  protected go(): void {
    if (this.valid() && !this.busy()) this.confirm.emit(this.reason().trim());
  }
}
