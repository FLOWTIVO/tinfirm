import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { Logo } from '../shared/logo';

/**
 * A page outside the shell (ADR-0146): signing in, another app's request, a link to confirm. The
 * mark, one heading and one card, whose main action stands last; `entryNote` goes under the
 * heading, `entryUnder` under the card.
 */
@Component({
  selector: 'app-entry-page',
  imports: [Logo],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main
      class="bg-background flex min-h-svh flex-col items-center px-4 pt-10 pb-5 md:justify-center md:p-6"
    >
      <div class="flex w-full max-w-[25rem] flex-col">
        <div class="flex flex-col items-center gap-3.5 pb-5 text-center">
          <app-logo class="h-12" />
          <h1
            class="text-[1.375rem] leading-[1.8125rem] font-bold tracking-[-0.02em] text-balance [overflow-wrap:anywhere]"
            [attr.data-testid]="testId()"
          >
            {{ heading() }}
          </h1>
          <ng-content select="[entryNote]" />
        </div>
        <section
          class="bg-card flex flex-col gap-4 rounded-[14px] border p-[1.125rem] shadow-[0_12px_32px_-12px_rgb(0_0_0/0.15)] md:p-5 [&_[hlmBtn]]:h-[46px]"
          [attr.aria-label]="label() || heading()"
        >
          <ng-content />
        </section>
        <ng-content select="[entryUnder]" />
      </div>
    </main>
  `,
})
export class EntryPage {
  readonly heading = input.required<string>();
  /** The card's name for assistive technology, where the heading does not do. */
  readonly label = input('');
  /** The heading's `data-testid`. */
  readonly testId = input<string>();
}
