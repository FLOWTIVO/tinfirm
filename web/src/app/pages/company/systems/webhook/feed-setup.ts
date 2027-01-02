import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { provideIcons } from '@ng-icons/core';
import { lucideKeyRound, lucideListFilter } from '@ng-icons/lucide';
import { Api } from '../../../../api/generated/api';
import { removeFeedToken } from '../../../../api/generated/functions';
import type { ExternalSystem } from '../../../../api/generated/models';
import { Notify } from '../../../../core/notify';
import { Confirmation, ConfirmDialog } from '../../../../shared/confirm-dialog';
import { Fold } from '../../../../shared/place/fold';
import { formatDay } from '../../../../shared/time';
import { SetupRow } from '../setup-row';
import { FeedTokenDialog } from './feed-token-dialog';

/** The fields of a feed item's delivery, as its triggers' conditions read them (ADR-0129). */
export const FEED_ITEM_FIELDS = [
  '/id',
  '/title',
  '/link',
  '/published',
  '/updated',
  '/author',
  '/summary',
  '/category',
  '/categories',
  '/feed/title',
] as const;

/**
 * A feed's own lines of its Setup (ADR-0129): the token its reads send when it is not public, which
 * whoever manages it stores, replaces and removes, and what its triggers' conditions can look at. A
 * feed has no sender or mapping: its items arrive as a webhook's deliveries do.
 */
@Component({
  selector: 'app-feed-setup',
  imports: [ConfirmDialog, FeedTokenDialog, Fold, SetupRow],
  providers: [provideIcons({ lucideKeyRound, lucideListFilter })], // gitleaks:allow (icon names)
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block divide-y', 'data-testid': 'feed-setup' },
  template: `
    @let s = system();
    @if (canManage()) {
      <app-setup-row
        opens
        icon="lucideKeyRound"
        name="Token"
        data-testid="feed-token"
        [value]="
          s.feedToken ? way() + ', stored ' + day(s.feedToken.setAt) : 'None: read as a public feed'
        "
        (picked)="tokenOpen.set(true)"
      />
    }
    <app-fold
      wrap
      icon="lucideListFilter"
      name="What a condition can look at"
      value="Title, link, summary, author, category and the time it was published"
      data-testid="feed-fields"
    >
      <p class="text-muted-foreground text-sm text-pretty">
        @for (field of fields; track field; let last = $last) {
          <code class="text-foreground font-mono text-[0.8125rem]">{{ field }}</code>{{
            last ? '.' : ', '
          }}
        }
        A condition on
        <code class="text-foreground font-mono text-[0.8125rem]">/category</code> looks at every
        category of the item. The texts are the feed's own words, HTML taken out.
      </p>
    </app-fold>
    @if (canManage()) {
      <app-feed-token-dialog
        [companyId]="companyId()"
        [system]="s"
        [(open)]="tokenOpen"
        (stored)="tokenStored.emit()"
        (remove)="tokenOpen.set(false); removing.ask(s)"
      />
      <app-confirm-dialog
        confirmLabel="Remove the token"
        confirmTestId="confirm-remove-feed-token"
        [open]="removing.open()"
        [heading]="'Remove the token of ' + s.name + '?'"
        [busy]="removing.busy()"
        [error]="removing.error()"
        (confirm)="confirmRemove()"
        (closed)="removing.close()"
      >
        Tinfirm deletes it from its vault and reads the feed as a public one. If the feed is not
        public, its reads fail and its triggers start nothing until you add a token.
      </app-confirm-dialog>
    }
  `,
})
export class FeedSetup {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  readonly companyId = input.required<string>();
  readonly system = input.required<ExternalSystem>();
  readonly canManage = input(false);
  /** A token was stored: the page reads the system again and tests the feed. */
  readonly tokenStored = output<void>();
  /** The token was removed: the page reads the system again. */
  readonly tokenRemoved = output<void>();

  protected readonly tokenOpen = signal(false);
  protected readonly removing = new Confirmation<ExternalSystem>();
  protected readonly day = formatDay;
  /** How the feed's token is sent: "In the header PRIVATE-TOKEN". */
  protected readonly way = computed(() => {
    const token = this.system().feedToken;
    switch (token?.scheme) {
      case 'BASIC':
        return `A password, with the username ${token.username ?? ''}`;
      case 'HEADER':
        return `In the header ${token.header ?? ''}`;
      default:
        return 'A bearer token';
    }
  });

  protected readonly fields = FEED_ITEM_FIELDS;

  protected async confirmRemove(): Promise<void> {
    const removed = await this.removing.run((system) =>
      this.api.invoke(removeFeedToken, { companyId: this.companyId(), systemId: system.id }),
    );
    if (!removed) return;
    this.notify.success('The feed’s token is removed');
    this.tokenRemoved.emit();
  }
}
