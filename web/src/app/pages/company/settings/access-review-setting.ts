import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  resource,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleAlert } from '@ng-icons/lucide';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { Api } from '../../../api/generated/api';
import {
  getAccessReviewSettings,
  listDueAccessReviews,
  putAccessReviewSettings,
} from '../../../api/generated/functions';
import { problemMessage } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { ErrorState } from '../../../shared/error-state';
import { Time } from '../../../shared/time';
import { SettingRow } from './setting-row';

/** The intervals the select offers; the company's own value joins them when it is another. */
const INTERVALS = [30, 60, 90, 180, 365];

/**
 * Access reviews in the settings' General section (ADR-0122), for owners and admins: how often
 * each agent's owner is reminded to review what the agent can reach (`getAccessReviewSettings`,
 * `putAccessReviewSettings`; 90 days by default, saved at once), and the agents whose review is
 * due now, the longest overdue first (`listDueAccessReviews`), each a link to its review.
 */
@Component({
  selector: 'app-access-review-setting',
  imports: [
    RouterLink,
    NgIcon,
    HlmAlertImports,
    HlmNativeSelectImports,
    HlmSkeleton,
    ErrorState,
    SettingRow,
    Time,
  ],
  providers: [provideIcons({ lucideCircleAlert })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section
      class="bg-card rounded-xl border"
      aria-labelledby="access-reviews-title"
      data-testid="access-review-setting"
    >
      <div class="px-4 pt-4 pb-3.5 sm:px-5">
        <h2 id="access-reviews-title" class="text-base font-bold">Access reviews</h2>
        <p class="text-muted-foreground mt-0.5 text-sm">
          Each agent’s owner is reminded in their inbox to review what the agent can reach. An agent
          without an owner goes to the owners and admins.
        </p>
      </div>
      @if (settings.isLoading() && !settings.hasValue()) {
        <div class="border-t px-4 py-4 sm:px-5" aria-busy="true">
          <hlm-skeleton class="h-10 w-full max-w-xl" />
        </div>
      } @else if (settings.error()) {
        <div class="border-t px-4 py-4 sm:px-5">
          <app-error-state
            [error]="settings.error()"
            heading="Couldn’t load the setting"
            (retry)="settings.reload()"
          />
        </div>
      } @else {
        <app-setting-row
          rowId="access-review-interval"
          label="Interval"
          for="access-review-interval"
        >
          <span help
            >A review is due this long after the agent’s last one, or after its creation. The choice
            saves at once and applies to every agent.</span
          >
          <hlm-native-select
            class="w-full sm:max-w-sm"
            selectId="access-review-interval"
            [value]="'' + interval()"
            [disabled]="saving()"
            (valueChange)="save($event)"
          >
            @for (days of choices(); track days) {
              <option hlmNativeSelectOption [value]="'' + days" [selected]="days === interval()">
                Every {{ days }} days
              </option>
            }
          </hlm-native-select>
        </app-setting-row>
        @if (error(); as message) {
          <div class="px-4 pb-4 sm:px-5">
            <div hlmAlert variant="destructive" data-testid="access-review-setting-error">
              <ng-icon name="lucideCircleAlert" aria-hidden="true" />
              <p hlmAlertDescription>{{ message }}</p>
            </div>
          </div>
        }
        <div
          class="flex flex-col gap-2 border-t px-4 py-4 sm:px-5"
          data-testid="access-reviews-due"
        >
          <h3 class="text-sm font-semibold">Overdue</h3>
          @if (due.error()) {
            <app-error-state
              [error]="due.error()"
              heading="Couldn’t load the overdue reviews"
              (retry)="due.reload()"
            />
          } @else if (due.hasValue()) {
            @let list = due.value();
            @if (list.items.length === 0) {
              <p class="text-muted-foreground text-sm">No agent’s review is overdue.</p>
            } @else {
              <ul class="flex flex-col divide-y rounded-lg border">
                @for (item of list.items; track item.agentId) {
                  <li
                    class="flex min-w-0 flex-col gap-0.5 px-3 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                  >
                    <a
                      class="text-primary truncate text-sm font-semibold underline underline-offset-4"
                      [routerLink]="['/c', companyId(), 'agents', item.agentId]"
                      fragment="access-review"
                      >{{ item.agentName }}</a
                    >
                    <span class="text-muted-foreground text-xs sm:text-right">
                      {{ item.ownerName ?? 'No owner: the admins’' }} · due since
                      <app-time [value]="item.dueAt" mode="day" />
                      @if (item.lastReviewedAt) {
                        · last reviewed <app-time [value]="item.lastReviewedAt" mode="day" />
                      } @else {
                        · never reviewed
                      }
                    </span>
                  </li>
                }
              </ul>
              @if (list.total > list.items.length) {
                <p class="text-muted-foreground text-xs">
                  And {{ list.total - list.items.length }} more.
                </p>
              }
            }
          } @else {
            <hlm-skeleton class="h-10 w-full max-w-xl" aria-busy="true" />
          }
        </div>
      }
    </section>
  `,
})
export class AccessReviewSetting {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);

  protected readonly companyId = this.current.id;
  protected readonly settings = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) => this.api.invoke(getAccessReviewSettings, { companyId }),
  });
  protected readonly due = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) => this.api.invoke(listDueAccessReviews, { companyId }),
  });
  protected readonly interval = computed(() =>
    this.settings.hasValue() ? (this.settings.value()?.intervalDays ?? 90) : 90,
  );
  protected readonly choices = computed(() =>
    [...new Set([...INTERVALS, this.interval()])].sort((a, b) => a - b),
  );
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected async save(value: string | null | undefined): Promise<void> {
    const companyId = this.current.id();
    const days = Number(value);
    if (!companyId || !Number.isInteger(days) || days === this.interval() || this.saving()) return;
    this.saving.set(true);
    this.error.set(null);
    try {
      const saved = await this.api.invoke(putAccessReviewSettings, {
        companyId,
        body: { intervalDays: days },
      });
      this.settings.set(saved);
      this.due.reload();
      this.notify.success(`Access reviews are due every ${saved.intervalDays} days`);
    } catch (error) {
      this.error.set(
        problemMessage(error, { 'status:403': 'Only owners and admins change this setting.' }),
      );
      this.settings.reload();
    } finally {
      this.saving.set(false);
    }
  }
}
