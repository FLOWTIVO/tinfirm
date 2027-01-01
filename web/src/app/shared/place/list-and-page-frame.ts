import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { ListAndPage } from '../../core/list-and-page';

/**
 * The frame of a list whose pages are its child routes (`core/list-and-page`): the list (`list`)
 * and the page that is open (the router's outlet), beside each other from 90rem, else the page over
 * the list, which keeps its place.
 */
@Component({
  selector: 'app-list-and-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)]',
    '[class]':
      "at().beside() && at().openId() ? 'grid-cols-[22.5rem_minmax(0,1fr)]' : 'grid-cols-[minmax(0,1fr)]'",
  },
  template: `
    @if (at().seen()) {
      <div
        class="flex min-h-0 min-w-0 flex-col [grid-area:1/1]"
        data-testid="list"
        [class.invisible]="!at().shown()"
      >
        <ng-content select="[list]" />
      </div>
    }
    <div
      class="flex min-h-0 min-w-0 flex-col"
      [class]="at().beside() ? '[grid-area:1/2]' : '[grid-area:1/1]'"
      [class.hidden]="!at().openId()"
    >
      <ng-content />
    </div>
  `,
})
export class ListAndPageFrame {
  readonly at = input.required<ListAndPage>();
}
