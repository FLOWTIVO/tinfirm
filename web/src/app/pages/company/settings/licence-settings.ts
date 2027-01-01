import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { provideIcons } from '@ng-icons/core';
import { lucideCalendarDays, lucideKeyRound } from '@ng-icons/lucide';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { LicenceState } from '../../../core/licence';
import { Session } from '../../../core/session';
import { ErrorState } from '../../../shared/error-state';
import { licenceDay } from '../../../shared/licence-labels';
import { LicencePlan } from '../../../shared/licence-plan';
import { Setting, Sheet } from '../../../shared/place/rows';
import { THING } from '../../../shared/place/thing-page';
import { SettingsData } from './settings-data';

/**
 * Settings › Licence (ADR-0077 decision 6), read-only for the company's Owners and Admins: the
 * edition, the seats used of those licensed and the end. One key covers the instance, so an
 * instance admin enters it on the instance's licence page, never here.
 */
@Component({
  selector: 'app-licence-settings',
  imports: [ErrorState, HlmSkeleton, LicencePlan, RouterLink, Setting, Sheet, THING],
  providers: [provideIcons({ lucideCalendarDays, lucideKeyRound })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-thing-page
      heading="Licence"
      backLabel="settings"
      leaves="none"
      [back]="data.home()"
      [beside]="data.at.beside()"
    >
      <span thingState class="truncate">One licence covers every company here</span>
      <div class="flex max-w-2xl flex-col md:gap-4 md:p-5">
        @if (state.licence.error() && !licence()) {
          <app-error-state
            class="block max-md:p-4"
            [error]="state.licence.error()"
            heading="Couldn’t load the licence"
            (retry)="state.reload()"
          />
        } @else if (licence(); as l) {
          <app-licence-plan class="max-md:p-4" [licence]="l" />
          <app-sheet class="max-md:border-t">
            <ul class="divide-y" aria-label="About the licence">
              @if (l.endsAt) {
                <li>
                  <div
                    app-setting
                    wrap
                    icon="lucideCalendarDays"
                    name="Ends"
                    data-testid="licence-ends"
                    [value]="ends()"
                    [opens]="false"
                  ></div>
                </li>
              }
              <li>
                @if (instanceAdmin()) {
                  <a
                    app-setting
                    icon="lucideKeyRound"
                    name="The licence of this instance"
                    value="Its key, its features and the next one"
                    data-testid="instance-licence"
                    routerLink="/admin/licence"
                  ></a>
                } @else {
                  <div
                    app-setting
                    wrap
                    icon="lucideKeyRound"
                    name="Its key"
                    value="An instance admin enters it"
                    data-testid="instance-licence"
                    [opens]="false"
                  ></div>
                }
              </li>
            </ul>
          </app-sheet>
        } @else {
          <div class="flex flex-col gap-3 max-md:p-4" aria-busy="true">
            <hlm-skeleton class="h-6 w-40" />
            <hlm-skeleton class="h-4 w-56" />
          </div>
        }
      </div>
    </app-thing-page>
  `,
})
export class LicenceSettings {
  protected readonly state = inject(LicenceState);
  private readonly session = inject(Session);
  protected readonly data = inject(SettingsData);

  protected readonly licence = this.state.value;
  protected readonly instanceAdmin = this.session.isInstanceAdmin;
  /** The day it ends, and past it the day its paid features stop. */
  protected readonly ends = computed(() => {
    const licence = this.licence();
    const day = licenceDay(licence?.endsAt);
    return licence?.graceEndsAt && (licence.state === 'GRACE' || licence.state === 'EXPIRED')
      ? `${day}. Paid features stop after 30 days of grace, on ${licenceDay(licence.graceEndsAt)}`
      : day;
  });
}
