import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { CallerPrincipal } from '../../../core/caller-principal';
import { CurrentCompany } from '../../../core/current-company';
import { mediaQuery, PHONE_SCREEN } from '../../../core/media-query';
import { mayWork } from '../../../core/permissions';
import { formatDay, shortUsd } from '../../../shared/labels';
import { PlacePage } from '../../../shared/place/place-page';
import { THING } from '../../../shared/place/thing-page';
import { SpendActions } from './spend-actions';
import { SpendView } from './spend-view';

/**
 * You › My spend (the package 6 contract, §5.2): what the reader's own turns and their triggers'
 * cost, reached from the budget among their accounts; on a phone a page over it.
 */
@Component({
  selector: 'app-my-spend',
  imports: [PlacePage, SpendActions, SpendView, THING],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    @if (phone()) {
      <app-thing-page heading="My spend" [back]="back()" [backLabel]="backLabel()">
        <span thingState class="truncate">{{ budget() }}</span>
        <app-spend-actions thingActions [view]="spend" />
        <app-spend-view #spend mine [payerId]="caller.id()" />
      </app-thing-page>
    } @else {
      <app-place-page id="you" heading="My spend" [tabs]="false">
        <app-spend-actions pageActions [view]="spend" />
        <app-spend-view #spend mine [payerId]="caller.id()" [note]="budget()" />
      </app-place-page>
    }
  `,
})
export class MySpend {
  private readonly current = inject(CurrentCompany);
  protected readonly caller = inject(CallerPrincipal);
  protected readonly phone = mediaQuery(PHONE_SCREEN);

  /** Where the budget is read; a Viewer has no accounts (ADR-0077). */
  private readonly accounts = computed(() => mayWork(this.current.access()));
  protected readonly back = computed(() => [
    '/c',
    this.current.id() ?? '',
    this.accounts() ? 'accounts' : 'inbox',
  ]);
  protected readonly backLabel = computed(() => (this.accounts() ? 'accounts' : 'inbox'));

  /** "Of your $200, resets 31 Dec". */
  protected readonly budget = computed(() => {
    const access = this.caller.modelAccess();
    if (!access?.keyStatus) return '';
    const day = formatDay(access.budgetResetsAt);
    return `Of your ${shortUsd(access.budgetUsd)}${day ? `, resets ${day}` : ''}`;
  });
}
