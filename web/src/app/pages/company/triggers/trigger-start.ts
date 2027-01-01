import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import type { TriggerSource } from '../../../api/generated/models';
import { CurrentCompany } from '../../../core/current-company';
import { ROWS } from '../../../shared/place/rows';
import { StartPage } from '../../../shared/place/start-page';
import { DescribeIt } from '../assistant/describe-it';
import { TriggerSourceRows } from './trigger-source-rows';

/**
 * `triggers/new` before its form: say it to the Setup assistant, or pick what starts it. The pick
 * goes in the address (`?source=`), which opens the editor; the rest of the query stays.
 */
@Component({
  selector: 'app-trigger-start',
  imports: [DescribeIt, StartPage, TriggerSourceRows, ...ROWS],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col', 'data-testid': 'trigger-start' },
  template: `
    <app-start-page
      heading="New trigger"
      backLabel="triggers"
      [back]="['/c', current.id(), 'triggers']"
    >
      <app-describe-it #describe drafts="trigger" />
      <h2 class="text-muted-foreground pt-1.5 text-[0.8125rem] font-semibold">
        {{ describe.shown() ? 'Or pick what starts it' : 'Pick what starts it' }}
      </h2>
      <app-sheet card>
        <app-trigger-source-rows (picked)="pick($event)" />
      </app-sheet>
    </app-start-page>
  `,
})
export class TriggerStart {
  protected readonly current = inject(CurrentCompany);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected pick(source: TriggerSource): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { source },
      queryParamsHandling: 'merge',
    });
  }
}
