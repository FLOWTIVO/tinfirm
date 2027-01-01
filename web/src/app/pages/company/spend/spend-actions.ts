import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCalendar, lucideDownload, lucideSlidersHorizontal } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import type { SpendView } from './spend-view';

/** What the head of a page does with the spend under it: its days or its filter, and the download. */
@Component({
  selector: 'app-spend-actions',
  imports: [HlmButton, HlmSpinner, NgIcon],
  providers: [provideIcons({ lucideCalendar, lucideDownload, lucideSlidersHorizontal })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex shrink-0 items-center md:gap-2' },
  template: `
    <button
      hlmBtn
      variant="ghost"
      size="icon"
      type="button"
      class="relative text-xl md:hidden"
      aria-haspopup="dialog"
      data-testid="spend-open-filter"
      [attr.aria-label]="
        view().filterCount() ? 'Filter, ' + view().filterCount() + ' set' : 'Filter'
      "
      (click)="view().filtering.set(true)"
    >
      <ng-icon name="lucideSlidersHorizontal" aria-hidden="true" />
      @if (view().filterCount()) {
        <span class="bg-primary absolute end-2 top-2 size-2 rounded-full" aria-hidden="true"></span>
      }
    </button>
    <button
      hlmBtn
      variant="outline"
      type="button"
      class="max-md:hidden"
      aria-haspopup="dialog"
      data-testid="spend-days"
      (click)="view().filtering.set(true)"
    >
      <ng-icon name="lucideCalendar" aria-hidden="true" />
      {{ view().range() }}
    </button>
    <button
      hlmBtn
      variant="outline"
      type="button"
      class="max-md:size-11 max-md:border-0 max-md:bg-transparent max-md:p-0 max-md:text-xl"
      aria-label="Download as CSV"
      data-testid="spend-csv"
      [disabled]="view().exporting()"
      (click)="view().exportCsv()"
    >
      @if (view().exporting()) {
        <hlm-spinner aria-hidden="true" />
      } @else {
        <ng-icon name="lucideDownload" aria-hidden="true" />
      }
      <span class="max-md:hidden">Download</span>
    </button>
  `,
})
export class SpendActions {
  readonly view = input.required<SpendView>();
}
