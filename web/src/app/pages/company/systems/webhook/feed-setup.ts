import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePencil } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmAlertDialogImports } from '@spartan-ng/helm/alert-dialog';
import { Api } from '../../../../api/generated/api';
import { removeFeedToken } from '../../../../api/generated/functions';
import type { ExternalSystem } from '../../../../api/generated/models';
import { Notify } from '../../../../core/notify';
import { CopyButton } from '../../../../shared/copy-button';
import { Time } from '../../../../shared/time';
import { capitalised } from '../../../../shared/words';
import { FEED_POLL_DEFAULT, pollIntervalPhrase } from '../system-kinds';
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
 * A feed system's setup (ADR-0129): the URL Tinfirm reads, how often, and the fields of an item's
 * delivery that its triggers' conditions read; and the token its reads send when it is not public,
 * which whoever manages it stores, replaces and removes. A feed has no sender or mapping: its items
 * arrive as a webhook's deliveries do, listed on the Deliveries tab.
 */
@Component({
  selector: 'app-feed-setup',
  imports: [NgIcon, HlmAlertDialogImports, HlmButton, CopyButton, FeedTokenDialog, Time],
  providers: [provideIcons({ lucidePencil })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    @let s = system();
    <section
      class="bg-card overflow-hidden rounded-xl border"
      aria-labelledby="feed-setup-title"
      data-testid="feed-setup"
    >
      <div class="flex flex-wrap items-start gap-3 px-4 py-4 sm:px-5 sm:pt-5">
        <div class="flex min-w-0 flex-1 basis-64 flex-col gap-0.5">
          <h2 id="feed-setup-title" class="text-base font-bold">The feed</h2>
          <p class="text-muted-foreground text-sm text-pretty">
            Tinfirm reads this feed while a feed trigger on it is active. Each item that appears
            after its first read is a delivery, once: it starts the feed triggers whose conditions
            it matches.
          </p>
        </div>
        @if (canManage()) {
          <button
            hlmBtn
            variant="ghost"
            size="sm"
            type="button"
            class="-me-2 max-sm:h-11"
            data-testid="change-feed"
            (click)="changeSettings.emit()"
          >
            <ng-icon name="lucidePencil" aria-hidden="true" />
            Change
          </button>
        }
      </div>
      <dl>
        <div
          class="grid gap-x-8 gap-y-1 border-t px-4 py-3.5 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] sm:px-5"
        >
          <dt class="min-w-0">
            <span class="block text-sm font-semibold" id="feed-url-label">Feed URL</span>
            <span class="text-muted-foreground mt-0.5 block text-[0.8125rem] text-pretty">
              RSS, Atom or JSON Feed, read without following a redirect.
            </span>
          </dt>
          <dd class="flex min-w-0 items-start gap-1.5">
            <code
              class="bg-muted/50 min-w-0 flex-1 rounded-lg border px-2.5 py-1.5 font-mono text-xs break-all select-all"
              aria-labelledby="feed-url-label"
              data-testid="feed-url"
              >{{ s.baseUrl }}</code
            >
            <app-copy-button [value]="s.baseUrl ?? ''" ariaLabel="Copy the feed URL" />
          </dd>
        </div>
        <div
          class="grid gap-x-8 gap-y-1 border-t px-4 py-3.5 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] sm:px-5"
          data-testid="feed-interval"
        >
          <dt class="text-sm font-semibold">Read</dt>
          <dd class="text-sm">{{ readEvery() }}</dd>
        </div>
        @if (canManage()) {
          <div
            class="grid gap-x-8 gap-y-1 border-t px-4 py-3.5 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] sm:px-5"
            data-testid="feed-token"
          >
            <dt class="min-w-0">
              <span class="block text-sm font-semibold">Token</span>
              <span class="text-muted-foreground mt-0.5 block text-[0.8125rem] text-pretty">
                For a feed that is not public.
              </span>
            </dt>
            <dd class="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 text-sm">
              <span class="min-w-0">
                @if (s.feedToken; as token) {
                  {{ way() }}
                  <span class="text-muted-foreground block"
                    >Stored <app-time [value]="token.setAt"
                  /></span>
                } @else {
                  None: read as a public feed
                }
              </span>
              <span class="flex flex-wrap gap-2">
                @if (s.feedToken) {
                  <button
                    hlmBtn
                    variant="ghost"
                    size="sm"
                    type="button"
                    class="max-sm:h-11"
                    data-testid="remove-feed-token"
                    [disabled]="removing()"
                    (click)="removeOpen.set(true)"
                  >
                    Remove
                  </button>
                }
                <button
                  hlmBtn
                  variant="outline"
                  size="sm"
                  type="button"
                  class="max-sm:h-11"
                  data-testid="set-feed-token"
                  [disabled]="removing()"
                  (click)="tokenOpen.set(true)"
                >
                  {{ s.feedToken ? 'Replace the token' : 'Add a token' }}
                </button>
              </span>
            </dd>
          </div>
        }
        <div
          class="grid gap-x-8 gap-y-1 border-t px-4 py-3.5 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] sm:px-5"
        >
          <dt class="text-sm font-semibold">An item's fields</dt>
          <dd class="text-muted-foreground text-sm text-pretty" data-testid="feed-fields">
            For the triggers' conditions:
            @for (field of fields; track field; let last = $last) {
              <code class="text-foreground font-mono text-[0.8125rem]">{{ field }}</code>{{
                last ? '.' : ', '
              }}
            }
            A condition on
            <code class="text-foreground font-mono text-[0.8125rem]">/category</code> looks at every
            category of the item. The texts are the feed's own words, HTML taken out.
          </dd>
        </div>
      </dl>
    </section>
    @if (canManage()) {
      <app-feed-token-dialog
        [companyId]="companyId()"
        [system]="s"
        [(open)]="tokenOpen"
        (stored)="tokenStored.emit()"
      />
      <hlm-alert-dialog [state]="removeOpen() ? 'open' : 'closed'" (closed)="removeOpen.set(false)">
        <hlm-alert-dialog-content *hlmAlertDialogPortal="let ctx">
          <hlm-alert-dialog-header>
            <h2 hlmAlertDialogTitle>Remove the token of {{ s.name }}?</h2>
            <p hlmAlertDialogDescription>
              Tinfirm deletes it from its vault and reads the feed as a public one. If the feed is
              not public, its reads fail and its triggers start nothing until you add a token.
            </p>
          </hlm-alert-dialog-header>
          <hlm-alert-dialog-footer>
            <button hlmAlertDialogCancel>Cancel</button>
            <button hlmAlertDialogAction data-testid="confirm-remove-feed-token" (click)="remove()">
              Remove the token
            </button>
          </hlm-alert-dialog-footer>
        </hlm-alert-dialog-content>
      </hlm-alert-dialog>
    }
  `,
})
export class FeedSetup {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  readonly companyId = input.required<string>();
  readonly system = input.required<ExternalSystem>();
  readonly canManage = input(false);
  /** "Change": the page opens its change dialog, which holds the URL and the interval. */
  readonly changeSettings = output<void>();
  /** A token was stored: the page reads the system again and tests the feed. */
  readonly tokenStored = output<void>();
  /** The token was removed: the page reads the system again. */
  readonly tokenRemoved = output<void>();

  protected readonly tokenOpen = signal(false);
  protected readonly removeOpen = signal(false);
  protected readonly removing = signal(false);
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
  /** The interval, as the row's value: "Every 5 minutes, while a trigger on it is active". */
  protected readonly readEvery = computed(() => {
    const phrase = pollIntervalPhrase(this.system().pollIntervalSeconds ?? FEED_POLL_DEFAULT);
    return `${capitalised(phrase)}, while a trigger on it is active`;
  });

  protected async remove(): Promise<void> {
    if (this.removing()) return;
    this.removeOpen.set(false);
    this.removing.set(true);
    try {
      await this.api.invoke(removeFeedToken, {
        companyId: this.companyId(),
        systemId: this.system().id,
      });
      this.notify.success('The feed’s token is removed');
      this.tokenRemoved.emit();
    } catch (error) {
      this.notify.error("Couldn't remove the token", error);
    } finally {
      this.removing.set(false);
    }
  }
}
