import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideExternalLink,
  lucideKeyRound,
  lucidePlus,
  lucideUserCog,
  lucideUserPlus,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { createScimToken, revokeScimToken } from '../../../api/generated/functions';
import type { ScimToken } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { Confirmation, ConfirmDialog } from '../../../shared/confirm-dialog';
import { ErrorAlert } from '../../../shared/error-alert';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { CopyField, Field } from '../../../shared/place/field';
import { Notice } from '../../../shared/place/notice';
import { PANEL } from '../../../shared/place/panel';
import { ROWS } from '../../../shared/place/rows';
import { THING } from '../../../shared/place/thing-page';
import { Segmented, type SegmentedOption } from '../../../shared/segmented';
import { Time } from '../../../shared/time';
import { expiresAtFor } from '../../me/create-token-panel';
import { SettingsData } from './settings-data';
import {
  MAX_ACTIVE_SCIM_TOKENS,
  newMemberRole,
  SCIM_GUIDES,
  scimTokenActive,
} from './sign-in-view';

/** Expiry choices of a SCIM token, in days; `0` is never, which identity providers expect. */
const SCIM_EXPIRY: readonly SegmentedOption[] = [
  { value: '90', label: '90 days' },
  { value: '365', label: '1 year' },
  { value: '0', label: 'Never' },
];

/**
 * Settings › Sign-in › SCIM (ADR-0087 decision 11): whether the deployment allows SCIM for the
 * company and the licence serves it, the base URL to paste at the identity provider, the role a new
 * member gets, who decides roles after, and the company's tokens. The OWNER issues a token, shown
 * once with a copy button, and revokes one; an ADMIN reads. Revoking works in every edition, so a
 * token can be stopped after the licence ended.
 */
@Component({
  selector: 'app-scim-settings',
  imports: [
    ConfirmDialog,
    CopyField,
    ErrorAlert,
    ErrorState,
    Field,
    HlmButton,
    HlmInput,
    HlmSpinner,
    ListSkeleton,
    NgIcon,
    Notice,
    PANEL,
    ROWS,
    Segmented,
    THING,
    Time,
  ],
  providers: [
    provideIcons({ lucideExternalLink, lucideKeyRound, lucidePlus, lucideUserCog, lucideUserPlus }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-thing-page
      heading="SCIM"
      backLabel="sign-in"
      leaves="back"
      [back]="data.home().concat('sign-in')"
      [beside]="data.at.beside()"
    >
      <span thingState class="truncate">Your identity provider adds and removes members</span>
      @if (canManage()) {
        <button
          thingActions
          hlmBtn
          variant="outline"
          type="button"
          class="max-md:size-11 max-md:border-transparent max-md:bg-transparent max-md:p-0 max-md:text-xl"
          aria-haspopup="dialog"
          data-testid="scim-new-token"
          [disabled]="!canIssue()"
          (click)="openCreate()"
        >
          <ng-icon name="lucidePlus" aria-hidden="true" />
          <span class="max-md:sr-only">New token</span>
        </button>
      }
      <div class="flex max-w-2xl flex-col md:gap-4 md:p-5">
        @if (data.scim.error()) {
          <app-error-state
            class="block max-md:p-4"
            heading="Couldn’t load SCIM"
            [error]="data.scim.error()"
            (retry)="data.scim.reload()"
          />
        } @else if (data.scim.hasValue()) {
          @let s = data.scim.value();
          <div class="flex flex-col gap-3.5 max-md:p-4">
            @if (!s.enabled) {
              <app-notice heading="Not allowed for this company" data-testid="scim-not-enabled">
                Whoever runs this Tinfirm allows it in the deployment:
                <code class="font-mono text-xs wrap-anywhere">companies[].scim.enabled</code> in the
                Helm chart, or
                <code class="font-mono text-xs wrap-anywhere"
                  >TINFIRM_COMPANIES_&lt;KEY&gt;_SCIM_ENABLED=true</code
                >.
              </app-notice>
            } @else if (!s.licensed) {
              <app-notice
                tone="warn"
                heading="Needs an Enterprise licence"
                data-testid="scim-not-licensed"
              >
                Until then your identity provider’s requests are refused, and whoever leaves is
                removed under People. Revoking a token still works.
              </app-notice>
            }
            <app-copy-field
              label="Base URL"
              hint="Paste it at your identity provider, as its SCIM tenant or base URL."
              testId="scim-base-url"
              [value]="s.baseUrl"
            />
          </div>
          <app-sheet class="max-md:border-t">
            <ul class="divide-y" aria-label="What SCIM decides">
              <li>
                <div
                  app-setting
                  wrap
                  icon="lucideUserPlus"
                  name="New members"
                  data-testid="scim-default-role"
                  [value]="newMembers(s.defaultRole)"
                  [opens]="false"
                ></div>
              </li>
              <li>
                <div
                  app-setting
                  wrap
                  icon="lucideUserCog"
                  name="Roles"
                  data-testid="scim-role-source"
                  [value]="
                    s.roleSource === 'IDP'
                      ? 'Your identity provider decides them; they are not changed here'
                      : 'Given once, when they are added; changed here after'
                  "
                  [opens]="false"
                ></div>
              </li>
            </ul>
          </app-sheet>
          @if (data.scimTokens.error()) {
            <app-error-state
              class="block max-md:p-4"
              heading="Couldn’t load the tokens"
              [error]="data.scimTokens.error()"
              (retry)="data.scimTokens.reload()"
            />
          } @else if (data.scimTokens.hasValue()) {
            <app-sheet class="max-md:border-t">
              <app-row-group heading="Tokens" [count]="tokens().length || undefined">
                @for (token of tokens(); track token.id) {
                  @let active = isActive(token);
                  <li>
                    <div
                      app-setting
                      wrap
                      [name]="token.name"
                      [opens]="false"
                      [attr.data-testid]="'scim-token-' + token.id"
                    >
                      <app-tile settingLead icon="lucideKeyRound" [off]="!active" />
                      <span settingValue data-testid="scim-token-meta">
                        @if (token.revokedAt) {
                          Revoked ·
                        } @else if (!active) {
                          <app-state tone="fail">Expired</app-state> ·
                        }
                        @if (token.lastUsedAt; as at) {
                          Used <app-time [value]="at" />
                        } @else {
                          Never used
                        }
                        @if (active && token.expiresAt) {
                          · until <app-time mode="day" [value]="token.expiresAt" />
                        }
                        · issued <app-time mode="short" [value]="token.createdAt" />
                        {{ token.createdByName ? 'by ' + token.createdByName : '' }}
                      </span>
                      @if (canManage() && !token.revokedAt) {
                        <button
                          settingEnd
                          hlmBtn
                          variant="outline"
                          size="sm"
                          type="button"
                          class="max-md:h-10"
                          [attr.aria-label]="'Revoke ' + token.name"
                          (click)="revoking.ask(token)"
                        >
                          Revoke
                        </button>
                      }
                    </div>
                  </li>
                } @empty {
                  <li
                    class="text-muted-foreground px-4 py-3 text-sm @2xl:px-4.5"
                    data-testid="scim-no-tokens"
                  >
                    No token yet
                  </li>
                }
              </app-row-group>
            </app-sheet>
            <p
              class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty max-md:border-t max-md:px-4 max-md:pt-3"
            >
              Two can work at once: paste the next one, then revoke the old one.
              @if (!canManage()) {
                An owner issues and revokes them.
              }
            </p>
          } @else {
            <app-list-skeleton [rows]="1" />
          }
          <p
            class="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-sm max-md:px-4 max-md:py-3"
            data-testid="scim-guides"
          >
            Guides:
            @for (guide of guides; track guide.href) {
              <a
                class="text-primary inline-flex items-center gap-1 font-semibold underline-offset-4 hover:underline"
                target="_blank"
                rel="noopener"
                [href]="guide.href"
                >{{ guide.label }} <ng-icon name="lucideExternalLink" size="14" aria-hidden="true"
              /></a>
            }
          </p>
        } @else {
          <app-list-skeleton [rows]="3" />
        }
      </div>
    </app-thing-page>

    <app-panel
      testId="scim-token-panel"
      [heading]="issued() ? issuedName() : 'New SCIM token'"
      [open]="createOpen()"
      (closed)="closeCreate()"
    >
      @if (issued(); as secret) {
        <div class="flex flex-col gap-4">
          <app-notice tone="warn" data-testid="scim-token-once"
            >Copy it now. It is not shown again.</app-notice
          >
          <app-copy-field
            wrap
            label="Token"
            hint="Paste it at your identity provider as its secret token. Whoever holds it can add, change and remove members."
            testId="scim-secret"
            [value]="secret"
          />
        </div>
      } @else {
        <form id="scim-token-form" class="flex flex-col gap-4" novalidate (submit)="issue($event)">
          <app-error-alert [message]="createError()" />
          <app-field for="scim-token-name" label="Name">
            <input
              hlmInput
              id="scim-token-name"
              autocomplete="off"
              maxlength="100"
              placeholder="Entra ID"
              [value]="name()"
              (input)="name.set($any($event.target).value)"
            />
          </app-field>
          <app-field
            group
            for="scim-token-expiry"
            label="Expires"
            hint="Your identity provider stops adding and removing people when it expires."
          >
            <app-segmented
              inputId="scim-token-expiry"
              labelledBy="scim-token-expiry-label"
              [options]="expiryChoices"
              [(value)]="expiry"
            />
          </app-field>
        </form>
      }
      <div panelFoot class="contents">
        @if (issued()) {
          <button hlmBtn type="button" class="max-md:flex-1" (click)="closeCreate()">
            I have copied it
          </button>
        } @else {
          <button
            hlmBtn
            type="submit"
            form="scim-token-form"
            class="max-md:flex-1"
            data-testid="scim-issue"
            [disabled]="creating() || !name().trim()"
          >
            @if (creating()) {
              <hlm-spinner aria-hidden="true" />
            }
            Issue token
          </button>
        }
      </div>
    </app-panel>

    <app-confirm-dialog
      [open]="revoking.open()"
      heading="Revoke {{ revoking.subject()?.name }}?"
      confirmLabel="Revoke"
      [busy]="revoking.busy()"
      [error]="revoking.error()"
      (confirm)="confirmRevoke()"
      (closed)="revoking.close()"
    >
      Your identity provider’s requests with it are refused at once. You can’t undo this.
    </app-confirm-dialog>
  `,
})
export class ScimSettings {
  private readonly api = inject(Api);
  private readonly current = inject(CurrentCompany);
  private readonly notify = inject(Notify);

  protected readonly data = inject(SettingsData);

  protected readonly guides = SCIM_GUIDES;
  protected readonly newMembers = newMemberRole;
  protected readonly expiryChoices = SCIM_EXPIRY;

  private readonly companyId = computed(() => this.current.id() ?? '');

  /** Only the OWNER issues and revokes (`MANAGE_PROVISIONING`); an ADMIN reads. */
  protected readonly canManage = computed(() => this.current.access().role === 'OWNER');

  protected readonly tokens = computed<readonly ScimToken[]>(() =>
    this.data.scimTokens.hasValue() ? this.data.scimTokens.value().items : [],
  );

  protected readonly canIssue = computed(() => {
    if (!this.data.scim.hasValue()) return false;
    const { enabled, licensed } = this.data.scim.value();
    const active = this.tokens().filter((t) => scimTokenActive(t)).length;
    return enabled && licensed && active < MAX_ACTIVE_SCIM_TOKENS;
  });

  protected isActive(token: ScimToken): boolean {
    return scimTokenActive(token);
  }

  // --- Issue ----------------------------------------------------------------------------------

  protected readonly createOpen = signal(false);
  protected readonly name = signal('');
  protected readonly expiry = signal('0');
  protected readonly creating = signal(false);
  protected readonly createError = signal<string | null>(null);
  /** The token, shown once; dropped when the panel closes. */
  protected readonly issued = signal<string | null>(null);
  protected readonly issuedName = signal('');

  protected openCreate(): void {
    this.name.set('');
    this.expiry.set('0');
    this.createError.set(null);
    this.issued.set(null);
    this.createOpen.set(true);
  }

  protected closeCreate(): void {
    this.createOpen.set(false);
    this.issued.set(null);
  }

  protected async issue(event: Event): Promise<void> {
    event.preventDefault();
    const name = this.name().trim();
    if (!name || this.creating()) return;
    this.creating.set(true);
    this.createError.set(null);
    try {
      const created = await this.api.invoke(createScimToken, {
        companyId: this.companyId(),
        body: { name, expiresAt: expiresAtFor(Number(this.expiry())) },
      });
      this.issued.set(created.secret);
      this.issuedName.set(created.token.name);
      this.data.scimTokens.update((list) => ({ items: [created.token, ...(list?.items ?? [])] }));
    } catch (error) {
      this.createError.set(problemMessage(error));
    } finally {
      this.creating.set(false);
    }
  }

  // --- Revoke ---------------------------------------------------------------------------------

  protected readonly revoking = new Confirmation<ScimToken>();

  protected async confirmRevoke(): Promise<void> {
    const token = await this.revoking.run(
      (token) =>
        this.api.invoke(revokeScimToken, { companyId: this.companyId(), tokenId: token.id }),
      { 'status:404': 'This token no longer exists. Reload the page.' },
    );
    if (!token) return;
    const now = new Date().toISOString();
    this.data.scimTokens.update((list) => ({
      items: (list?.items ?? []).map((t) => (t.id === token.id ? { ...t, revokedAt: now } : t)),
    }));
    this.notify.success(`${token.name} revoked`, 'Requests with it are refused.');
  }
}
