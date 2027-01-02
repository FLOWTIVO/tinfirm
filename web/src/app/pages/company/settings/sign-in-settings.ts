import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { provideIcons } from '@ng-icons/core';
import { lucideRefreshCw, lucideShieldCheck } from '@ng-icons/lucide';
import { CurrentCompany } from '../../../core/current-company';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { ROWS } from '../../../shared/place/rows';
import { THING } from '../../../shared/place/thing-page';
import { SettingsData } from './settings-data';
import { providerStanding, scimStanding } from './sign-in-view';

/**
 * Settings › Sign-in (ADR-0086 decision 15, ADR-0087 decision 11): how the company's people come and
 * go. The providers they sign in with are the deployment's (ADR-0075), read-only, each a page with
 * what its admin needs; SCIM, by which the identity provider adds and removes them, is another.
 */
@Component({
  selector: 'app-sign-in-settings',
  imports: [ErrorState, ListSkeleton, ROWS, RouterLink, THING],
  providers: [provideIcons({ lucideRefreshCw, lucideShieldCheck })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-thing-page
      heading="Sign-in"
      backLabel="settings"
      leaves="none"
      [back]="data.home()"
      [beside]="data.at.beside()"
    >
      <span thingState class="truncate">How people get in, and who makes members</span>
      <div class="flex max-w-2xl flex-col md:gap-4 md:p-5">
        @if (data.signIn.error()) {
          <app-error-state
            class="block max-md:p-4"
            heading="Couldn’t load the identity providers"
            [error]="data.signIn.error()"
            (retry)="data.signIn.reload()"
          />
        } @else if (data.signIn.hasValue()) {
          <app-sheet data-testid="sign-in-providers">
            <app-row-group heading="Identity providers" [count]="providers().length || undefined">
              @for (row of providers(); track row.provider.id) {
                <li>
                  <a
                    app-setting
                    icon="lucideShieldCheck"
                    [name]="row.provider.name"
                    [routerLink]="[
                      '/c',
                      current.id(),
                      'settings',
                      'sign-in',
                      'providers',
                      row.provider.id,
                    ]"
                    [attr.data-testid]="'sign-in-provider-' + row.provider.id"
                  >
                    <span settingValue>
                      @if (row.standing.state; as state) {
                        <app-state [tone]="state.tone">{{ state.text }}</app-state> ·
                      }
                      {{ row.standing.text }}
                    </span>
                  </a>
                </li>
              } @empty {
                <li
                  class="text-muted-foreground px-4 py-3 text-sm text-pretty @2xl:px-4.5"
                  data-testid="sign-in-no-providers"
                >
                  None makes members of this company. People sign in with a password, or with a
                  provider of this Tinfirm once an admin adds them.
                </li>
              }
            </app-row-group>
          </app-sheet>
        } @else {
          <app-list-skeleton [rows]="1" />
        }
        @if (data.scim.error()) {
          <app-error-state
            class="block max-md:p-4"
            heading="Couldn’t load SCIM"
            [error]="data.scim.error()"
            (retry)="data.scim.reload()"
          />
        } @else if (scim(); as standing) {
          <app-sheet class="max-md:border-t">
            <app-row-group heading="New and leaving people">
              <li>
                <a
                  app-setting
                  icon="lucideRefreshCw"
                  name="SCIM"
                  data-testid="scim"
                  [routerLink]="['/c', current.id(), 'settings', 'sign-in', 'scim']"
                >
                  <span settingValue>
                    @if (standing.state; as state) {
                      <app-state [tone]="state.tone">{{ state.text }}</app-state> ·
                    }
                    {{ standing.text }}
                  </span>
                </a>
              </li>
            </app-row-group>
          </app-sheet>
        }
        <p
          class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] max-md:border-t max-md:px-4 max-md:py-3"
        >
          Whoever runs this Tinfirm adds or changes a provider.
        </p>
      </div>
    </app-thing-page>
  `,
})
export class SignInSettings {
  protected readonly current = inject(CurrentCompany);
  protected readonly data = inject(SettingsData);

  protected readonly providers = computed(() => {
    const signIn = this.data.signIn.hasValue() ? this.data.signIn.value() : undefined;
    return (signIn?.providers ?? []).map((provider) => ({
      provider,
      standing: providerStanding(provider, !!signIn?.samlServed),
    }));
  });
  protected readonly scim = computed(() => {
    const { scim, scimTokens } = this.data;
    const status = scim.hasValue() ? scim.value() : undefined;
    return (
      status && scimStanding(status, scimTokens.hasValue() ? scimTokens.value().items : undefined)
    );
  });
}
