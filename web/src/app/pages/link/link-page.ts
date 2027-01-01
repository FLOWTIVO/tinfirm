import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCheck } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Notice } from '../../shared/place/notice';
import { EntryPage } from '../entry-page';
import type { LinkConfirmation } from './link-confirmation';

/**
 * The page of a sign-in link: checking it, its question with "Yes, link it" and "It wasn't me",
 * and what came of it. What it asks is the `[question]` content; what it says once linked is the
 * `[linked]` content.
 */
@Component({
  selector: 'app-link-page',
  imports: [RouterLink, NgIcon, HlmButton, HlmSkeleton, HlmSpinner, EntryPage, Notice],
  providers: [provideIcons({ lucideCheck })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-entry-page testId="link-title" [heading]="title()" [label]="label()">
      @if (link().linked()) {
        <div
          class="flex flex-col items-center gap-2.5 py-2 text-center"
          role="status"
          data-testid="link-done"
        >
          <span
            class="bg-success/10 text-success inline-flex size-13 items-center justify-center rounded-full text-[1.625rem]"
          >
            <ng-icon name="lucideCheck" aria-hidden="true" />
          </span>
          <ng-content select="[linked]" />
        </div>
        <a hlmBtn variant="outline" class="w-full" [routerLink]="inbox()">Open Tinfirm</a>
      } @else if (link().declined()) {
        <p
          class="text-[0.9375rem] leading-[1.375rem] text-pretty"
          role="status"
          data-testid="link-declined"
        >
          Someone else may have sent you this link. Nobody got access to your account, and the link
          expires on its own.
        </p>
        <a hlmBtn variant="outline" class="w-full" [routerLink]="inbox()">Open Tinfirm</a>
      } @else if (refusal(); as r) {
        <p
          class="text-[0.9375rem] leading-[1.375rem] text-pretty"
          role="alert"
          data-testid="link-refused"
          [attr.data-code]="link().refusalCode()"
        >
          {{ r.text }}
        </p>
        <a hlmBtn variant="outline" class="w-full" [routerLink]="inbox()">Open Tinfirm</a>
      } @else if (!link().token()) {
        <p
          class="text-[0.9375rem] leading-[1.375rem] text-pretty"
          role="alert"
          data-testid="link-no-token"
        >
          {{ incomplete() }}
        </p>
      } @else if (link().asked.isLoading()) {
        <div class="flex flex-col gap-4" aria-busy="true">
          <span class="sr-only" role="status">Checking the link…</span>
          <div class="flex items-center gap-3">
            <hlm-skeleton class="size-11 rounded-[10px]" />
            <div class="flex flex-1 flex-col gap-2">
              <hlm-skeleton class="h-4 w-1/2" />
              <hlm-skeleton class="h-3 w-2/3" />
            </div>
          </div>
          <hlm-skeleton class="h-16 w-full" />
          <hlm-skeleton class="h-[46px] w-full rounded-full" />
        </div>
      } @else if (link().asked.hasValue()) {
        <ng-content select="[question]" />
        @if (link().error(); as message) {
          <app-notice tone="fail" role="alert" data-testid="link-error">{{ message }}</app-notice>
        }
        <div class="flex gap-2.5">
          <button
            hlmBtn
            variant="outline"
            type="button"
            class="flex-1"
            data-testid="link-decline"
            [disabled]="link().confirming()"
            (click)="link().decline()"
          >
            It wasn’t me
          </button>
          <button
            hlmBtn
            type="button"
            class="flex-1"
            data-testid="link-confirm"
            [disabled]="link().confirming()"
            (click)="confirm.emit()"
          >
            @if (link().confirming()) {
              <hlm-spinner aria-hidden="true" />
            }
            Yes, link it
          </button>
        </div>
      }
    </app-entry-page>
  `,
})
export class LinkPage {
  readonly companyId = input.required<string>();
  readonly link = input.required<LinkConfirmation<unknown, unknown>>();
  /** What the link connects, as people call it: "Slack", "Gmail"; "your chat" while unknown. */
  readonly app = input.required<string>();
  /** The card's name for assistive technology. */
  readonly label = input.required<string>();
  /** Why the link cannot be confirmed, when it cannot. */
  readonly refusal = input.required<{ heading: string; text: string } | null>();
  /** What to do about a link that came without its token. */
  readonly incomplete = input.required<string>();
  readonly confirm = output<void>();

  protected readonly inbox = computed(() => ['/c', this.companyId(), 'inbox']);
  protected readonly title = computed(() => {
    const link = this.link();
    if (link.linked()) return `${this.app()} is linked`;
    if (link.declined()) return 'Nothing was linked';
    const refusal = this.refusal();
    if (refusal) return refusal.heading;
    if (!link.token()) return 'This link is incomplete';
    return link.asked.hasValue() ? `Is this you on ${this.app()}?` : 'Checking the link…';
  });
}
