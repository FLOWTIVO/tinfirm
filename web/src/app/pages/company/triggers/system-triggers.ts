import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  resource,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideRefreshCw, lucideZap } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { Api } from '../../../api/generated/api';
import { listSystemPolls, listTriggers } from '../../../api/generated/functions';
import type { TriggerPoll } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { loadAll } from '../../../core/company-data';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { ROWS } from '../../../shared/place/rows';
import { Time } from '../../../shared/time';
import { plural } from '../../../shared/words';
import { TriggerRow } from './trigger-row';

const POLL_STATUS: Record<TriggerPoll['status'], string> = {
  ACTIVE: 'Read',
  IDLE: 'Idle: no active trigger',
  WAITING: 'Waiting',
};

/**
 * What a poll reads the system with (ADR-0072): a system's credential, whose one poll serves the
 * triggers of every service account that borrows it, by its name; else a member's own account.
 */
export function pollWith(poll: Pick<TriggerPoll, 'credentialName' | 'holderName'>): string {
  if (poll.credentialName) return `With the credential ${poll.credentialName}`;
  return poll.holderName ? `With ${poll.holderName}’s own account` : 'With an account';
}

/**
 * A system's triggers (the package 4 contract, §6: `listTriggers?systemId=` and `GET
 * /systems/{id}/polls`), for its page's Triggers tab (W2a): the triggers that watch a tracker, use a
 * webhook or answer in a chat's channels, with why one is paused or waits; for a tracker, how it
 * is read, one poll per account (a credential, or a member's own account), with its last pass,
 * its error, its backoff and the rate limit the system reported. Without any, the way to a new one.
 *
 * Inputs: `companyId`, `systemId`, `name`, `source`.
 */
@Component({
  selector: 'app-system-triggers',
  imports: [RouterLink, NgIcon, HlmButton, ListSkeleton, Time, TriggerRow, ...ROWS],
  providers: [provideIcons({ lucideRefreshCw, lucideZap })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: '@container block', 'data-testid': 'system-triggers' },
  template: `
    @if (triggers.isLoading() && !triggers.hasValue()) {
      <app-list-skeleton class="block p-4" [rows]="2" />
    } @else if (triggers.error()) {
      <p class="text-muted-foreground p-4 text-sm" role="alert">{{ triggersError() }}</p>
    } @else if (list().length === 0) {
      <div class="flex flex-col items-center gap-3 px-6 py-10 text-center">
        <ng-icon name="lucideZap" size="22" class="text-faint" aria-hidden="true" />
        <p
          class="text-muted-foreground max-w-sm text-sm text-pretty"
          data-testid="system-triggers-empty"
        >
          @switch (source()) {
            @case ('webhook') {
              No webhook trigger uses {{ name() }}, so a delivery fires nothing yet.
            }
            @case ('feed') {
              No feed trigger reads {{ name() }}, so Tinfirm does not read it yet.
            }
            @case ('chat') {
              No channel trigger answers in {{ name() }} yet.
            }
            @default {
              No trigger watches {{ name() }}, so nothing reads it for changes yet.
            }
          }
        </p>
        <a
          hlmBtn
          variant="outline"
          data-testid="system-new-trigger"
          [routerLink]="['/c', companyId(), 'triggers', 'new']"
          >New trigger</a
        >
      </div>
    } @else {
      <app-row-group [count]="list().length" heading="Triggers">
        @for (t of list(); track t.id) {
          <li [attr.data-trigger]="t.id">
            <app-trigger-row [companyId]="companyId()" [trigger]="t" />
          </li>
        }
      </app-row-group>
    }

    @if (polls().length) {
      <app-row-group heading="How it is read" data-testid="system-polls">
        @for (p of polls(); track p.id) {
          <li [attr.data-poll]="p.id">
            <div app-setting wrap [opens]="false" [name]="pollWith(p)">
              <app-tile settingLead icon="lucideRefreshCw" [off]="p.status !== 'ACTIVE'" />
              <ng-container settingValue>
                {{ pollStatus[p.status] }} · {{ plural(p.triggerIds.length, 'trigger') }}
                @if (p.lastPolledAt) {
                  · last read <app-time [value]="p.lastPolledAt" />
                } @else {
                  · not read yet
                }
                @if (p.rateRemaining !== null && p.rateRemaining !== undefined && p.rateLimit) {
                  · {{ p.rateRemaining }} of {{ p.rateLimit }} requests left
                }
                @if (p.backoffUntil) {
                  · backing off until <app-time [value]="p.backoffUntil" mode="clock" />
                }
                @if (p.lastError) {
                  <span class="text-destructive block wrap-anywhere">{{ p.lastError }}</span>
                }
              </ng-container>
            </div>
          </li>
        }
      </app-row-group>
    }
  `,
})
export class SystemTriggers {
  private readonly api = inject(Api);

  readonly companyId = input.required<string>();
  readonly systemId = input.required<string>();
  readonly name = input('this system');
  /** Whether the reader may see the polls (OWNER, ADMIN); a tracker's only. */
  readonly showPolls = input(true);
  /** What the system is to its triggers: a tracker watched, a webhook's deliveries, a chat's channels. */
  readonly source = input<'tracker' | 'webhook' | 'feed' | 'chat'>('tracker');
  /** How many triggers use it, once read: the page's tab shows it. */
  readonly count = output<number>();

  protected readonly pollStatus = POLL_STATUS;
  protected readonly pollWith = pollWith;
  protected readonly plural = plural;

  protected readonly triggers = resource({
    params: () => ({ companyId: this.companyId(), systemId: this.systemId() }),
    loader: ({ params }) =>
      loadAll((cursor) => this.api.invoke(listTriggers, { ...params, limit: 100, cursor })),
  });
  protected readonly list = computed(() =>
    this.triggers.hasValue() ? (this.triggers.value() ?? []) : [],
  );
  protected readonly triggersError = computed(() => problemMessage(this.triggers.error()));

  constructor() {
    effect(() => {
      if (!this.triggers.hasValue()) return;
      const count = this.list().length;
      untracked(() => this.count.emit(count));
    });
  }

  private readonly pollsRes = resource({
    params: () =>
      this.showPolls() ? { companyId: this.companyId(), systemId: this.systemId() } : undefined,
    loader: ({ params }) => this.api.invoke(listSystemPolls, params),
  });
  protected readonly polls = computed(() =>
    this.pollsRes.hasValue() ? (this.pollsRes.value()?.items ?? []) : [],
  );
}
