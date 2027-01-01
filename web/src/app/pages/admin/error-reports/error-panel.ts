import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  resource,
  signal,
} from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { deleteErrorReport, getErrorReport } from '../../../api/generated/functions';
import type { ErrorReport } from '../../../api/generated/models';
import { Notify } from '../../../core/notify';
import { CopyButton } from '../../../shared/copy-button';
import { ErrorState } from '../../../shared/error-state';
import { PANEL } from '../../../shared/place/panel';
import { Fact } from '../../../shared/place/rows';
import { Time } from '../../../shared/time';
import { errorName, happened, SOURCE_LABELS, traceLines } from './error-view';

/** One error of the instance: how often and where it happened, and the stack trace of the newest. */
@Component({
  selector: 'app-error-panel',
  imports: [CopyButton, ErrorState, Fact, HlmButton, HlmSkeleton, HlmSpinner, PANEL, Time],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      width="wide"
      testId="error-panel"
      [heading]="shown() ? name(shown()!) : ''"
      [open]="report() !== null"
      (closed)="closed.emit()"
    >
      @if (shown(); as r) {
        <div class="flex flex-col gap-4">
          <dl>
            <div app-fact name="Happened">{{ happened(r) }}</div>
            <div app-fact name="Last">
              <app-time mode="absolute" [value]="r.lastSeenAt" />, in {{ r.lastVersion }}
            </div>
            <div app-fact name="Where">
              {{ sources[r.source] }}
              @if (r.route) {
                · <span class="font-mono text-[0.8125rem]">{{ r.route }}</span>
              }
            </div>
            @if (detail.hasValue()) {
              @let d = detail.value();
              @if (d.runtime) {
                <div app-fact name="Runs on">{{ d.runtime }}</div>
              }
              @if (d.logger) {
                <div app-fact name="Logged by">
                  <span class="font-mono text-[0.8125rem]"
                    >{{ d.logger }}{{ d.logMessage ? ': ' + d.logMessage : '' }}</span
                  >
                </div>
              }
            }
          </dl>
          @if (detail.isLoading()) {
            <div class="flex flex-col gap-2" aria-busy="true">
              <span class="sr-only" role="status">Loading…</span>
              <hlm-skeleton class="h-4 w-2/3" />
              <hlm-skeleton class="h-4 w-1/2" />
            </div>
          } @else if (detail.error()) {
            <app-error-state
              [error]="detail.error()"
              heading="Couldn’t load this error"
              (retry)="detail.reload()"
            />
          } @else if (lines().length > 0) {
            <pre
              class="bg-code focus-visible:ring-ring/50 overflow-x-auto rounded-[10px] border px-3.5 py-3 font-mono text-xs leading-[1.65] outline-none focus-visible:ring-3 focus-visible:ring-inset"
              tabindex="0"
              aria-label="Stack trace"
              data-testid="error-trace"
            ><code>@for (line of lines(); track $index) {<span class="block" [class.text-muted-foreground]="!line.own">{{ line.text }}</span>}</code></pre>
          }
        </div>
      }
      <div panelFoot class="contents">
        <button
          hlmBtn
          variant="ghost"
          type="button"
          class="text-destructive md:me-auto"
          data-testid="delete-error"
          [disabled]="deleting()"
          (click)="remove()"
        >
          @if (deleting()) {
            <hlm-spinner aria-hidden="true" />
          }
          Delete
        </button>
        <app-copy-button
          class="max-md:flex-1 max-md:[&_button]:h-[46px] max-md:[&_button]:w-full"
          variant="outline"
          label="Copy"
          ariaLabel="Copy the stack trace"
          [value]="trace()"
        />
      </div>
    </app-panel>
  `,
})
export class ErrorPanel {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  /** The error to show; null closes the panel. */
  readonly report = input.required<ErrorReport | null>();
  readonly deleted = output<ErrorReport>();
  readonly closed = output<void>();

  protected readonly sources = SOURCE_LABELS;
  protected readonly name = errorName;
  protected readonly happened = happened;

  /** The last one stays while the panel closes. */
  protected readonly shown = linkedSignal<ErrorReport | null, ErrorReport | null>({
    source: this.report,
    computation: (report, previous) => report ?? previous?.value ?? null,
  });
  protected readonly detail = resource({
    params: () => this.shown()?.id,
    loader: ({ params: reportId }) => this.api.invoke(getErrorReport, { reportId }),
  });
  protected readonly lines = computed(() =>
    this.detail.hasValue() ? traceLines(this.detail.value()) : [],
  );
  protected readonly trace = computed(() =>
    this.lines()
      .map(({ text }) => text)
      .join('\n'),
  );

  protected readonly deleting = signal(false);

  protected async remove(): Promise<void> {
    const report = this.report();
    if (!report || this.deleting()) return;
    this.deleting.set(true);
    try {
      await this.api.invoke(deleteErrorReport, { reportId: report.id });
      this.notify.success('Error deleted', 'It is listed again if it happens again.');
      this.deleted.emit(report);
    } catch (error) {
      this.notify.error('Couldn’t delete the error', error, {
        'status:404': 'This error is already gone. Reload the page.',
      });
    } finally {
      this.deleting.set(false);
    }
  }
}
