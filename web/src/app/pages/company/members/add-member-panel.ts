import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { email, form, FormField, maxLength, required, submit } from '@angular/forms/signals';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { addMember } from '../../../api/generated/functions';
import type { Role } from '../../../api/generated/models';
import { mapSubmissionError } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { assignableRoles, can, ROLE_DESCRIPTIONS, ROLE_LABELS } from '../../../core/permissions';
import { ErrorAlert } from '../../../shared/error-alert';
import { shownError } from '../../../shared/forms';
import { Choice } from '../../../shared/place/choice';
import { Field } from '../../../shared/place/field';
import { PANEL } from '../../../shared/place/panel';
import { MembersData } from './members-data';

/** Gives an existing user of this Tinfirm a role in the company, by their email. */
@Component({
  selector: 'app-add-member-panel',
  imports: [Choice, ErrorAlert, Field, FormField, HlmButton, HlmInput, HlmSpinner, PANEL],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      heading="Add a member"
      testId="add-member-panel"
      [open]="open()"
      (closed)="closed.emit()"
    >
      <form id="add-member-form" class="flex flex-col gap-4" novalidate (submit)="onSubmit($event)">
        <app-error-alert [message]="error()" />
        <app-field
          for="add-member-email"
          label="Email"
          hint="Someone who can already sign in to this Tinfirm."
          [error]="shownError(addForm.email)"
        >
          <input
            hlmInput
            id="add-member-email"
            type="email"
            autocomplete="off"
            spellcheck="false"
            placeholder="name@example.com"
            [formField]="addForm.email"
          />
        </app-field>
        <fieldset class="flex min-w-0 flex-col gap-2" data-testid="add-member-roles">
          <legend class="mb-2 text-sm font-semibold">Role</legend>
          @for (role of roles(); track role) {
            <label
              app-choice
              [heading]="labels[role]"
              [note]="descriptions[role]"
              [attr.data-role]="role"
            >
              <input
                type="radio"
                name="add-member-role"
                [id]="'add-member-role-' + role"
                [value]="role"
                [checked]="model().role === role"
                (change)="setRole(role)"
              />
            </label>
          }
          @if (noSeatLeft()) {
            <p class="text-warning text-[0.8125rem]" data-testid="add-no-seat">
              Every seat of the licence is taken, so only a Viewer can be added now.
            </p>
          }
          @if (!canAddOwner()) {
            <p class="text-muted-foreground text-[0.8125rem]">Only an owner adds an owner.</p>
          }
        </fieldset>
      </form>
      <div panelFoot class="contents">
        <button
          hlmBtn
          type="submit"
          form="add-member-form"
          class="max-md:flex-1"
          [disabled]="addForm().submitting()"
        >
          @if (addForm().submitting()) {
            <hlm-spinner aria-hidden="true" />
          }
          Add as {{ article(model().role) }}
        </button>
      </div>
    </app-panel>
  `,
})
export class AddMemberPanel {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);
  private readonly data = inject(MembersData);

  readonly open = input.required<boolean>();
  /** With every seat taken only a Viewer can be added: that one is picked first. */
  readonly noSeatLeft = input(false);
  readonly closed = output<void>();

  protected readonly labels = ROLE_LABELS;
  protected readonly descriptions = ROLE_DESCRIPTIONS;
  protected readonly shownError = shownError;
  protected readonly canAddOwner = computed(() => can.manageOwners(this.current.access()));
  protected readonly roles = computed(() => assignableRoles(this.current.access()));

  /** Empty again each time the panel opens. */
  protected readonly model = linkedSignal<boolean, { email: string; role: Role }>({
    source: this.open,
    computation: () => ({ email: '', role: this.noSeatLeft() ? 'VIEWER' : 'MEMBER' }),
  });
  protected readonly addForm = form(this.model, (path) => {
    required(path.email, { message: 'Enter the email of an existing user.' });
    email(path.email, { message: 'Enter a valid email address.' });
    maxLength(path.email, 320, { message: 'The email is too long.' });
    required(path.role);
  });
  protected readonly error = signal<string | null>(null);

  protected article(role: Role): string {
    return `${role === 'OWNER' || role === 'ADMIN' ? 'an' : 'a'} ${ROLE_LABELS[role].toLowerCase()}`;
  }

  protected setRole(role: Role): void {
    this.model.update((m) => ({ ...m, role }));
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    const companyId = this.current.id();
    if (!companyId) return;
    this.error.set(null);
    void submit(this.addForm, async () => {
      try {
        const member = await this.api.invoke(addMember, { companyId, body: this.model() });
        this.closed.emit();
        this.data.members.refresh();
        this.notify.success(`${member.displayName} added as ${ROLE_LABELS[member.role]}`);
        return undefined;
      } catch (error) {
        const failure = mapSubmissionError(this.addForm, error, {
          codeFields: { USER_NOT_FOUND: 'email', DUPLICATE_MEMBER: 'email' },
          overrides: { 'status:403': 'Your role cannot add members with this role.' },
        });
        this.error.set(failure.message);
        return failure.fieldErrors;
      }
    });
  }
}
