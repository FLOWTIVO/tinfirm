import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  resource,
  signal,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideDownload, lucideSlidersHorizontal, lucideUser, lucideX } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { Api } from '../../api/generated/api';
import { listMembers, listServiceIdentities } from '../../api/generated/functions';
import { loadAll } from '../../core/company-data';
import { CurrentCompany } from '../../core/current-company';
import { LicenceState } from '../../core/licence';
import { mediaQuery, PHONE_SCREEN } from '../../core/media-query';
import { can } from '../../core/permissions';
import type { AuditQuickFilter } from '../../shared/audit-entry';
import type { PrincipalKind } from '../../shared/audit-event-view';
import { AuditLog, type AuditScope } from '../../shared/audit-log';
import { EditionBadge } from '../../shared/edition-badge';
import { daysUntil } from '../../shared/licence-labels';
import { PlacePage } from '../../shared/place/place-page';
import { Segmented } from '../../shared/segmented';
import { AuditChecks } from './audit/audit-checks';
import { AuditExport } from './audit/audit-export';
import { AuditFilterPanel } from './audit/audit-filter-panel';
import {
  activeFilterCount,
  type AuditFilters,
  auditQuery,
  type AuditWhen,
  filterChips,
  type FilterChip,
  filtersFromQuery,
  filtersToQuery,
  sameFilters,
  WHEN_OPTIONS,
} from './audit/audit-filters';
import { AuditSearch } from './audit/audit-search';
import { AuditWho } from './audit/audit-who';

/**
 * The company's audit log, a tab of Security (ADR-0146): a search of what happened, the time and who
 * in one press on a computer, every other filter in a panel, the filters in use as chips; one line
 * that says whether anything was altered; then the entries by day. The filters are those of the API
 * (the package 6 contract, §5.8; CONVENTIONS §15.11), kept in the URL so that a filtered log can be
 * linked to. The server names each entry's target as the reader may see it; the page loads the
 * members and service accounts only for its filters.
 */
@Component({
  selector: 'app-company-audit',
  imports: [
    NgIcon,
    HlmButton,
    AuditChecks,
    AuditExport,
    AuditFilterPanel,
    AuditLog,
    AuditSearch,
    AuditWho,
    EditionBadge,
    PlacePage,
    Segmented,
  ],
  providers: [provideIcons({ lucideDownload, lucideSlidersHorizontal, lucideUser, lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    <app-place-page id="security">
      @if (phone() && canView() && exportable()) {
        <button
          pageActions
          hlmBtn
          variant="ghost"
          size="icon"
          type="button"
          class="text-xl"
          aria-label="Export"
          aria-haspopup="dialog"
          data-testid="open-export"
          (click)="exporting.set(true)"
        >
          <ng-icon name="lucideDownload" aria-hidden="true" />
        </button>
      }
      @if (canView() && (tools() || (exportable() && !phone()))) {
        <div pageBar class="flex w-full flex-wrap items-center gap-2 md:gap-2.5">
          @if (tools()) {
            <app-audit-search
              class="flex-1 md:max-w-80 md:min-w-56"
              (picked)="narrow({ action: $event })"
            />
            @if (!phone()) {
              <app-segmented
                inputId="audit-time"
                label="When"
                data-testid="audit-when"
                [options]="whenOptions"
                [value]="pickedTime()"
                (valueChange)="setWhen($event)"
              />
              <div class="relative">
                <ng-icon
                  name="lucideUser"
                  class="text-muted-foreground pointer-events-none absolute start-3 top-1/2 z-1 -translate-y-1/2"
                  aria-hidden="true"
                />
                <label class="sr-only" for="audit-who">Who</label>
                <app-audit-who
                  selectClass="bg-card field-sizing-content max-w-52 rounded-full ps-8.5 font-semibold"
                  [filters]="filters()"
                  [people]="people()"
                  (apply)="narrow($event)"
                />
              </div>
            }
            <button
              hlmBtn
              variant="outline"
              type="button"
              class="max-md:rounded-full max-md:text-lg md:ms-auto"
              aria-label="More filters"
              aria-haspopup="dialog"
              data-testid="open-filters"
              [size]="phone() ? 'icon' : 'default'"
              (click)="filtering.set(true)"
            >
              <ng-icon name="lucideSlidersHorizontal" aria-hidden="true" />
              <span class="max-md:hidden">More filters</span>
            </button>
          }
          @if (exportable() && !phone()) {
            <button
              hlmBtn
              variant="outline"
              type="button"
              aria-haspopup="dialog"
              data-testid="open-export"
              (click)="exporting.set(true)"
            >
              <ng-icon name="lucideDownload" aria-hidden="true" />
              Export
            </button>
          }
        </div>
      }
      @if (chips().length > 0) {
        <ul pageBar class="flex flex-wrap gap-2" aria-label="Filters in use">
          @for (chip of chips(); track chip.key) {
            <li>
              <button
                type="button"
                class="bg-primary/10 text-primary hover:bg-primary/15 focus-visible:ring-ring/50 inline-flex h-9 max-w-full items-center gap-1.5 rounded-full ps-3.5 pe-3 text-[0.8125rem] font-semibold outline-none focus-visible:ring-3 md:h-8"
                data-testid="filter-chip"
                [attr.data-key]="chip.key"
                [attr.aria-label]="chip.label + ' ' + (chip.value ?? '') + ', remove this filter'"
                (click)="narrow(chip.clears)"
              >
                <span class="truncate"
                  >{{ chip.label }}
                  @if (chip.value) {
                    <span class="font-mono font-medium"> {{ chip.value }}</span>
                  }
                </span>
                <ng-icon name="lucideX" size="14" aria-hidden="true" />
              </button>
            </li>
          }
          @if (chips().length > 1) {
            <li>
              <button
                hlmBtn
                variant="ghost"
                size="sm"
                type="button"
                class="text-muted-foreground max-md:h-9"
                data-testid="clear-filters"
                (click)="applyFilters({})"
              >
                Clear
              </button>
            </li>
          }
        </ul>
      }

      @if (!canView()) {
        <p class="text-muted-foreground p-4 text-sm" data-testid="audit-forbidden">
          Only owners and admins can see the audit log.
        </p>
      } @else {
        @if (tools()) {
          <app-audit-checks />
        } @else {
          <p
            class="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.8125rem] leading-[1.1875rem] text-pretty max-md:border-b max-md:px-4 max-md:py-3"
            data-testid="audit-community"
          >
            <app-edition-badge feature="AUDIT_TOOLS" />
            <span class="min-w-0 flex-1"
              >Everything is still recorded.
              @if (!fullHistory()) {
                Community shows the last 90 days.
              }
              Filters, the check that nothing was altered and the daily checks need a Pro licence{{
                exportable() ? '; the export stays while the licence’s grace for it lasts' : ''
              }}.</span
            >
          </p>
        }
        <app-audit-log
          [scope]="scope()"
          [query]="tools() ? query() : {}"
          [filtered]="tools() && filtered()"
          [filterable]="tools()"
          [principalKinds]="principalKinds()"
          (filterBy)="narrow($event)"
          (clear)="applyFilters({})"
        />
      }
    </app-place-page>

    @if (canView() && tools()) {
      <app-audit-filter-panel
        [open]="filtering()"
        [filters]="filters()"
        [people]="people()"
        [principals]="principals()"
        [names]="names()"
        (apply)="applyFilters($event)"
        (closed)="filtering.set(false)"
      />
    }
    @if (canView() && exportable()) {
      <app-audit-export
        [open]="exporting()"
        (exported)="log()?.refresh()"
        (closed)="exporting.set(false)"
      />
    }
  `,
})
export class CompanyAudit {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly current = inject(CurrentCompany);

  protected readonly log = viewChild(AuditLog);
  protected readonly phone = mediaQuery(PHONE_SCREEN);
  protected readonly filtering = signal(false);
  protected readonly exporting = signal(false);

  // The filters, from the URL's query (component input binding).
  readonly action = input<string>();
  readonly actorType = input<string>();
  readonly actorId = input<string>();
  readonly targetType = input<string>();
  readonly targetId = input<string>();
  readonly when = input<string>();
  readonly from = input<string>();
  readonly to = input<string>();
  readonly conversationId = input<string>();
  readonly conversationKey = input<string>();
  readonly principalId = input<string>();

  protected readonly filters = computed<AuditFilters>(
    () =>
      filtersFromQuery({
        action: this.action(),
        actorType: this.actorType(),
        actorId: this.actorId(),
        targetType: this.targetType(),
        targetId: this.targetId(),
        when: this.when(),
        from: this.from(),
        to: this.to(),
        conversationId: this.conversationId(),
        conversationKey: this.conversationKey(),
        principalId: this.principalId(),
      }),
    { equal: sameFilters },
  );
  /** A time relative to now ("Last hour") starts when the filters change, then holds. */
  protected readonly query = computed(() => auditQuery(this.filters()), {
    equal: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });
  protected readonly filtered = computed(() => activeFilterCount(this.filters()) > 0);

  protected readonly canView = computed(() => can.viewAudit(this.current.access()));

  private readonly licence = inject(LicenceState);
  /** The filters, export, verification and daily checks: Pro and Enterprise (ADR-0077). */
  protected readonly tools = computed(() => this.licence.has('AUDIT_TOOLS'));
  protected readonly fullHistory = computed(() => this.licence.has('AUDIT_FULL_HISTORY'));
  /** The export stays 90 days after a licence ran out (`auditExportUntil`, decision 7). */
  protected readonly exportable = computed(() => {
    if (this.tools()) return true;
    const until = this.licence.value()?.auditExportUntil;
    return !!until && daysUntil(until) >= 0;
  });
  protected readonly scope = computed<AuditScope | undefined>(() => {
    const companyId = this.current.id();
    return companyId && this.canView() ? { kind: 'company', companyId } : undefined;
  });

  // --- The filters in use ------------------------------------------------------------------------------

  protected readonly whenOptions = WHEN_OPTIONS;
  /** The time picked in the row; days of one's own, and a saved link's last hour, are none of it. */
  protected readonly pickedTime = computed(() => {
    const { when, from, to } = this.filters();
    return from || to ? 'days' : (when ?? '');
  });
  /** The filters the row above does not show already. */
  protected readonly chips = computed<readonly FilterChip[]>(() => {
    if (!this.tools() || !this.canView()) return [];
    const shown = WHEN_OPTIONS.some(({ value }) => value === this.pickedTime());
    return filterChips(this.filters(), this.names()).filter(
      ({ key }) => this.phone() || !(key === 'actor' || (key === 'time' && shown)),
    );
  });

  /** The members, for "Who" and "About"; the service accounts, for "About". */
  private readonly members = resource({
    params: () => (this.canView() ? this.current.id() : undefined),
    loader: ({ params: companyId }) =>
      loadAll((cursor) => this.api.invoke(listMembers, { companyId, limit: 100, cursor })),
  });
  private readonly identities = resource({
    params: () => (this.canView() ? this.current.id() : undefined),
    loader: ({ params: companyId }) =>
      loadAll((cursor) =>
        this.api.invoke(listServiceIdentities, { companyId, limit: 100, cursor }),
      ),
  });
  protected readonly people = computed(() =>
    (this.members.hasValue() ? (this.members.value() ?? []) : [])
      .map(({ userId, displayName, principalId }) => ({ userId, displayName, principalId }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName)),
  );
  protected readonly principals = computed(() =>
    (this.identities.hasValue() ? (this.identities.value() ?? []) : [])
      .map(({ id, name }) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  );
  /** Which principals are members and which service accounts, for the targets' nouns. */
  protected readonly principalKinds = computed(() => {
    const kinds = new Map<string, PrincipalKind>();
    for (const identity of this.principals()) kinds.set(identity.id, 'service account');
    for (const person of this.people()) {
      if (person.principalId) kinds.set(person.principalId, 'member');
    }
    return kinds as ReadonlyMap<string, PrincipalKind>;
  });

  /**
   * Names by id, for the chips: what the loaded events named their targets (the server's names,
   * as the reader may see them), then the pickers' people and service accounts.
   */
  protected readonly names = computed(() => {
    const names = new Map<string, string>(this.log()?.targetNames() ?? []);
    for (const identity of this.principals()) names.set(identity.id, identity.name);
    for (const person of this.people()) {
      names.set(person.userId, person.displayName);
      if (person.principalId) names.set(person.principalId, person.displayName);
    }
    return names as ReadonlyMap<string, string>;
  });

  protected applyFilters(filters: AuditFilters): void {
    void this.router.navigate([], {
      queryParams: filtersToQuery(filters),
      queryParamsHandling: 'merge',
    });
  }

  protected setWhen(when: string): void {
    this.narrow({ when: (when as AuditWhen) || undefined, from: undefined, to: undefined });
  }

  /** One filter more, or less, on top of those set. */
  protected narrow(filter: AuditQuickFilter | Partial<AuditFilters>): void {
    this.applyFilters({ ...this.filters(), ...filter });
  }
}
