import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Session } from '../../core/session';
import { CopyButton } from '../../shared/copy-button';
import { EntryPage } from '../entry-page';

/**
 * `/` for whoever is a member of no company: what to ask an owner or an admin for, and a look
 * whether they did. An instance admin goes on to the companies of the instance instead.
 */
@Component({
  selector: 'app-no-company',
  imports: [CopyButton, EntryPage, HlmButton, HlmSpinner, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-entry-page heading="You are in no company yet" testId="no-company">
      @if (session.isInstanceAdmin()) {
        <p class="text-[0.9375rem] leading-[1.375rem] text-pretty">
          Companies are declared in the deployment’s configuration. As an instance admin, you may
          open each of them.
        </p>
        <a hlmBtn class="w-full" routerLink="/admin/companies">All companies</a>
      } @else {
        <p class="text-[0.9375rem] leading-[1.375rem] text-pretty">
          Ask an owner or an admin of your company to add you. They need this address:
        </p>
        @if (session.user()?.email; as email) {
          <div
            class="bg-muted flex items-center gap-2 rounded-xl py-1.5 ps-3.5 pe-1.5 [&_[hlmBtn]]:h-[38px]"
          >
            <strong
              class="min-w-0 flex-1 text-[0.9375rem] font-semibold [overflow-wrap:anywhere]"
              data-testid="no-company-email"
              >{{ email }}</strong
            >
            <app-copy-button
              label="Copy"
              ariaLabel="Copy your email address"
              variant="outline"
              [value]="email"
            />
          </div>
        }
      }
      @if (still()) {
        <p class="text-muted-foreground text-sm" role="status" data-testid="no-company-still">
          Nobody has added you yet.
        </p>
      }
      <div class="flex flex-col gap-2.5">
        @if (!session.isInstanceAdmin()) {
          <button
            hlmBtn
            type="button"
            class="w-full"
            data-testid="look-again"
            [disabled]="looking()"
            (click)="look()"
          >
            @if (looking()) {
              <hlm-spinner aria-hidden="true" />
            }
            I was added, look again
          </button>
        }
        <button hlmBtn variant="ghost" type="button" class="w-full" (click)="signOut()">
          Sign out
        </button>
      </div>
    </app-entry-page>
  `,
})
export class NoCompany {
  protected readonly session = inject(Session);
  private readonly router = inject(Router);

  protected readonly looking = signal(false);
  /** Looked, and there was no company. */
  protected readonly still = signal(false);

  protected async look(): Promise<void> {
    if (this.looking()) return;
    this.looking.set(true);
    this.still.set(false);
    const user = await this.session.refresh();
    this.looking.set(false);
    const first = user?.memberships[0];
    if (first) await this.router.navigate(['/c', first.companyId, 'inbox']);
    else this.still.set(true);
  }

  protected async signOut(): Promise<void> {
    try {
      await this.session.logout();
    } finally {
      await this.router.navigateByUrl('/login');
    }
  }
}
