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
import { form, FormField, maxLength, pattern, required, submit } from '@angular/forms/signals';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { createSystem } from '../../../api/generated/functions';
import type { ExternalSystem, SystemCreateRequest } from '../../../api/generated/models';
import { mapSubmissionError, toProblem } from '../../../api/problem';
import { ErrorAlert } from '../../../shared/error-alert';
import { shownError } from '../../../shared/forms';
import { FIELDS } from '../../../shared/place/fields';
import { PANEL } from '../../../shared/place/panel';
import { credentialRequiredMessage, NoAccountField } from '../systems/no-account-field';

interface ServerModel {
  name: string;
  baseUrl: string;
  authHeader: string;
  /** The server checks no credential, so its owner connects no account on it (ADR-0071). */
  noAccount: boolean;
}

const EMPTY: ServerModel = { name: '', baseUrl: '', authHeader: '', noAccount: false };

/** An HTTP header's name (RFC 9110's token), for the header a stored token goes in. */
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

/** Why the outbound guard refused the address, without the server's field name. */
function addressRefusal(error: unknown): string {
  const why = toProblem(error)
    .detail?.replace(/^baseUrl is not usable:\s*/i, '')
    .trim();
  return why
    ? `Tinfirm may not call this address: ${why.replace(/[.!?]?$/, '.')}`
    : 'Tinfirm may not call this address.';
}

/**
 * Registers the reader's own MCP server (`createSystem` with `personal`, CONVENTIONS §15.2): only
 * they see it, and it binds only for their conversations. The server reaches it from Tinfirm, so
 * its address must be public https; the outbound guard refuses anything else
 * (`400 INVALID_BASE_URL`, said under the field). One that needs no account is asked first, and
 * refused when it wants a credential (`400 CREDENTIAL_REQUIRED`, ADR-0134). The company may switch
 * personal servers off (`409 PERSONAL_SYSTEMS_OFF`).
 */
@Component({
  selector: 'app-add-mcp-server-dialog',
  imports: [
    ErrorAlert,
    FormField,
    HlmButton,
    HlmInput,
    HlmSpinner,
    NoAccountField,
    ...FIELDS,
    ...PANEL,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      testId="mcp-server-dialog"
      width="narrow"
      heading="Add your MCP server"
      description="Only you see it, and only your own conversations use it."
      [open]="open()"
      (closed)="open.set(false)"
    >
      <form id="mcp-server-form" class="flex flex-col gap-4" novalidate (submit)="onSubmit($event)">
        <app-error-alert testId="mcp-server-error" [message]="formError()" />
        <app-field
          name="Address"
          for="mcp-server-url"
          hint="It must be reachable from the internet, over https."
          hintId="mcp-server-url-hint"
          [error]="shownError(serverForm.baseUrl)"
        >
          <input
            hlmInput
            id="mcp-server-url"
            type="url"
            class="font-mono max-md:h-11"
            autocomplete="off"
            spellcheck="false"
            placeholder="https://mcp.example.com/mcp"
            aria-describedby="mcp-server-url-hint"
            [formField]="serverForm.baseUrl"
          />
        </app-field>
        <app-field name="Name" for="mcp-server-name" [error]="shownError(serverForm.name)">
          <input
            hlmInput
            id="mcp-server-name"
            class="max-md:h-11"
            autocomplete="off"
            placeholder="My notes"
            [formField]="serverForm.name"
          />
        </app-field>
        <app-no-account-field
          fieldId="mcp-server-no-account"
          [personal]="true"
          [noAccount]="model().noAccount"
          (noAccountChange)="setNoAccount($event)"
        />
        @if (!model().noAccount) {
          <app-field
            name="Header for your token"
            for="mcp-server-header"
            hint="You may leave this empty: your token goes as “Authorization: Bearer”."
            hintId="mcp-server-header-hint"
            [error]="shownError(serverForm.authHeader)"
          >
            <input
              hlmInput
              id="mcp-server-header"
              class="font-mono max-md:h-11"
              autocomplete="off"
              spellcheck="false"
              placeholder="Authorization"
              aria-describedby="mcp-server-header-hint"
              [formField]="serverForm.authHeader"
            />
          </app-field>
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
        form="mcp-server-form"
        class="max-md:flex-1"
        data-testid="save-mcp-server"
        [disabled]="serverForm().submitting()"
      >
        @if (serverForm().submitting()) {
          <hlm-spinner aria-hidden="true" />
        }
        Add
      </button>
    </app-panel>
  `,
})
export class AddMcpServerDialog {
  private readonly api = inject(Api);

  readonly open = model(false);
  readonly companyId = input.required<string>();
  readonly created = output<ExternalSystem>();

  protected readonly shownError = shownError;
  protected readonly model = signal<ServerModel>({ ...EMPTY });
  protected readonly serverForm = form(this.model, (path) => {
    required(path.name, { message: 'Name the server.' });
    maxLength(path.name, 100, { message: 'At most 100 characters.' });
    required(path.baseUrl, { message: 'Enter the server’s address.' });
    maxLength(path.baseUrl, 500, { message: 'At most 500 characters.' });
    pattern(path.baseUrl, /^\s*https?:\/\/\S+$/i, {
      message: 'Enter the address with its scheme, e.g. https://mcp.example.com/mcp.',
    });
    maxLength(path.authHeader, 64, {
      message: 'At most 64 characters.',
      when: ({ valueOf }) => !valueOf(path.noAccount),
    });
    pattern(path.authHeader, HEADER_NAME, {
      message: 'Letters, digits and dashes, e.g. X-Api-Key.',
      when: ({ valueOf }) => !valueOf(path.noAccount),
    });
  });
  protected readonly formError = signal<string | null>(null);

  constructor() {
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        this.model.set({ ...EMPTY });
        this.serverForm().reset();
        this.formError.set(null);
      });
    });
  }

  protected setNoAccount(noAccount: boolean): void {
    this.model.update((m) => ({ ...m, noAccount }));
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    this.formError.set(null);
    void submit(this.serverForm, async () => {
      const value = this.model();
      const body: SystemCreateRequest = {
        name: value.name.trim(),
        kind: 'MCP',
        personal: true,
        baseUrl: value.baseUrl.trim(),
        // No account, no token: nothing goes in a header.
        ...(value.noAccount
          ? { accountsRequired: false }
          : value.authHeader.trim()
            ? { authHeader: value.authHeader.trim() }
            : {}),
      };
      try {
        const system = await this.api.invoke(createSystem, { companyId: this.companyId(), body });
        this.open.set(false);
        this.created.emit(system);
        return undefined;
      } catch (error) {
        const failure = mapSubmissionError(this.serverForm, error, {
          codeFields: {
            DUPLICATE_SYSTEM_NAME: 'name',
            INVALID_BASE_URL: 'baseUrl',
          },
          overrides: {
            INVALID_BASE_URL: addressRefusal(error),
            CREDENTIAL_REQUIRED: credentialRequiredMessage(error),
            DUPLICATE_SYSTEM_NAME: 'A system with this name already exists. Choose another name.',
          },
        });
        this.formError.set(failure.message);
        return failure.fieldErrors;
      }
    });
  }
}
