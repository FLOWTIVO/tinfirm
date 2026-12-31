import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  resource,
  signal,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleAlert, lucidePlus } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { HlmSwitch } from '@spartan-ng/helm/switch';
import { Api } from '../../../api/generated/api';
import {
  listAllowedModelsWithoutPrice,
  putModelWithoutPrice,
} from '../../../api/generated/functions';
import type { AllowedModelWithoutPrice } from '../../../api/generated/models';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { ErrorState } from '../../../shared/error-state';
import { Time } from '../../../shared/time';

/** How many refused models the list names before "Show more"; an allowed one always shows. */
const REFUSED_SHOWN = 12;

/** A row of the list: a model the gateway has no price for, or one that an admin allowed. */
export interface WithoutPriceRow {
  readonly model: string;
  /** Who allowed it and when; null while Tinfirm refuses it. */
  readonly allowed: AllowedModelWithoutPrice | null;
  /** What the gateway says of an allowed model by now: it has a price, or it is not in its list. */
  readonly now: 'NO_PRICE' | 'PRICED' | 'NOT_LISTED';
}

/** The rows, by name: every served model without a price, and every allowed one. */
export function withoutPriceRows(
  served: readonly string[],
  withoutPrice: readonly string[],
  allowed: readonly AllowedModelWithoutPrice[],
): WithoutPriceRow[] {
  const byName = new Map(allowed.map((entry) => [entry.model, entry]));
  const names = new Set([...withoutPrice, ...byName.keys()]);
  return [...names]
    .sort((a, b) => a.localeCompare(b))
    .map((model) => ({
      model,
      allowed: byName.get(model) ?? null,
      now: withoutPrice.includes(model)
        ? 'NO_PRICE'
        : served.includes(model)
          ? 'PRICED'
          : 'NOT_LISTED',
    }));
}

/** A model's whole name as the server takes it: no whitespace and no `*`. */
export function wholeModelNameError(name: string): string | null {
  const value = name.trim();
  if (!value) return 'Type the model’s name.';
  if (/\s/.test(value)) return 'A model name has no spaces.';
  if (value.includes('*')) return 'Type one model’s whole name, without a *.';
  if (value.length > 200) return 'At most 200 characters.';
  return null;
}

/**
 * Model access › Models without a price: the models the gateway has no price for (ADR-0135). It counts no spend
 * for them, so no budget can limit them and Tinfirm refuses them, until an admin allows one by its
 * name. An allowed model that got a price since is limited by the budgets again, whatever stands
 * here. A name that only a wildcard of the gateway serves is not in its list: it is typed below.
 */
@Component({
  selector: 'app-models-without-price',
  imports: [NgIcon, HlmButton, HlmInput, HlmSkeleton, HlmSwitch, ErrorState, Time],
  providers: [provideIcons({ lucideCircleAlert, lucidePlus })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section
      class="bg-card rounded-xl border"
      [class.border-warning/50]="refused() > 0"
      aria-labelledby="without-price-title"
      data-testid="without-price"
    >
      <div class="flex flex-col gap-1.5 px-4 pt-4 pb-3.5 sm:px-5">
        <h2 id="without-price-title" class="flex items-center gap-2 text-base font-bold">
          @if (refused() > 0) {
            <ng-icon
              name="lucideCircleAlert"
              size="18"
              class="text-warning shrink-0"
              aria-hidden="true"
            />
          }
          Models without a price
        </h2>
        <p class="text-muted-foreground m-0 max-w-3xl text-sm text-pretty">
          The gateway counts no spend for a model without a price, so no budget can limit it.
          Tinfirm refuses such a model until you allow it here by its name. Give it a price in
          LiteLLM instead, or a price of 0 if you host it yourself: Tinfirm takes a new price up
          within two minutes.
          <a
            class="text-primary font-semibold whitespace-nowrap underline underline-offset-4"
            href="https://docs.tinfirm.com/operator-guide/model-gateway/#prices-and-provider-keys"
            target="_blank"
            rel="noopener noreferrer"
            >How to add a price</a
          >
        </p>
      </div>

      @if (list.isLoading() && !list.hasValue()) {
        <div class="border-t px-4 py-3 sm:px-5" aria-busy="true">
          <span class="sr-only" role="status">Loading the models you allow…</span>
          <hlm-skeleton class="h-10 w-full" />
        </div>
      } @else if (list.error()) {
        <div class="border-t p-4">
          <app-error-state
            [error]="list.error()"
            heading="Couldn’t load the models you allow"
            [messages]="{ 'status:403': 'Only owners and admins allow models without a price.' }"
            (retry)="list.reload()"
          />
        </div>
      } @else {
        @if (rows().length === 0) {
          <p
            class="text-muted-foreground m-0 border-t px-4 py-3 text-sm sm:px-5"
            data-testid="without-price-none"
          >
            {{ note() ?? 'Every model the gateway lists has a price.' }}
          </p>
        } @else {
          <ul class="m-0 flex list-none flex-col border-t p-0">
            @for (row of shown(); track row.model) {
              <li
                class="flex min-h-14 items-center justify-between gap-4 border-b px-4 py-2.5 last:border-b-0 sm:px-5"
                [attr.data-model]="row.model"
              >
                <div class="flex min-w-0 flex-col gap-0.5">
                  <span class="font-mono text-sm break-all">{{ row.model }}</span>
                  <span
                    class="text-xs"
                    [class.text-muted-foreground]="!row.allowed || row.now === 'PRICED'"
                    [class.text-warning]="row.allowed && row.now !== 'PRICED'"
                    data-testid="without-price-state"
                  >
                    @if (row.allowed; as allowed) {
                      @switch (row.now) {
                        @case ('PRICED') {
                          It has a price now, so budgets limit it.
                        }
                        @case ('NOT_LISTED') {
                          No budget limits it while it has no price. The gateway does not list it.
                        }
                        @default {
                          No budget limits what agents spend on it.
                        }
                      }
                      <span class="text-muted-foreground"
                        >Allowed
                        @if (allowed.allowedByName) {
                          by {{ allowed.allowedByName }}
                        }
                        <app-time [value]="allowed.allowedAt" />.</span
                      >
                    } @else {
                      Refused on every budget.
                    }
                  </span>
                </div>
                <hlm-switch
                  class="shrink-0"
                  [inputId]="'without-price-' + $index"
                  [aria-label]="'Allow ' + row.model"
                  [checked]="checked(row)"
                  [disabled]="saving() !== null"
                  (checkedChange)="save(row.model, $event)"
                />
              </li>
            }
          </ul>
          @if (more() > 0) {
            <div class="border-t px-4 py-3 sm:px-5">
              <button
                hlmBtn
                variant="outline"
                size="sm"
                type="button"
                class="max-md:h-11"
                data-testid="without-price-more"
                (click)="all.set(true)"
              >
                Show {{ more() }} more
              </button>
            </div>
          }
        }

        <form
          class="flex flex-wrap items-start gap-2 border-t px-4 py-3.5 sm:px-5"
          novalidate
          (submit)="add($event)"
          data-testid="without-price-add"
        >
          <div class="flex min-w-0 flex-[1_1_16rem] flex-col gap-1">
            <label for="without-price-new" class="text-sm font-medium"
              >Allow a model that is not listed</label
            >
            <input
              hlmInput
              id="without-price-new"
              class="font-mono"
              autocomplete="off"
              autocapitalize="none"
              spellcheck="false"
              [value]="name()"
              (input)="name.set($any($event.target).value)"
              [attr.aria-invalid]="nameError() ? true : null"
              [attr.aria-describedby]="
                nameError()
                  ? 'without-price-new-error without-price-new-help'
                  : 'without-price-new-help'
              "
            />
            @if (nameError(); as message) {
              <p
                id="without-price-new-error"
                class="text-destructive m-0 flex items-center gap-1.5 text-xs font-medium"
                role="alert"
              >
                <ng-icon name="lucideCircleAlert" size="14" aria-hidden="true" />{{ message }}
              </p>
            }
            <p id="without-price-new-help" class="text-muted-foreground m-0 text-xs">
              For a model that the gateway serves through a wildcard, such as openrouter/*.
            </p>
          </div>
          <button
            hlmBtn
            type="submit"
            variant="outline"
            class="max-md:h-11 sm:mt-6"
            [disabled]="saving() !== null"
          >
            <ng-icon name="lucidePlus" size="16" aria-hidden="true" />
            Allow
          </button>
        </form>
      }
    </section>
  `,
})
export class ModelsWithoutPrice {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);

  /** The models the gateway lists, and those of them it has no price for. */
  readonly served = input.required<readonly string[]>();
  readonly withoutPrice = input.required<readonly string[]>();
  /** Why the gateway lists no model, if it does not. */
  readonly note = input<string | null>(null);
  /** A model was allowed or refused: the page reads the gateway's list again. */
  readonly changed = output();

  protected readonly list = resource({
    params: () => this.current.id(),
    loader: async ({ params: companyId }) =>
      (await this.api.invoke(listAllowedModelsWithoutPrice, { companyId })).items,
  });

  protected readonly rows = computed(() =>
    this.list.hasValue()
      ? withoutPriceRows(this.served(), this.withoutPrice(), this.list.value() ?? [])
      : [],
  );
  protected readonly refused = computed(() => this.rows().filter((row) => !row.allowed).length);
  protected readonly all = signal(false);
  protected readonly shown = computed(() => {
    if (this.all()) return this.rows();
    let refused = 0;
    return this.rows().filter((row) => row.allowed !== null || ++refused <= REFUSED_SHOWN);
  });
  protected readonly more = computed(() => this.rows().length - this.shown().length);

  /** The change being saved; its switch shows it, and falls back when the save fails. */
  protected readonly saving = signal<{ model: string; allowed: boolean } | null>(null);
  protected checked(row: WithoutPriceRow): boolean {
    const saving = this.saving();
    return saving?.model === row.model ? saving.allowed : row.allowed !== null;
  }
  protected readonly name = signal('');
  private readonly tried = signal(false);
  protected readonly nameError = computed(() =>
    this.tried() ? wholeModelNameError(this.name()) : null,
  );

  protected add(event: Event): void {
    event.preventDefault();
    this.tried.set(true);
    if (wholeModelNameError(this.name())) return;
    void this.save(this.name().trim(), true).then((saved) => {
      if (!saved) return;
      this.name.set('');
      this.tried.set(false);
    });
  }

  protected async save(model: string, allowed: boolean): Promise<boolean> {
    const companyId = this.current.id();
    // One at a time: Enter in the form submits while a switch is being saved, too.
    if (!companyId || this.saving()) return false;
    this.saving.set({ model, allowed });
    try {
      const answer = await this.api.invoke(putModelWithoutPrice, {
        companyId,
        body: { model, allowed },
      });
      this.list.set(answer.items);
      this.changed.emit();
      this.notify.success(
        allowed ? `${model} is allowed without a price` : `${model} is refused without a price`,
      );
      return true;
    } catch (error) {
      this.notify.error(`Couldn’t ${allowed ? 'allow' : 'refuse'} ${model}`, error);
      this.list.reload();
      return false;
    } finally {
      this.saving.set(null);
    }
  }
}
