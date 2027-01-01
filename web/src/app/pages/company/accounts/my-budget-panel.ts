import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import type { ModelAccessView } from '../../../api/generated/models';
import { capitalised } from '../../../shared/words';
import { PANEL } from '../../../shared/place/panel';
import { ROWS } from '../../../shared/place/rows';
import { Time } from '../../../shared/time';
import { budgetView } from './budget-view';

/**
 * The reader's budget at the company's model gateway (plan §5), in a panel over You, Accounts: how
 * much it is and who set it, what was spent, when it starts over, and the models it pays for. Admins
 * set it under Models and spend; nothing here changes it.
 */
@Component({
  selector: 'app-my-budget-panel',
  imports: [Time, ...PANEL, ...ROWS],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'hidden' },
  template: `
    @let v = view();
    <app-panel
      testId="budget-panel"
      width="narrow"
      heading="Your budget"
      [open]="open()"
      (closed)="open.set(false)"
    >
      <dl class="-mt-1.5">
        <div app-fact name="Budget" data-testid="budget-whose">
          {{ v.budget }} {{ v.period }}<br />
          <span class="text-muted-foreground">{{ v.whose }}</span>
        </div>
        <div app-fact name="Spent" data-testid="budget-spent">{{ v.spent }}</div>
        <div app-fact name="Left">{{ v.left }}</div>
        <div app-fact name="Starts over" data-testid="budget-resets">
          {{ v.resetsDay ?? 'Counted from its first spend' }}
        </div>
        <div app-fact name="Pays for" data-testid="budget-models">
          @if (v.models; as models) {
            <ul class="flex flex-col gap-0.5">
              @for (name of models; track name) {
                <li class="font-mono text-[0.8125rem] wrap-anywhere">{{ name }}</li>
              }
            </ul>
          } @else {
            Every model the gateway serves<br />
          }
          <span class="text-muted-foreground">{{ capitalised(v.modelsWhose) }}</span>
        </div>
      </dl>
      @if (access().syncedAt; as synced) {
        <p class="text-muted-foreground pt-2 text-[0.8125rem] text-pretty">
          Spend as the model gateway last reported it, <app-time [value]="synced" />.
        </p>
      }
    </app-panel>
  `,
})
export class MyBudgetPanel {
  readonly open = model(false);
  readonly access = input.required<ModelAccessView>();
  protected readonly view = computed(() => budgetView(this.access()));
  protected readonly capitalised = capitalised;
}
