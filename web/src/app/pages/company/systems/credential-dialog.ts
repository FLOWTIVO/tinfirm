import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  model,
  output,
  signal,
  untracked,
} from '@angular/core';
import { Router } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideLogIn } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import {
  addSystemCredential,
  addSystemCredentialApp,
  addSystemCredentialClient,
  listSystemGitHubAppInstallations,
  startSystemCredentialSignIn,
  startSystemCredentialSignInAgain,
  storeSystemCredentialClient,
  storeSystemCredentialToken,
} from '../../../api/generated/functions';
import type {
  ExternalSystem,
  GitHubAppInstallation,
  SystemCredential,
} from '../../../api/generated/models';
import { toProblem } from '../../../api/problem';
import { BrowserNavigation } from '../../../core/browser-navigation';
import { ErrorAlert } from '../../../shared/error-alert';
import { FIELDS } from '../../../shared/place/fields';
import { PANEL } from '../../../shared/place/panel';
import { Segmented, type SegmentedOption } from '../../../shared/segmented';
import { signInReturnTo } from '../../../shared/sign-in-result';
import { MAX_TOKEN_LENGTH } from '../../../shared/token-hints';
import { withPeriod } from '../../../shared/words';
import {
  clientHint,
  clientLabel,
  credentialProblem,
  takesClient,
  takesSignIn,
  takesToken,
} from './credential-labels';
import { systemKind } from './system-kinds';

/** The longest name of a credential (`SystemCredentialCreateRequest.name`). */
export const MAX_CREDENTIAL_NAME = 100;

/** The longest client id and client secret (`AccountClientRequest`). */
export const MAX_CLIENT_ID = 500;
export const MAX_CLIENT_SECRET = 2000;

type Method = 'token' | 'sign-in' | 'client' | 'app';

const METHODS: readonly Method[] = ['token', 'sign-in', 'client', 'app'];

/**
 * Add an account to a company system, or give one a new token or sign it in again (ADR-0072): a
 * name, unique on the system, then a token of the user the account is at the system (checked
 * with the system before it is kept), a sign-in with the system's app as that user, which comes
 * back to this page (`?account=`), or, on Jira Cloud, an Atlassian service account's OAuth 2.0
 * credential (its client id and secret), which mints its own access tokens; or, on a GitHub
 * system with a GitHub App, one of the App's installations (ADR-0116), whose tokens Tinfirm mints
 * itself, an hour at a time. A new account is lent to nobody yet. The tools open it too, when the
 * server asks for an account and there is none.
 */
@Component({
  selector: 'app-credential-dialog',
  imports: [
    ErrorAlert,
    HlmButton,
    HlmInput,
    HlmNativeSelectImports,
    HlmSpinner,
    NgIcon,
    Segmented,
    ...FIELDS,
    ...PANEL,
  ],
  providers: [provideIcons({ lucideLogIn })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      testId="credential-dialog"
      [heading]="credential()?.name ?? 'Add an account'"
      [open]="open()"
      (closed)="open.set(false)"
    >
      <form id="credential-form" class="flex flex-col gap-4" novalidate (submit)="onSubmit($event)">
        <p class="text-sm text-pretty wrap-anywhere" data-testid="credential-about">
          @if (credential(); as c) {
            @if (c.status !== 'OK') {
              {{ refusal(c) }} What it is lent to stays, and its triggers go on once it works.
            } @else {
              It keeps its name and what it is lent to, so its triggers go on.
            }
          } @else {
            It is the company’s: whoever it is lent to acts as its user at {{ system().name }}, so
            use one of the company’s own, such as a machine user. Nobody uses it until you lend it.
          }
        </p>
        <app-error-alert testId="credential-error" [message]="error()" />

        @if (!credential()) {
          <app-field name="Name" for="credential-name" hint="What it is for." [error]="nameError()">
            <input
              hlmInput
              id="credential-name"
              autocomplete="off"
              data-testid="credential-name"
              [attr.maxlength]="maxName"
              [placeholder]="namePlaceholder()"
              [value]="name()"
              (input)="name.set($any($event.target).value)"
            />
          </app-field>
        }

        @if (methodOptions().length > 1) {
          <app-field name="How" labelId="credential-method-label">
            <app-segmented
              inputId="credential-method"
              labelledBy="credential-method-label"
              scroll
              [options]="methodOptions()"
              [value]="method()"
              (valueChange)="setMethod($event)"
            />
          </app-field>
        }

        @switch (method()) {
          @case ('token') {
            <app-field
              for="credential-token"
              [name]="credential() ? 'New token' : 'Token'"
              [hint]="
                tokenHint() +
                ' Tinfirm checks it with ' +
                system().name +
                ' and keeps it in the vault. Nobody sees it again.'
              "
              [error]="tokenError()"
            >
              <input
                hlmInput
                id="credential-token"
                type="password"
                class="font-mono"
                autocomplete="off"
                spellcheck="false"
                placeholder="Paste it here"
                data-testid="credential-token"
                [attr.maxlength]="maxToken"
                [value]="token()"
                (input)="token.set($any($event.target).value)"
              />
            </app-field>
          }
          @case ('client') {
            <app-field name="Client ID" for="credential-client-id" [error]="clientIdError()">
              <input
                hlmInput
                id="credential-client-id"
                class="font-mono"
                autocomplete="off"
                spellcheck="false"
                data-testid="credential-client-id"
                [attr.maxlength]="maxClientId"
                [value]="clientId()"
                (input)="clientId.set($any($event.target).value)"
              />
            </app-field>
            <app-field
              name="Client secret"
              for="credential-client-secret"
              [hint]="clientHint(system())"
              [error]="clientSecretError()"
            >
              <input
                hlmInput
                id="credential-client-secret"
                type="password"
                class="font-mono"
                autocomplete="off"
                spellcheck="false"
                data-testid="credential-client-secret"
                [attr.maxlength]="maxClientSecret"
                [value]="clientSecret()"
                (input)="clientSecret.set($any($event.target).value)"
              />
            </app-field>
          }
          @case ('app') {
            <app-field
              name="Installation"
              for="credential-installation"
              [hint]="
                'Of ' +
                system().name +
                '’s GitHub App. Each run gets a token of its own, for its repositories only and for an hour, never with Workflows.'
              "
              [error]="installationError()"
            >
              <hlm-native-select
                selectId="credential-installation"
                data-testid="credential-installation"
                [value]="installationId()"
                (valueChange)="installationId.set($event ?? '')"
              >
                <option value="">
                  {{ freeInstallations().length ? 'Pick one' : 'Each is an account already' }}
                </option>
                @for (i of freeInstallations(); track i.id) {
                  <option [value]="i.id">
                    {{ i.accountLogin }} ({{ i.accountType }}, {{ i.repositorySelection }})
                  </option>
                }
              </hlm-native-select>
            </app-field>
          }
          @case ('sign-in') {
            <p class="text-muted-foreground text-sm text-pretty" data-testid="credential-sign-in">
              You sign in at {{ system().name }} as the user the account should be, then come back
              to this page.
            </p>
          }
          @default {
            <p class="text-muted-foreground text-sm text-pretty" data-testid="credential-no-method">
              @if (system().kind === 'SLACK') {
                An account on {{ system().name }} signs in, once its sign-in app is set up under
                Setup.
              } @else {
                {{ system().name }} takes no account here: a chat’s bot is set under Setup.
              }
            </p>
          }
        }

        @if (credential() && method() !== 'sign-in' && methods().includes('sign-in')) {
          <div class="text-muted-foreground flex items-center gap-3 text-xs" aria-hidden="true">
            <span class="flex-1 border-t"></span>or<span class="flex-1 border-t"></span>
          </div>
          <button
            hlmBtn
            variant="outline"
            type="button"
            class="max-md:h-11"
            data-testid="credential-sign-in-instead"
            [disabled]="busy()"
            (click)="signInInstead()"
          >
            <ng-icon name="lucideLogIn" aria-hidden="true" />
            Sign in with {{ system().name }}
          </button>
        } @else if (credential() && method() === 'sign-in' && typed().length) {
          <button
            type="button"
            class="text-primary focus-visible:ring-ring/50 w-fit rounded-md text-sm font-semibold outline-none hover:underline focus-visible:ring-3"
            data-testid="credential-token-instead"
            (click)="setMethod(typed()[0])"
          >
            Store a token instead
          </button>
        }
        @if (credential()) {
          <button
            type="button"
            class="text-primary focus-visible:ring-ring/50 w-fit rounded-md text-sm font-semibold outline-none hover:underline focus-visible:ring-3"
            data-testid="credential-details"
            (click)="open.set(false); details.emit()"
          >
            Who borrows it, and the rest about it
          </button>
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
        form="credential-form"
        class="max-md:flex-1"
        data-testid="credential-save"
        [disabled]="busy() || !method()"
      >
        @if (busy()) {
          <hlm-spinner aria-hidden="true" />
        } @else if (method() === 'sign-in') {
          <ng-icon name="lucideLogIn" aria-hidden="true" />
        }
        {{ saveLabel() }}
      </button>
    </app-panel>
  `,
})
export class CredentialDialog {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly browser = inject(BrowserNavigation);

  readonly open = model(false);
  readonly companyId = input.required<string>();
  readonly system = input.required<ExternalSystem>();
  /** The credential to store a new token for or sign in again; null adds one. */
  readonly credential = input<SystemCredential | null>(null);
  /** The credential as the server keeps it now, after a token was taken. */
  readonly saved = output<SystemCredential>();
  /** The reader wants the account's own panel: who borrows it, and what else can be done to it. */
  readonly details = output<void>();

  protected readonly maxName = MAX_CREDENTIAL_NAME;
  protected readonly maxToken = MAX_TOKEN_LENGTH;
  protected readonly clientHint = clientHint;
  protected readonly maxClientId = MAX_CLIENT_ID;
  protected readonly maxClientSecret = MAX_CLIENT_SECRET;
  protected readonly name = signal('');
  protected readonly token = signal('');
  protected readonly clientId = signal('');
  protected readonly clientSecret = signal('');
  protected readonly method = signal<Method | ''>('');
  /** The installations of the system's GitHub App; null without an App (ADR-0116). */
  protected readonly installations = signal<GitHubAppInstallation[] | null>(null);
  protected readonly installationId = signal('');
  /** The installations no credential of the system is yet. */
  protected readonly freeInstallations = computed(() =>
    (this.installations() ?? []).filter((i) => !i.credentialId),
  );
  protected readonly submitted = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  /** A refusal that names the field: a name taken, or a token the system refused. */
  private readonly nameTaken = signal<string | null>(null);

  /** The ways the system takes a credential: a token, a sign-in, client credentials. */
  protected readonly methods = computed<Method[]>(() => {
    const system = this.system();
    const methods: Method[] = [];
    if (takesToken(system)) methods.push('token');
    if (takesSignIn(system)) methods.push('sign-in');
    if (takesClient(system)) methods.push('client');
    if (!this.credential() && this.installations() !== null) methods.push('app');
    return methods;
  });
  /** The ways that take something typed or picked here: a sign-in of an account again stands apart. */
  protected readonly typed = computed(() => this.methods().filter((m) => m !== 'sign-in'));
  protected readonly methodOptions = computed<SegmentedOption[]>(() => {
    if (this.credential() && this.method() === 'sign-in') return [];
    return (this.credential() ? this.typed() : this.methods()).map((m) => ({
      value: m,
      label:
        m === 'token'
          ? 'Token'
          : m === 'client'
            ? clientLabel(this.system())
            : m === 'app'
              ? 'GitHub App'
              : 'Sign in',
    }));
  });
  protected readonly saveLabel = computed(() => {
    if (this.method() === 'sign-in') return `Sign in with ${this.system().name}`;
    return this.credential() ? 'Save' : 'Add';
  });
  protected readonly namePlaceholder = computed(
    () => `${this.system().kind === 'MCP' ? 'Server' : 'Bot'} token`,
  );
  protected readonly tokenHint = computed(() => {
    const system = this.system();
    const hint = systemKind(system.kind).tokenHint;
    return system.kind === 'MCP' && system.authHeader
      ? `${hint} It is sent in the ${system.authHeader} header.`
      : hint;
  });

  protected readonly nameError = computed(() => {
    if (this.nameTaken()) return this.nameTaken();
    if (!this.submitted()) return null;
    const name = this.name().trim();
    if (!name) return 'Name the account.';
    return name.length > MAX_CREDENTIAL_NAME ? `At most ${MAX_CREDENTIAL_NAME} characters.` : null;
  });
  protected readonly tokenError = computed(() => {
    if (!this.submitted() || this.method() !== 'token') return null;
    return this.token().trim() ? null : 'Paste the token.';
  });
  protected readonly clientIdError = computed(() => {
    if (!this.submitted() || this.method() !== 'client') return null;
    return this.clientId().trim() ? null : 'Paste the client ID.';
  });
  protected readonly installationError = computed(() => {
    if (!this.submitted() || this.method() !== 'app') return null;
    return this.installationId() ? null : 'Choose an installation.';
  });
  protected readonly clientSecretError = computed(() => {
    if (!this.submitted() || this.method() !== 'client') return null;
    return this.clientSecret().trim() ? null : 'Paste the client secret.';
  });

  constructor() {
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        const credential = this.credential();
        const methods = this.methods();
        const preferred: Method =
          credential?.kind === 'OAUTH'
            ? 'sign-in'
            : credential?.kind === 'CLIENT'
              ? 'client'
              : 'token';
        this.method.set(methods.includes(preferred) ? preferred : (methods[0] ?? ''));
        this.installationId.set('');
        this.installations.set(null);
        const system = this.system();
        if (!credential && system.githubApp) {
          this.api
            .invoke(listSystemGitHubAppInstallations, {
              companyId: this.companyId(),
              systemId: system.id,
            })
            .then((list) => this.installations.set(list.items))
            // No App on the system, or GitHub not answering: no installation to offer.
            .catch(() => this.installations.set(null));
        }
        this.name.set('');
        this.token.set('');
        this.clientId.set('');
        this.clientSecret.set('');
        this.submitted.set(false);
        this.busy.set(false);
        this.error.set(null);
        this.nameTaken.set(null);
      });
    });
  }

  protected setMethod(value: string): void {
    const method = METHODS.find((m) => m === value);
    if (method) this.method.set(method);
    this.error.set(null);
  }

  /** "GitHub refused it: Bad credentials." */
  protected refusal(credential: SystemCredential): string {
    const reason = credential.lastError ? `: ${withPeriod(credential.lastError)}` : '.';
    return `${this.system().name} refused it${reason}`;
  }

  protected signInInstead(): void {
    this.method.set('sign-in');
    void this.save();
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    await this.save();
  }

  private async save(): Promise<void> {
    if (this.busy()) return;
    this.submitted.set(true);
    this.nameTaken.set(null);
    this.error.set(null);
    const credential = this.credential();
    if (
      (!credential && this.nameError()) ||
      this.tokenError() ||
      this.clientIdError() ||
      this.clientSecretError() ||
      this.installationError() ||
      !this.method()
    ) {
      return;
    }
    const key = { companyId: this.companyId(), systemId: this.system().id };
    const name = this.name().trim();
    this.busy.set(true);
    try {
      if (this.method() === 'sign-in') {
        const returnTo = signInReturnTo(this.router);
        const start = credential
          ? await this.api.invoke(startSystemCredentialSignInAgain, {
              ...key,
              credentialId: credential.id,
              body: { returnTo },
            })
          : await this.api.invoke(startSystemCredentialSignIn, {
              ...key,
              body: { name, returnTo },
            });
        this.browser.assign(start.authorizationUrl);
        return;
      }
      if (this.method() === 'app') {
        const saved = await this.api.invoke(addSystemCredentialApp, {
          ...key,
          body: { name, installationId: Number(this.installationId()) },
        });
        this.open.set(false);
        this.saved.emit(saved);
        this.busy.set(false);
        return;
      }
      if (this.method() === 'client') {
        const client = {
          clientId: this.clientId().trim(),
          clientSecret: this.clientSecret().trim(),
        };
        const saved = credential
          ? await this.api.invoke(storeSystemCredentialClient, {
              ...key,
              credentialId: credential.id,
              body: client,
            })
          : await this.api.invoke(addSystemCredentialClient, {
              ...key,
              body: { name, ...client },
            });
        this.clientSecret.set('');
        this.open.set(false);
        this.saved.emit(saved);
        this.busy.set(false);
        return;
      }
      const token = this.token().trim();
      const saved = credential
        ? await this.api.invoke(storeSystemCredentialToken, {
            ...key,
            credentialId: credential.id,
            body: { token },
          })
        : await this.api.invoke(addSystemCredential, { ...key, body: { name, token } });
      this.token.set('');
      this.open.set(false);
      this.saved.emit(saved);
      this.busy.set(false);
    } catch (error) {
      const message = credentialProblem(error, this.system().name);
      if (toProblem(error).code === 'DUPLICATE_CREDENTIAL_NAME' && !credential) {
        this.nameTaken.set(message);
      } else {
        this.error.set(message);
      }
      this.busy.set(false);
    }
  }
}
