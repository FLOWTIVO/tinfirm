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
import { Api } from '../../../api/generated/api';
import { setUserPassword } from '../../../api/generated/functions';
import type { User } from '../../../api/generated/models';
import { mapSubmissionError } from '../../../api/problem';
import { Notify } from '../../../core/notify';
import { ErrorAlert } from '../../../shared/error-alert';
import { shownError } from '../../../shared/forms';
import { Field } from '../../../shared/place/field';
import { PANEL } from '../../../shared/place/panel';

const EMPTY = { newPassword: '', confirmPassword: '' };

/** A new password that an instance admin sets for a user who signs in with one. */
@Component({
  selector: 'app-user-password-panel',
  imports: [ErrorAlert, Field, FormField, HlmButton, HlmInput, HlmSpinner, PANEL],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      width="narrow"
      testId="user-password-panel"
      [heading]="'New password for ' + user()?.displayName"
      [open]="open()"
      (closed)="closed.emit()"
    >
      <form
        id="user-password-form"
        class="flex flex-col gap-4"
        novalidate
        (submit)="onSubmit($event)"
      >
        <app-error-alert [message]="error()" />
        <app-field
          for="set-password"
          label="Password"
          hint="At least 12 characters. They are signed out everywhere, and their tokens and connected apps stop. Give it to them yourself."
          [error]="shownError(passwordForm.newPassword)"
        >
          <input
            hlmInput
            id="set-password"
            type="password"
            autocomplete="new-password"
            [formField]="passwordForm.newPassword"
          />
        </app-field>
        <app-field
          for="set-password-confirm"
          label="Once more"
          [error]="shownError(passwordForm.confirmPassword)"
        >
          <input
            hlmInput
            id="set-password-confirm"
            type="password"
            autocomplete="new-password"
            [formField]="passwordForm.confirmPassword"
          />
        </app-field>
      </form>
      <div panelFoot class="contents">
        <button hlmBtn variant="ghost" type="button" class="max-md:hidden" (click)="closed.emit()">
          Cancel
        </button>
        <button
          hlmBtn
          type="submit"
          form="user-password-form"
          class="max-md:flex-1"
          data-testid="confirm-password"
          [disabled]="passwordForm().submitting()"
        >
          @if (passwordForm().submitting()) {
            <hlm-spinner aria-hidden="true" />
          }
          Set it
        </button>
      </div>
    </app-panel>
  `,
})
export class UserPasswordPanel {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  readonly open = input.required<boolean>();
  readonly user = input.required<User | null>();
  readonly closed = output<void>();

  protected readonly shownError = shownError;
  protected readonly model = signal({ ...EMPTY });
  protected readonly passwordForm = form(this.model, (path) => {
    required(path.newPassword, { message: 'Enter a new password.' });
    minLength(path.newPassword, 12, { message: 'Use at least 12 characters.' });
    maxLength(path.newPassword, 1024, { message: 'At most 1024 characters.' });
    required(path.confirmPassword, { message: 'Repeat the password.' });
    validate(path.confirmPassword, ({ value, valueOf }) =>
      value() && value() !== valueOf(path.newPassword)
        ? { kind: 'mismatch', message: 'The passwords don’t match.' }
        : undefined,
    );
  });
  protected readonly error = signal<string | null>(null);

  constructor() {
    // Nothing typed is kept, neither while it is closed nor for the next user.
    effect(() => {
      this.open();
      untracked(() => {
        this.model.set({ ...EMPTY });
        this.passwordForm().reset();
        this.error.set(null);
      });
    });
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    const user = this.user();
    if (!user) return;
    this.error.set(null);
    void submit(this.passwordForm, async () => {
      try {
        await this.api.invoke(setUserPassword, {
          userId: user.id,
          body: { newPassword: this.model().newPassword },
        });
        this.notify.success(`Password set for ${user.displayName}`);
        this.closed.emit();
        return undefined;
      } catch (error) {
        const failure = mapSubmissionError(this.passwordForm, error);
        this.error.set(failure.message);
        return failure.fieldErrors;
      }
    });
  }
}
