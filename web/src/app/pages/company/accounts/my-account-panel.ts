import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
} from '@angular/core';
import { form, FormField, maxLength, required, submit, validate } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideKeyRound, lucideLogIn, lucideUnplug, lucideWrench } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { storeMyAccountToken } from '../../../api/generated/functions';
import type { Account, MyAccount } from '../../../api/generated/models';
import { ErrorAlert } from '../../../shared/error-alert';
import { shownError } from '../../../shared/forms';
import { ACCOUNT_KIND_LABELS, SYSTEM_KIND_LABELS } from '../../../shared/labels';
import { FIELDS } from '../../../shared/place/fields';
import { Notice } from '../../../shared/place/notice';
import { PANEL, PANEL_ACTION } from '../../../shared/place/panel';
import { ROWS } from '../../../shared/place/rows';
import { Time } from '../../../shared/time';
import { accountProblemMessage, MAX_TOKEN_LENGTH, tokenHint } from '../../../shared/token-hints';
import { myAccountView } from './my-account-view';

/**
 * Who the reader acts as on one system (plan §5), in a panel over You, Accounts: their own account
 * with what one can do with it, or what acts for them meanwhile and how to connect their own: by
 * signing in with the system's app, which the page starts (`signIn`), or by pasting a token, which
 * the server checks with the system before it keeps it and never shows again.
 */
@Component({
  selector: 'app-my-account-panel',
  imports: [
    ErrorAlert,
    FormField,
    HlmButton,
    HlmInput,
    HlmSpinner,
    NgIcon,
    Notice,
    RouterLink,
    Time,
    ...FIELDS,
    ...PANEL,
    ...ROWS,
  ],
  providers: [
    // gitleaks:allow (icon names)
    provideIcons({ lucideKeyRound, lucideLogIn, lucideUnplug, lucideWrench }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'hidden' },
  template: `
    @let i = shown();
    @let v = view();
    <app-panel
      testId="account-panel"
      width="narrow"
      [heading]="heading()"
      [open]="!!item()"
      (closed)="closed.emit()"
    >
      @if (i && v) {
        <div class="flex flex-col gap-4" [attr.data-binding]="i.binding">
          @if (v.says && !typing()) {
            @if (v.connect === 'again') {
              <div class="flex flex-col gap-1.5 text-[0.9375rem] text-pretty">
                <p data-testid="account-says">{{ v.says }}</p>
                @if (v.error; as error) {
                  <p
                    class="text-muted-foreground text-sm wrap-anywhere"
                    data-testid="account-error"
                  >
                    {{ error }}
                  </p>
                }
              </div>
            } @else {
              <app-notice data-testid="account-says">{{ v.says }}</app-notice>
            }
          }
          @if (v.grants.length && !typing()) {
            <ul
              class="text-muted-foreground flex flex-col gap-1 text-sm"
              [attr.aria-label]="'What your groups lend you on ' + i.system.name"
              data-testid="account-grants"
            >
              @for (grant of v.grants; track grant) {
                <li>{{ grant }}</li>
              }
            </ul>
          }

          @if (i.account && !typing() && v.connect !== 'again') {
            <dl class="-my-1.5" data-testid="account-facts">
              @let a = i.account;
              <div app-fact name="You are">{{ a.login ?? 'An unnamed user' }}</div>
              @if (kind(); as text) {
                <div app-fact name="System">{{ text }}</div>
              }
              <div app-fact name="Connected">
                <app-time mode="day" [value]="a.connectedAt" />, {{ how(a) }}
              </div>
              <div app-fact name="Last used">
                @if (a.lastUsedAt; as used) {
                  <app-time [value]="used" />
                } @else {
                  Not yet
                }
              </div>
            </dl>
          }

          @if (offersSignIn()) {
            <button
              hlmBtn
              type="button"
              class="max-md:h-[46px]"
              data-testid="account-sign-in"
              [disabled]="!!signingIn()"
              (click)="signIn.emit(i)"
            >
              @if (signingIn() === i.system.id) {
                <hlm-spinner aria-hidden="true" />
              } @else {
                <ng-icon name="lucideLogIn" aria-hidden="true" />
              }
              Sign in with {{ i.system.name }}
            </button>
            <div class="text-muted-foreground flex items-center gap-3 text-[0.8125rem]">
              <span class="flex-1 border-t"></span>or<span class="flex-1 border-t"></span>
            </div>
          }
          @if (takesToken()) {
            <form
              id="account-token-form"
              class="flex flex-col gap-4"
              novalidate
              (submit)="save($event)"
            >
              <app-error-alert testId="token-error" [message]="tokenError()" />
              <app-field
                for="account-token"
                hintId="account-token-hint"
                [name]="offersSignIn() ? 'Paste a token' : hint().label"
                [hint]="hint().hint"
                [error]="shownError(tokenForm.token)"
              >
                <input
                  hlmInput
                  id="account-token"
                  type="password"
                  class="font-mono max-md:h-11"
                  autocomplete="off"
                  spellcheck="false"
                  aria-describedby="account-token-hint"
                  [placeholder]="hint().placeholder"
                  [formField]="tokenForm.token"
                />
              </app-field>
            </form>
          }
          @if (offersSignIn()) {
            <div class="flex gap-2.5">
              <button
                hlmBtn
                variant="outline"
                type="submit"
                form="account-token-form"
                class="max-md:h-11 max-md:flex-1"
                data-testid="save-token"
                [disabled]="tokenForm().submitting()"
              >
                @if (tokenForm().submitting()) {
                  <hlm-spinner aria-hidden="true" />
                }
                Use the token
              </button>
              @if (i.account) {
                <button
                  hlmBtn
                  variant="destructive"
                  type="button"
                  class="max-md:h-11"
                  data-testid="account-disconnect"
                  (click)="disconnect.emit(i)"
                >
                  Disconnect
                </button>
              }
            </div>
          }

          @if (!typing() && (i.system.personal || (i.account && v.connect !== 'again'))) {
            <div class="flex flex-col border-t pt-2">
              @if (i.system.personal) {
                <a
                  data-testid="account-system-page"
                  [class]="action"
                  [routerLink]="['/c', companyId(), 'systems', i.system.id]"
                >
                  <ng-icon class="text-lg" name="lucideWrench" aria-hidden="true" />
                  Its tools and settings
                </a>
              }
              @if (v.connect === 'replace') {
                @if (i.oauthAvailable) {
                  <button
                    type="button"
                    data-testid="account-sign-in"
                    [class]="action"
                    [disabled]="!!signingIn()"
                    (click)="signIn.emit(i)"
                  >
                    @if (signingIn() === i.system.id) {
                      <hlm-spinner aria-hidden="true" />
                    } @else {
                      <ng-icon class="text-lg" name="lucideLogIn" aria-hidden="true" />
                    }
                    Sign in as someone else
                  </button>
                }
                <button
                  type="button"
                  data-testid="account-paste-token"
                  [class]="action"
                  (click)="typing.set(true)"
                >
                  <ng-icon class="text-lg" name="lucideKeyRound" aria-hidden="true" />
                  {{ i.account?.kind === 'TOKEN' ? 'Paste a new token' : 'Use a token instead' }}
                </button>
              }
              @if (i.account && v.connect !== 'again') {
                <button
                  type="button"
                  data-testid="account-disconnect"
                  [class]="action + ' text-destructive'"
                  (click)="disconnect.emit(i)"
                >
                  <ng-icon class="text-lg" name="lucideUnplug" aria-hidden="true" />
                  Disconnect
                </button>
              }
            </div>
          }
        </div>
      }
      @if (hasFoot() && v?.connect === 'again') {
        <button
          panelFoot
          hlmBtn
          variant="destructive"
          type="button"
          data-testid="account-disconnect"
          (click)="disconnect.emit(i!)"
        >
          Disconnect
        </button>
      } @else if (hasFoot()) {
        <button
          panelFoot
          hlmBtn
          variant="outline"
          type="button"
          class="max-md:flex-1"
          (click)="typing() ? typing.set(false) : closed.emit()"
        >
          {{ typing() ? 'Back' : 'Cancel' }}
        </button>
      }
      @if (hasFoot()) {
        <button
          panelFoot
          hlmBtn
          type="submit"
          form="account-token-form"
          class="max-md:flex-1"
          data-testid="save-token"
          [disabled]="tokenForm().submitting()"
        >
          @if (tokenForm().submitting()) {
            <hlm-spinner aria-hidden="true" />
          }
          Check and connect
        </button>
      }
    </app-panel>
  `,
})
export class MyAccountPanel {
  private readonly api = inject(Api);

  readonly companyId = input.required<string>();
  /** Whose system is open; null while none is. */
  readonly item = input.required<MyAccount | null>();
  /** The system whose sign-in the page is starting, if any. */
  readonly signingIn = input<string | null>(null);

  readonly closed = output<void>();
  /** Sign in with the system's app: the page starts it, and the browser comes back to it. */
  readonly signIn = output<MyAccount>();
  readonly disconnect = output<MyAccount>();
  /** A pasted token works: the account as the server keeps it. */
  readonly connected = output<Account>();

  protected readonly action = PANEL_ACTION;
  protected readonly shownError = shownError;

  /** The one that is open, or was: its text stays while the panel closes. */
  protected readonly shown = linkedSignal<MyAccount | null, MyAccount | null>({
    source: this.item,
    computation: (item, before) => item ?? before?.value ?? null,
  });
  protected readonly view = computed(() => {
    const item = this.shown();
    return item ? myAccountView(item) : null;
  });
  /** A token for an account that works is typed, in place of what the panel says about it. */
  protected readonly typing = signal(false);

  protected readonly heading = computed(() => {
    const name = this.shown()?.system.name ?? 'Account';
    if (this.typing()) return `A new token for ${name}`;
    return this.view()?.connect === 'connect' ? `Connect ${name}` : name;
  });
  /** What kind of system it is, where its name does not say it. */
  protected readonly kind = computed(() => {
    const system = this.shown()?.system;
    const kind = system ? SYSTEM_KIND_LABELS[system.kind] : '';
    return kind === system?.name ? '' : kind;
  });

  private readonly connects = computed(() => {
    const connect = this.view()?.connect;
    return connect === 'connect' || connect === 'again';
  });
  protected readonly takesToken = computed(() => this.typing() || this.connects());
  protected readonly offersSignIn = computed(
    () => !this.typing() && this.connects() && !!this.shown()?.oauthAvailable,
  );
  /** With a sign-in the buttons stand in the panel, under the token; without one at its foot. */
  protected readonly hasFoot = computed(() => this.takesToken() && !this.offersSignIn());

  protected how(account: Account): string {
    return ACCOUNT_KIND_LABELS[account.kind];
  }

  // --- Paste a token ---------------------------------------------------------------------------

  protected readonly hint = computed(() => tokenHint(this.shown()?.system.kind));
  /** The token lives only here: it is dropped when the panel closes. */
  private readonly tokenModel = signal({ token: '' });
  protected readonly tokenForm = form(this.tokenModel, (path) => {
    required(path.token, { message: 'Paste the token.' });
    validate(path.token, ({ value }) =>
      value() && !value().trim() ? { kind: 'blank', message: 'Paste the token.' } : undefined,
    );
    maxLength(path.token, MAX_TOKEN_LENGTH, {
      message: `The token is too long: at most ${MAX_TOKEN_LENGTH} characters.`,
    });
  });
  protected readonly tokenError = signal<string | null>(null);

  private readonly openId = computed(() => this.item()?.system.id ?? null);

  constructor() {
    effect(() => {
      this.openId();
      this.typing();
      untracked(() => {
        this.tokenModel.set({ token: '' });
        this.tokenForm().reset();
        this.tokenError.set(null);
      });
    });
    effect(() => {
      if (!this.openId()) untracked(() => this.typing.set(false));
    });
  }

  protected save(event: Event): void {
    event.preventDefault();
    const item = this.item();
    if (!item) return;
    this.tokenError.set(null);
    void submit(this.tokenForm, async () => {
      try {
        const account = await this.api.invoke(storeMyAccountToken, {
          companyId: this.companyId(),
          systemId: item.system.id,
          body: { token: this.tokenModel().token.trim() },
        });
        this.connected.emit(account);
      } catch (error) {
        this.tokenError.set(accountProblemMessage(error, item.system.name));
      }
      return undefined;
    });
  }
}
