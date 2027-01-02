import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { form, FormField, maxLength, required, submit } from '@angular/forms/signals';
import { provideIcons } from '@ng-icons/core';
import { lucideLogIn } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { removeSystemApp, setSystemApp } from '../../../api/generated/functions';
import type { ExternalSystem, SystemAppRequest } from '../../../api/generated/models';
import { mapSubmissionError, toProblem } from '../../../api/problem';
import { Notify } from '../../../core/notify';
import { Confirmation, ConfirmDialog } from '../../../shared/confirm-dialog';
import { ErrorAlert } from '../../../shared/error-alert';
import { shownError } from '../../../shared/forms';
import { CopyLine } from '../../../shared/place/copy-line';
import { FIELDS } from '../../../shared/place/fields';
import { PANEL } from '../../../shared/place/panel';
import { SetupRow } from './setup-row';
import { callbackUrlFor, SLACK_HISTORY_SCOPES, systemKind } from './system-kinds';

const FORBIDDEN = { 'status:403': 'Only owners and admins can change the company’s systems.' };

interface AppModel {
  clientId: string;
  /** Write-only: empty keeps the stored one while the client ID stays. */
  clientSecret: string;
  scopes: string;
}

/**
 * What a save of the app sends: the client ID, a typed secret, the scopes when given; and, once the
 * server said that an MCP server's new endpoints remove the accounts that signed in, the
 * confirmation.
 */
export function appRequest(m: AppModel, confirmEndpointsChange = false): SystemAppRequest {
  const body: SystemAppRequest = {};
  if (m.clientId.trim()) body.clientId = m.clientId.trim();
  if (m.clientSecret) body.clientSecret = m.clientSecret;
  if (m.scopes.trim()) body.scopes = m.scopes.trim();
  if (confirmEndpointsChange) body.confirmEndpointsChange = true;
  return body;
}

/**
 * A system's sign-in app, its one OAuth client (the web plan §5, Systems), a line of its Setup: with
 * it, people and service identities connect their accounts by signing in at the system; without it, by
 * token only. Its panel has the callback URL to register at the system, as the server says it, before
 * the app exists. A tracker's endpoints are fixed per kind, so it takes a client ID and secret; an
 * MCP server's are discovered, and without a client ID Tinfirm uses its client metadata document or
 * registers itself, as the server is added: one without an app offered neither then, or was added
 * before. The secret is write-only. Git hosts have no app. Slack's app is the one its manifest
 * installed: its client ID and secret, for the sign-ins of `history` only, its user scopes fixed and
 * its callback URL already in the manifest (the package 5 contract, open point 13).
 */
@Component({
  selector: 'app-system-app',
  imports: [
    ConfirmDialog,
    CopyLine,
    ErrorAlert,
    FormField,
    HlmButton,
    HlmInput,
    HlmSpinner,
    SetupRow,
    ...FIELDS,
    ...PANEL,
  ],
  providers: [provideIcons({ lucideLogIn })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    @let s = system();
    <app-setup-row
      icon="lucideLogIn"
      name="Sign-in app"
      data-testid="system-app"
      [attr.data-has-app]="hasApp()"
      [value]="
        hasApp()
          ? 'Set up: people sign in with ' + s.name
          : slack()
            ? 'Not set up: agents cannot read channels as a person'
            : 'Not set up: accounts connect with a token'
      "
      [opens]="canManage()"
      (picked)="openEdit()"
    />

    <app-panel
      testId="app-dialog"
      heading="Sign-in app"
      [open]="editOpen()"
      (closed)="editOpen.set(false)"
    >
      <form id="app-form" class="flex flex-col gap-4" novalidate (submit)="onSubmit($event)">
        <p class="text-sm text-pretty" data-testid="app-how">
          @if (s.kind === 'MCP') {
            With an app, people sign in with {{ s.name }} instead of pasting a token. Tinfirm sets
            it up itself where the server takes its client metadata document or lets it register.
            @if (!s.app) {
              None is set up yet: save with the client ID empty to look again, and it says what is
              missing.
            }
          } @else if (slack()) {
            With its client ID and secret, people sign in to Slack for agents'
            <code class="font-mono">history</code> tool. Copy them from {{ appWhere() }}; the app
            made from Tinfirm's manifest has the callback URL already.
          } @else {
            With an app, people sign in with {{ s.name }} instead of pasting a token. Register it at
            {{ appWhere() }}. {{ appNote() }}
          }
        </p>
        <app-error-alert testId="app-form-error" [message]="formError()" />
        @if (callbackUrl(); as callback) {
          <app-field
            labelId="app-callback-label"
            [name]="'Register this address at ' + (slack() ? 'Slack' : s.name)"
          >
            <app-copy-line
              label="the callback URL"
              labelledBy="app-callback-label"
              testId="app-callback"
              [value]="callback"
            />
          </app-field>
        }
        <app-field
          name="Client ID"
          for="app-client-id"
          [hint]="
            s.kind === 'MCP' ? 'Empty: Tinfirm’s client metadata document, or it registers.' : ''
          "
          [error]="shownError(appForm.clientId)"
        >
          <input
            hlmInput
            id="app-client-id"
            class="font-mono"
            autocomplete="off"
            spellcheck="false"
            [formField]="appForm.clientId"
          />
        </app-field>
        <app-field
          name="Client secret"
          for="app-client-secret"
          [hint]="
            s.app?.clientSecretSet
              ? 'Empty keeps the stored one while the client ID stays. It is never shown again.'
              : slack()
                ? 'Slack’s sign-in needs it. It is never shown again.'
                : 'Empty for a public client. It is never shown again.'
          "
          [error]="shownError(appForm.clientSecret)"
        >
          <input
            hlmInput
            id="app-client-secret"
            type="password"
            autocomplete="new-password"
            [placeholder]="s.app?.clientSecretSet ? 'Stored. Type to replace it' : ''"
            [formField]="appForm.clientSecret"
          />
        </app-field>
        @if (slack()) {
          <p class="text-muted-foreground text-[0.8125rem] text-pretty" data-testid="app-scopes">
            Its scopes are those the manifest asks for:
            <code class="font-mono break-all">{{ slackScopes }}</code>.
          </p>
        } @else {
          <app-field
            name="Scopes"
            for="app-scopes"
            hint="With a space between them. Empty: what Tinfirm needs there."
            [error]="shownError(appForm.scopes)"
          >
            <input
              hlmInput
              id="app-scopes"
              class="font-mono"
              autocomplete="off"
              spellcheck="false"
              [placeholder]="'As ' + s.name + ' needs'"
              [formField]="appForm.scopes"
            />
          </app-field>
        }
        @if (s.app?.authorizationEndpoint; as endpoint) {
          <p class="text-muted-foreground text-[0.8125rem] text-pretty" data-testid="app-endpoint">
            People sign in at <code class="font-mono break-all">{{ endpoint }}</code>.
          </p>
        }
      </form>
      @if (s.app) {
        <button
          panelFoot
          hlmBtn
          variant="outline"
          type="button"
          class="text-destructive max-md:flex-1 md:me-auto"
          data-testid="remove-app"
          (click)="editOpen.set(false); removing.ask(s)"
        >
          Remove
        </button>
      }
      <button
        panelFoot
        hlmBtn
        variant="outline"
        type="button"
        [class]="s.app ? 'max-md:hidden' : 'max-md:flex-1'"
        (click)="editOpen.set(false)"
      >
        Cancel
      </button>
      <button
        panelFoot
        hlmBtn
        type="submit"
        form="app-form"
        class="max-md:flex-1"
        data-testid="app-save"
        [disabled]="appForm().submitting()"
      >
        @if (appForm().submitting()) {
          <hlm-spinner aria-hidden="true" />
        }
        {{ endpointsChanged() ? 'Remove them and save' : 'Save' }}
      </button>
    </app-panel>

    <app-confirm-dialog
      confirmLabel="Remove the app"
      confirmTestId="confirm-remove-app"
      [open]="removing.open()"
      [heading]="'Remove the app of ' + s.name + '?'"
      [busy]="removing.busy()"
      [error]="removing.error()"
      (confirm)="confirmRemove()"
      (closed)="removing.close()"
    >
      @if (slack()) {
        Nobody signs in to {{ s.name }} with it any more. Accounts that signed in stay until Slack
        ends their sign-in, then ask to be connected again.
      } @else {
        Nobody signs in with it any more; accounts connect by token. Accounts that signed in stay
        until their sign-in expires, then ask to be connected again.
      }
    </app-confirm-dialog>
  `,
})
export class SystemApp {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  readonly companyId = input.required<string>();
  readonly system = input.required<ExternalSystem>();
  readonly canManage = input(false);
  /** The system after a change of its app. */
  readonly changed = output<ExternalSystem>();

  protected readonly shownError = shownError;
  /** Whoever manages it sees the app; anyone else sees whether there is one. */
  protected readonly hasApp = computed(() => !!this.system().app || this.system().oauthAvailable);
  protected readonly appWhere = computed(() => systemKind(this.system().kind).appWhere);
  protected readonly appNote = computed(() => systemKind(this.system().kind).appNote ?? '');
  /** Slack's app: a client ID and a secret, its scopes fixed by the manifest. */
  protected readonly slack = computed(() => this.system().kind === 'SLACK');
  protected readonly slackScopes = SLACK_HISTORY_SCOPES;
  protected readonly callbackUrl = computed(() => callbackUrlFor(this.system()));

  // --- Set or change ------------------------------------------------------------------------

  protected readonly editOpen = signal(false);
  protected readonly model = signal<AppModel>({ clientId: '', clientSecret: '', scopes: '' });
  protected readonly formError = signal<string | null>(null);
  /**
   * The server said that the MCP server's new token or revocation endpoint removes the accounts and
   * credentials that signed in (409 SYSTEM_APP_ENDPOINTS_CHANGED): the next save confirms it.
   */
  protected readonly endpointsChanged = signal(false);
  protected readonly appForm = form(this.model, (path) => {
    required(path.clientId, {
      message: 'Enter the client ID the system gave the app.',
      when: () => this.system().kind !== 'MCP',
    });
    // Slack's token endpoint takes a confidential client only: a secret, unless one is stored for
    // this client ID.
    required(path.clientSecret, {
      message: 'Enter the client secret from the Slack app’s Basic Information page.',
      when: ({ valueOf }) => {
        const app = this.system().app;
        return (
          this.slack() && !(app?.clientSecretSet && app.clientId === valueOf(path.clientId).trim())
        );
      },
    });
    maxLength(path.clientId, 500, { message: 'At most 500 characters.' });
    maxLength(path.clientSecret, 2000, { message: 'At most 2000 characters.' });
    maxLength(path.scopes, 2000, { message: 'At most 2000 characters.' });
  });

  /** Opens the app: to set it up, or to change it. */
  openEdit(): void {
    const app = this.system().app;
    this.model.set({ clientId: app?.clientId ?? '', clientSecret: '', scopes: app?.scopes ?? '' });
    this.appForm().reset();
    this.formError.set(null);
    this.endpointsChanged.set(false);
    this.editOpen.set(true);
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    this.formError.set(null);
    void submit(this.appForm, async () => {
      try {
        const saved = await this.api.invoke(setSystemApp, {
          companyId: this.companyId(),
          systemId: this.system().id,
          body: appRequest(
            this.slack() ? { ...this.model(), scopes: '' } : this.model(),
            this.endpointsChanged(),
          ),
        });
        this.editOpen.set(false);
        this.changed.emit(saved);
        this.notify.success(`The app of ${saved.name} is set`, 'Accounts on it can sign in now.');
        return undefined;
      } catch (error) {
        const problem = toProblem(error);
        // The discovery's or the registration's own reason, or what new endpoints remove, says more
        // than the code.
        const code = problem.code;
        const overrides =
          (code === 'OAUTH_NOT_AVAILABLE' || code === 'SYSTEM_APP_ENDPOINTS_CHANGED') &&
          problem.detail
            ? { ...FORBIDDEN, [code]: problem.detail }
            : FORBIDDEN;
        this.endpointsChanged.set(code === 'SYSTEM_APP_ENDPOINTS_CHANGED');
        const failure = mapSubmissionError(this.appForm, error, { overrides });
        this.formError.set(failure.message);
        return failure.fieldErrors;
      }
    });
  }

  // --- Remove -------------------------------------------------------------------------------

  protected readonly removing = new Confirmation<ExternalSystem>();

  protected async confirmRemove(): Promise<void> {
    const system = await this.removing.run(
      (system) =>
        this.api.invoke(removeSystemApp, { companyId: this.companyId(), systemId: system.id }),
      FORBIDDEN,
    );
    if (!system) return;
    this.changed.emit({ ...this.system(), app: null, oauthAvailable: false });
    this.notify.success(`The app of ${system.name} is removed`);
  }
}
