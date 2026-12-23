import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePencil } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import type { ExternalSystem } from '../../../../api/generated/models';
import { CopyButton } from '../../../../shared/copy-button';
import { capitalised } from '../../../../shared/words';
import { FEED_POLL_DEFAULT, pollIntervalPhrase } from '../system-kinds';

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
 * delivery that its triggers' conditions read. A feed has no sender, secret or mapping: its items
 * arrive as a webhook's deliveries do, listed on the Deliveries tab.
 */
@Component({
  selector: 'app-feed-setup',
  imports: [NgIcon, HlmButton, CopyButton],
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
              RSS, Atom or JSON Feed, public: read without a credential, and without following a
              redirect.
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
            <code class="text-foreground font-mono text-[0.8125rem]">/category</code> is the item's
            first. The texts are the feed's own words, HTML taken out.
          </dd>
        </div>
      </dl>
    </section>
  `,
})
export class FeedSetup {
  readonly system = input.required<ExternalSystem>();
  readonly canManage = input(false);
  /** "Change": the page opens its change dialog, which holds the URL and the interval. */
  readonly changeSettings = output<void>();

  protected readonly fields = FEED_ITEM_FIELDS;
  /** The interval, as the row's value: "Every 5 minutes, while a trigger on it is active". */
  protected readonly readEvery = computed(() => {
    const phrase = pollIntervalPhrase(this.system().pollIntervalSeconds ?? FEED_POLL_DEFAULT);
    return `${capitalised(phrase)}, while a trigger on it is active`;
  });
}
