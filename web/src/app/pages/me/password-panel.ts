import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import {
  form,
  FormField,
  maxLength,
  minLength,
  required,
  submit,
  validate,
} from '@angular/forms/signals';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../api/generated/api';
import { changeOwnPassword } from '../../api/generated/functions';
import { mapSubmissionError } from '../../api/problem';
import { Notify } from '../../core/notify';
import { ErrorAlert } from '../../shared/error-alert';
import { shownError } from '../../shared/forms';
import { Field } from '../../shared/place/field';
import { PANEL } from '../../shared/place/panel';

const EMPTY = { currentPassword: '', newPassword: '', confirmPassword: '' };

/**
 * A new password for a user who signs in with one: the current one, the new one twice. Their other
 * sessions end, and their access tokens and connected apps are revoked, which it says before.
 */
@Component({
  selector: 'app-password-panel',
  imports: [ErrorAlert, Field, FormField, HlmButton, HlmInput, HlmSpinner, PANEL],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      width="narrow"
      heading="Change your password"
      testId="password-panel"
      [open]="open()"
      (closed)="closed.emit()"
    >
      <form id="password-form" class="flex flex-col gap-4" novalidate (submit)="onSubmit($event)">
        <!-- For password managers: whose password it is. -->
        <input
          type="text"
          class="hidden"
          autocomplete="username"
          readonly
          aria-hidden="true"
          tabindex="-1"
          [value]="email()"
        />
        <app-error-alert [message]="formError()" />
        <app-field
          for="current-password"
          label="Current password"
          [error]="shownError(passwordForm.currentPassword)"
        >
          <input
            hlmInput
            id="current-password"
            type="password"
            autocomplete="current-password"
            [formField]="passwordForm.currentPassword"
          />
        </app-field>
        <app-field
          for="new-password"
          label="New password"
          hint="At least 12 characters. A passphrase works well."
          [error]="shownError(passwordForm.newPassword)"
        >
          <input
            hlmInput
            id="new-password"
            type="password"
            autocomplete="new-password"
            [formField]="passwordForm.newPassword"
          />
        </app-field>
        <app-field
          for="confirm-password"
          label="The new one again"
          [error]="shownError(passwordForm.confirmPassword)"
        >
          <input
            hlmInput
            id="confirm-password"
            type="password"
            autocomplete="new-password"
            [formField]="passwordForm.confirmPassword"
          />
        </app-field>
        <p class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem]">
          Your other devices are signed out. Your tokens and connected apps stop.
        </p>
      </form>
      <div panelFoot class="contents">
        <button hlmBtn variant="ghost" type="button" class="max-md:hidden" (click)="closed.emit()">
          Cancel
        </button>
        <button
          hlmBtn
          type="submit"
          form="password-form"
          class="max-md:flex-1"
          data-testid="change-password"
          [disabled]="passwordForm().submitting()"
        >
          @if (passwordForm().submitting()) {
            <hlm-spinner aria-hidden="true" />
          }
          Change it
        </button>
      </div>
    </app-panel>
  `,
})
export class PasswordPanel {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  readonly open = input.required<boolean>();
  readonly email = input.required<string>();
  readonly closed = output<void>();
  /** Changed: what acted as the reader no longer does. */
  readonly changed = output<void>();

  protected readonly shownError = shownError;
  protected readonly model = signal({ ...EMPTY });
  protected readonly passwordForm = form(this.model, (path) => {
    required(path.currentPassword, { message: 'Enter your current password.' });
    maxLength(path.currentPassword, 1024);
    required(path.newPassword, { message: 'Enter a new password.' });
    minLength(path.newPassword, 12, { message: 'Use at least 12 characters.' });
    maxLength(path.newPassword, 1024, { message: 'At most 1024 characters.' });
    validate(path.newPassword, ({ value, valueOf }) =>
      value() && value() === valueOf(path.currentPassword)
        ? { kind: 'same', message: 'Choose a password that differs from the current one.' }
        : undefined,
    );
    required(path.confirmPassword, { message: 'Repeat the new password.' });
    validate(path.confirmPassword, ({ value, valueOf }) =>
      value() && value() !== valueOf(path.newPassword)
        ? { kind: 'mismatch', message: 'The passwords don’t match.' }
        : undefined,
    );
  });
  protected readonly formError = signal<string | null>(null);

  constructor() {
    // Nothing typed is kept, neither while it is closed nor for the next time.
    effect(() => {
      this.open();
      untracked(() => {
        this.model.set({ ...EMPTY });
        this.passwordForm().reset();
        this.formError.set(null);
      });
    });
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    this.formError.set(null);
    void submit(this.passwordForm, async () => {
      const { currentPassword, newPassword } = this.model();
      try {
        await this.api.invoke(changeOwnPassword, { body: { currentPassword, newPassword } });
        this.notify.success(
          'Password changed',
          'Your other sessions were signed out, and your access tokens and connected apps revoked.',
        );
        this.changed.emit();
        this.closed.emit();
        return undefined;
      } catch (error) {
        const failure = mapSubmissionError(this.passwordForm, error, {
          codeFields: { WRONG_PASSWORD: 'currentPassword' },
        });
        this.formError.set(failure.message);
        return failure.fieldErrors;
      }
    });
  }
}
