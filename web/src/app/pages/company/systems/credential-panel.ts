import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideBan,
  lucideBot,
  lucideCirclePlay,
  lucideClipboardPaste,
  lucideLogIn,
  lucidePencil,
  lucideRefreshCw,
  lucideTrash2,
  lucideUsers,
  lucideX,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import {
  checkSystemCredentialApp,
  deleteGrant,
  lendSystemCredential,
  removeSystemCredential,
  updateGrant,
  updateSystemCredential,
  withdrawSystemCredential,
} from '../../../api/generated/functions';
import type {
  AccountAccess,
  CredentialGrant,
  CredentialLending,
  ExternalSystem,
  SystemCredential,
} from '../../../api/generated/models';
import { problemMessage, toProblem } from '../../../api/problem';
import { Notify } from '../../../core/notify';
import { Confirmation, ConfirmDialog } from '../../../shared/confirm-dialog';
import { FIELDS } from '../../../shared/place/fields';
import { PANEL, PANEL_ACTION } from '../../../shared/place/panel';
import { ROWS } from '../../../shared/place/rows';
import { Time } from '../../../shared/time';
import { joinWords, plural } from '../../../shared/words';
import { CredentialDialog, MAX_CREDENTIAL_NAME } from './credential-dialog';
import {
  ACCESS_LABELS,
  ACCESS_OPTIONS,
  CREDENTIAL_KIND_WITH,
  CREDENTIAL_MESSAGES,
  CREDENTIAL_TONE,
  checkMessages,
  credentialProblem,
  credentialState,
  takesClient,
  takesSignIn,
  takesToken,
  triggersPausing,
} from './credential-labels';
import { CredentialLendDialog, type Lent } from './credential-lend-dialog';
import { CredentialOpenTriggers } from './credential-open-triggers';

/** A control whose value a refused change sets back: the access pills of a grant or a lending. */
interface ValueHolder {
  readonly value: { set(value: string): void };
}

/**
 * What removing an account does, a line each (`removeSystemCredential`): its grants go first,
 * then its lendings to service accounts, whose triggers that act with it pause (each by how many),
 * then the account with its secret.
 */
export function removalLines(
  credential: Pick<SystemCredential, 'grants' | 'serviceAccounts'>,
  systemName: string,
): string[] {
  const lines: string[] = [];
  const groups = credential.grants.map((g) => g.groupName);
  if (groups.length) {
    lines.push(
      `${joinWords(groups)} no longer ${groups.length === 1 ? 'acts' : 'act'} with it: ` +
        `${groups.length === 1 ? 'its grant goes' : 'their grants go'} first.`,
    );
  }
  const lendings = credential.serviceAccounts;
  if (lendings.length) {
    const borrowers = `${joinWords(lendings.map((l) => l.name))} no longer ${lendings.length === 1 ? 'borrows' : 'borrow'} it`;
    const acting = lendings.filter((l) => l.triggers > 0);
    const total = acting.reduce((sum, l) => sum + l.triggers, 0);
    if (total) {
      const whose = joinWords(acting.map((l) => `${plural(l.triggers, 'trigger')} of ${l.name}`));
      const one = total === 1;
      lines.push(
        `${borrowers}: ${whose} ${one ? 'acts' : 'act'} with it and ${one ? 'pauses' : 'pause'} ` +
          `until ${one ? 'its author names' : 'their authors name'} another.`,
      );
    } else {
      lines.push(`${borrowers}; no trigger acts with it.`);
    }
  }
  lines.push(
    `Its token is deleted from the vault, and its sign-in revoked at ${systemName} where it ` +
      'offers that. Conversations that act with it stop at their next use of it.',
  );
  return lines;
}

/**
 * What withdrawing an account from a service account does: it borrows none on the system then,
 * and its triggers that act with it pause, by how many; nothing pauses when none does.
 */
export function withdrawalText(
  lending: Pick<CredentialLending, 'name' | 'triggers'>,
  systemName: string,
): string {
  const pausing = triggersPausing(lending);
  return (
    `${lending.name} borrows no account on ${systemName} then. ` +
    (pausing ? `${pausing}.` : `No trigger of ${lending.name} acts with it.`)
  );
}

/** What is open over the system's page about one of its accounts. */
type Screen = 'account' | 'reconnect' | 'lend' | 'rename';

/**
 * One of a company system's accounts (ADR-0072, decision 11), in a panel over its page: how it
 * stands, who it is at the system, who connected it, the groups and the service accounts it is lent
 * to (`READ` or `WRITE`) and the triggers open to anyone that act with it through them
 * (`openTriggers`, D2). OWNER and ADMIN lend it, store a new token or sign it in again, rename,
 * disable, enable and remove it here; for an installation of the system's GitHub App that GitHub
 * refused, which takes neither, they have GitHub asked again (ADR-0116). A chat's bot is set,
 * replaced and removed under Setup. What opens next, such as lending, comes back here.
 */
@Component({
  selector: 'app-credential-panel',
  imports: [
    ConfirmDialog,
    CredentialDialog,
    CredentialLendDialog,
    CredentialOpenTriggers,
    HlmButton,
    HlmInput,
    HlmNativeSelectImports,
    HlmSpinner,
    NgIcon,
    RouterLink,
    Time,
    ...FIELDS,
    ...PANEL,
    ...ROWS,
  ],
  providers: [
    provideIcons({
      lucideBan,
      lucideBot,
      lucideCirclePlay,
      lucideClipboardPaste,
      lucideLogIn,
      lucidePencil,
      lucideRefreshCw,
      lucideTrash2,
      lucideUsers,
      lucideX,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'hidden' },
  template: `
    <app-panel
      testId="account-dialog"
      [heading]="credential()?.name ?? 'Account'"
      [open]="screen() === 'account' && !!credential()"
      (closed)="leave('account')"
    >
      @if (credential(); as c) {
        @let state = stateOf(c);
        <div class="flex flex-col gap-4" [attr.data-credential]="c.id">
          <dl class="-mt-1.5">
            <div app-fact name="State">
              <app-state data-testid="credential-state" [tone]="tones[state.tone]">{{
                state.label
              }}</app-state>
            </div>
            <div app-fact name="Acts as">
              @if (c.login) {
                <span data-testid="credential-login">{{ c.login }}</span>, {{ withWords[c.kind] }}
              } @else {
                An unnamed user, {{ withWords[c.kind] }}
              }
            </div>
            <div app-fact name="Connected">
              <app-time mode="day" [value]="c.connectedAt" />{{
                c.connectedByName ? ', by ' + c.connectedByName : ''
              }}
            </div>
            <div app-fact name="Last used">
              @if (c.lastUsedAt; as used) {
                <app-time [value]="used" />
              } @else {
                Not yet
              }
            </div>
            @if (c.status !== 'OK' && c.lastError) {
              <div app-fact name="Refused with" data-testid="credential-error">
                {{ c.lastError }}
              </div>
            }
          </dl>

          @if (c.bot) {
            <div
              class="flex flex-col gap-1.5 text-sm text-pretty"
              data-testid="credential-bot-note"
            >
              <p>
                @if (c.serviceAccounts.length) {
                  Borrowed by
                  @for (lending of c.serviceAccounts; track lending.serviceIdentityId) {
                    <a
                      class="font-semibold underline underline-offset-2"
                      [routerLink]="[
                        '/c',
                        companyId(),
                        'service-identities',
                        lending.serviceIdentityId,
                      ]"
                      >{{ lending.name }}</a>{{ $last ? '.' : ', ' }}
                  }
                }
                It only receives and posts in the chat, and is lent to no one else.
              </p>
              <a
                class="text-primary w-fit font-semibold underline-offset-2 hover:underline"
                data-testid="credential-bot-link"
                queryParamsHandling="merge"
                [routerLink]="[]"
                [queryParams]="{ tab: 'setup' }"
                (click)="screen.set(null)"
                >Set, replace or remove it under Setup</a
              >
            </div>
          } @else {
            <section aria-labelledby="lent-to-title">
              <div class="flex min-h-9 items-center gap-3">
                <h3 id="lent-to-title" class="flex-1 text-[0.9375rem] font-bold">Lent to</h3>
                <button
                  type="button"
                  class="text-primary focus-visible:ring-ring/50 rounded-md px-1 py-1.5 text-[0.8125rem] font-semibold outline-none hover:underline focus-visible:ring-3"
                  data-testid="lend-credential"
                  (click)="screen.set('lend')"
                >
                  Lend it
                </button>
              </div>
              <ul class="divide-y border-t">
                @for (lending of c.serviceAccounts; track lending.serviceIdentityId) {
                  @let key = c.id + ':' + lending.serviceIdentityId;
                  <li
                    class="flex items-center gap-2.5 py-2.5"
                    data-testid="credential-lending"
                    [attr.data-service-account]="lending.name"
                  >
                    <span
                      class="text-muted-foreground flex shrink-0 text-lg max-md:hidden"
                      aria-hidden="true"
                      ><ng-icon name="lucideBot"
                    /></span>
                    <span class="flex min-w-0 flex-1 flex-col">
                      <a
                        class="truncate text-[0.9375rem] leading-5 font-semibold underline-offset-2 hover:underline"
                        [routerLink]="[
                          '/c',
                          companyId(),
                          'service-identities',
                          lending.serviceIdentityId,
                        ]"
                        >{{ lending.name }}</a
                      >
                      <span
                        class="text-muted-foreground text-[0.8125rem] leading-[1.125rem]"
                        data-testid="lending-since"
                        >{{
                          lending.status === 'SUSPENDED'
                            ? 'Suspended service account'
                            : 'Service account'
                        }}, {{ triggers(lending.triggers) }}, since
                        <app-time mode="short" [value]="lending.createdAt"
                      /></span>
                    </span>
                    <label class="sr-only" [attr.for]="'lending-access-' + key"
                      >What {{ lending.name }} may do with {{ c.name }}</label
                    >
                    <hlm-native-select
                      #lendingAccess
                      class="w-37 shrink-0"
                      [selectId]="'lending-access-' + key"
                      [value]="lending.access"
                      [disabled]="busy() === key"
                      (valueChange)="changeLending(c, lending, $event, lendingAccess)"
                    >
                      @for (option of accessOptions; track option.value) {
                        <option [value]="option.value">{{ option.label }}</option>
                      }
                    </hlm-native-select>
                    <button
                      hlmBtn
                      variant="ghost"
                      size="icon"
                      type="button"
                      class="text-muted-foreground shrink-0 max-md:size-11"
                      [attr.aria-label]="'Withdraw ' + c.name + ' from ' + lending.name"
                      [disabled]="busy() === key"
                      (click)="askWithdraw(c, lending)"
                    >
                      <ng-icon name="lucideX" aria-hidden="true" />
                    </button>
                  </li>
                }
                @for (grant of c.grants; track grant.id) {
                  <li
                    class="flex items-center gap-2.5 py-2.5"
                    data-testid="credential-grant"
                    [attr.data-group]="grant.groupName"
                  >
                    <span
                      class="text-muted-foreground flex shrink-0 text-lg max-md:hidden"
                      aria-hidden="true"
                      ><ng-icon name="lucideUsers"
                    /></span>
                    <span class="flex min-w-0 flex-1 flex-col">
                      <span class="truncate text-[0.9375rem] leading-5 font-semibold">{{
                        grant.groupName
                      }}</span>
                      <span
                        class="text-muted-foreground text-[0.8125rem] leading-[1.125rem]"
                        data-testid="grant-since"
                        >Group, since <app-time mode="short" [value]="grant.createdAt"
                      /></span>
                    </span>
                    <label class="sr-only" [attr.for]="'grant-access-' + grant.id"
                      >What {{ grant.groupName }} may do with {{ c.name }}</label
                    >
                    <hlm-native-select
                      #grantAccess
                      class="w-37 shrink-0"
                      [selectId]="'grant-access-' + grant.id"
                      [value]="grant.access"
                      [disabled]="busy() === grant.id"
                      (valueChange)="changeGrant(c, grant, $event, grantAccess)"
                    >
                      @for (option of accessOptions; track option.value) {
                        <option [value]="option.value">{{ option.label }}</option>
                      }
                    </hlm-native-select>
                    <button
                      hlmBtn
                      variant="ghost"
                      size="icon"
                      type="button"
                      class="text-muted-foreground shrink-0 max-md:size-11"
                      [attr.aria-label]="'Stop lending ' + c.name + ' to ' + grant.groupName"
                      [disabled]="busy() === grant.id"
                      (click)="removeGrant(c, grant)"
                    >
                      <ng-icon name="lucideX" aria-hidden="true" />
                    </button>
                  </li>
                }
                @if (!c.serviceAccounts.length && !c.grants.length) {
                  <li
                    class="text-muted-foreground py-3 text-sm text-pretty"
                    data-testid="credential-lent-none"
                  >
                    Nobody yet, so nothing acts with it. Lend it to a service account for its
                    triggers, or to a group for its people’s conversations.
                  </li>
                }
              </ul>
            </section>
            <app-credential-open-triggers
              class="empty:hidden"
              [companyId]="companyId()"
              [triggers]="c.openTriggers ?? []"
            />
            <div class="grid grid-cols-2 gap-x-3 border-t pt-2">
              @if (c.kind === 'APP') {
                <button
                  type="button"
                  data-testid="credential-check"
                  [class]="action"
                  [disabled]="!!system().paused || busy() === c.id"
                  (click)="checkAgain(c)"
                >
                  @if (busy() === c.id) {
                    <hlm-spinner aria-hidden="true" />
                  } @else {
                    <ng-icon name="lucideRefreshCw" aria-hidden="true" />
                  }
                  Check again
                </button>
              } @else if (canReconnect()) {
                <button
                  type="button"
                  data-testid="credential-reconnect"
                  [class]="action"
                  [disabled]="!!system().paused"
                  (click)="screen.set('reconnect')"
                >
                  <ng-icon
                    aria-hidden="true"
                    [name]="reconnectsBySignIn(c) ? 'lucideLogIn' : 'lucideClipboardPaste'"
                  />
                  {{ reconnectLabel(c) }}
                </button>
              }
              <button
                type="button"
                data-testid="credential-rename"
                [class]="action"
                (click)="openRename(c)"
              >
                <ng-icon name="lucidePencil" aria-hidden="true" />
                Rename
              </button>
              <button
                type="button"
                data-testid="credential-toggle"
                [class]="action"
                [disabled]="busy() === c.id"
                (click)="setEnabled(c, !c.enabled)"
              >
                <ng-icon aria-hidden="true" [name]="c.enabled ? 'lucideBan' : 'lucideCirclePlay'" />
                {{ c.enabled ? 'Disable' : 'Enable' }}
              </button>
              <button
                type="button"
                data-testid="credential-remove"
                [class]="action + ' text-destructive'"
                (click)="askRemove(c)"
              >
                <ng-icon name="lucideTrash2" aria-hidden="true" />
                Remove
              </button>
            </div>
          }
        </div>
      }
    </app-panel>

    <app-credential-dialog
      [companyId]="companyId()"
      [credential]="credential()"
      [open]="screen() === 'reconnect' && !!credential()"
      [system]="system()"
      (details)="screen.set('account')"
      (openChange)="$event || leave('reconnect')"
      (saved)="onReconnected($event)"
    />

    <app-credential-lend-dialog
      [companyId]="companyId()"
      [credential]="credential()"
      [credentials]="credentials()"
      [open]="screen() === 'lend' && !!credential()"
      [system]="system()"
      (lent)="onLent($event)"
      (openChange)="$event || back('lend')"
    />

    <app-panel
      testId="rename-credential-dialog"
      width="narrow"
      [heading]="'Rename ' + (credential()?.name ?? '')"
      [open]="screen() === 'rename' && !!credential()"
      (closed)="back('rename')"
    >
      <form id="rename-credential-form" novalidate (submit)="rename($event)">
        <app-field
          name="Name"
          for="rename-credential-name"
          hint="What it is lent to and the triggers that act with it stay as they are."
          [error]="renameError()"
        >
          <input
            hlmInput
            id="rename-credential-name"
            autocomplete="off"
            [attr.maxlength]="maxName"
            [value]="newName()"
            (input)="newName.set($any($event.target).value)"
          />
        </app-field>
      </form>
      <button
        panelFoot
        hlmBtn
        variant="outline"
        type="button"
        class="max-md:flex-1"
        (click)="back('rename')"
      >
        Cancel
      </button>
      <button
        panelFoot
        hlmBtn
        type="submit"
        form="rename-credential-form"
        class="max-md:flex-1"
        data-testid="rename-credential-save"
        [disabled]="renameBusy()"
      >
        @if (renameBusy()) {
          <hlm-spinner aria-hidden="true" />
        }
        Rename
      </button>
    </app-panel>

    <app-confirm-dialog
      confirmTestId="confirm-remove-credential"
      testId="remove-credential-dialog"
      [busy]="removing.busy()"
      [confirmLabel]="'Remove ' + removing.subject()?.name"
      [error]="removing.error()"
      [heading]="'Remove ' + removing.subject()?.name + '?'"
      [open]="removing.open()"
      (closed)="removing.close()"
      (confirm)="confirmRemove()"
    >
      This cannot be undone.
      <ul
        confirmDetails
        class="flex list-disc flex-col gap-1.5 rounded-xl border py-3 ps-8 pe-3.5 text-sm text-pretty"
        data-testid="remove-credential-effects"
      >
        @for (line of removeLines(); track $index) {
          <li>{{ line }}</li>
        }
      </ul>
    </app-confirm-dialog>

    <app-confirm-dialog
      confirmLabel="Withdraw"
      confirmTestId="confirm-withdraw"
      testId="withdraw-dialog"
      [busy]="withdrawing.busy()"
      [error]="withdrawing.error()"
      [heading]="
        'Withdraw ' +
        withdrawing.subject()?.credential?.name +
        ' from ' +
        withdrawing.subject()?.lending?.name +
        '?'
      "
      [open]="withdrawing.open()"
      (closed)="closeWithdraw()"
      (confirm)="confirmWithdraw()"
    >
      <span data-testid="withdraw-effects">{{ withdrawText() }}</span>
    </app-confirm-dialog>
  `,
})
export class CredentialPanel {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  readonly companyId = input.required<string>();
  readonly system = input.required<ExternalSystem>();
  /** The system's accounts, as last read: the one that is open is one of them. */
  readonly credentials = input.required<readonly SystemCredential[]>();
  /** Something about them changed: they are read again. */
  readonly changed = output<void>();

  protected readonly tones = CREDENTIAL_TONE;
  protected readonly withWords = CREDENTIAL_KIND_WITH;
  protected readonly accessOptions = ACCESS_OPTIONS;
  protected readonly maxName = MAX_CREDENTIAL_NAME;
  protected readonly stateOf = credentialState;
  protected readonly action = PANEL_ACTION;

  private readonly id = signal<string | null>(null);
  protected readonly screen = signal<Screen | null>(null);
  protected readonly credential = computed(
    () => this.credentials().find((c) => c.id === this.id()) ?? null,
  );
  protected readonly canReconnect = computed(
    () => takesToken(this.system()) || takesSignIn(this.system()),
  );

  /** The busy grant, lending (`credentialId:serviceIdentityId`) or account. */
  protected readonly busy = signal<string | null>(null);

  /**
   * Opens one of the accounts: what needs the reader, a new token or sign-in, at once; any other,
   * or with `about`, with how it stands and whom it is lent to.
   */
  show(credential: SystemCredential, options: { readonly about?: boolean } = {}): void {
    this.id.set(credential.id);
    const reconnects =
      credential.enabled &&
      credential.status !== 'OK' &&
      credential.kind !== 'APP' &&
      !credential.bot &&
      !this.system().paused &&
      this.canReconnect();
    this.screen.set(reconnects && !options.about ? 'reconnect' : 'account');
  }

  /** A panel was closed: nothing is open, unless another one opened in its place. */
  protected leave(screen: Screen): void {
    if (this.screen() === screen) this.screen.set(null);
  }

  /** What was opened from the account's panel leads back to it. */
  protected back(screen: Screen): void {
    if (this.screen() === screen) this.screen.set('account');
  }

  protected triggers(n: number): string {
    return n ? plural(n, 'trigger') : 'no trigger';
  }

  /** One that signed in signs in again where the system's app allows; anything else a token. */
  protected reconnectsBySignIn(credential: SystemCredential): boolean {
    return (
      takesSignIn(this.system()) && (credential.kind === 'OAUTH' || !takesToken(this.system()))
    );
  }

  protected reconnectLabel(credential: SystemCredential): string {
    if (this.reconnectsBySignIn(credential)) return 'Sign in again';
    return credential.kind === 'CLIENT' && takesClient(this.system()) ? 'New secret' : 'New token';
  }

  private key(credentialId: string) {
    return { companyId: this.companyId(), systemId: this.system().id, credentialId };
  }

  protected onReconnected(saved: SystemCredential): void {
    this.changed.emit();
    this.notify.success(
      `${saved.name} works again`,
      saved.login ? `As ${saved.login}.` : undefined,
    );
  }

  // --- Check an installation of the GitHub App again ------------------------------------------

  /**
   * Has GitHub asked again for an installation it refused (`checkSystemCredentialApp`): once GitHub
   * mints a token for it, it works again as it is, with its grants and lendings; while GitHub
   * refuses, its reason is shown and nothing changes.
   */
  protected async checkAgain(credential: SystemCredential): Promise<void> {
    if (this.busy()) return;
    this.busy.set(credential.id);
    try {
      const checked = await this.api.invoke(checkSystemCredentialApp, {
        ...this.key(credential.id),
      });
      this.changed.emit();
      this.notify.success(
        `${checked.name} works again`,
        checked.login ? `As ${checked.login}.` : undefined,
      );
    } catch (error) {
      this.notify.error(`${credential.name} does not work yet`, error, checkMessages(error));
    } finally {
      this.busy.set(null);
    }
  }

  // --- Rename, disable and enable -------------------------------------------------------------

  protected readonly newName = signal('');
  protected readonly renameError = signal<string | null>(null);
  protected readonly renameBusy = signal(false);

  protected openRename(credential: SystemCredential): void {
    this.newName.set(credential.name);
    this.renameError.set(null);
    this.screen.set('rename');
  }

  protected async rename(event: Event): Promise<void> {
    event.preventDefault();
    const credential = this.credential();
    const name = this.newName().trim();
    if (!credential || this.renameBusy()) return;
    if (!name) {
      this.renameError.set('Name the account.');
      return;
    }
    if (name === credential.name) {
      this.back('rename');
      return;
    }
    this.renameBusy.set(true);
    this.renameError.set(null);
    try {
      await this.api.invoke(updateSystemCredential, {
        ...this.key(credential.id),
        body: { name },
      });
      this.back('rename');
      this.changed.emit();
      this.notify.success(`${credential.name} is renamed ${name}`);
    } catch (error) {
      this.renameError.set(credentialProblem(error, this.system().name));
    } finally {
      this.renameBusy.set(false);
    }
  }

  protected async setEnabled(credential: SystemCredential, enabled: boolean): Promise<void> {
    if (this.busy()) return;
    this.busy.set(credential.id);
    try {
      await this.api.invoke(updateSystemCredential, {
        ...this.key(credential.id),
        body: { enabled },
      });
      this.changed.emit();
      if (enabled) {
        this.notify.success(`${credential.name} is enabled again`);
      } else {
        this.notify.success(
          `${credential.name} is disabled`,
          'Nothing acts with it until you enable it again.',
        );
      }
    } catch (error) {
      this.notify.error(
        `Couldn't ${enabled ? 'enable' : 'disable'} ${credential.name}`,
        error,
        CREDENTIAL_MESSAGES,
      );
    } finally {
      this.busy.set(null);
    }
  }

  // --- Remove ---------------------------------------------------------------------------------

  protected readonly removing = new Confirmation<SystemCredential>();
  protected readonly removeLines = computed(() => {
    const credential = this.removing.subject();
    return credential ? removalLines(credential, this.system().name) : [];
  });

  protected askRemove(credential: SystemCredential): void {
    this.screen.set(null);
    this.removing.ask(credential);
  }

  protected async confirmRemove(): Promise<void> {
    const credential = await this.removing.run(
      (credential) =>
        this.api.invoke(removeSystemCredential, {
          ...this.key(credential.id),
        }),
      CREDENTIAL_MESSAGES,
    );
    if (!credential) return;
    this.changed.emit();
    this.notify.success(`${credential.name} is removed`);
  }

  // --- Lend -----------------------------------------------------------------------------------

  protected onLent(lent: Lent): void {
    const name = this.credential()?.name ?? 'The account';
    this.changed.emit();
    this.notify.success(
      lent.to === 'group' ? `${name} is lent to ${lent.name}` : `${lent.name} borrows ${name} now`,
      ACCESS_LABELS[lent.access],
    );
  }

  protected async changeGrant(
    credential: SystemCredential,
    grant: CredentialGrant,
    value: string | null | undefined,
    pills: ValueHolder,
  ): Promise<void> {
    if ((value !== 'READ' && value !== 'WRITE') || value === grant.access) return;
    if (this.busy()) {
      pills.value.set(grant.access);
      return;
    }
    this.busy.set(grant.id);
    try {
      await this.api.invoke(updateGrant, {
        companyId: this.companyId(),
        grantId: grant.id,
        body: { access: value },
      });
      this.changed.emit();
      this.notify.success(
        `${grant.groupName} now has ${ACCESS_LABELS[value].toLowerCase()} access to ${credential.name}`,
        'It applies at the account’s next use.',
      );
    } catch (error) {
      pills.value.set(grant.access);
      this.notify.error("Couldn't change the grant", error, CREDENTIAL_MESSAGES);
    } finally {
      this.busy.set(null);
    }
  }

  protected async removeGrant(credential: SystemCredential, grant: CredentialGrant): Promise<void> {
    if (this.busy()) return;
    this.busy.set(grant.id);
    try {
      await this.api.invoke(deleteGrant, { companyId: this.companyId(), grantId: grant.id });
      this.changed.emit();
      this.notify.success(
        `${credential.name} is no longer lent to ${grant.groupName}`,
        'Conversations that act with it through the group stop at their next use of it.',
      );
    } catch (error) {
      this.notify.error("Couldn't withdraw the grant", error, CREDENTIAL_MESSAGES);
    } finally {
      this.busy.set(null);
    }
  }

  protected async changeLending(
    credential: SystemCredential,
    lending: CredentialLending,
    value: string | null | undefined,
    pills: ValueHolder,
  ): Promise<void> {
    if ((value !== 'READ' && value !== 'WRITE') || value === lending.access) return;
    const key = `${credential.id}:${lending.serviceIdentityId}`;
    if (this.busy()) {
      pills.value.set(lending.access);
      return;
    }
    this.busy.set(key);
    try {
      await this.api.invoke(lendSystemCredential, {
        ...this.key(credential.id),
        serviceIdentityId: lending.serviceIdentityId,
        body: { access: value as AccountAccess },
      });
      this.changed.emit();
      this.notify.success(
        `${lending.name} now has ${ACCESS_LABELS[value].toLowerCase()} access to ${credential.name}`,
        'It applies at the account’s next use.',
      );
    } catch (error) {
      pills.value.set(lending.access);
      this.notify.error("Couldn't change the lending", error, CREDENTIAL_MESSAGES);
    } finally {
      this.busy.set(null);
    }
  }

  protected readonly withdrawing = new Confirmation<{
    credential: SystemCredential;
    lending: CredentialLending;
  }>();
  protected readonly withdrawText = computed(() => {
    const target = this.withdrawing.subject();
    return target ? withdrawalText(target.lending, this.system().name) : '';
  });

  protected askWithdraw(credential: SystemCredential, lending: CredentialLending): void {
    this.screen.set(null);
    this.withdrawing.ask({ credential, lending });
  }

  /** Back to the account whose lending it was. */
  protected closeWithdraw(): void {
    this.withdrawing.close();
    this.screen.set('account');
  }

  protected async confirmWithdraw(): Promise<void> {
    const target = await this.withdrawing.run(
      (target) =>
        this.api.invoke(withdrawSystemCredential, {
          ...this.key(target.credential.id),
          serviceIdentityId: target.lending.serviceIdentityId,
        }),
      (error, target) =>
        toProblem(error).status === 404
          ? `${target.lending.name} no longer borrows ${target.credential.name}. Reload the page.`
          : problemMessage(error, CREDENTIAL_MESSAGES),
    );
    if (!target) return;
    this.changed.emit();
    this.notify.success(`${target.credential.name} is withdrawn from ${target.lending.name}`);
  }
}
