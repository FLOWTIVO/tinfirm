import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideBuilding2 } from '@ng-icons/lucide';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { Api } from '../../../api/generated/api';
import { listCompanies } from '../../../api/generated/functions';
import type { Company } from '../../../api/generated/models';
import { LicenceState } from '../../../core/licence';
import { pagedResource } from '../../../core/paged-resource';
import { ROLE_LABELS } from '../../../core/permissions';
import { EditionBadge } from '../../../shared/edition-badge';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { LoadMore } from '../../../shared/load-more';
import { ROWS } from '../../../shared/place/rows';
import { formatDay } from '../../../shared/time';
import { INSTANCE } from '../instance-page';
import { companiesCount } from '../instance-view';

const PAGE_SIZE = 100;

/**
 * Instance › Companies: every company on this Tinfirm, for its admins. Companies are declared in the
 * deployment's configuration, each by its key (ADR-0075): the page lists them and creates none.
 * Several companies are Enterprise's (ADR-0077): without it the page says that the first one is
 * licensed.
 */
@Component({
  selector: 'app-companies',
  imports: [
    EditionBadge,
    ErrorState,
    HlmEmptyImports,
    INSTANCE,
    ListSkeleton,
    LoadMore,
    NgIcon,
    ROWS,
    RouterLink,
  ],
  providers: [provideIcons({ lucideBuilding2 })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-instance-page heading="Companies" [note]="counted()">
      @if (companies.firstLoad()) {
        <app-list-skeleton [rows]="3" />
      } @else if (companies.failed()) {
        <app-error-state
          class="block max-md:p-4"
          [error]="companies.error()"
          heading="Couldn’t load the companies"
          (retry)="companies.retry()"
        />
      } @else if (companies.empty()) {
        <app-sheet>
          <div hlmEmpty data-testid="no-companies">
            <div hlmEmptyHeader>
              <div hlmEmptyMedia variant="icon">
                <ng-icon name="lucideBuilding2" aria-hidden="true" />
              </div>
              <div hlmEmptyTitle>No companies yet</div>
              <p hlmEmptyDescription>
                Write one in the configuration of this deployment. The server creates it at its next
                start.
              </p>
            </div>
          </div>
        </app-sheet>
      } @else {
        <app-sheet>
          <ul class="divide-y" aria-label="Companies on this instance">
            @for (company of companies.items(); track company.id) {
              <li data-testid="company">
                <a
                  app-setting
                  class="min-h-16 gap-3!"
                  [name]="company.name"
                  [opens]="false"
                  [routerLink]="['/c', company.id, 'inbox']"
                >
                  <app-tile settingLead icon="lucideBuilding2" />
                  <span settingValue class="@2xl:hidden">
                    @if (company.key) {
                      <span class="font-mono text-xs">{{ company.key }}</span>
                    } @else {
                      No key
                    }
                    · {{ roleOf(company) }} · {{ day(company.createdAt) }}
                  </span>
                  <span
                    settingEnd
                    class="text-muted-foreground hidden shrink-0 grid-cols-[8rem_11rem_10rem] items-center text-[0.8125rem] @2xl:grid"
                  >
                    <span data-testid="company-key">
                      @if (company.key) {
                        <span class="font-mono text-xs">{{ company.key }}</span>
                      } @else {
                        No key
                      }
                    </span>
                    <span>{{ roleOf(company) }}</span>
                    <span class="text-end">Since {{ day(company.createdAt) }}</span>
                  </span>
                </a>
              </li>
            }
          </ul>
        </app-sheet>
        @if (companies.moreFailed()) {
          <app-error-state
            class="block max-md:p-4"
            [error]="companies.error()"
            heading="Couldn’t load more"
            (retry)="companies.retry()"
          />
        } @else if (companies.hasMore()) {
          <div class="flex justify-center max-md:py-3"><app-load-more [list]="companies" /></div>
        }
      }
      <div
        class="text-muted-foreground flex flex-col gap-2 text-[0.8125rem] leading-[1.1875rem] text-pretty max-md:border-t max-md:px-4 max-md:py-3"
      >
        @if (!multiCompany()) {
          <p class="flex items-center gap-2" data-testid="companies-edition">
            <app-edition-badge feature="MULTI_COMPANY" />
            Several companies in one instance need an Enterprise licence.
          </p>
        }
        <p data-testid="companies-declared">
          Companies are written in the configuration of this deployment: <code>companies</code> in
          the Helm values, or <code>TINFIRM_COMPANIES_&lt;KEY&gt;_NAME</code> in Docker Compose. Add
          one there, and the server creates it at its next start. One without a key is older than
          that, and stays as it is.
        </p>
        <p>Opening a company that you are not in is recorded in its audit log.</p>
      </div>
    </app-instance-page>
  `,
})
export class Companies {
  private readonly api = inject(Api);
  private readonly licence = inject(LicenceState);

  protected readonly companies = pagedResource<Company, true>({
    params: () => true,
    load: (_, cursor) => this.api.invoke(listCompanies, { limit: PAGE_SIZE, cursor }),
  });

  /** Several companies in one instance (Enterprise), and how many its key allows, if it caps them. */
  protected readonly multiCompany = computed(() => this.licence.has('MULTI_COMPANY'));
  protected readonly counted = computed(() => {
    const { companies } = this;
    if (companies.firstLoad() || companies.failed()) return '';
    const most = this.multiCompany() ? (this.licence.value()?.companiesLicensed ?? null) : null;
    return companiesCount(companies.items().length, companies.hasMore(), most);
  });

  protected readonly day = formatDay;

  protected roleOf(company: Company): string {
    if (!company.myRole) return 'You are not in it';
    return company.myRole === 'OWNER'
      ? 'You are its Owner'
      : `You are ${company.myRole === 'ADMIN' ? 'an' : 'a'} ${ROLE_LABELS[company.myRole]}`;
  }
}
