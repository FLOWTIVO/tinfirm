import { ChangeDetectionStrategy, Component, computed, input, model, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePlus, lucideX } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import type { SystemKind, TriggerEvent } from '../../../api/generated/models';
import { Option } from '../../../shared/place/fields';
import { PANEL } from '../../../shared/place/panel';
import { Values } from '../../../shared/place/values';
import { type DraftEvent, MAX_EVENTS, parseList } from './trigger-draft';
import { eventLabel, EVENT_VALUE_LABELS, EVENTS_WITH_VALUE, eventsFor } from './trigger-labels';

/** An event as the panel offers it: on or not, and the values of one that takes them. */
interface EventRow {
  readonly event: TriggerEvent;
  readonly label: string;
  readonly on: boolean;
  readonly takes: string | null;
  readonly values: string;
}

/**
 * What happens to an issue or a change request for a trigger to fire, any of up to five events
 * (plan §4.5, step 1): each on a line that a tap takes out, and a panel where they are ticked. An
 * event that takes a value, such as the status an issue moves to, takes several there, each an
 * event of its own.
 */
@Component({
  selector: 'app-trigger-events-field',
  imports: [NgIcon, HlmButton, Option, Values, ...PANEL],
  providers: [provideIcons({ lucidePlus, lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-w-0 flex-col gap-1.5', 'data-testid': 'trigger-events' },
  template: `
    <span class="text-[0.8125rem] font-semibold" id="trigger-events-label">What happens</span>
    <div class="overflow-hidden rounded-[14px] border">
      <ul class="divide-y" aria-labelledby="trigger-events-label">
        @for (e of events(); track $index; let i = $index) {
          <li
            class="flex min-h-11 items-center gap-2 ps-3.5 pe-1.5 text-[0.9375rem] md:min-h-10 md:text-sm"
            [attr.data-event]="e.event"
          >
            <span class="min-w-0 flex-1 wrap-anywhere">
              {{ label(e.event) }}
              @if (withValue.has(e.event)) {
                @if (e.value) {
                  <b class="font-semibold">{{ e.value }}</b>
                } @else {
                  <button
                    type="button"
                    class="text-human font-semibold underline underline-offset-2"
                    (click)="open.set(true)"
                  >
                    which one?
                  </button>
                }
              }
            </span>
            @if (events().length > 1) {
              <button
                hlmBtn
                variant="ghost"
                size="icon-sm"
                type="button"
                class="text-muted-foreground max-md:size-10"
                [attr.aria-label]="'Remove ' + label(e.event) + (e.value ? ' ' + e.value : '')"
                (click)="remove(i)"
              >
                <ng-icon name="lucideX" aria-hidden="true" />
              </button>
            }
          </li>
        }
      </ul>
      <button
        type="button"
        class="text-primary hover:bg-accent focus-visible:ring-ring/50 flex min-h-11 w-full items-center gap-2 border-t px-3.5 text-sm font-semibold outline-none focus-visible:ring-3 focus-visible:ring-inset md:min-h-10"
        data-testid="add-event"
        aria-haspopup="dialog"
        (click)="open.set(true)"
      >
        <ng-icon name="lucidePlus" aria-hidden="true" />
        Add what happens
      </button>
    </div>

    <app-panel
      testId="events-panel"
      heading="What happens"
      description="Any of them fires it."
      [open]="open()"
      (closed)="open.set(false)"
    >
      <div class="flex flex-col">
        @for (row of rows(); track row.event) {
          <app-option
            many
            [heading]="row.label"
            [checked]="row.on"
            [disabled]="(full() && !row.on) || (row.on && events().length === 1)"
            [inputId]="'trigger-on-' + row.event"
            (picked)="toggle(row.event, $event)"
          >
            @if (row.on && row.takes) {
              <app-values
                class="ms-7.5! mb-2 w-auto!"
                [inputId]="'trigger-event-value-' + row.event"
                [label]="row.takes + ' of ' + row.label"
                [placeholder]="'Add a ' + row.takes.toLowerCase()"
                [add]="'Add a ' + row.takes.toLowerCase()"
                [value]="row.values"
                (valueChange)="setValues(row.event, $event)"
              />
            }
          </app-option>
        }
      </div>
      @if (full()) {
        <p class="text-muted-foreground pt-2 text-xs">At most {{ max }} in one trigger.</p>
      }
      <button
        panelFoot
        hlmBtn
        type="button"
        class="max-md:flex-1"
        data-testid="events-done"
        (click)="open.set(false)"
      >
        Done
      </button>
    </app-panel>
  `,
})
export class TriggerEventsField {
  readonly events = model.required<readonly DraftEvent[]>();
  readonly kind = input<SystemKind | null | undefined>(null);

  protected readonly open = signal(false);
  protected readonly max = MAX_EVENTS;
  protected readonly withValue = EVENTS_WITH_VALUE;

  protected readonly full = computed(() => this.events().length >= MAX_EVENTS);
  protected readonly rows = computed<EventRow[]>(() =>
    eventsFor(this.kind()).map((event) => {
      const mine = this.events().filter((e) => e.event === event);
      return {
        event,
        label: this.label(event),
        on: mine.length > 0,
        takes: EVENTS_WITH_VALUE.has(event) ? (EVENT_VALUE_LABELS[event] ?? 'Value') : null,
        values: mine
          .map((e) => e.value)
          .filter(Boolean)
          .join(', '),
      };
    }),
  );

  protected label(event: TriggerEvent): string {
    return eventLabel(event, this.kind());
  }

  protected toggle(event: TriggerEvent, on: boolean): void {
    this.events.update((events) =>
      on ? [...events, { event, value: '' }] : events.filter((e) => e.event !== event),
    );
  }

  /** One event for each value, in the place of the first; as many as the trigger may have. */
  protected setValues(event: TriggerEvent, text: string): void {
    this.events.update((events) => {
      const at = events.findIndex((e) => e.event === event);
      const others = events.filter((e) => e.event !== event);
      const before = events.slice(0, at).filter((e) => e.event !== event).length;
      const values = parseList(text).slice(0, MAX_EVENTS - others.length);
      const mine = (values.length ? values : ['']).map((value) => ({ event, value }));
      return [...others.slice(0, before), ...mine, ...others.slice(before)];
    });
  }

  protected remove(i: number): void {
    this.events.update((events) => events.filter((_, j) => j !== i));
  }
}
