import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCheck, lucideMinus, lucideRefreshCw, lucideX } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../../api/generated/api';
import { listWebhookDeliveries } from '../../../../api/generated/functions';
import type {
  ExternalSystem,
  WebhookDelivery,
  WebhookDeliveryCounts,
  WebhookFeedState,
} from '../../../../api/generated/models';
import { pagedResource, sameParams } from '../../../../core/paged-resource';
import { ErrorState } from '../../../../shared/error-state';
import { ListSkeleton } from '../../../../shared/list-skeleton';
import { LoadMore } from '../../../../shared/load-more';
import { PANEL } from '../../../../shared/place/panel';
import { ROWS } from '../../../../shared/place/rows';
import { type Tone, TONE_TEXT } from '../../../../shared/place/state-text';
import { Time } from '../../../../shared/time';
import { plural } from '../../../../shared/words';

const PAGE_SIZE = 25;

/** What came of a delivery, in its row: what it fired, or why nothing did. */
export function deliveryStatus(
  delivery: Pick<WebhookDelivery, 'status' | 'firings'> & Partial<Pick<WebhookDelivery, 'failure'>>,
): { label: string; icon: string; tone: Tone } {
  switch (delivery.status) {
    case 'FIRED':
      return {
        label: `Fired ${plural(delivery.firings, 'trigger')}`,
        icon: 'lucideCheck',
        tone: 'good',
      };
    case 'MAPPING_FAILED':
      return {
        label: delivery.failure ? `Not mapped: ${delivery.failure}` : 'Not mapped',
        icon: 'lucideX',
        tone: 'fail',
      };
    default:
      return { label: 'Fired nothing', icon: 'lucideMinus', tone: 'muted' };
  }
}

/** What a delivery is called: a feed's item by its title while its body is kept, else its event. */
export function deliveryName(delivery: WebhookDelivery, feed: boolean): string {
  if (feed) {
    const title = delivery.body?.['title'];
    return (typeof title === 'string' && title.trim()) || delivery.subjectKey || 'An item';
  }
  return [delivery.event ?? 'No event', delivery.subjectKey].filter(Boolean).join(' ');
}

/** What the page says of the deliveries read so far. */
export interface DeliveriesSummary {
  /** The last 7 days' deliveries, as the server counts them; else those read, "25+" while more wait. */
  readonly count: string;
  readonly latest: WebhookDelivery | null;
  /** The server's counts of the last 7 days, all the time deliveries are kept; null before them. */
  readonly lastSevenDays: WebhookDeliveryCounts | null;
  /** A feed's (ADR-0129): how Tinfirm reads it, from the first page; null for a webhook. */
  readonly feed: WebhookFeedState | null;
}

/**
 * The last 7 days in a few words: "38 in 7 days, 1 not mapped, 3 refused". Deliveries are
 * kept 7 days, so the server's counts are whole; the refused ones were never kept.
 */
export function weekLine(week: WebhookDeliveryCounts, feed = false): string {
  const parts = [`${week.deliveries || 'None'}${feed ? ' new' : ''} in 7 days`];
  if (week.failed) parts.push(`${week.failed} not mapped`);
  if (week.refused) parts.push(`${week.refused} refused`);
  return parts.join(', ');
}

/**
 * A webhook's deliveries, or a feed's items, newest first (package 5, §3.12; ADR-0129): each once,
 * kept 7 days, its body for 24 hours; what it is about and how many triggers it fired. One opens in a
 * panel. A refused delivery is not here: the audit log records it.
 */
@Component({
  selector: 'app-webhook-deliveries',
  imports: [
    ErrorState,
    HlmButton,
    HlmSpinner,
    ListSkeleton,
    LoadMore,
    NgIcon,
    Time,
    ...PANEL,
    ...ROWS,
  ],
  providers: [provideIcons({ lucideCheck, lucideMinus, lucideRefreshCw, lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: '@container block', 'data-testid': 'webhook-deliveries' },
  template: `
    @if (deliveries.firstLoad()) {
      <app-list-skeleton class="block p-4" [rows]="4" />
    } @else if (deliveries.failed()) {
      <app-error-state
        class="block p-4"
        [error]="deliveries.error()"
        [heading]="'Couldn’t load the ' + (feed() ? 'items' : 'deliveries')"
        (retry)="deliveries.retry()"
      />
    } @else {
      <div
        class="flex min-h-11 items-center gap-2 border-b py-1 ps-4 pe-1.5 text-[0.8125rem] leading-[1.125rem] @2xl:ps-4.5"
      >
        <p class="text-muted-foreground min-w-0 flex-1" data-testid="deliveries-week">
          @if (week(); as w) {
            {{ weekLine(w, feed()) }}
          } @else {
            The last 7 days
          }
        </p>
        <button
          hlmBtn
          variant="ghost"
          size="icon"
          type="button"
          class="text-primary"
          data-testid="deliveries-reload"
          [attr.aria-label]="feed() ? 'Read it now' : 'Refresh'"
          [title]="feed() ? 'Read it now' : 'Refresh'"
          [disabled]="reading()"
          (click)="refresh()"
        >
          @if (reading()) {
            <hlm-spinner aria-hidden="true" />
          } @else {
            <ng-icon name="lucideRefreshCw" aria-hidden="true" />
          }
        </button>
      </div>
      @if (deliveries.empty()) {
        <p
          class="text-muted-foreground px-4 py-6 text-sm text-pretty"
          data-testid="deliveries-empty"
        >
          {{
            feed()
              ? 'None yet. Each item the feed lists after its first read will be one.'
              : 'None yet. Send one from the other software to see it here.'
          }}
        </p>
      } @else {
        <app-row-group [label]="feed() ? 'Items' : 'Deliveries'">
          @for (d of deliveries.items(); track d.id) {
            @let status = statusOf(d);
            <li data-testid="delivery" [attr.data-status]="d.status">
              <button
                app-row
                type="button"
                aria-haspopup="dialog"
                [heading]="nameOf(d, feed())"
                [time]="d.receivedAt"
                (click)="opened.set(d)"
              >
                <app-tile
                  rowLead
                  [icon]="status.icon"
                  [tone]="status.tone === 'muted' ? undefined : status.tone"
                />
                <span rowNote [class]="tones[status.tone]">{{ status.label }}</span>
              </button>
            </li>
          }
        </app-row-group>
        @if (deliveries.hasMore()) {
          <div class="flex justify-center border-t p-3">
            <app-load-more testId="deliveries-more" [list]="deliveries" />
          </div>
        }
      }
      <p
        class="text-muted-foreground border-t px-4 py-3 text-xs text-pretty @2xl:px-4.5"
        data-testid="deliveries-kept"
      >
        {{
          feed()
            ? 'An item is kept 7 days, its text for 24 hours.'
            : 'A delivery is kept 7 days, its body for 24 hours. The audit log has the refused ones.'
        }}
      </p>
    }

    @let d = opened();
    <app-panel
      testId="delivery-dialog"
      [heading]="d ? nameOf(d, feed()) : ''"
      [open]="!!d"
      (closed)="opened.set(null)"
    >
      @if (d) {
        <div class="flex flex-col gap-3">
          <dl class="divide-y">
            <div app-fact name="Came"><app-time mode="absolute" [value]="d.receivedAt" /></div>
            <div app-fact name="What came of it">{{ statusOf(d).label }}</div>
            @if (d.subjectKey) {
              <div app-fact name="About">
                <span class="font-mono text-[0.8125rem] break-all">{{ d.subjectKey }}</span>
              </div>
            }
            <div app-fact name="Delivery ID">
              <span class="font-mono text-[0.8125rem] break-all">{{ d.deliveryId }}</span>
            </div>
            <div app-fact name="Size">{{ d.bodyBytes.toLocaleString() }} bytes</div>
          </dl>
          @if (d.body) {
            <pre
              class="bg-muted/50 max-h-96 overflow-auto rounded-lg border p-3 font-mono text-xs whitespace-pre-wrap break-all"
              data-testid="delivery-body"
              tabindex="0"
              aria-label="Its body"
              >{{ pretty(d.body) }}</pre>
            <p class="text-muted-foreground text-xs">
              The body goes after 24 hours, the delivery after 7 days.
            </p>
          } @else {
            <p class="text-muted-foreground text-sm">Its body is gone: it is kept for 24 hours.</p>
          }
        </div>
      }
    </app-panel>
  `,
})
export class WebhookDeliveries {
  private readonly api = inject(Api);

  readonly companyId = input.required<string>();
  readonly system = input.required<ExternalSystem>();
  /** The feed is being read now, which the page does (`read`). */
  readonly reading = input(false);
  /** How many, and the newest, once read. */
  readonly summary = output<DeliveriesSummary>();
  /** A feed is to be read now. */
  readonly read = output<void>();

  protected readonly feed = computed(() => this.system().kind === 'FEED');
  protected readonly tones = TONE_TEXT;
  protected readonly weekLine = weekLine;
  protected readonly nameOf = deliveryName;
  protected readonly statusOf = deliveryStatus;
  /** The one open in the panel. */
  protected readonly opened = signal<WebhookDelivery | null>(null);
  /** The first page's counts of the last 7 days; another system's start over. */
  protected readonly week = signal<WebhookDeliveryCounts | null>(null);
  /** A feed's state, from the first page. */
  private readonly feedState = signal<WebhookFeedState | null>(null);

  private readonly key = computed(
    () => ({ companyId: this.companyId(), systemId: this.system().id }),
    { equal: sameParams },
  );
  protected readonly deliveries = pagedResource<
    WebhookDelivery,
    { companyId: string; systemId: string }
  >({
    params: () => this.key(),
    load: async (params, cursor) => {
      const page = await this.api.invoke(listWebhookDeliveries, {
        ...params,
        limit: PAGE_SIZE,
        cursor,
      });
      // Only the first page counts the week; a refresh reads it again.
      if (!cursor) {
        this.week.set(page.lastSevenDays ?? null);
        this.feedState.set(page.feed ?? null);
      }
      return page;
    },
  });

  constructor() {
    effect(() => {
      if (this.deliveries.firstLoad() || this.deliveries.failed()) return;
      const items = this.deliveries.items();
      const week = this.week();
      const summary: DeliveriesSummary = {
        count: week
          ? String(week.deliveries)
          : this.deliveries.hasMore()
            ? `${items.length}+`
            : String(items.length),
        latest: items[0] ?? null,
        lastSevenDays: week,
        feed: this.feedState(),
      };
      untracked(() => this.summary.emit(summary));
    });
  }

  /** A webhook's list is read again; a feed is read now, and the list after it (`reload`). */
  protected refresh(): void {
    if (this.feed()) this.read.emit();
    else this.reload();
  }

  reload(): void {
    this.deliveries.refresh();
  }

  protected pretty(body: unknown): string {
    return JSON.stringify(body, null, 2);
  }
}
