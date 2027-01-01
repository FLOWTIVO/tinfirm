import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import type { SpendDimension } from '../../../api/generated/models';
import {
  monthRange,
  SPEND_DIMENSION_LABELS,
  SPEND_SOURCE_LABELS,
  spendRangeError,
} from '../../../shared/governance-labels';
import { Field } from '../../../shared/place/field';
import { PANEL } from '../../../shared/place/panel';
import { addDays, NO_FILTERS, SPEND_SOURCES, type SpendFilters } from './spend-data';

/** What the spend shows: its days, the second grouping, and the filters. */
export interface SpendScope {
  /** The first day, and the day after the last. */
  readonly from: string;
  readonly to: string;
  readonly then: SpendDimension | '';
  readonly filters: SpendFilters;
}

/** Something to filter by. */
export interface SpendChoice {
  readonly id: string;
  readonly name: string;
}

const THEN: readonly SpendDimension[] = [
  'payer',
  'actor',
  'agent',
  'trigger',
  'conversation',
  'model',
  'period',
];

/** This month, nothing more, no filter. */
export function wholeMonth(today = new Date()): SpendScope {
  return { ...monthRange(today), then: '', filters: NO_FILTERS };
}

/**
 * The days, the second grouping and every filter of the spend, in one sheet; they hold once the
 * reader says "Show". The last day is the one it shows, not the one after it as the API counts.
 */
@Component({
  selector: 'app-spend-filter',
  imports: [Field, HlmButton, HlmInput, HlmNativeSelectImports, PANEL],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      heading="Filter spend"
      testId="spend-filters"
      [open]="open()"
      (closed)="closed.emit()"
    >
      <form
        id="spend-filter-form"
        class="grid grid-cols-2 gap-x-3 gap-y-3.5"
        novalidate
        (submit)="show($event)"
      >
        <app-field for="spend-from" label="From">
          <input
            hlmInput
            id="spend-from"
            type="date"
            [value]="draft().from"
            (change)="set({ from: $any($event.target).value })"
          />
        </app-field>
        <app-field for="spend-to" label="Until">
          <input
            hlmInput
            id="spend-to"
            type="date"
            [value]="lastDay()"
            (change)="setLastDay($any($event.target).value)"
          />
        </app-field>
        @if (rangeError(); as message) {
          <p
            class="text-destructive col-span-2 text-[0.8125rem] font-medium"
            role="alert"
            data-testid="spend-range-error"
          >
            {{ message }}
          </p>
        }
        <app-field class="col-span-2" for="spend-then" label="Then by">
          <hlm-native-select
            selectId="spend-then"
            [value]="draft().then"
            (valueChange)="set({ then: $any($event ?? '') })"
          >
            <option value="">Nothing</option>
            @for (d of thenOptions(); track d) {
              <option [value]="d">{{ labels[d] }}</option>
            }
          </hlm-native-select>
        </app-field>
        @if (people(); as choices) {
          <app-field for="spend-payer" label="Who paid">
            <hlm-native-select
              selectId="spend-payer"
              [value]="draft().filters.payerId"
              (valueChange)="setFilter('payerId', $event)"
            >
              <option value="">Everyone</option>
              @for (p of choices; track p.id) {
                <option [value]="p.id">{{ p.name }}</option>
              }
            </hlm-native-select>
          </app-field>
          <app-field for="spend-actor" label="Who acted">
            <hlm-native-select
              selectId="spend-actor"
              [value]="draft().filters.actorId"
              (valueChange)="setFilter('actorId', $event)"
            >
              <option value="">Everyone</option>
              @for (p of choices; track p.id) {
                <option [value]="p.id">{{ p.name }}</option>
              }
            </hlm-native-select>
          </app-field>
        }
        <app-field for="spend-agent" label="Agent">
          <hlm-native-select
            selectId="spend-agent"
            [value]="draft().filters.agentId"
            (valueChange)="setFilter('agentId', $event)"
          >
            <option value="">Every agent</option>
            @for (a of agents(); track a.id) {
              <option [value]="a.id">{{ a.name }}</option>
            }
          </hlm-native-select>
        </app-field>
        <app-field for="spend-trigger" label="Trigger">
          <hlm-native-select
            selectId="spend-trigger"
            [value]="draft().filters.triggerId"
            (valueChange)="setFilter('triggerId', $event)"
          >
            <option value="">Any, or none</option>
            @for (t of triggers(); track t.id) {
              <option [value]="t.id">{{ t.name }}</option>
            }
          </hlm-native-select>
        </app-field>
        <app-field for="spend-model" label="Model">
          <input
            hlmInput
            id="spend-model"
            autocomplete="off"
            spellcheck="false"
            maxlength="200"
            placeholder="Every model"
            [value]="draft().filters.model"
            (input)="setFilter('model', $any($event.target).value)"
          />
        </app-field>
        <app-field for="spend-source" label="Counted from">
          <hlm-native-select
            selectId="spend-source"
            [value]="draft().filters.source"
            (valueChange)="setFilter('source', $event)"
          >
            <option value="">Everything</option>
            @for (source of sources; track source) {
              <option [value]="source">{{ sourceLabels[source] }}</option>
            }
          </hlm-native-select>
        </app-field>
      </form>
      <ng-container panelFoot>
        <button
          hlmBtn
          type="button"
          class="md:border-0 md:bg-transparent"
          variant="outline"
          data-testid="spend-clear-filters"
          (click)="clear()"
        >
          Clear
        </button>
        <button
          hlmBtn
          type="submit"
          form="spend-filter-form"
          class="max-md:flex-1"
          data-testid="spend-show"
          [disabled]="!!rangeError()"
        >
          Show
        </button>
      </ng-container>
    </app-panel>
  `,
})
export class SpendFilter {
  readonly open = input(false);
  readonly scope = input.required<SpendScope>();
  /** The first grouping, which is none of the second's choices. */
  readonly by = input.required<SpendDimension>();
  /** People and service accounts; null for who sees their own spend alone. */
  readonly people = input<readonly SpendChoice[] | null>(null);
  readonly agents = input<readonly SpendChoice[]>([]);
  readonly triggers = input<readonly SpendChoice[]>([]);
  readonly applied = output<SpendScope>();
  readonly closed = output<void>();

  protected readonly labels = SPEND_DIMENSION_LABELS;
  protected readonly sources = SPEND_SOURCES;
  protected readonly sourceLabels = SPEND_SOURCE_LABELS;
  protected readonly thenOptions = computed(() => THEN.filter((d) => d !== this.by()));

  /** What is picked and not shown yet: each opening starts from what the page shows. */
  protected readonly draft = linkedSignal<{ open: boolean; scope: SpendScope }, SpendScope>({
    source: () => ({ open: this.open(), scope: this.scope() }),
    computation: ({ scope }) => scope,
  });
  protected readonly lastDay = computed(() =>
    this.draft().to ? addDays(this.draft().to, -1) : '',
  );
  protected readonly rangeError = computed(() =>
    spendRangeError(this.draft().from, this.draft().to),
  );

  protected set(change: Partial<SpendScope>): void {
    this.draft.update((scope) => ({ ...scope, ...change }));
  }

  protected setLastDay(day: string): void {
    this.set({ to: day ? addDays(day, 1) : '' });
  }

  protected setFilter(key: keyof SpendFilters, value: string | null | undefined): void {
    this.draft.update((scope) => ({
      ...scope,
      filters: { ...scope.filters, [key]: value ?? '' },
    }));
  }

  protected show(event: Event): void {
    event.preventDefault();
    if (!this.rangeError()) this.applied.emit(this.draft());
  }

  protected clear(): void {
    this.applied.emit(wholeMonth());
  }
}
