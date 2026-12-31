import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleAlert, lucideCircleCheck, lucideLink2 } from '@ng-icons/lucide';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { ErrorAlert } from '../../shared/error-alert';
import { Logo } from '../../shared/logo';
import type { LinkConfirmation } from './link-confirmation';

/**
 * The page of a sign-in link: checking it, its question with "Link to my account" and "It wasn't
 * me", and what came of it. What it asks is the `[question]` content; what it says once linked is
 * the `[linked]` content, and what follows that the `[next]` content.
 */
@Component({
  selector: 'app-link-page',
  imports: [
    RouterLink,
    NgIcon,
    HlmAlertImports,
    HlmButton,
    HlmCardImports,
    HlmSkeleton,
    HlmSpinner,
    ErrorAlert,
    Logo,
  ],
  providers: [provideIcons({ lucideCircleAlert, lucideCircleCheck, lucideLink2 })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="bg-background flex min-h-svh flex-col items-center justify-center px-4 py-10">
      <div class="w-full max-w-md">
        <div class="mb-6 flex flex-col items-center gap-3 text-center">
          <app-logo class="h-12" />
          <h1 class="text-2xl font-bold tracking-tight text-balance" data-testid="link-title">
            {{ heading() }}
          </h1>
        </div>

        <section
          hlmCard
          class="rounded-xl shadow-[0_12px_32px_-12px_rgb(0_0_0/0.15)] [--card-spacing:--spacing(6)]"
          [attr.aria-label]="label()"
        >
          <div hlmCardContent class="flex flex-col gap-5">
            @if (link().linked()) {
              <div class="flex items-start gap-3 text-sm" role="status" data-testid="link-done">
                <ng-icon
                  name="lucideCircleCheck"
                  class="text-success mt-px shrink-0"
                  size="18"
                  aria-hidden="true"
                />
                <ng-content select="[linked]" />
              </div>
              <ng-content select="[next]" />
            } @else if (link().declined()) {
              <div class="flex flex-col gap-2 text-sm" role="status" data-testid="link-declined">
                <p class="font-semibold">Nothing was linked.</p>
                <p class="text-muted-foreground text-pretty">
                  The link expires on its own. If someone else sent it to you, nobody can use it to
                  act as you.
                </p>
              </div>
              <a hlmBtn variant="outline" class="w-fit" [routerLink]="['/c', companyId(), 'inbox']"
                >Go to Tinfirm</a
              >
            } @else if (refusal(); as r) {
              <div hlmAlert data-testid="link-refused" [attr.data-code]="link().refusalCode()">
                <ng-icon name="lucideCircleAlert" aria-hidden="true" />
                <h2 hlmAlertTitle>{{ r.heading }}</h2>
                <p hlmAlertDescription>{{ r.text }}</p>
              </div>
              <a hlmBtn variant="outline" class="w-fit" [routerLink]="['/c', companyId(), 'inbox']"
                >Go to Tinfirm</a
              >
            } @else if (!link().token()) {
              <div hlmAlert data-testid="link-no-token">
                <ng-icon name="lucideCircleAlert" aria-hidden="true" />
                <h2 hlmAlertTitle>This link is incomplete</h2>
                <p hlmAlertDescription>{{ incomplete() }}</p>
              </div>
            } @else if (link().asked.isLoading()) {
              <div class="flex flex-col gap-3" aria-busy="true">
                <span class="sr-only" role="status">Checking the link…</span>
                <hlm-skeleton class="h-4 w-2/3" />
                <hlm-skeleton class="h-4 w-1/2" />
                <hlm-skeleton class="h-16 w-full" />
              </div>
            } @else if (link().asked.hasValue()) {
              <ng-content select="[question]" />
              <app-error-alert [message]="link().error()" testId="link-error" />
              <div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button
                  hlmBtn
                  variant="outline"
                  type="button"
                  data-testid="link-decline"
                  [disabled]="link().confirming()"
                  (click)="link().decline()"
                >
                  It wasn't me
                </button>
                <button
                  hlmBtn
                  type="button"
                  data-testid="link-confirm"
                  [disabled]="link().confirming()"
                  (click)="confirm.emit()"
                >
                  @if (link().confirming()) {
                    <hlm-spinner aria-hidden="true" />
                  } @else {
                    <ng-icon name="lucideLink2" aria-hidden="true" />
                  }
                  Link to my account
                </button>
              </div>
            }
          </div>
        </section>
      </div>
    </main>
  `,
})
export class LinkPage {
  readonly companyId = input.required<string>();
  readonly link = input.required<LinkConfirmation<unknown, unknown>>();
  readonly heading = input.required<string>();
  /** The card's name for assistive technology. */
  readonly label = input.required<string>();
  /** Why the link cannot be confirmed, when it cannot. */
  readonly refusal = input.required<{ heading: string; text: string } | null>();
  /** What to do about a link that came without its token. */
  readonly incomplete = input.required<string>();
  readonly confirm = output<void>();
}
