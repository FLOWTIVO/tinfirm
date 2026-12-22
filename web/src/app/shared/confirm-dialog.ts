import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleAlert } from '@ng-icons/lucide';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmAlertDialogImports } from '@spartan-ng/helm/alert-dialog';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { problemMessage } from '../api/problem';

/**
 * The question before a step that takes something away or cannot be undone: its heading, what the
 * step does (the content), and Cancel beside the button that goes on. While the step runs, both
 * buttons wait; a refusal stands above them and the dialog stays open. What else the choice needs
 * (a list, a checkbox) is content marked `confirmDetails`, under the description; a heading with
 * more than words is content marked `confirmHeading`, and an icon on the button `confirmIcon`. A
 * step that asks why has its own dialog, `app-reason-dialog`.
 */
@Component({
  selector: 'app-confirm-dialog',
  imports: [HlmAlertImports, HlmAlertDialogImports, HlmSpinner, NgIcon],
  viewProviders: [provideIcons({ lucideCircleAlert })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <hlm-alert-dialog [state]="open() ? 'open' : 'closed'" (closed)="closed.emit()">
      <hlm-alert-dialog-content
        *hlmAlertDialogPortal="let ctx"
        [class]="wide() ? 'sm:max-w-lg' : ''"
        [attr.data-testid]="testId()"
      >
        <hlm-alert-dialog-header>
          <h2 hlmAlertDialogTitle class="wrap-anywhere">
            <ng-content select="[confirmHeading]">{{ heading() }}</ng-content>
          </h2>
          <p hlmAlertDialogDescription><ng-content /></p>
        </hlm-alert-dialog-header>
        <ng-content select="[confirmDetails]" />
        @if (error(); as message) {
          <div hlmAlert variant="destructive" [attr.data-testid]="errorTestId()">
            <ng-icon name="lucideCircleAlert" aria-hidden="true" />
            <p hlmAlertDescription>{{ message }}</p>
          </div>
        }
        <hlm-alert-dialog-footer>
          <button hlmAlertDialogCancel [disabled]="busy()">{{ cancelLabel() }}</button>
          <button
            hlmAlertDialogAction
            [variant]="destructive() ? 'destructive' : 'default'"
            [attr.data-testid]="confirmTestId()"
            [disabled]="busy() || blocked()"
            (click)="confirm.emit()"
          >
            @if (busy()) {
              <hlm-spinner aria-hidden="true" />
            } @else {
              <ng-content select="[confirmIcon]" />
            }
            {{ confirmLabel() }}
          </button>
        </hlm-alert-dialog-footer>
      </hlm-alert-dialog-content>
    </hlm-alert-dialog>
  `,
})
export class ConfirmDialog {
  readonly open = input.required<boolean>();
  readonly heading = input('');
  readonly confirmLabel = input.required<string>();
  readonly cancelLabel = input('Cancel');
  readonly destructive = input(true);
  readonly busy = input(false);
  /** Whether the step cannot be taken now, though nothing runs. */
  readonly blocked = input(false);
  /** Why the step was refused. */
  readonly error = input<string | null>(null);
  readonly wide = input(false);
  /** The `data-testid` of the dialog, of its button that goes on and of its refusal. */
  readonly testId = input<string>();
  readonly confirmTestId = input<string>();
  readonly errorTestId = input<string>();

  readonly confirm = output<void>();
  readonly closed = output<void>();
}

/**
 * What a page asks to confirm, one thing at a time, and how the step goes: the state that
 * `app-confirm-dialog` shows.
 */
export class Confirmation<T> {
  /** What the question is about; kept once the dialog closes, for its words while it fades. */
  readonly subject = signal<T | null>(null);
  readonly open = signal(false);
  readonly busy = signal(false);
  /** Why the step was refused. */
  readonly error = signal<string | null>(null);

  ask(subject: T): void {
    this.subject.set(subject);
    this.error.set(null);
    this.open.set(true);
  }

  close(): void {
    this.open.set(false);
  }

  /**
   * Takes the step, never twice at once. Done, it closes the dialog and gives what it was about;
   * refused, it says why (`refusal`: the page's own words by code, or for the error) and gives null.
   */
  async run(
    step: (subject: T) => Promise<unknown>,
    refusal?: Record<string, string> | ((error: unknown, subject: T) => string),
  ): Promise<T | null> {
    const subject = this.subject();
    if (subject === null || this.busy()) return null;
    this.busy.set(true);
    this.error.set(null);
    try {
      await step(subject);
      this.open.set(false);
      return subject;
    } catch (error) {
      this.error.set(
        typeof refusal === 'function' ? refusal(error, subject) : problemMessage(error, refusal),
      );
      return null;
    } finally {
      this.busy.set(false);
    }
  }
}
