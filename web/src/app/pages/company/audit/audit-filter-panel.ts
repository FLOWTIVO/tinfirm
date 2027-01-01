import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { PHONE_SCREEN, mediaQuery } from '../../../core/media-query';
import { shortId, targetNoun } from '../../../shared/audit-event-view';
import { Field } from '../../../shared/place/field';
import { Folded } from '../../../shared/place/folded';
import { PANEL } from '../../../shared/place/panel';
import { Segmented } from '../../../shared/segmented';
import {
  activeFilterCount,
  type AuditFilters,
  type AuditWhen,
  compactFilters,
  conversationFilter,
  conversationText,
  filterErrors,
  HAPPENINGS,
  moreFilterCount,
  sameFilters,
  TARGET_TYPES,
  WHEN_OPTIONS,
} from './audit-filters';
import { type AuditPerson, AuditWho } from './audit-who';
import { DayPicker } from './day-picker';
import { dayKey, shortDay } from './days';

export interface AuditPrincipal {
  readonly id: string;
  readonly name: string;
}

/** The text fields, which apply on Enter or when left; the conversation takes a key or an id. */
type TextField = 'targetId' | 'conversation';

/** "From, to" among the times: days picked on the calendar. */
const DAYS = 'days';

/**
 * Every filter of the audit log, in a panel: when, with a calendar for days of one's own; who (on a
 * phone, where the page has no room for it); what happened; on what; and, folded, one target by
 * its id, the conversation and whom the entries are about. Each change hands the filters over at
 * once, and the page keeps them in its URL.
 */
@Component({
  selector: 'app-audit-filter-panel',
  imports: [
    HlmButton,
    HlmInput,
    HlmNativeSelectImports,
    AuditWho,
    DayPicker,
    Field,
    Folded,
    PANEL,
    Segmented,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      heading="Filters"
      width="narrow"
      testId="audit-filters"
      [open]="open()"
      (closed)="closed.emit()"
    >
      <form
        id="audit-filters-form"
        class="flex flex-col gap-4"
        novalidate
        (submit)="$event.preventDefault(); show()"
      >
        <app-field group for="audit-when" label="When">
          <app-segmented
            scroll
            inputId="audit-when"
            labelledBy="audit-when-label"
            [options]="whenOptions"
            [value]="when()"
            (valueChange)="setWhen($event)"
          />
          @if (when() === days) {
            <div class="rounded-[12px] border p-3" data-testid="audit-days">
              <app-day-picker
                mode="range"
                [max]="today"
                [(from)]="from"
                [(to)]="to"
                [(picking)]="picking"
                (picked)="setDays()"
              />
              <p class="text-muted-foreground mt-2 text-[0.8125rem]" role="status">
                {{ picked() }}
              </p>
            </div>
          }
        </app-field>

        @if (phone()) {
          <app-field for="audit-who" label="Who">
            <app-audit-who
              selectClass="h-11"
              [filters]="filters()"
              [people]="people()"
              (apply)="set($event)"
            />
          </app-field>
        }

        <app-field for="audit-what" label="What">
          <hlm-native-select
            selectId="audit-what"
            selectClass="max-md:h-11"
            [value]="filters().action ?? ''"
            (valueChange)="set({ action: $event || undefined })"
          >
            <option hlmNativeSelectOption value="" [selected]="!filters().action">Anything</option>
            @for (h of happenings(); track h.value) {
              <option
                hlmNativeSelectOption
                [value]="h.value"
                [selected]="filters().action === h.value"
              >
                {{ h.label }}
              </option>
            }
          </hlm-native-select>
        </app-field>

        <app-field for="audit-target-type" label="On">
          <hlm-native-select
            selectId="audit-target-type"
            selectClass="max-md:h-11"
            [value]="filters().targetType ?? ''"
            (valueChange)="set({ targetType: $event || undefined })"
          >
            <option hlmNativeSelectOption value="" [selected]="!filters().targetType">
              Anything
            </option>
            @for (t of targetTypes(); track t.value) {
              <option
                hlmNativeSelectOption
                [value]="t.value"
                [selected]="filters().targetType === t.value"
              >
                {{ t.label }}
              </option>
            }
          </hlm-native-select>
        </app-field>

        <app-folded heading="More" data-testid="audit-more" [unfolded]="more()">
          <div class="flex flex-col gap-4 pt-2">
            <app-field
              for="audit-target-id"
              label="One of them, by its id"
              hint="An entry shows the id of what it is on."
              [error]="errors().targetId"
            >
              <input
                hlmInput
                id="audit-target-id"
                class="font-mono max-md:h-11"
                autocomplete="off"
                spellcheck="false"
                [value]="text().targetId"
                (input)="type('targetId', $event)"
                (change)="commitText()"
              />
            </app-field>
            <app-field
              for="audit-conversation"
              label="In the conversation"
              hint="Its key, such as shop-123-dev-1, or the id in its address."
              [error]="errors().conversation"
            >
              <input
                hlmInput
                id="audit-conversation"
                class="font-mono max-md:h-11"
                autocomplete="off"
                spellcheck="false"
                [value]="text().conversation"
                (input)="type('conversation', $event)"
                (change)="commitText()"
              />
            </app-field>
            <app-field
              for="audit-principal"
              label="About"
              hint="What they did, and what was done to them or for them."
            >
              <hlm-native-select
                selectId="audit-principal"
                selectClass="max-md:h-11"
                [value]="filters().principalId ?? ''"
                (valueChange)="set({ principalId: $event || undefined })"
              >
                <option hlmNativeSelectOption value="" [selected]="!filters().principalId">
                  Anyone
                </option>
                @if (members().length) {
                  <optgroup hlmNativeSelectOptGroup label="Members">
                    @for (m of members(); track m.id) {
                      <option
                        hlmNativeSelectOption
                        [value]="m.id"
                        [selected]="filters().principalId === m.id"
                      >
                        {{ m.name }}
                      </option>
                    }
                  </optgroup>
                }
                @if (principals().length) {
                  <optgroup hlmNativeSelectOptGroup label="Service accounts">
                    @for (p of principals(); track p.id) {
                      <option
                        hlmNativeSelectOption
                        [value]="p.id"
                        [selected]="filters().principalId === p.id"
                      >
                        {{ p.name }}
                      </option>
                    }
                  </optgroup>
                }
                @if (unknownPrincipal(); as id) {
                  <option hlmNativeSelectOption [value]="id" selected>
                    {{ names().get(id) ?? short(id) }}
                  </option>
                }
              </hlm-native-select>
            </app-field>
          </div>
        </app-folded>
      </form>
      <ng-container panelFoot>
        <button
          hlmBtn
          variant="outline"
          type="button"
          data-testid="filters-clear"
          [disabled]="!filtered()"
          (click)="clear()"
        >
          Clear
        </button>
        <button
          hlmBtn
          type="submit"
          form="audit-filters-form"
          class="max-md:flex-1"
          data-testid="filters-show"
        >
          Show entries
        </button>
      </ng-container>
    </app-panel>
  `,
})
export class AuditFilterPanel {
  readonly open = input.required<boolean>();
  readonly filters = input.required<AuditFilters>();
  readonly people = input<readonly AuditPerson[]>([]);
  readonly principals = input<readonly AuditPrincipal[]>([]);
  /** Names by id: people, principals and the targets the entries named. */
  readonly names = input<ReadonlyMap<string, string>>(new Map());
  readonly apply = output<AuditFilters>();
  readonly closed = output<void>();

  protected readonly phone = mediaQuery(PHONE_SCREEN);
  protected readonly days = DAYS;
  protected readonly whenOptions = [...WHEN_OPTIONS, { value: DAYS, label: 'From, to' }];
  protected readonly today = dayKey(new Date());
  protected readonly short = shortId;
  protected readonly filtered = computed(() => activeFilterCount(this.filters()) > 0);
  protected readonly more = computed(() => moreFilterCount(this.filters()) > 0);

  protected readonly happenings = computed(() => {
    const { action } = this.filters();
    return !action || HAPPENINGS.some((h) => h.value === action)
      ? HAPPENINGS
      : [...HAPPENINGS, { value: action, label: action }];
  });
  protected readonly targetTypes = computed(() => {
    const current = this.filters().targetType;
    const types =
      current && !TARGET_TYPES.includes(current) ? [...TARGET_TYPES, current] : TARGET_TYPES;
    return types
      .map((value) => ({ value, label: targetNoun(value) }))
      .sort((a, b) => a.label.localeCompare(b.label));
  });
  protected readonly members = computed(() =>
    this.people()
      .filter((p) => !!p.principalId)
      .map((p) => ({ id: p.principalId!, name: p.displayName })),
  );
  protected readonly unknownPrincipal = computed(() => {
    const id = this.filters().principalId;
    return id && ![...this.members(), ...this.principals()].some((p) => p.id === id) ? id : null;
  });

  private emit(next: AuditFilters): void {
    const filters = compactFilters(next);
    if (!sameFilters(filters, this.filters())) this.apply.emit(filters);
  }

  protected set(change: Partial<AuditFilters>): void {
    this.emit({ ...this.filters(), ...change });
  }

  // --- When: one press, or days on the calendar -----------------------------------------------------

  protected readonly when = linkedSignal<string>(() => {
    const { when, from, to } = this.filters();
    return from || to ? DAYS : (when ?? '');
  });
  protected readonly from = linkedSignal(() => this.filters().from ?? this.filters().to ?? null);
  protected readonly to = linkedSignal(() => this.filters().to ?? this.filters().from ?? null);
  protected readonly picking = signal(false);
  protected readonly picked = computed(() => {
    const [from, to] = [this.from(), this.to()];
    if (!from) return 'Pick the first day.';
    if (this.picking()) return `From ${shortDay(from)}. Pick the last day.`;
    if (!to || from === to) return `${shortDay(from)} only.`;
    return `${shortDay(from)} to ${shortDay(to)}, both days included.`;
  });

  protected setWhen(value: string): void {
    this.when.set(value);
    // The days count once they are picked; until then the log stays as it is.
    if (value === DAYS) return;
    this.picking.set(false);
    this.set({ when: (value as AuditWhen) || undefined, from: undefined, to: undefined });
  }

  protected setDays(): void {
    const from = this.from();
    if (!from || this.picking()) return;
    this.set({ when: undefined, from, to: this.to() ?? from });
  }

  // --- What is typed, until it applies ----------------------------------------------------------------

  protected readonly text = linkedSignal<Record<TextField, string>>(() => ({
    targetId: this.filters().targetId ?? '',
    conversation: conversationText(this.filters()),
  }));
  /** Why a typed value cannot apply, shown once the reader tried. */
  protected readonly errors = linkedSignal<Partial<Record<TextField, string>>>(() => {
    this.filters();
    return {};
  });

  protected type(field: TextField, event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.text.update((text) => ({ ...text, [field]: value }));
  }

  /** Applies the text fields; false when one holds what cannot be a filter. */
  protected commitText(): boolean {
    const { targetId, conversation } = this.text();
    const next = compactFilters({
      ...this.filters(),
      targetId,
      ...conversationFilter(conversation),
    });
    const all = filterErrors(next);
    const errors: Partial<Record<TextField, string>> = {};
    if (all.targetId) errors.targetId = all.targetId;
    const wrong = all.conversationKey ?? all.conversationId;
    if (wrong) errors.conversation = wrong;
    this.errors.set(errors);
    if (Object.keys(errors).length) return false;
    this.emit(next);
    return true;
  }

  protected show(): void {
    if (this.commitText()) this.closed.emit();
  }

  protected clear(): void {
    this.text.set({ targetId: '', conversation: '' });
    this.errors.set({});
    this.picking.set(false);
    this.when.set('');
    this.emit({});
  }
}
