import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { type Params, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowLeft } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';

/**
 * Where something new starts (ADR-0146): the ways to make it, as cards on the ground, before its
 * form. On a phone a screen of its own with the way back; on a wider one a narrow column with its
 * title and Cancel. Its route says `data: { screen: 'page' }`.
 */
@Component({
  selector: 'app-start-page',
  imports: [HlmButton, NgIcon, RouterLink],
  providers: [provideIcons({ lucideArrowLeft })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 min-w-0 flex-1 flex-col' },
  template: `
    <header
      class="max-md:bg-card flex min-h-15 shrink-0 items-center gap-2 px-1 max-md:border-b md:mx-auto md:w-full md:max-w-[43rem] md:px-0 md:pt-5"
    >
      <a
        hlmBtn
        variant="ghost"
        size="icon"
        class="shrink-0 text-xl md:hidden"
        data-testid="page-back"
        [attr.aria-label]="'Back to ' + backLabel()"
        [queryParams]="query()"
        [routerLink]="back()"
      >
        <ng-icon name="lucideArrowLeft" aria-hidden="true" />
      </a>
      <h1
        class="min-w-0 flex-1 truncate text-base font-bold tracking-tight md:text-2xl md:leading-9"
        data-testid="page-title"
      >
        {{ heading() }}
      </h1>
      <a hlmBtn variant="ghost" class="max-md:hidden" [queryParams]="query()" [routerLink]="back()"
        >Cancel</a
      >
    </header>
    <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-testid="page-body">
      <div class="mx-auto flex w-full max-w-[43rem] flex-col gap-3 p-4 md:px-0 md:py-3">
        <ng-content />
      </div>
    </div>
  `,
})
export class StartPage {
  readonly heading = input.required<string>();
  readonly back = input.required<readonly unknown[]>();
  /** Where it leads, in words: "Back to triggers". */
  readonly backLabel = input.required<string>();
  readonly query = input<Params | null>(null);
}
