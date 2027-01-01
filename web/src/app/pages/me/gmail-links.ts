import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { provideIcons } from '@ng-icons/core';
import { lucideMail } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { Api } from '../../api/generated/api';
import { deleteGmailLink } from '../../api/generated/functions';
import type { GmailLink } from '../../api/generated/models';
import { Notify } from '../../core/notify';
import { Confirmation, ConfirmDialog } from '../../shared/confirm-dialog';
import { ErrorState } from '../../shared/error-state';
import { ROWS } from '../../shared/place/rows';
import { Time } from '../../shared/time';
import { ActsAsYou } from './acts-as-you';

/**
 * The Google accounts the reader linked for the Gmail add-on (ADR-0083), one per account and
 * company; disconnecting one makes Gmail ask that account to sign in again. Nothing shows while
 * there is none.
 */
@Component({
  selector: 'app-gmail-links',
  imports: [ConfirmDialog, ErrorState, HlmButton, ROWS, Time],
  providers: [provideIcons({ lucideMail })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block', '[class.hidden]': '!links.error() && items().length === 0' },
  template: `
    @if (links.error()) {
      <app-error-state
        class="block max-md:p-4"
        heading="Couldn’t load your Gmail links"
        [error]="links.error()"
        (retry)="links.reload()"
      />
    } @else if (items().length > 0) {
      <app-sheet data-testid="gmail-links">
        <app-row-group
          label="Your linked Google accounts"
          [heading]="heading()"
          [count]="items().length"
        >
          @for (link of items(); track link.id) {
            <li>
              <div
                app-setting
                wrap
                [name]="link.googleEmail ?? 'A Google account'"
                [opens]="false"
                [attr.data-testid]="'gmail-link-' + link.id"
              >
                <app-tile settingLead icon="lucideMail" />
                <span settingValue data-testid="gmail-link-meta">
                  Gmail add-on in {{ link.companyName }} · used
                  <app-time [value]="link.lastUsedAt" /> · since
                  <app-time mode="short" [value]="link.linkedAt" />
                </span>
                <button
                  settingEnd
                  hlmBtn
                  variant="outline"
                  size="sm"
                  type="button"
                  class="max-md:h-10"
                  [attr.aria-label]="
                    'Disconnect ' +
                    (link.googleEmail ?? 'the Google account') +
                    ' from ' +
                    link.companyName
                  "
                  (click)="disconnecting.ask(link)"
                >
                  Disconnect
                </button>
              </div>
            </li>
          }
        </app-row-group>
      </app-sheet>
    }

    <app-confirm-dialog
      heading="Disconnect {{ disconnecting.subject()?.googleEmail ?? 'this Google account' }}?"
      confirmLabel="Disconnect"
      confirmTestId="gmail-link-disconnect"
      [open]="disconnecting.open()"
      [busy]="disconnecting.busy()"
      [error]="disconnecting.error()"
      (confirm)="confirmDisconnect()"
      (closed)="disconnecting.close()"
    >
      Gmail stops acting as you in {{ disconnecting.subject()?.companyName }} at once, and asks you
      to sign in again there.
    </app-confirm-dialog>
  `,
})
export class GmailLinks {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  /** The heading of the rows, where the page has none for them. */
  readonly heading = input('');

  protected readonly links = inject(ActsAsYou).links;
  readonly items = computed<readonly GmailLink[]>(() =>
    this.links.hasValue() ? this.links.value().items : [],
  );
  protected readonly disconnecting = new Confirmation<GmailLink>();

  protected async confirmDisconnect(): Promise<void> {
    const link = await this.disconnecting.run((link) =>
      this.api.invoke(deleteGmailLink, { companyId: link.companyId, linkId: link.id }),
    );
    if (!link) return;
    this.links.update((list) =>
      list ? { ...list, items: list.items.filter((l) => l.id !== link.id) } : list,
    );
    this.notify.success(
      `${link.googleEmail ?? 'The Google account'} disconnected`,
      `Gmail no longer acts as you in ${link.companyName}.`,
    );
  }
}
