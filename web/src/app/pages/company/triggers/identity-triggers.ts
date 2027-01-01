import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  resource,
  untracked,
} from '@angular/core';
import { Api } from '../../../api/generated/api';
import { listTriggers } from '../../../api/generated/functions';
import type { TriggerSummary } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { loadAll } from '../../../core/company-data';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { ROWS } from '../../../shared/place/rows';
import { TriggerRow } from './trigger-row';

/** A trigger that names a service account, and how. */
export interface IdentityTrigger {
  readonly trigger: TriggerSummary;
  /** Its account table acts through the service account, with a credential it borrows. */
  readonly acts: boolean;
  readonly pays: boolean;
}

/**
 * The triggers that act through a service account (with the credentials it borrows, ADR-0072) or
 * are paid by its budget (the package 4 contract, §5.11: "the service identity's page lists them
 * first"), for its page (W2a): what withdrawing a credential from it pauses, and why it cannot be
 * deleted while one is live (`409 SERVICE_IDENTITY_IN_USE`): the triggers whose table acts through
 * it (`accountHolderPrincipalId`), and those it pays for.
 *
 * Inputs: `companyId`, `principalId` (the service account), `name`; it tells the page how many
 * use it (`count`).
 */
@Component({
  selector: 'app-identity-triggers',
  imports: [ListSkeleton, TriggerRow, ...ROWS],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: '@container block', 'data-testid': 'identity-triggers' },
  template: `
    @if (found.isLoading() && !found.hasValue()) {
      <app-list-skeleton class="block p-4" [rows]="2" />
    } @else if (found.error()) {
      <p class="text-muted-foreground p-4 text-sm" role="alert">{{ error() }}</p>
    } @else if (items().length === 0) {
      <p class="text-muted-foreground p-4 text-sm" data-testid="identity-triggers-empty">
        No trigger acts through {{ name() }} or pays with its budget.
      </p>
    } @else {
      @for (group of groups(); track group.heading) {
        <app-row-group [heading]="group.heading" [count]="group.triggers.length">
          @for (t of group.triggers; track t.id) {
            <li [attr.data-trigger]="t.id">
              <app-trigger-row [companyId]="companyId()" [trigger]="t" />
            </li>
          }
        </app-row-group>
      }
      <p class="text-muted-foreground border-t px-4 py-3 text-xs text-pretty">
        Taking back an account it borrows, or lending it another on that system, pauses those that
        act with it. It cannot be deleted while any is on.
      </p>
    }
  `,
})
export class IdentityTriggers {
  private readonly api = inject(Api);

  readonly companyId = input.required<string>();
  readonly principalId = input.required<string>();
  readonly name = input('it');
  /** How many triggers use it, each time they are read. */
  readonly count = output<number>();

  protected readonly found = resource({
    params: () => ({ companyId: this.companyId(), principalId: this.principalId() }),
    loader: async ({ params: { companyId, principalId } }): Promise<IdentityTrigger[]> => {
      // What acts through it, by the holder filter; its budget, by each trigger's payer.
      const [holding, all] = await Promise.all([
        loadAll((cursor) =>
          this.api.invoke(listTriggers, {
            companyId,
            accountHolderPrincipalId: principalId,
            limit: 100,
            cursor,
          }),
        ),
        loadAll((cursor) => this.api.invoke(listTriggers, { companyId, limit: 100, cursor })),
      ]);
      const acts = new Set(holding.map((t) => t.id));
      return [...holding, ...all.filter((t) => !acts.has(t.id))]
        .map((trigger) => ({
          trigger,
          acts: acts.has(trigger.id),
          pays: trigger.payerPrincipalId === principalId,
        }))
        .filter((i) => i.acts || i.pays)
        .sort((a, b) => a.trigger.name.localeCompare(b.trigger.name));
    },
  });

  protected readonly items = computed(() =>
    this.found.hasValue() ? (this.found.value() ?? []) : [],
  );
  /** By how they use it. */
  protected readonly groups = computed(() =>
    [
      { heading: 'Act and pay with it', fits: (i: IdentityTrigger) => i.acts && i.pays },
      { heading: 'Act with what it borrows', fits: (i: IdentityTrigger) => i.acts && !i.pays },
      { heading: 'Paid by its budget', fits: (i: IdentityTrigger) => !i.acts },
    ]
      .map(({ heading, fits }) => ({
        heading,
        triggers: this.items()
          .filter(fits)
          .map((i) => i.trigger),
      }))
      .filter((group) => group.triggers.length > 0),
  );
  protected readonly error = computed(() => problemMessage(this.found.error()));

  constructor() {
    effect(() => {
      if (!this.found.hasValue()) return;
      const count = this.items().length;
      untracked(() => this.count.emit(count));
    });
  }
}
