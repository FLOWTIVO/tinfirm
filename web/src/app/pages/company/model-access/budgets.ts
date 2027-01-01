import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  resource,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideBellRing,
  lucideBuilding2,
  lucideKeyRound,
  lucideSearch,
  lucideSearchX,
  lucideWallet,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { Api } from '../../../api/generated/api';
import {
  getCompanyKeyModelAccess,
  getPrincipalModelAccess,
  listMembers,
  listServiceIdentities,
} from '../../../api/generated/functions';
import type { ModelAccessView } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { loadAll, loadEach } from '../../../core/company-data';
import { CurrentCompany } from '../../../core/current-company';
import { mediaQuery, PHONE_SCREEN } from '../../../core/media-query';
import { ErrorState } from '../../../shared/error-state';
import { shortUsd } from '../../../shared/labels';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { Measure } from '../../../shared/place/measure';
import { Notice } from '../../../shared/place/notice';
import { PlacePage } from '../../../shared/place/place-page';
import { ROWS } from '../../../shared/place/rows';
import { SearchBox } from '../../../shared/place/search-box';
import { Segmented, type SegmentedOption } from '../../../shared/segmented';
import { plural } from '../../../shared/words';
import { AlertsPanel } from './alerts-panel';
import { type BudgetDefaults, BudgetPanel, type BudgetPrincipal } from './budget-panel';
import {
  BUDGET_FILTERS,
  budgetCounts,
  type BudgetFilter,
  type BudgetRow,
  COMPANY_KEY_ROW,
  groupRows,
  rowWords,
  type ShownRow,
  shownRow,
} from './budget-rows';
import { DefaultBudgetPanel } from './default-budget-panel';
import { alertsPhrase, budgetPhrase, modelsPhrase } from './model-access-view';
import { MODELS_FORBIDDEN, ModelSettingsStore } from './model-settings-store';

/** How many principals' model access the page reads at a time. */
const READS_AT_A_TIME = 6;

/**
 * Models and spend › Budgets (ADR-0146): what everyone gets and who is told, then every member,
 * every service account and the company's own key (ADR-0065) with what they spent of their budget,
 * those near or past it first. A row opens its budget, or the key its gateway team made (ADR-0094).
 *
 * `?open=default` and `?open=alerts` open those panels, and `?open={principalId}` that budget, so
 * that a link leads to what it names.
 */
@Component({
  selector: 'app-budgets',
  imports: [
    AlertsPanel,
    BudgetPanel,
    DefaultBudgetPanel,
    ErrorState,
    HlmButton,
    HlmEmptyImports,
    ListSkeleton,
    Measure,
    NgIcon,
    Notice,
    PlacePage,
    ROWS,
    RouterLink,
    SearchBox,
    Segmented,
  ],
  providers: [
    ModelSettingsStore,
    provideIcons({
      lucideBellRing,
      lucideBuilding2,
      lucideKeyRound,
      lucideSearch,
      lucideSearchX,
      lucideWallet,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-place-page id="models">
      @if (phone()) {
        <button
          pageActions
          hlmBtn
          variant="ghost"
          size="icon"
          type="button"
          class="text-xl"
          aria-label="Find a person or account"
          data-testid="budget-find"
          [attr.aria-expanded]="searching()"
          (click)="toggleSearch()"
        >
          <ng-icon name="lucideSearch" aria-hidden="true" />
        </button>
      }
      @if (phone() && searching()) {
        <app-search-box
          pageBar
          class="w-full"
          label="Find a person or account"
          testId="budget-search"
          [(value)]="query"
        />
      }

      @if (store.loaded(); as s) {
        @if (!s.configured) {
          <div class="max-md:p-4">
            <app-notice tone="human" heading="No model gateway yet">
              Nothing is paid by a budget until one is set up and tested.
              <a
                noticeAction
                hlmBtn
                variant="outline"
                size="sm"
                [routerLink]="['/c', current.id(), 'models']"
                >Set it up</a
              >
            </app-notice>
          </div>
        } @else {
          <div class="grid max-md:divide-y max-md:border-b md:grid-cols-2 md:gap-4">
            @if (store.provided()) {
              <app-sheet>
                <div
                  app-setting
                  icon="lucideKeyRound"
                  name="Your gateway holds the budgets"
                  value="Paste the key its team makes for each person"
                  [opens]="false"
                ></div>
              </app-sheet>
            } @else {
              <app-sheet>
                <button
                  app-setting
                  type="button"
                  icon="lucideWallet"
                  aria-haspopup="dialog"
                  data-testid="open-default-budget"
                  [name]="'Everyone gets ' + everyone()"
                  [value]="onDefault()"
                  (click)="show('default')"
                ></button>
              </app-sheet>
            }
            <app-sheet>
              <button
                app-setting
                type="button"
                icon="lucideBellRing"
                aria-haspopup="dialog"
                data-testid="open-alerts"
                [name]="'Alerts at ' + alerts()"
                [value]="monthly()"
                (click)="show('alerts')"
              ></button>
            </app-sheet>
          </div>
        }
      } @else if (store.settings.error()) {
        <app-error-state
          class="block max-md:p-4"
          [error]="store.settings.error()"
          heading="Couldn't load the budgets"
          [messages]="forbidden"
          (retry)="store.settings.reload()"
        />
      }

      <div class="flex items-center gap-3 max-md:px-4 max-md:py-3">
        <app-segmented
          inputId="budget-filter"
          label="Show"
          data-testid="budget-filter"
          [options]="filterOptions()"
          [value]="filter()"
          (valueChange)="filter.set($any($event))"
        />
        @if (!phone()) {
          <app-search-box
            class="ms-auto w-64"
            label="Find a person or account"
            testId="budget-search"
            [(value)]="query"
          />
        }
      </div>

      <app-sheet class="max-md:border-t">
        @for (failed of failures(); track failed.heading) {
          <app-error-state
            class="block border-b p-4"
            [error]="failed.error"
            [heading]="failed.heading"
            (retry)="failed.retry()"
          />
        }
        @if (loading()) {
          <app-list-skeleton [rows]="5" />
        } @else {
          @for (group of groups(); track group.id) {
            <app-row-group
              [heading]="group.heading ? group.label : ''"
              [label]="group.label"
              [count]="group.heading ? group.rows.length : undefined"
              [attr.data-group]="group.id"
            >
              @for (item of group.rows; track item.r.row.principalId) {
                @let row = item.r.row;
                <li
                  [attr.data-testid]="testIdOf(row)"
                  [attr.data-state]="item.r.meter?.state ?? 'unread'"
                >
                  @if (item.r.meter; as m) {
                    <button
                      app-measure
                      type="button"
                      aria-haspopup="dialog"
                      [heading]="row.name"
                      [amount]="store.provided() ? '' : m.spent"
                      [of]="store.provided() ? '' : m.limit"
                      [share]="store.provided() ? null : m.share"
                      [tone]="m.tone"
                      [meter]="'Budget of ' + row.name + ' spent'"
                      (click)="show(row.principalId)"
                    >
                      <app-tile
                        measureLead
                        [person]="row.kind === 'member' ? row.name : undefined"
                        [icon]="
                          row.kind === 'member'
                            ? undefined
                            : row.kind === 'company'
                              ? 'lucideBuilding2'
                              : 'lucideKeyRound'
                        "
                      />
                      <span measureNote>
                        @if (item.words.state; as state) {
                          <app-state [tone]="state.tone">{{ state.text }}</app-state>
                          @if (item.words.note) {
                            ·
                          }
                        }
                        {{ item.words.note }}</span
                      >
                    </button>
                  } @else {
                    <div app-measure amount="" [heading]="row.name">
                      <app-tile measureLead [person]="row.name" />
                      <span measureNote class="text-destructive" role="alert">{{ row.error }}</span>
                    </div>
                  }
                </li>
              }
            </app-row-group>
          } @empty {
            @if (rows().length > 0) {
              <div hlmEmpty data-testid="budgets-filtered-empty">
                <div hlmEmptyHeader>
                  <div hlmEmptyMedia variant="icon">
                    <ng-icon name="lucideSearchX" aria-hidden="true" />
                  </div>
                  <div hlmEmptyTitle>No budget matches</div>
                </div>
                <div hlmEmptyContent>
                  <button hlmBtn variant="outline" type="button" (click)="clear()">
                    Show everyone
                  </button>
                </div>
              </div>
            }
          }
        }
      </app-sheet>
      <p
        class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty max-md:px-4 max-md:py-3"
      >
        A member’s own subscription on their own runner host pays for their own work, and has no
        budget here.
      </p>
    </app-place-page>

    @if (store.loaded(); as s) {
      <app-default-budget-panel
        [open]="opened() === 'default'"
        [settings]="s"
        [principals]="reached()"
        (closed)="close()"
        (saved)="close(); readAgain()"
      />
      <app-alerts-panel [open]="opened() === 'alerts'" [settings]="s" (closed)="close()" />
      <app-budget-panel
        [open]="!!row()"
        [companyId]="current.id() ?? ''"
        [principal]="principal()"
        [view]="lastRow()?.access ?? null"
        [defaults]="defaults()"
        [served]="store.models()"
        [provided]="store.provided()"
        (closed)="close()"
        (saved)="onSaved($event)"
      />
    }
  `,
})
export class Budgets {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  protected readonly current = inject(CurrentCompany);
  protected readonly store = inject(ModelSettingsStore);
  protected readonly phone = mediaQuery(PHONE_SCREEN);
  protected readonly forbidden = MODELS_FORBIDDEN;

  // --- What is open ------------------------------------------------------------------------------

  /** From the query: `default`, `alerts`, or whose budget. */
  readonly open = input<string | undefined>();
  protected readonly opened = linkedSignal<string | null>(() => this.open() ?? null);

  protected show(what: string): void {
    this.store.saveError.set(null);
    this.opened.set(what);
  }

  protected close(): void {
    this.opened.set(null);
    // The address says it only while it is what a link opened.
    if (this.open()) {
      void this.router.navigate([], { queryParams: { open: null }, replaceUrl: true });
    }
  }

  // --- Everyone's ----------------------------------------------------------------------------------

  protected readonly defaults = computed<BudgetDefaults>(() => {
    const settings = this.store.loaded();
    return {
      budgetUsd: settings?.defaultBudgetUsd ?? 0,
      period: settings?.budgetPeriod ?? '30d',
      models: settings?.defaultModels ?? [],
    };
  });
  protected readonly everyone = computed(() =>
    budgetPhrase(this.defaults().budgetUsd, this.defaults().period),
  );
  protected readonly onDefault = computed(() => {
    const models = modelsPhrase(this.defaults().models);
    if (this.loading()) return models;
    const on = this.rows().filter((r) => r.row.kind === 'member' && r.row.access && !r.own).length;
    return `${models}. ${plural(on, 'person is', 'people are')} on it`;
  });
  protected readonly alerts = computed(() =>
    alertsPhrase(this.store.loaded()?.budgetAlertThresholds),
  );
  protected readonly monthly = computed(() => {
    const amount = this.store.loaded()?.monthlyAlertUsd ?? null;
    return amount === null
      ? 'None for the company’s month'
      : `Admins at ${shortUsd(amount)} a month`;
  });

  // --- The budgets ---------------------------------------------------------------------------------

  private async access(companyId: string, principalId: string) {
    try {
      const access = await this.api.invoke(getPrincipalModelAccess, { companyId, principalId });
      return { access, error: null };
    } catch (error) {
      return { access: null, error: problemMessage(error) };
    }
  }

  /** The members that have a principal in the company, each with their model access. */
  private readonly members = resource({
    params: () => this.current.id(),
    loader: async ({ params: companyId }): Promise<BudgetRow[]> => {
      const members = await loadAll((cursor) =>
        this.api.invoke(listMembers, { companyId, limit: 100, cursor }),
      );
      return loadEach(
        members.filter((member) => !!member.principalId),
        READS_AT_A_TIME,
        async (member) => ({
          principalId: member.principalId!,
          kind: 'member' as const,
          name: member.displayName,
          email: member.email,
          suspended: member.suspended,
          ...(await this.access(companyId, member.principalId!)),
        }),
      );
    },
  });
  private readonly identities = resource({
    params: () => this.current.id(),
    loader: async ({ params: companyId }): Promise<BudgetRow[]> => {
      const identities = await loadAll((cursor) =>
        this.api.invoke(listServiceIdentities, { companyId, limit: 100, cursor }),
      );
      return loadEach(identities, READS_AT_A_TIME, async (identity) => ({
        principalId: identity.id,
        kind: 'identity' as const,
        name: identity.name,
        suspended: identity.status === 'SUSPENDED',
        ...(await this.access(companyId, identity.id)),
      }));
    },
  });
  /** The company's own key (ADR-0065): no principal's; it pays for Tinfirm's own requests. */
  private readonly companyKey = resource({
    params: () => this.current.id(),
    loader: async ({ params: companyId }): Promise<BudgetRow> => {
      const row = {
        principalId: COMPANY_KEY_ROW,
        kind: 'company' as const,
        name: 'Company key',
        suspended: false,
      };
      try {
        const access = await this.api.invoke(getCompanyKeyModelAccess, { companyId });
        return { ...row, access, error: null };
      } catch (error) {
        return { ...row, access: null, error: problemMessage(error) };
      }
    },
  });
  protected readonly rows = computed<ShownRow[]>(() => [
    ...(this.members.hasValue() ? (this.members.value() ?? []) : []).map(shownRow),
    ...(this.identities.hasValue() ? (this.identities.value() ?? []) : []).map(shownRow),
    ...(this.companyKey.hasValue() && this.companyKey.value()
      ? [shownRow(this.companyKey.value()!)]
      : []),
  ]);
  protected readonly loading = computed(
    () =>
      (this.members.isLoading() && !this.members.hasValue()) ||
      (this.identities.isLoading() && !this.identities.hasValue()) ||
      (this.companyKey.isLoading() && !this.companyKey.hasValue()),
  );
  protected readonly failures = computed(() => [
    ...(this.members.error()
      ? [
          {
            error: this.members.error(),
            heading: 'Couldn’t load the members’ budgets',
            retry: () => this.members.reload(),
          },
        ]
      : []),
    ...(this.identities.error()
      ? [
          {
            error: this.identities.error(),
            heading: 'Couldn’t load the service accounts’ budgets',
            retry: () => this.identities.reload(),
          },
        ]
      : []),
  ]);

  protected readAgain(): void {
    this.members.reload();
    this.identities.reload();
    this.companyKey.reload();
  }

  // --- The list ------------------------------------------------------------------------------------

  protected readonly filter = signal<BudgetFilter>('all');
  protected readonly query = signal('');
  /** On a phone the search shows once it is asked for. */
  protected readonly searching = signal(false);

  protected readonly filterOptions = computed<SegmentedOption[]>(() => {
    const counts = budgetCounts(this.rows());
    return BUDGET_FILTERS.map((f) => ({ ...f, count: String(counts[f.value]) }));
  });
  protected readonly groups = computed(() =>
    groupRows(this.rows(), this.filter(), this.query()).map((group) => ({
      ...group,
      rows: group.rows.map((r) => ({ r, words: rowWords(r) })),
    })),
  );

  protected toggleSearch(): void {
    this.searching.update((on) => !on);
    if (!this.searching()) this.query.set('');
  }

  protected clear(): void {
    this.filter.set('all');
    this.query.set('');
  }

  protected testIdOf(row: BudgetRow): string {
    if (row.kind === 'company') return 'company-budget';
    return row.kind === 'member' ? `member-budget-${row.email}` : `identity-budget-${row.name}`;
  }

  // --- One budget ----------------------------------------------------------------------------------

  protected readonly row = computed(
    () => this.rows().find((r) => r.row.principalId === this.opened() && r.row.access)?.row ?? null,
  );
  /** The row last opened: its panel keeps its words while it closes. */
  protected readonly lastRow = linkedSignal<BudgetRow | null, BudgetRow | null>({
    source: this.row,
    computation: (row, before) => row ?? before?.value ?? null,
  });
  protected readonly principal = computed<BudgetPrincipal | null>(() => {
    const row = this.lastRow();
    if (!row) return null;
    return row.kind === 'company'
      ? { id: row.principalId, name: 'the company key', company: true }
      : { id: row.principalId, name: row.name, member: row.kind === 'member' };
  });

  /** Whose key a change of everyone's budget reaches. */
  protected readonly reached = computed(() =>
    this.rows().flatMap((r) =>
      r.row.access
        ? [{ name: r.row.name, member: r.row.kind === 'member', access: r.row.access }]
        : [],
    ),
  );

  protected onSaved(access: ModelAccessView): void {
    const id = access.principalId ?? COMPANY_KEY_ROW;
    const put = (rows: BudgetRow[] | undefined) =>
      rows?.map((row) => (row.principalId === id ? { ...row, access } : row));
    if (id === COMPANY_KEY_ROW) this.companyKey.update((row) => row && { ...row, access });
    else {
      this.members.update(put);
      this.identities.update(put);
    }
  }
}
