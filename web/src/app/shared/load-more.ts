import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import type { PagedResource } from '../core/paged-resource';

/** The button under a list that reads its next page. */
@Component({
  selector: 'app-load-more',
  imports: [HlmButton, HlmSpinner],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    <button
      hlmBtn
      variant="outline"
      size="sm"
      type="button"
      [class]="buttonClass()"
      [attr.data-testid]="testId()"
      [disabled]="list().loadingMore()"
      (click)="list().loadMore()"
    >
      @if (list().loadingMore()) {
        <hlm-spinner aria-hidden="true" />
      }
      Load more
    </button>
  `,
})
export class LoadMore {
  readonly list = input.required<Pick<PagedResource<unknown>, 'loadingMore' | 'loadMore'>>();
  /** Classes of the button in its place. */
  readonly buttonClass = input('');
  /** The button's `data-testid`. */
  readonly testId = input<string | null>(null);
}
