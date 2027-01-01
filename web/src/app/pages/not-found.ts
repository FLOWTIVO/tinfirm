import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { EntryPage } from './entry-page';

const WHY = 'The link is old, or you may not see what it leads to.';

/** In place of a page's content: what its address names is not there for this reader. */
@Component({
  selector: 'app-not-found',
  imports: [RouterLink, HlmButton, HlmEmptyImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div hlmEmpty class="min-h-[60svh]">
      <div hlmEmptyHeader>
        <h1 hlmEmptyTitle class="text-base">Page not found</h1>
        <p hlmEmptyDescription>{{ why }}</p>
      </div>
      <div hlmEmptyContent>
        <a hlmBtn variant="outline" routerLink="/">Go to the inbox</a>
      </div>
    </div>
  `,
})
export class NotFound {
  protected readonly why = WHY;
}

/** An address that is no page of Tinfirm's. */
@Component({
  selector: 'app-not-found-page',
  imports: [RouterLink, EntryPage, HlmButton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-entry-page heading="This page does not exist">
      <p class="text-[0.9375rem] leading-[1.375rem] text-pretty">{{ why }}</p>
      <a hlmBtn class="w-full" routerLink="/">Go to the inbox</a>
    </app-entry-page>
  `,
})
export class NotFoundPage {
  protected readonly why = WHY;
}
