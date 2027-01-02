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
  email,
  form,
  FormField,
  maxLength,
  minLength,
  required,
  submit,
} from '@angular/forms/signals';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { createUser } from '../../../api/generated/functions';
import { mapSubmissionError } from '../../../api/problem';
import { Notify } from '../../../core/notify';
import { ErrorAlert } from '../../../shared/error-alert';
import { shownError } from '../../../shared/forms';
import { Field } from '../../../shared/place/field';
import { PANEL } from '../../../shared/place/panel';
import { SwitchRow } from '../../../shared/place/switch-row';

const EMPTY = { email: '', displayName: '', password: '', instanceAdmin: false };

/** A new user who signs in with an email and a password. Who signs in elsewhere comes by itself. */
@Component({
  selector: 'app-new-user-panel',
  imports: [ErrorAlert, Field, FormField, HlmButton, HlmInput, HlmSpinner, PANEL, SwitchRow],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      width="narrow"
      heading="New user"
      testId="new-user-panel"
      description="For who signs in with a password. With single sign-on, people are created on their first sign-in."
      [open]="open()"
      (closed)="closed.emit()"
    >
      <form id="new-user-form" class="flex flex-col gap-4" novalidate (submit)="onSubmit($event)">
        <app-error-alert [message]="error()" />
        <app-field for="user-email" label="Email" [error]="shownError(userForm.email)">
          <input
            hlmInput
            id="user-email"
            type="email"
            autocomplete="off"
            spellcheck="false"
            placeholder="name@example.com"
            [formField]="userForm.email"
          />
        </app-field>
        <app-field for="user-name" label="Name" [error]="shownError(userForm.displayName)">
          <input hlmInput id="user-name" autocomplete="off" [formField]="userForm.displayName" />
        </app-field>
        <app-field
          for="user-password"
          label="First password"
          hint="At least 12 characters. Give it to them yourself. They can change it in their profile."
          [error]="shownError(userForm.password)"
        >
          <input
            hlmInput
            id="user-password"
            type="password"
            autocomplete="new-password"
            [formField]="userForm.password"
          />
        </app-field>
        <app-switch-row
          class="-mx-4 -my-2 @2xl:-mx-4.5"
          inputId="user-admin"
          name="Instance admin"
          note="Manages users, licence and errors here, and can open any company"
          [on]="model().instanceAdmin"
          (turned)="setAdmin($event)"
        />
      </form>
      <div panelFoot class="contents">
        <button hlmBtn variant="ghost" type="button" class="max-md:hidden" (click)="closed.emit()">
          Cancel
        </button>
        <button
          hlmBtn
          type="submit"
          form="new-user-form"
          class="max-md:flex-1"
          data-testid="create-user"
          [disabled]="userForm().submitting()"
        >
          @if (userForm().submitting()) {
            <hlm-spinner aria-hidden="true" />
          }
          Create
        </button>
      </div>
    </app-panel>
  `,
})
export class NewUserPanel {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  readonly open = input.required<boolean>();
  readonly created = output<void>();
  readonly closed = output<void>();

  protected readonly shownError = shownError;
  protected readonly model = signal({ ...EMPTY });
  protected readonly userForm = form(this.model, (path) => {
    required(path.email, { message: 'Enter an email.' });
    email(path.email, { message: 'Enter a valid email address.' });
    maxLength(path.email, 320, { message: 'The email is too long.' });
    required(path.displayName, { message: 'Enter a name.' });
    maxLength(path.displayName, 100, { message: 'At most 100 characters.' });
    required(path.password, { message: 'Enter a first password.' });
    minLength(path.password, 12, { message: 'Use at least 12 characters.' });
    maxLength(path.password, 1024, { message: 'At most 1024 characters.' });
  });
  protected readonly error = signal<string | null>(null);

  constructor() {
    // Nothing typed is kept, neither while it is closed nor for the next user.
    effect(() => {
      this.open();
      untracked(() => {
        this.model.set({ ...EMPTY });
        this.userForm().reset();
        this.error.set(null);
      });
    });
  }

  protected setAdmin(instanceAdmin: boolean): void {
    this.model.update((m) => ({ ...m, instanceAdmin }));
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    this.error.set(null);
    void submit(this.userForm, async () => {
      try {
        const user = await this.api.invoke(createUser, { body: this.model() });
        this.notify.success(`${user.displayName} created`, 'Give them the password yourself.');
        this.created.emit();
        this.closed.emit();
        return undefined;
      } catch (error) {
        const failure = mapSubmissionError(this.userForm, error, {
          codeFields: { DUPLICATE_EMAIL: 'email' },
        });
        this.error.set(failure.message);
        return failure.fieldErrors;
      }
    });
  }
}
