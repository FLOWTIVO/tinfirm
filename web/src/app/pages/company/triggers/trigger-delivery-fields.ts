import { ChangeDetectionStrategy, Component, computed, inject, model } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePlus, lucideX } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { CurrentCompany } from '../../../core/current-company';
import { Field } from '../../../shared/place/fields';
import { Values } from '../../../shared/place/values';
import {
  type DraftWebhookCondition,
  MAX_WEBHOOK_CONDITIONS,
  type TriggerDraft,
} from './trigger-draft';
import { WEBHOOK_OP_LABELS } from './trigger-labels';

/**
 * Which deliveries of a webhook, or new items of a feed, fire the trigger (package 5b, ADR-0129):
 * the events its mapping reads, and what must stand at places of the body.
 */
@Component({
  selector: 'app-trigger-delivery-fields',
  imports: [RouterLink, NgIcon, HlmButton, HlmInput, HlmNativeSelectImports, Field, Values],
  providers: [provideIcons({ lucidePlus, lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-5' },
  template: `
    @let d = draft();
    @if (!feed()) {
      <app-field
        for="trigger-webhook-events"
        name="Its events"
        hintId="trigger-webhook-events-hint"
        hint="The names its mapping reads from a delivery. None: every delivery fires it."
      >
        <app-values
          mono
          inputId="trigger-webhook-events"
          placeholder="issue.created"
          add="Add an event"
          describedBy="trigger-webhook-events-hint"
          [value]="d.webhookEvents"
          (valueChange)="patch({ webhookEvents: $event })"
        />
      </app-field>
    }
    <div
      class="flex min-w-0 flex-col gap-1.5"
      role="group"
      aria-labelledby="trigger-webhook-conditions-label"
      data-testid="trigger-webhook-conditions"
    >
      <span class="text-[0.8125rem] font-semibold" id="trigger-webhook-conditions-label">{{
        feed() ? 'Only when the item' : 'Only when the body'
      }}</span>
      <div class="divide-y overflow-hidden rounded-[14px] border">
        @for (c of d.webhookConditions; track $index; let i = $index) {
          <div
            class="flex min-w-0 items-center gap-1.5 py-2.5 ps-3 pe-1.5"
            [attr.data-condition]="i"
          >
            <div class="grid min-w-0 flex-1 grid-cols-2 gap-2 @2xl:grid-cols-[2fr_1fr_2fr]">
              <input
                hlmInput
                class="col-span-2 font-mono @2xl:col-span-1"
                autocomplete="off"
                spellcheck="false"
                [attr.aria-label]="'Pointer ' + (i + 1)"
                [placeholder]="feed() ? '/category' : '/issue/fields/priority'"
                [id]="'trigger-wc-pointer-' + i"
                [value]="c.pointer"
                (input)="set(i, { pointer: $any($event.target).value })"
              />
              <label class="sr-only" [for]="'trigger-wc-op-' + i">Condition {{ i + 1 }}</label>
              <hlm-native-select
                class="w-full"
                [selectId]="'trigger-wc-op-' + i"
                [value]="c.op"
                (valueChange)="set(i, { op: $any($event) })"
              >
                @for (op of ops; track op) {
                  <option hlmNativeSelectOption [value]="op" [selected]="op === c.op">
                    {{ opLabels[op] }}
                  </option>
                }
              </hlm-native-select>
              @if (c.op === 'EQUALS' || c.op === 'IN') {
                <input
                  hlmInput
                  autocomplete="off"
                  [attr.aria-label]="'Values ' + (i + 1)"
                  [id]="'trigger-wc-values-' + i"
                  [placeholder]="example(c.op)"
                  [value]="c.values"
                  (input)="set(i, { values: $any($event.target).value })"
                />
              }
            </div>
            <button
              hlmBtn
              variant="ghost"
              size="icon-sm"
              type="button"
              class="text-muted-foreground max-md:size-10"
              [attr.aria-label]="'Remove condition ' + (i + 1)"
              (click)="remove(i)"
            >
              <ng-icon name="lucideX" aria-hidden="true" />
            </button>
          </div>
        }
        @if (d.webhookConditions.length < max) {
          <button
            type="button"
            class="text-primary hover:bg-accent focus-visible:ring-ring/50 flex min-h-11 w-full items-center gap-2 px-3.5 text-sm font-semibold outline-none focus-visible:ring-3 focus-visible:ring-inset md:min-h-10"
            data-testid="add-webhook-condition"
            (click)="add()"
          >
            <ng-icon name="lucidePlus" aria-hidden="true" />
            Add a condition
          </button>
        }
      </div>
      @if (feed()) {
        <p class="text-muted-foreground text-xs text-pretty" data-testid="trigger-feed-items">
          Each new item starts a conversation, never one that was listed before the trigger was
          active. An item has /title, /link, /summary, /author, /category and /published; a
          condition on /category looks at every category of it.
        </p>
      }
    </div>
    @if (d.systemId) {
      <a
        class="text-primary focus-visible:ring-ring/50 self-start rounded-sm text-sm font-semibold underline-offset-2 outline-none hover:underline focus-visible:ring-3"
        data-testid="see-deliveries"
        [routerLink]="['/c', current.id(), 'systems', d.systemId]"
        >{{ feed() ? 'See its last items' : 'See what it sent last' }}</a
      >
    }
  `,
})
export class TriggerDeliveryFields {
  protected readonly current = inject(CurrentCompany);
  readonly draft = model.required<TriggerDraft>();

  protected readonly ops = ['EQUALS', 'IN', 'PRESENT', 'ABSENT'] as const;
  protected readonly opLabels = WEBHOOK_OP_LABELS;
  protected readonly max = MAX_WEBHOOK_CONDITIONS;
  protected readonly feed = computed(() => this.draft().source === 'FEED');

  /** A condition's values, as an example: a webhook's priority, a feed's category. */
  protected example(op: string): string {
    if (this.feed()) return op === 'IN' ? 'critical, high' : 'critical';
    return op === 'IN' ? 'High, Highest' : 'High';
  }

  protected patch(change: Partial<TriggerDraft>): void {
    this.draft.update((d) => ({ ...d, ...change }));
  }

  protected set(i: number, change: Partial<DraftWebhookCondition>): void {
    this.patch({
      webhookConditions: this.draft().webhookConditions.map((c, j) =>
        j === i ? { ...c, ...change } : c,
      ),
    });
  }

  protected add(): void {
    this.patch({
      webhookConditions: [
        ...this.draft().webhookConditions,
        { pointer: '', op: 'EQUALS', values: '' },
      ],
    });
  }

  protected remove(i: number): void {
    this.patch({
      webhookConditions: this.draft().webhookConditions.filter((_, j) => j !== i),
    });
  }
}
