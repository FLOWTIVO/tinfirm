import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { provideIcons } from '@ng-icons/core';
import { lucideAppWindow } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { Api } from '../../api/generated/api';
import { revokeOAuthGrant } from '../../api/generated/functions';
import type { OAuthGrant } from '../../api/generated/models';
import { Notify } from '../../core/notify';
import { Session } from '../../core/session';
import { Confirmation, ConfirmDialog } from '../../shared/confirm-dialog';
import { ErrorState } from '../../shared/error-state';
import { ListSkeleton } from '../../shared/list-skeleton';
import { ROWS } from '../../shared/place/rows';
import { Time } from '../../shared/time';
import { ActsAsYou, grantWords } from './acts-as-you';

/**
 * The AI apps the reader signed in to Tinfirm (ADR-0045), one per app and company, each with what
 * it may do; disconnecting one stops its tokens at once.
 */
@Component({
  selector: 'app-connected-apps',
  imports: [ConfirmDialog, ErrorState, HlmButton, ListSkeleton, ROWS, Time],
  providers: [provideIcons({ lucideAppWindow })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    @if (grants.error()) {
      <app-error-state
        class="block max-md:p-4"
        heading="Couldn’t load your connected apps"
        [error]="grants.error()"
        (retry)="grants.reload()"
      />
    } @else if (grants.hasValue()) {
      <app-sheet>
        <app-row-group
          label="Your connected apps"
          [heading]="heading()"
          [count]="items().length || undefined"
        >
          @for (grant of items(); track grant.id) {
            <li>
              <div
                app-setting
                wrap
                [name]="grant.client.name"
                [opens]="false"
                [attr.data-testid]="'grant-' + grant.id"
              >
                <app-tile settingLead icon="lucideAppWindow" />
                <span settingValue data-testid="grant-meta">
                  {{ words(grant) }}{{ several() ? ' in ' + grant.companyName : '' }} ·
                  @if (grant.lastUsedAt; as at) {
                    used <app-time [value]="at" />
                  } @else {
                    never used
                  }
                  · since <app-time mode="short" [value]="grant.grantedAt" />
                  {{ grant.client.domain ? '· ' + grant.client.domain : '' }}
                </span>
                <button
                  settingEnd
                  hlmBtn
                  variant="outline"
                  size="sm"
                  type="button"
                  class="max-md:h-10"
                  [attr.aria-label]="
                    'Disconnect ' + grant.client.name + ' from ' + grant.companyName
                  "
                  (click)="revoking.ask(grant)"
                >
                  Disconnect
                </button>
              </div>
            </li>
          } @empty {
            <li class="text-muted-foreground px-4 py-3 text-sm text-pretty" data-testid="no-apps">
              None yet. An AI client, such as Claude Code, asks you here the first time it connects.
            </li>
          }
        </app-row-group>
      </app-sheet>
    } @else {
      <app-list-skeleton [rows]="2" />
    }

    <app-confirm-dialog
      heading="Disconnect {{ revoking.subject()?.client?.name }} from {{
        revoking.subject()?.companyName
      }}?"
      confirmLabel="Disconnect"
      confirmTestId="confirm-disconnect-app"
      [open]="revoking.open()"
      [busy]="revoking.busy()"
      [error]="revoking.error()"
      (confirm)="confirmRevoke()"
      (closed)="revoking.close()"
    >
      It stops working there at once. To use it again, connect it again from the app.
    </app-confirm-dialog>
  `,
})
export class ConnectedApps {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly session = inject(Session);

  /** The heading of the rows, where the page has none for them. */
  readonly heading = input('');

  protected readonly grants = inject(ActsAsYou).grants;
  protected readonly items = computed<readonly OAuthGrant[]>(() =>
    this.grants.hasValue() ? this.grants.value() : [],
  );
  protected readonly words = grantWords;
  /** In one company, an app says no name of it. */
  protected readonly several = computed(() => this.session.memberships().length > 1);
  protected readonly revoking = new Confirmation<OAuthGrant>();

  protected async confirmRevoke(): Promise<void> {
    const grant = await this.revoking.run((grant) =>
      this.api.invoke(revokeOAuthGrant, { grantId: grant.id }),
    );
    if (!grant) return;
    this.grants.update((list) => (list ?? []).filter((g) => g.id !== grant.id));
    this.notify.success(
      `${grant.client.name} disconnected`,
      `It no longer works in ${grant.companyName}.`,
    );
  }
}
