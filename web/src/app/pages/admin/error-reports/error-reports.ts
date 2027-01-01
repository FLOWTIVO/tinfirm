import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  resource,
  signal,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideBug, lucideDownload, lucideServer } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { Api } from '../../../api/generated/api';
import {
  exportErrorReports,
  getErrorReporting,
  listErrorReports,
  updateErrorReporting,
} from '../../../api/generated/functions';
import type { ErrorReport, ErrorReporting } from '../../../api/generated/models';
import { mediaQuery, PHONE_SCREEN } from '../../../core/media-query';
import { Notify } from '../../../core/notify';
import { pagedResource } from '../../../core/paged-resource';
import { CopyButton } from '../../../shared/copy-button';
import { ErrorState } from '../../../shared/error-state';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { LoadMore } from '../../../shared/load-more';
import { Notice } from '../../../shared/place/notice';
import { ROWS } from '../../../shared/place/rows';
import { SwitchRow } from '../../../shared/place/switch-row';
import { SavedSwitch } from '../../../shared/saved-switch';
import { lowered } from '../../../shared/words';
import { INSTANCE } from '../instance-page';
import { seenWords } from '../instance-view';
import { ErrorPanel } from './error-panel';
import {
  errorName,
  errorPlace,
  sendingLocked,
  sendingWords,
  SOURCE_LABELS,
  times,
} from './error-view';

const PAGE_SIZE = 50;

/**
 * Instance › Errors (ADR-0070): what broke in this installation's server and web app, scrubbed when
 * it was captured, and whether it is sent to the vendor by itself. The download holds exactly what
 * the delivery sends.
 */
@Component({
  selector: 'app-error-reports',
  imports: [
    CopyButton,
    ErrorPanel,
    ErrorState,
    HlmButton,
    HlmEmptyImports,
    HlmSkeleton,
    INSTANCE,
    ListSkeleton,
    LoadMore,
    NgIcon,
    Notice,
    ROWS,
    SwitchRow,
  ],
  providers: [provideIcons({ lucideBug, lucideDownload, lucideServer })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-instance-page heading="Errors" note="What broke here in the last 90 days">
      <a
        instanceActions
        hlmBtn
        variant="outline"
        class="max-md:size-11 max-md:border-transparent max-md:bg-transparent max-md:p-0 max-md:text-xl"
        download
        data-testid="download"
        [href]="exportUrl"
      >
        <ng-icon name="lucideDownload" aria-hidden="true" />
        <span class="max-md:sr-only">Download</span>
      </a>

      @if (reporting.error()) {
        <app-error-state
          class="block max-md:p-4"
          [error]="reporting.error()"
          heading="Couldn’t load whether errors are sent"
          (retry)="reporting.reload()"
        />
      } @else if (settings(); as s) {
        <app-sheet>
          <div class="divide-y">
            @if (s.mode === 'OFF') {
              <div class="p-4">
                <app-notice heading="Errors are not recorded" data-testid="reporting-off">
                  Whoever runs this server turns it on, with TINFIRM_ERROR_REPORTS.
                </app-notice>
              </div>
            } @else {
              <app-switch-row
                inputId="reporting-automatic"
                name="Send them to FLOWTIVO"
                data-testid="sending"
                [note]="sending(s) + (locked(s) ? ' ' + locked(s) : '')"
                [on]="automatic.on()"
                [disabled]="!!locked(s) || automatic.saving()"
                (turned)="send($event)"
              />
            }
            @if (automatic.error() || s.lastDeliveryError; as why) {
              <div class="p-4">
                <app-notice
                  tone="fail"
                  data-testid="delivery-error"
                  [heading]="automatic.error() ? 'That was not saved' : 'The last delivery failed'"
                >
                  {{ why }}
                </app-notice>
              </div>
            }
            @if (!phone()) {
              <div
                app-setting
                icon="lucideServer"
                name="This installation"
                data-testid="instance-id"
                [value]="installation(s)"
                [opens]="false"
              >
                <app-copy-button
                  settingEnd
                  ariaLabel="Copy the installation’s ID"
                  [value]="s.instanceId"
                />
              </div>
            }
          </div>
        </app-sheet>
      } @else {
        <div class="flex flex-col gap-3 max-md:p-4" aria-busy="true">
          <span class="sr-only" role="status">Loading…</span>
          <hlm-skeleton class="h-5 w-48" />
          <hlm-skeleton class="h-4 w-72 max-w-full" />
        </div>
      }

      @if (reports.firstLoad()) {
        <app-list-skeleton [rows]="3" />
      } @else if (reports.failed()) {
        <app-error-state
          class="block max-md:p-4"
          [error]="reports.error()"
          heading="Couldn’t load the errors"
          (retry)="reports.retry()"
        />
      } @else if (reports.empty()) {
        <app-sheet class="max-md:border-t">
          <div hlmEmpty data-testid="no-reports">
            <div hlmEmptyHeader>
              <div hlmEmptyMedia variant="icon">
                <ng-icon name="lucideBug" aria-hidden="true" />
              </div>
              <div hlmEmptyTitle>No errors</div>
              <p hlmEmptyDescription>Nothing broke here in the last 90 days.</p>
            </div>
          </div>
        </app-sheet>
      } @else {
        <app-sheet class="max-md:border-t">
          <app-row-group
            label="Errors, the most recently seen first"
            [heading]="phone() ? 'Seen most recently' : ''"
            [count]="reports.items().length"
          >
            @for (report of reports.items(); track report.id) {
              <li data-testid="report">
                <button
                  app-setting
                  type="button"
                  class="min-h-16 gap-3!"
                  aria-haspopup="dialog"
                  [name]="name(report)"
                  [opens]="false"
                  (click)="opened.set(report)"
                >
                  <app-tile settingLead icon="lucideBug" />
                  <span settingValue class="@2xl:hidden"
                    >{{ times(report.occurrences) }} · {{ sources[report.source] }} ·
                    {{ lowered(seen(report.lastSeenAt)) }}</span
                  >
                  <span settingValue class="hidden font-mono text-xs @2xl:inline">{{
                    place(report)
                  }}</span>
                  <span
                    settingEnd
                    class="text-muted-foreground hidden shrink-0 grid-cols-[5.5rem_5rem_8.5rem_5rem] items-center text-[0.8125rem] @2xl:grid"
                  >
                    <span>{{ times(report.occurrences) }}</span>
                    <span>{{ sources[report.source] }}</span>
                    <span>{{ seen(report.lastSeenAt) }}</span>
                    <span class="truncate text-end" [title]="report.lastVersion">{{
                      report.lastVersion
                    }}</span>
                  </span>
                </button>
              </li>
            }
          </app-row-group>
        </app-sheet>
        @if (reports.moreFailed()) {
          <app-error-state
            class="block max-md:p-4"
            [error]="reports.error()"
            heading="Couldn’t load more"
            (retry)="reports.retry()"
          />
        } @else if (reports.hasMore()) {
          <div class="flex justify-center max-md:py-3"><app-load-more [list]="reports" /></div>
        }
      }

      @if (phone() && settings(); as s) {
        <div class="border-t">
          <div
            app-setting
            icon="lucideServer"
            name="This installation"
            data-testid="instance-id"
            [value]="installation(s)"
            [opens]="false"
          >
            <app-copy-button
              settingEnd
              ariaLabel="Copy the installation’s ID"
              [value]="s.instanceId"
            />
          </div>
        </div>
      }
      <p
        class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty max-md:border-t max-md:px-4 max-md:py-3"
      >
        What is listed here is all that is sent: the error without anyone’s data, its stack trace
        and the versions.
      </p>
    </app-instance-page>

    <app-error-panel [report]="opened()" (deleted)="forget($event)" (closed)="opened.set(null)" />
  `,
})
export class ErrorReports {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  protected readonly phone = mediaQuery(PHONE_SCREEN);
  protected readonly exportUrl = exportErrorReports.PATH;
  protected readonly name = errorName;
  protected readonly place = errorPlace;
  protected readonly times = times;
  protected readonly seen = seenWords;
  protected readonly lowered = lowered;
  protected readonly sources = SOURCE_LABELS;
  protected readonly sending = sendingWords;
  protected readonly locked = sendingLocked;

  protected readonly reporting = resource({
    loader: () => this.api.invoke(getErrorReporting, {}),
  });
  protected readonly settings = computed<ErrorReporting | undefined>(() =>
    this.reporting.hasValue() ? this.reporting.value() : undefined,
  );
  protected readonly automatic = new SavedSwitch(
    () => this.settings()?.mode === 'AUTOMATIC',
    async (automatic) =>
      this.reporting.set(await this.api.invoke(updateErrorReporting, { body: { automatic } })),
    {},
  );

  protected readonly reports = pagedResource<ErrorReport, true>({
    params: () => true,
    load: (_, cursor) => this.api.invoke(listErrorReports, { limit: PAGE_SIZE, cursor }),
  });
  protected readonly opened = signal<ErrorReport | null>(null);

  /** Its name in the reports, where it has one, and its ID. */
  protected installation(reporting: ErrorReporting): string {
    return [reporting.label, reporting.instanceId].filter(Boolean).join(' · ');
  }

  protected async send(automatic: boolean): Promise<void> {
    await this.automatic.turn(automatic);
    if (this.automatic.error()) return;
    this.notify.success(
      automatic ? 'Errors are sent from now on' : 'Errors stay here',
      automatic
        ? `The next delivery takes them to ${this.settings()?.destination}.`
        : 'You can still download them.',
    );
  }

  protected forget(report: ErrorReport): void {
    this.reports.update((items) => items.filter((r) => r.id !== report.id));
    this.opened.set(null);
  }
}
