import { ChangeDetectionStrategy, Component } from '@angular/core';
import { PlacePage } from '../../../shared/place/place-page';
import { SpendActions } from './spend-actions';
import { SpendView } from './spend-view';

/** Models and spend › Spend (ADR-0146): what the company's agents cost, for its admins. */
@Component({
  selector: 'app-spend-page',
  imports: [PlacePage, SpendActions, SpendView],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-place-page id="models">
      <app-spend-actions pageActions [view]="spend" />
      <app-spend-view #spend />
    </app-place-page>
  `,
})
export class SpendPage {}
