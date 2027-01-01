import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  resource,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideAppWindow,
  lucideBuilding2,
  lucideFingerprint,
  lucideKeyRound,
  lucideLogOut,
  lucidePlus,
  lucideRectangleEllipsis,
  lucideSunMoon,
} from '@ng-icons/lucide';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmButton } from '@spartan-ng/helm/button';
import { Api } from '../../api/generated/api';
import { getSystemInfo } from '../../api/generated/functions';
import { mediaQuery, WIDE_SCREEN } from '../../core/media-query';
import { Notify } from '../../core/notify';
import { ROLE_LABELS } from '../../core/permissions';
import { Session } from '../../core/session';
import { type Theme, ThemeService } from '../../core/theme';
import { CopyButton } from '../../shared/copy-button';
import { PlacePage } from '../../shared/place/place-page';
import { ROWS } from '../../shared/place/rows';
import { RoleBadge } from '../../shared/role-badge';
import { Segmented, type SegmentedOption } from '../../shared/segmented';
import { UnfoldRow } from '../../shared/unfold-row';
import { ActsAsYou, appsStanding, tokensStanding } from './acts-as-you';
import { ConnectedApps } from './connected-apps';
import { GmailLinks } from './gmail-links';
import { PasswordPanel } from './password-panel';
import { PersonalTokens } from './personal-tokens';

const THEMES: readonly SegmentedOption[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'device', label: 'Device' },
];

/**
 * You › Profile: who the reader is here (their name, companies, password and user ID), what holds
 * for this browser alone (its theme and its session), and the version that runs. What acts as them,
 * their access tokens and the apps they connected, stands beside it on a wide screen, and behind a
 * row each elsewhere.
 */
@Component({
  selector: 'app-profile',
  imports: [
    ConnectedApps,
    CopyButton,
    GmailLinks,
    HlmBadge,
    HlmButton,
    NgIcon,
    PasswordPanel,
    PersonalTokens,
    PlacePage,
    ROWS,
    RoleBadge,
    RouterLink,
    Segmented,
    UnfoldRow,
  ],
  providers: [
    ActsAsYou,
    provideIcons({
      lucideAppWindow,
      lucideBuilding2,
      lucideFingerprint,
      lucideKeyRound,
      lucideLogOut,
      lucidePlus,
      lucideRectangleEllipsis,
      lucideSunMoon,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-place-page id="you">
      @if (user(); as u) {
        <div class="grid items-start gap-5 lg:grid-cols-2">
          <div class="flex min-w-0 flex-col">
            <app-sheet>
              <div class="flex items-center gap-3.5 p-4">
                <app-tile class="size-13! text-sm!" [person]="u.displayName" />
                <div class="min-w-0 flex-1">
                  <h2 class="truncate text-[1.0625rem] leading-6 font-bold">{{ u.displayName }}</h2>
                  <p class="text-muted-foreground truncate text-[0.8125rem] leading-[1.1875rem]">
                    {{ u.email }}
                  </p>
                </div>
                @if (u.instanceAdmin) {
                  <span hlmBadge variant="secondary">Instance admin</span>
                }
              </div>
              <app-unfold-row
                bare
                icon="lucideBuilding2"
                heading="Companies"
                data-testid="companies"
                [summary]="companies()"
              >
                <ul class="divide-y">
                  @for (m of u.memberships; track m.companyId) {
                    <li>
                      <a
                        app-setting
                        [name]="m.companyName"
                        [routerLink]="['/c', m.companyId, 'inbox']"
                      >
                        <app-role-badge settingEnd [role]="m.role" />
                      </a>
                    </li>
                  } @empty {
                    <li class="text-muted-foreground px-4 py-3">
                      You are not a member of any company yet.
                    </li>
                  }
                </ul>
              </app-unfold-row>
              <div class="divide-y border-t">
                @if (isLocal()) {
                  <button
                    app-setting
                    type="button"
                    icon="lucideRectangleEllipsis"
                    name="Password"
                    value="You sign in with it"
                    aria-haspopup="dialog"
                    data-testid="password"
                    (click)="changing.set(true)"
                  ></button>
                } @else {
                  <div
                    app-setting
                    wrap
                    icon="lucideRectangleEllipsis"
                    name="Password"
                    value="You sign in with single sign-on. Change it with your identity provider"
                    data-testid="sso-password-note"
                    [opens]="false"
                  ></div>
                }
                @if (!wide()) {
                  <a
                    app-setting
                    icon="lucideKeyRound"
                    name="Access tokens"
                    data-testid="to-tokens"
                    [routerLink]="['/me/tokens']"
                  >
                    @if (tokens(); as t) {
                      <span settingValue>
                        @if (t.tone) {
                          <app-state [tone]="t.tone">{{ t.state }}</app-state> ·
                        }
                        {{ t.text }}
                      </span>
                    }
                  </a>
                  <a
                    app-setting
                    icon="lucideAppWindow"
                    name="Connected apps"
                    data-testid="to-apps"
                    [value]="apps()"
                    [routerLink]="['/me/apps']"
                  ></a>
                }
                <div app-setting name="Theme" icon="lucideSunMoon" [opens]="false">
                  <app-segmented
                    settingEnd
                    class="w-auto! shrink-0"
                    inputId="theme"
                    label="Theme"
                    [options]="themes"
                    [value]="theme()"
                    (valueChange)="pickTheme($event)"
                  />
                </div>
                <div
                  app-setting
                  icon="lucideFingerprint"
                  name="Your user ID"
                  data-testid="user-id"
                  [value]="u.id"
                  [opens]="false"
                >
                  <app-copy-button settingEnd ariaLabel="Copy your user ID" [value]="u.id" />
                </div>
                <button
                  app-setting
                  type="button"
                  name="Log out"
                  icon="lucideLogOut"
                  data-testid="log-out"
                  [opens]="false"
                  (click)="logOut()"
                ></button>
              </div>
            </app-sheet>
            @if (system.hasValue()) {
              <p
                class="text-muted-foreground px-4 py-3 text-xs max-md:border-t md:px-1"
                data-testid="version"
              >
                Tinfirm {{ system.value().version }}
              </p>
            }
          </div>
          @if (wide()) {
            <div class="flex min-w-0 flex-col gap-4">
              <section aria-labelledby="tokens-title">
                <div class="flex min-h-9.5 items-start justify-between gap-2 px-0.5">
                  <h2
                    class="text-muted-foreground py-1.5 text-[0.8125rem] leading-5 font-semibold"
                    id="tokens-title"
                  >
                    Access tokens
                    <span class="font-mono text-xs font-medium">{{ count().tokens || '' }}</span>
                  </h2>
                  <button
                    hlmBtn
                    variant="outline"
                    size="sm"
                    type="button"
                    aria-haspopup="dialog"
                    data-testid="new-token"
                    (click)="list.create()"
                  >
                    <ng-icon name="lucidePlus" aria-hidden="true" />
                    New token
                  </button>
                </div>
                <app-personal-tokens #list />
              </section>
              <section aria-labelledby="apps-title">
                <h2
                  class="text-muted-foreground px-0.5 pt-1.5 pb-2 text-[0.8125rem] leading-5 font-semibold"
                  id="apps-title"
                >
                  Connected apps
                  <span class="font-mono text-xs font-medium">{{ count().apps || '' }}</span>
                </h2>
                <app-connected-apps />
              </section>
              @if (count().mail || actsAsYou.links.error()) {
                <section aria-labelledby="mail-title">
                  <h2
                    class="text-muted-foreground px-0.5 pt-1.5 pb-2 text-[0.8125rem] leading-5 font-semibold"
                    id="mail-title"
                  >
                    Mail
                    <span class="font-mono text-xs font-medium">{{ count().mail || '' }}</span>
                  </h2>
                  <app-gmail-links />
                </section>
              }
            </div>
          }
        </div>
        <app-password-panel
          [open]="changing()"
          [email]="u.email"
          (changed)="actsAsYou.tokens.reload(); actsAsYou.grants.reload()"
          (closed)="changing.set(false)"
        />
      }
    </app-place-page>
  `,
})
export class Profile {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly notify = inject(Notify);
  private readonly session = inject(Session);
  private readonly themeService = inject(ThemeService);
  protected readonly actsAsYou = inject(ActsAsYou);

  protected readonly wide = mediaQuery(WIDE_SCREEN);
  protected readonly user = this.session.user;
  protected readonly isLocal = computed(() => this.user()?.authSource === 'LOCAL');
  /** "Acme as Owner, Beta Labs as Member". */
  protected readonly companies = computed(
    () =>
      (this.user()?.memberships ?? [])
        .map((m) => `${m.companyName} as ${ROLE_LABELS[m.role]}`)
        .join(', ') || 'None yet',
  );
  protected readonly tokens = computed(() => {
    const { tokens } = this.actsAsYou;
    return tokens.hasValue() ? tokensStanding(tokens.value()) : undefined;
  });
  protected readonly apps = computed(() => {
    const { grants, links } = this.actsAsYou;
    return grants.hasValue() && links.hasValue()
      ? appsStanding(grants.value(), links.value().items)
      : '';
  });
  protected readonly count = computed(() => {
    const { tokens, grants, links } = this.actsAsYou;
    return {
      tokens: tokens.hasValue() ? tokens.value().length : 0,
      apps: grants.hasValue() ? grants.value().length : 0,
      mail: links.hasValue() ? links.value().items.length : 0,
    };
  });
  protected readonly changing = signal(false);

  // --- This browser -----------------------------------------------------------------------------

  protected readonly themes = THEMES;
  protected readonly theme = computed(() => this.themeService.preference() ?? 'device');
  protected readonly system = resource({ loader: () => this.api.invoke(getSystemInfo, {}) });

  protected pickTheme(value: string): void {
    this.themeService.set(value === 'device' ? null : (value as Theme));
  }

  protected async logOut(): Promise<void> {
    try {
      await this.session.logout();
    } catch (error) {
      // The local session is gone either way; tell the user the server may still have it.
      this.notify.error('Logged out on this device only', error);
    }
    await this.router.navigate(['/login']);
  }
}
