import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  model,
  output,
  signal,
  untracked,
} from '@angular/core';
import { form, FormField, maxLength, required, submit } from '@angular/forms/signals';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { createServiceIdentity, updateServiceIdentity } from '../../../api/generated/functions';
import type { ServiceIdentity, ServiceIdentityUpdateRequest } from '../../../api/generated/models';
import { mapSubmissionError } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { ErrorAlert } from '../../../shared/error-alert';
import { shownError } from '../../../shared/forms';
import { FIELDS } from '../../../shared/place/fields';
import { PANEL } from '../../../shared/place/panel';
import { IDENTITY_MESSAGES } from './identity-labels';

/** What a change sends: only what differs. */
export function identityChanges(
  m: { name: string; description: string },
  identity: ServiceIdentity,
): ServiceIdentityUpdateRequest {
  const body: ServiceIdentityUpdateRequest = {};
  if (m.name.trim() !== identity.name) body.name = m.name.trim();
  if (m.description.trim() !== (identity.description ?? ''))
    body.description = m.description.trim();
  return body;
}

/**
 * Creates a service account, or changes its name and what it is for (the web plan §5, Service
 * identities). A new one is active and usable by the Owner alone until groups are given it.
 */
@Component({
  selector: 'app-identity-dialog',
  imports: [FormField, HlmButton, HlmInput, HlmSpinner, ErrorAlert, ...FIELDS, ...PANEL],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      testId="identity-dialog"
      width="narrow"
      [heading]="identity() ? 'Change ' + identity()!.name : 'New service account'"
      [open]="open()"
      (closed)="open.set(false)"
    >
      <form id="identity-form" class="flex flex-col gap-4" novalidate (submit)="onSubmit($event)">
        <app-error-alert [message]="formError()" />
        <app-field name="Name" for="identity-name" [error]="shownError(identityForm.name)">
          <input
            hlmInput
            id="identity-name"
            autocomplete="off"
            placeholder="Support robot"
            [formField]="identityForm.name"
          />
        </app-field>
        <app-field
          name="What it is for"
          for="identity-description"
          [error]="shownError(identityForm.description)"
        >
          <input
            hlmInput
            id="identity-description"
            autocomplete="off"
            placeholder="Sorts the bugs of HELP"
            [formField]="identityForm.description"
          />
        </app-field>
        @if (!identity()) {
          <p class="text-muted-foreground text-[0.8125rem] text-pretty">
            Next you lend it an account on each system it acts in.
          </p>
        }
      </form>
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
        form="identity-form"
        class="max-md:flex-1"
        data-testid="identity-save"
        [disabled]="identityForm().submitting()"
      >
        @if (identityForm().submitting()) {
          <hlm-spinner aria-hidden="true" />
        }
        {{ identity() ? 'Save' : 'Create' }}
      </button>
    </app-panel>
  `,
})
export class IdentityDialog {
  private readonly api = inject(Api);
  private readonly current = inject(CurrentCompany);

  readonly open = model(false);
  /** The service account to change; null creates one. */
  readonly identity = input<ServiceIdentity | null>(null);
  readonly saved = output<ServiceIdentity>();

  protected readonly shownError = shownError;
  protected readonly model = signal({ name: '', description: '' });
  protected readonly formError = signal<string | null>(null);
  protected readonly identityForm = form(this.model, (path) => {
    required(path.name, { message: 'Enter a name.' });
    maxLength(path.name, 100, { message: 'At most 100 characters.' });
    maxLength(path.description, 500, { message: 'At most 500 characters.' });
  });

  constructor() {
    effect(() => {
      if (!this.open()) return;
      const identity = this.identity();
      untracked(() => {
        this.model.set({ name: identity?.name ?? '', description: identity?.description ?? '' });
        this.identityForm().reset();
        this.formError.set(null);
      });
    });
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    const companyId = this.current.id();
    if (!companyId) return;
    this.formError.set(null);
    void submit(this.identityForm, async () => {
      try {
        const existing = this.identity();
        const m = this.model();
        const saved = existing
          ? await this.api.invoke(updateServiceIdentity, {
              companyId,
              serviceIdentityId: existing.id,
              body: identityChanges(m, existing),
            })
          : await this.api.invoke(createServiceIdentity, {
              companyId,
              body: {
                name: m.name.trim(),
                ...(m.description.trim() ? { description: m.description.trim() } : {}),
              },
            });
        this.open.set(false);
        this.saved.emit(saved);
        return undefined;
      } catch (error) {
        const failure = mapSubmissionError(this.identityForm, error, {
          codeFields: { DUPLICATE_SERVICE_IDENTITY_NAME: 'name' },
          overrides: IDENTITY_MESSAGES,
        });
        this.formError.set(failure.message);
        return failure.fieldErrors;
      }
    });
  }
}
