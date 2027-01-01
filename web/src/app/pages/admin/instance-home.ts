import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { provideIcons } from '@ng-icons/core';
import {
  lucideBadgeCheck,
  lucideBug,
  lucideBuilding2,
  lucideScrollText,
  lucideUsers,
} from '@ng-icons/lucide';
import { Api } from '../../api/generated/api';
import {
  getSystemInfo,
  listCompanies,
  listErrorReports,
  listInstanceAuditEvents,
  listUsers,
} from '../../api/generated/functions';
import { LicenceState } from '../../core/licence';
import { PlacePage } from '../../shared/place/place-page';
import { ROWS } from '../../shared/place/rows';
import type { Tone } from '../../shared/place/state-text';
import {
  companiesLine,
  ended,
  licenceLine,
  newestError,
  newestEvent,
  usersLine,
} from './instance-view';

interface InstanceRow {
  readonly id: string;
  readonly name: string;
  readonly icon: string;
  readonly link: string;
  /** How it stands. */
  readonly value: string;
  readonly tone?: Tone;
}

/**
 * `/admin` on a phone (ADR-0146): the pages of the instance as a list, each with how it stands. A
 * computer has them as tabs and opens the first. A row whose read fails only loses its words: the
 * page behind it says what went wrong.
 */
@Component({
  selector: 'app-instance-home',
  imports: [PlacePage, ROWS, RouterLink],
  providers: [
    provideIcons({
      lucideBadgeCheck,
      lucideBug,
      lucideBuilding2,
      lucideScrollText,
      lucideUsers,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-place-page id="instance" [tabs]="false">
      <app-sheet>
        <ul class="divide-y" aria-label="Pages of this instance">
          @for (page of pages(); track page.link) {
            <li>
              <a
                app-setting
                [icon]="page.icon"
                [name]="page.name"
                [value]="page.value"
                [tone]="page.tone ?? 'muted'"
                [routerLink]="page.link"
                [attr.data-testid]="'to-' + page.id"
              ></a>
            </li>
          }
        </ul>
      </app-sheet>
      <p
        class="text-muted-foreground border-t px-4 py-3 text-[0.8125rem] leading-[1.1875rem]"
        data-testid="instance-version"
      >
        This Tinfirm as a whole, for every company on it.
        @if (system.hasValue()) {
          Version {{ system.value().version }}
        }
      </p>
    </app-place-page>
  `,
})
export class InstanceHome {
  private readonly api = inject(Api);
  private readonly licence = inject(LicenceState);

  protected readonly system = resource({ loader: () => this.api.invoke(getSystemInfo, {}) });
  private readonly users = resource({
    loader: () => this.api.invoke(listUsers, { limit: 100 }),
  });
  private readonly companies = resource({
    loader: () => this.api.invoke(listCompanies, { limit: 100 }),
  });
  private readonly events = resource({
    loader: () => this.api.invoke(listInstanceAuditEvents, { limit: 1 }),
  });
  private readonly errors = resource({
    loader: () => this.api.invoke(listErrorReports, { limit: 1 }),
  });

  protected readonly pages = computed(() => {
    const { users, companies, events, errors } = this;
    const licence = this.licence.value();
    const pages: readonly InstanceRow[] = [
      {
        id: 'users',
        name: 'Users',
        icon: 'lucideUsers',
        link: '/admin/users',
        value: users.hasValue() ? usersLine(users.value().items, !!users.value().nextCursor) : '',
      },
      {
        id: 'companies',
        name: 'Companies',
        icon: 'lucideBuilding2',
        link: '/admin/companies',
        value: companies.hasValue()
          ? companiesLine(companies.value().items, !!companies.value().nextCursor)
          : '',
      },
      {
        id: 'audit',
        name: 'Audit log',
        icon: 'lucideScrollText',
        link: '/admin/audit',
        value: events.hasValue() ? newestEvent(events.value().items[0]) : '',
      },
      {
        id: 'errors',
        name: 'Errors',
        icon: 'lucideBug',
        link: '/admin/errors',
        value: errors.hasValue() ? newestError(errors.value().items[0]) : '',
      },
      {
        id: 'licence',
        name: 'Licence',
        icon: 'lucideBadgeCheck',
        link: '/admin/licence',
        value: licenceLine(licence),
        tone: ended(licence) ? 'human' : undefined,
      },
    ];
    return pages;
  });
}
