import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideUnlink } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { Api } from '../../../api/generated/api';
import { removeMemberChatAccount } from '../../../api/generated/functions';
import type { MemberAccount } from '../../../api/generated/models';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { Confirmation, ConfirmDialog } from '../../../shared/confirm-dialog';

/**
 * An admin removes a member's account on a chat system, their link or their Slack sign-in (package
 * 5, open point 16): the kill switch for a compromised chat account, the one exception to "only the
 * member manages their accounts" (I4). The member's direct messages are refused until they link
 * again; their open direct-message conversations stay.
 */
@Component({
  selector: 'app-member-chat-account',
  imports: [ConfirmDialog, NgIcon, HlmButton],
  providers: [provideIcons({ lucideUnlink })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'inline-flex' },
  template: `
    <button
      hlmBtn
      variant="ghost"
      size="xs"
      type="button"
      class="max-sm:h-10"
      aria-haspopup="dialog"
      data-testid="remove-member-chat-account"
      (click)="removing.ask(account())"
    >
      <ng-icon name="lucideUnlink" aria-hidden="true" />
      Remove link<span class="sr-only"> on {{ account().systemName }}</span>
    </button>

    <app-confirm-dialog
      [open]="removing.open()"
      heading="Remove the {{ account().systemName }} link of {{ name() }}?"
      confirmLabel="Remove the link"
      [busy]="removing.busy()"
      [error]="removing.error()"
      confirmTestId="confirm-remove-member-chat-account"
      (confirm)="remove()"
      (closed)="removing.close()"
    >
      For a chat account that is not {{ name() }}'s any more, or was taken over. The bot refuses its
      direct messages until {{ name() }} links again; their open direct-message conversations stay,
      readable in the app. The audit log records that you removed it.
    </app-confirm-dialog>
  `,
})
export class MemberChatAccount {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);

  readonly userId = input.required<string>();
  readonly name = input.required<string>();
  readonly account = input.required<MemberAccount>();
  /** The link is gone: the list reads the member's accounts again. */
  readonly removed = output<void>();

  protected readonly removing = new Confirmation<MemberAccount>();

  protected async remove(): Promise<void> {
    const companyId = this.current.id();
    if (!companyId) return;
    const account = await this.removing.run(
      ({ systemId }) =>
        this.api.invoke(removeMemberChatAccount, { companyId, userId: this.userId(), systemId }),
      {
        'status:404': `${this.name()} holds no link there any more.`,
        'status:403': 'Only owners and admins remove a member’s chat link.',
      },
    );
    if (!account) return;
    this.removed.emit();
    this.notify.success(`The ${account.systemName} link of ${this.name()} is removed`);
  }
}
