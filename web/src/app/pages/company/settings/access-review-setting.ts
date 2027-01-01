import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { Api } from '../../../api/generated/api';
import { putAccessReviewSettings } from '../../../api/generated/functions';
import { problemMessage } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { ErrorAlert } from '../../../shared/error-alert';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { Field } from '../../../shared/place/field';
import { ROWS } from '../../../shared/place/rows';
import { THING } from '../../../shared/place/thing-page';
import { Segmented } from '../../../shared/segmented';
import { Time } from '../../../shared/time';
import { SettingsData } from './settings-data';

/** The intervals to pick from; the company's own value joins them when it is another. */
const INTERVALS = [30, 60, 90, 180, 365];

/**
 * Settings › Access reviews (ADR-0128): how often each agent's owner is reminded to review what the
 * agent can reach, 90 days by default, saved at once; and the agents whose review is due now, the
 * longest overdue first, each a link to its review.
 */
@Component({
  selector: 'app-access-review-setting',
  imports: [ErrorAlert, ErrorState, Field, ListSkeleton, ROWS, RouterLink, Segmented, THING, Time],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-thing-page
      heading="Access reviews"
      backLabel="settings"
      leaves="none"
      [back]="data.home()"
      [beside]="data.at.beside()"
    >
      <span thingState class="truncate">Owners check what their agents can reach</span>
      <div class="flex max-w-2xl flex-col md:gap-4 md:p-5">
        @if (data.reviews.error()) {
          <app-error-state
            class="block max-md:p-4"
            heading="Couldn’t load the setting"
            [error]="data.reviews.error()"
            (retry)="data.reviews.reload()"
          />
        } @else if (data.reviews.hasValue()) {
          <div class="flex flex-col gap-3 max-md:p-4">
            <app-field
              group
              for="access-review-interval"
              label="Remind each owner every"
              hint="Saves at once, for every agent. A review is due this long after the last one."
            >
              <app-segmented
                inputId="access-review-interval"
                labelledBy="access-review-interval-label"
                [options]="choices()"
                [value]="picked()"
                [disabled]="saving()"
                (valueChange)="save($event)"
              />
            </app-field>
            <app-error-alert testId="access-review-setting-error" [message]="error()" />
          </div>
          @if (data.dueReviews.error()) {
            <app-error-state
              class="block max-md:p-4"
              heading="Couldn’t load the overdue reviews"
              [error]="data.dueReviews.error()"
              (retry)="data.dueReviews.reload()"
            />
          } @else if (data.dueReviews.hasValue()) {
            @let list = data.dueReviews.value();
            @if (list.items.length === 0) {
              <p
                class="text-muted-foreground text-sm max-md:border-t max-md:p-4"
                data-testid="no-overdue-reviews"
              >
                No agent’s review is overdue.
              </p>
            } @else {
              <app-sheet class="max-md:border-t" data-testid="access-reviews-due">
                <app-row-group heading="Overdue" [count]="list.total">
                  @for (item of list.items; track item.agentId) {
                    <li>
                      <a
                        app-row
                        fragment="access-review"
                        style="--row-note: minmax(0, 20rem); --row-meta: 0"
                        [heading]="item.agentName"
                        [routerLink]="['/c', current.id(), 'agents', item.agentId]"
                      >
                        <app-tile rowLead [agent]="item.agentName" />
                        <app-state rowNote tone="human"
                          >Since <app-time mode="short" [value]="item.dueAt"
                        /></app-state>
                        <span rowNote>
                          · {{ item.ownerName ?? 'no owner, the admins’' }} ·
                          @if (item.lastReviewedAt) {
                            last on <app-time mode="short" [value]="item.lastReviewedAt" />
                          } @else {
                            never reviewed
                          }
                        </span>
                      </a>
                    </li>
                  }
                </app-row-group>
              </app-sheet>
              @if (list.total > list.items.length) {
                <p
                  class="text-muted-foreground text-[0.8125rem] max-md:border-t max-md:px-4 max-md:py-3"
                >
                  And {{ list.total - list.items.length }} more.
                </p>
              }
            }
          } @else {
            <app-list-skeleton [rows]="1" />
          }
        } @else {
          <app-list-skeleton [rows]="2" />
        }
      </div>
    </app-thing-page>
  `,
})
export class AccessReviewSetting {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  protected readonly current = inject(CurrentCompany);
  protected readonly data = inject(SettingsData);

  protected readonly interval = computed(() =>
    this.data.reviews.hasValue() ? (this.data.reviews.value()?.intervalDays ?? 90) : 90,
  );
  /** What the switch shows: the saved interval, or the one being saved. */
  protected readonly picked = linkedSignal(() => `${this.interval()}`);
  protected readonly choices = computed(() => {
    const days = [...new Set([...INTERVALS, this.interval()])].sort((a, b) => a - b);
    return days.map((value, index) => ({
      value: `${value}`,
      label: index === days.length - 1 ? `${value} days` : `${value}`,
    }));
  });
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected async save(value: string): Promise<void> {
    const companyId = this.current.id();
    const days = Number(value);
    if (!companyId || !Number.isInteger(days) || days === this.interval() || this.saving()) return;
    this.picked.set(value);
    this.saving.set(true);
    this.error.set(null);
    try {
      const saved = await this.api.invoke(putAccessReviewSettings, {
        companyId,
        body: { intervalDays: days },
      });
      this.data.reviews.set(saved);
      this.data.dueReviews.reload();
      this.notify.success(`Access reviews are due every ${saved.intervalDays} days`);
    } catch (error) {
      this.picked.set(`${this.interval()}`);
      this.error.set(
        problemMessage(error, { 'status:403': 'Only owners and admins change this setting.' }),
      );
      this.data.reviews.reload();
    } finally {
      this.saving.set(false);
    }
  }
}
