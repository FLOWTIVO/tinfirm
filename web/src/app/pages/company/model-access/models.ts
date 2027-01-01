import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  resource,
  signal,
} from '@angular/core';
import { Router, RouterLink, RouterOutlet } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideBox, lucidePlus, lucideWaypoints } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { listAllowedModelsWithoutPrice, listModelHosting } from '../../../api/generated/functions';
import { CurrentCompany } from '../../../core/current-company';
import { listAndPage } from '../../../core/list-and-page';
import { ErrorAlert } from '../../../shared/error-alert';
import { ErrorState } from '../../../shared/error-state';
import { formatDay } from '../../../shared/labels';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { ListAndPageFrame } from '../../../shared/place/list-and-page-frame';
import { Notice } from '../../../shared/place/notice';
import { PlacePage } from '../../../shared/place/place-page';
import { ROWS } from '../../../shared/place/rows';
import { plural } from '../../../shared/words';
import { GatewayForm } from './gateway-form';
import { settingsErrors, type SettingsForm, settingsForm } from './model-access-view';
import { ModelPanel } from './model-panel';
import { modelRows, type ModelRow, modelWords, needsAdmin } from './model-rows';
import { MODELS_FORBIDDEN, ModelSettingsStore } from './model-settings-store';

/** How many models that need an admin the list names before "Show more". */
const NEEDS_SHOWN = 12;

/**
 * Models and spend › Models (ADR-0146): the gateway the models come from, then each model with
 * where it runs (ADR-0131) and whether budgets can count it (ADR-0135), those an admin must decide
 * first. A model opens in a panel; the gateway is a page beside the list. Until a gateway is set up
 * the page is that one choice.
 */
@Component({
  selector: 'app-models',
  imports: [
    ErrorAlert,
    ErrorState,
    GatewayForm,
    HlmButton,
    HlmEmptyImports,
    HlmSpinner,
    ListAndPageFrame,
    ListSkeleton,
    ModelPanel,
    NgIcon,
    Notice,
    PlacePage,
    ROWS,
    RouterLink,
    RouterOutlet,
  ],
  providers: [ModelSettingsStore, provideIcons({ lucideBox, lucidePlus, lucideWaypoints })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-list-and-page [at]="at">
      <app-place-page
        list
        id="models"
        [heading]="beside() ? 'Models' : undefined"
        [beside]="beside()"
      >
        @if (store.loaded()?.configured) {
          <button
            pageActions
            hlmBtn
            variant="outline"
            type="button"
            class="max-md:size-11 max-md:border-0 max-md:bg-transparent max-md:p-0 max-md:text-xl"
            aria-haspopup="dialog"
            data-testid="add-model"
            [class.hidden]="beside()"
            (click)="adding.set(true)"
          >
            <ng-icon name="lucidePlus" aria-hidden="true" />
            <span class="max-md:sr-only">Add a model</span>
          </button>
        }
        @if (store.loaded(); as s) {
          @if (!s.configured) {
            <app-sheet>
              <form
                class="mx-auto flex max-w-xl flex-col gap-5 px-4 pt-4 pb-6 md:py-8"
                novalidate
                data-testid="gateway-setup"
                (submit)="$event.preventDefault(); setUp()"
              >
                <div hlmEmpty class="p-4">
                  <div hlmEmptyHeader>
                    <div hlmEmptyMedia variant="icon">
                      <ng-icon name="lucideWaypoints" aria-hidden="true" />
                    </div>
                    <h2 hlmEmptyTitle>No model gateway yet</h2>
                    <p hlmEmptyDescription>
                      Agents reach the models through it. Choose one, and Tinfirm tests it. Until
                      then every new conversation is refused.
                    </p>
                  </div>
                </div>
                <app-error-alert [message]="store.saveError()" testId="save-error" />
                <app-gateway-form
                  [form]="form()!"
                  [settings]="s"
                  [errors]="shownErrors()"
                  (changed)="patch($event)"
                />
                <button hlmBtn type="submit" data-testid="save-gateway" [disabled]="busy()">
                  @if (busy()) {
                    <hlm-spinner aria-hidden="true" />
                  }
                  Save and test
                </button>
              </form>
            </app-sheet>
          } @else {
            @let st = store.status()!;
            <app-sheet class="max-md:border-b">
              <a
                app-setting
                icon="lucideWaypoints"
                name="Model gateway"
                data-testid="open-gateway"
                [routerLink]="['/c', current.id(), 'models', 'gateway']"
                [class.bg-accent]="beside()"
                [attr.aria-current]="beside() ? 'page' : null"
              >
                <span settingValue class="text-muted-foreground">
                  <app-state [tone]="st.tone">{{ st.title }}</app-state>
                  {{ gatewayNote() }}</span
                >
              </a>
            </app-sheet>
            @if (hosting.error() ?? allowed.error(); as error) {
              <app-error-state
                class="block max-md:p-4"
                [error]="error"
                heading="Couldn’t load the models"
                [messages]="forbidden"
                (retry)="readAgain()"
              />
            } @else if (!loaded()) {
              <app-list-skeleton [rows]="5" />
            } @else {
              @if (hosting.value()?.suggestions === 'FAILED') {
                <app-notice tone="warn" class="max-md:m-4" data-testid="suggestions-failed">
                  The gateway could not say where its models run:
                  {{ hosting.value()?.suggestionsError || 'no answer' }}. What you confirmed still
                  counts.
                </app-notice>
              }
              <app-sheet>
                @for (group of groups(); track group.label) {
                  <app-row-group
                    data-testid="model-rows"
                    [heading]="group.label"
                    [count]="group.count"
                  >
                    @for (item of group.rows; track item.row.model) {
                      <li [attr.data-model]="item.row.model">
                        <button
                          app-row
                          mono
                          type="button"
                          aria-haspopup="dialog"
                          [heading]="item.row.model"
                          (click)="opened.set(item.row.model)"
                        >
                          <app-tile rowLead icon="lucideBox" />
                          @if (item.words.kind; as kind) {
                            <span rowOver class="hidden @2xl:inline">{{ kind }}</span>
                          }
                          <span rowNote class="@2xl:hidden" data-testid="model-words">
                            @if (item.words.state; as state) {
                              <app-state [tone]="state.tone">{{ state.text }}</app-state>
                            }
                            {{ item.words.note }}</span
                          >
                          <span rowNote class="hidden @2xl:inline" data-testid="model-where">
                            @if (item.words.where.tone; as tone) {
                              <app-state [tone]="tone">{{ item.words.where.text }}</app-state>
                            } @else {
                              {{ item.words.where.text }}
                            }
                          </span>
                          <span rowMeta data-testid="model-priced">
                            @if (item.words.priced.tone; as tone) {
                              <app-state [tone]="tone">{{ item.words.priced.text }}</app-state>
                            } @else {
                              {{ item.words.priced.text }}
                            }
                          </span>
                        </button>
                      </li>
                    }
                    @if (group.more > 0) {
                      <li class="px-4 py-2.5 @2xl:px-4.5">
                        <button
                          hlmBtn
                          variant="outline"
                          type="button"
                          data-testid="more-models"
                          (click)="all.set(true)"
                        >
                          Show {{ group.more }} more
                        </button>
                      </li>
                    }
                  </app-row-group>
                } @empty {
                  <p class="text-muted-foreground p-4 text-sm" data-testid="no-models">
                    {{ store.modelsNote() ?? 'The gateway lists no model yet.' }}
                    Add one to say where it runs.
                  </p>
                }
              </app-sheet>
              <p
                class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty max-md:px-4 max-md:py-3"
              >
                Confidential systems are read only by models of a private cloud or your own hosts,
                restricted ones only by your own hosts.
                @if (hosting.value()?.suggestions === 'NONE') {
                  This gateway does not say where its models run, so say it for each.
                }
              </p>
            }
          }
        } @else if (store.settings.error()) {
          <app-error-state
            class="block max-md:p-4"
            [error]="store.settings.error()"
            heading="Couldn’t load the models"
            [messages]="forbidden"
            (retry)="store.settings.reload()"
          />
        } @else {
          <app-list-skeleton [rows]="5" />
        }
      </app-place-page>
      <router-outlet />
    </app-list-and-page>
    <app-model-panel
      [open]="!!row() || adding()"
      [row]="adding() ? null : lastRow()"
      [adding]="adding()"
      [prices]="!store.provided()"
      (closed)="opened.set(null); adding.set(false)"
      (saved)="readAgain(); store.served.reload()"
    />
  `,
})
export class Models {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  protected readonly current = inject(CurrentCompany);
  protected readonly store = inject(ModelSettingsStore);
  protected readonly forbidden = MODELS_FORBIDDEN;

  protected readonly at = listAndPage('');
  protected readonly beside = computed(() => !!this.at.openId() && this.at.beside());

  protected readonly gatewayNote = computed(() => {
    const settings = this.store.loaded();
    const count = this.store.models().length;
    const day = formatDay(settings?.testedAt);
    const parts = [count ? plural(count, 'model') : null, day ? `tested ${day}` : null];
    const text = parts.filter(Boolean).join(' · ');
    return text && ` · ${text}`;
  });

  // --- The models ----------------------------------------------------------------------------------

  private readonly listKey = computed(() =>
    this.at.seen() && this.store.loaded()?.configured ? this.store.servedKey() : undefined,
  );
  protected readonly hosting = resource({
    params: () => this.listKey(),
    loader: ({ params }) => this.api.invoke(listModelHosting, { companyId: params.split('|')[0] }),
  });
  /** Who allowed which model without a price; a gateway that tells no prices has none. */
  protected readonly allowed = resource({
    params: () => this.listKey(),
    loader: async ({ params }) =>
      (await this.api.invoke(listAllowedModelsWithoutPrice, { companyId: params.split('|')[0] }))
        .items,
  });
  protected readonly loaded = computed(
    () => this.hosting.hasValue() && this.allowed.hasValue() && this.store.served.hasValue(),
  );
  protected readonly rows = computed<ModelRow[]>(() =>
    this.loaded()
      ? modelRows({
          hosting: this.hosting.value()?.items ?? [],
          served: this.store.models(),
          withoutPrice: this.store.withoutPrice(),
          allowed: this.allowed.value() ?? [],
        })
      : [],
  );
  protected readonly all = signal(false);
  protected readonly groups = computed(() => {
    const rows = this.rows().map((row) => ({ row, words: modelWords(row) }));
    const needs = rows.filter((item) => needsAdmin(item.row));
    const shown = this.all() ? needs : needs.slice(0, NEEDS_SHOWN);
    const use = rows.filter((item) => !needsAdmin(item.row));
    return [
      { label: 'Need you', count: needs.length, rows: shown, more: needs.length - shown.length },
      { label: 'In use', count: use.length, rows: use, more: 0 },
    ].filter((group) => group.count > 0);
  });

  protected readonly opened = signal<string | null>(null);
  protected readonly adding = signal(false);
  protected readonly row = computed(
    () => this.rows().find((row) => row.model === this.opened()) ?? null,
  );
  /** The model last opened: its panel keeps its words while it closes. */
  protected readonly lastRow = linkedSignal<ModelRow | null, ModelRow | null>({
    source: this.row,
    computation: (row, before) => row ?? before?.value ?? null,
  });

  protected readAgain(): void {
    this.hosting.reload();
    this.allowed.reload();
  }

  // --- The first gateway ---------------------------------------------------------------------------

  protected readonly form = linkedSignal<SettingsForm | null>(() => {
    const settings = this.store.loaded();
    return settings ? settingsForm(settings) : null;
  });
  private readonly tried = signal(false);
  private readonly errors = computed(() => {
    const settings = this.store.loaded();
    const form = this.form();
    return settings && form ? settingsErrors(form, settings) : {};
  });
  protected readonly shownErrors = computed(() => (this.tried() ? this.errors() : {}));
  protected readonly busy = computed(() => this.store.saving() || this.store.testing());

  protected patch(change: Partial<SettingsForm>): void {
    this.form.update((form) => form && { ...form, ...change });
  }

  /** Saves the gateway with the budget it starts from, and tests it: its page says what is wrong. */
  protected async setUp(): Promise<void> {
    const form = this.form();
    this.tried.set(true);
    if (!form || Object.keys(this.errors()).length > 0) return;
    if (!(await this.store.save(form, ''))) return;
    await this.store.test();
    if (!this.store.testResult()?.ok) {
      await this.router.navigate(['/c', this.current.id(), 'models', 'gateway']);
    }
  }
}
