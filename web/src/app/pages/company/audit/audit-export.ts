import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  resource,
  signal,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCalendar, lucideDownload } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { exportCompanyAuditEvents, listCompanyAuditEvents } from '../../../api/generated/functions';
import { problemMessage, readBlobError } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { entries } from '../../../shared/audit-verification-result';
import { ErrorAlert } from '../../../shared/error-alert';
import { saveFile } from '../../../shared/files/save-file';
import { Field } from '../../../shared/place/field';
import { Notice } from '../../../shared/place/notice';
import { PANEL } from '../../../shared/place/panel';
import { DayPicker } from './day-picker';
import { dayDate, dayKey, parseTypedDay, parseTypedTime, typedDay, utcOffset } from './days';

/** The most entries one export holds (`AUDIT_EXPORT_TOO_LARGE` beyond). */
export const EXPORT_LIMIT = 1_000_000;

/** What an export starts from: the beginning, some days ago, or ends of one's own. */
export type ExportFrom = 'all' | 'week' | 'month' | 'year' | 'time' | 'seq';

/** The query of an export as the panel holds it: a range of days and times, or of entry numbers. */
export interface ExportForm {
  by: ExportFrom;
  fromSeq: string;
  toSeq: string;
  /** A typed day, "8 Oct 2026", and a time, "09:30", in the reader's zone. */
  fromDay: string;
  fromTime: string;
  toDay: string;
  toTime: string;
}

/** How many days back each of the quick ranges starts, today included. */
const DAYS_BACK: Partial<Record<ExportFrom, number>> = { week: 7, month: 30, year: 365 };

export interface ExportQuery {
  fromSeq?: number;
  toSeq?: number;
  from?: string;
  to?: string;
}

export type ExportPlan =
  { query: ExportQuery; summary: string; count?: number } | { error: string };

/** The moment a typed day and time name, or undefined when the day is empty; null when invalid. */
function moment(day: string, time: string): Date | null | undefined {
  if (!day.trim()) return undefined;
  const key = parseTypedDay(day);
  const minutes = time.trim() ? parseTypedTime(time) : 0;
  if (!key || minutes === null) return null;
  const date = dayDate(key);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, minutes);
}

/**
 * The export's query and what it holds, or the reason it cannot be asked (CONVENTIONS §15.11): by
 * entry number, both ends included and either left open (`head`, when known, is the log's latest
 * entry); by time, `from` included and `to` not. The two never mix.
 */
export function exportPlan(
  form: ExportForm,
  head?: number | null,
  now: Date = new Date(),
): ExportPlan {
  const back = DAYS_BACK[form.by];
  if (back) {
    const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (back - 1));
    return {
      query: { from: from.toISOString() },
      summary: `Every entry since ${typedDay(dayKey(from))}`,
    };
  }
  if (form.by === 'all' || form.by === 'seq') {
    const text = form.by === 'all' ? ['', ''] : [form.fromSeq.trim(), form.toSeq.trim()];
    if (text.some((t) => t && !/^[1-9]\d*$/.test(t)))
      return { error: 'Enter whole numbers from 1.' };
    const [fromSeq, toSeq] = text.map((t) => (t ? Number(t) : undefined));
    if (fromSeq !== undefined && toSeq !== undefined && fromSeq > toSeq) {
      return { error: 'The first entry must come before the last.' };
    }
    const first = fromSeq ?? 1;
    const last = toSeq !== undefined && head ? Math.min(toSeq, head) : (toSeq ?? head ?? undefined);
    const count = last !== undefined ? Math.max(0, last - first + 1) : undefined;
    if (count !== undefined && count > EXPORT_LIMIT) {
      return { error: 'That is more than 1,000,000 entries: narrow the range.' };
    }
    const end = toSeq !== undefined ? `${toSeq}` : head ? `the latest, ${head}` : 'the latest';
    return { query: { fromSeq, toSeq }, summary: `Entry ${first} to ${end}`, count };
  }
  const from = moment(form.fromDay, form.fromTime);
  const to = moment(form.toDay, form.toTime);
  if (from === null || to === null) {
    return { error: 'Enter a valid day and time, such as 8 Oct 2026 and 09:30.' };
  }
  if (from && to && from >= to) return { error: 'The range must end after it starts.' };
  const start = from ? `${form.fromDay.trim()}, ${form.fromTime.trim() || '00:00'}` : 'the first';
  const end = to ? `${form.toDay.trim()}, ${form.toTime.trim() || '00:00'}` : 'now';
  return {
    query: { from: from?.toISOString(), to: to?.toISOString() },
    summary: `Every entry from ${start} until ${end}`,
  };
}

/**
 * The audit log's export (the package 6 contract, §5.8), in a panel: a contiguous range of the log
 * as NDJSON, oldest first, with the hashes and the log's last entry at the end, which anyone
 * holding the file checks offline. What is typed is checked as it is typed. The export itself is
 * recorded in the log, which `exported` tells the page.
 */
@Component({
  selector: 'app-audit-export',
  imports: [
    NgIcon,
    HlmButton,
    HlmInput,
    HlmNativeSelectImports,
    HlmSpinner,
    DayPicker,
    ErrorAlert,
    Field,
    Notice,
    PANEL,
  ],
  providers: [provideIcons({ lucideCalendar, lucideDownload })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      heading="Export"
      width="narrow"
      testId="audit-export"
      [open]="open()"
      (closed)="closed.emit()"
    >
      <form
        id="audit-export-form"
        class="flex flex-col gap-4"
        novalidate
        (submit)="$event.preventDefault(); download()"
      >
        <app-field for="export-by" label="Entries">
          <hlm-native-select
            selectId="export-by"
            selectClass="max-md:h-11"
            [value]="form().by"
            (valueChange)="patch({ by: $any($event) })"
          >
            @for (option of byOptions; track option.value) {
              <option
                hlmNativeSelectOption
                [value]="option.value"
                [selected]="form().by === option.value"
              >
                {{ option.label }}
              </option>
            }
          </hlm-native-select>
        </app-field>

        @if (form().by === 'seq') {
          <div>
            <div class="grid grid-cols-2 gap-3">
              @for (end of numbered; track end.id) {
                <app-field [for]="end.id" [label]="end.label">
                  <input
                    hlmInput
                    class="font-mono placeholder:font-sans max-md:h-11"
                    inputmode="numeric"
                    autocomplete="off"
                    [id]="end.id"
                    [placeholder]="end.empty"
                    [attr.aria-invalid]="invalid() ? 'true' : null"
                    [value]="form()[end.key]"
                    (input)="patchNumber(end.key, $any($event.target).value)"
                  />
                </app-field>
              }
            </div>
            <p class="text-muted-foreground mt-1.5 text-[0.8125rem] leading-[1.125rem]">
              Both included. An entry shows its number when you open it.
            </p>
          </div>
        } @else if (form().by === 'time') {
          <div class="flex flex-col gap-3">
            @for (end of ends; track end.key) {
              <div role="group" [attr.aria-label]="end.label">
                <app-field [for]="'export-' + end.key + '-day'" [label]="end.label">
                  <div class="flex gap-1.5">
                    <div class="relative min-w-0 flex-1">
                      <input
                        hlmInput
                        class="w-full pe-11 max-md:h-11"
                        autocomplete="off"
                        [id]="'export-' + end.key + '-day'"
                        [placeholder]="end.key === 'from' ? 'The first entry' : 'Now'"
                        [attr.aria-invalid]="invalid() ? 'true' : null"
                        [value]="dayText(end.key)"
                        (input)="patchDay(end.key, $any($event.target).value)"
                      />
                      <button
                        hlmBtn
                        variant="ghost"
                        size="icon-sm"
                        type="button"
                        class="text-muted-foreground absolute end-0.5 top-0.5 max-md:size-10"
                        [attr.aria-label]="end.pick"
                        [attr.aria-expanded]="calendar() === end.key"
                        [attr.aria-controls]="'export-' + end.key + '-calendar'"
                        (click)="toggleCalendar(end.key)"
                      >
                        <ng-icon name="lucideCalendar" aria-hidden="true" />
                      </button>
                    </div>
                    <input
                      hlmInput
                      class="w-19 flex-none font-mono max-md:h-11"
                      autocomplete="off"
                      placeholder="00:00"
                      [id]="'export-' + end.key + '-time'"
                      [attr.aria-label]="end.label + ', the time'"
                      [attr.aria-invalid]="invalid() ? 'true' : null"
                      [value]="timeText(end.key)"
                      (input)="patchTime(end.key, $any($event.target).value)"
                    />
                  </div>
                </app-field>
                @if (calendar() === end.key) {
                  <div
                    class="mt-1.5 rounded-[12px] border p-3"
                    [id]="'export-' + end.key + '-calendar'"
                  >
                    <app-day-picker
                      mode="single"
                      [max]="today"
                      [from]="pickedDay(end.key)"
                      [to]="pickedDay(end.key)"
                      (picked)="pickDay(end.key, $event)"
                    />
                  </div>
                }
              </div>
            }
            <p class="text-muted-foreground text-[0.8125rem] leading-[1.125rem]">
              Your time zone, {{ zone }}.
            </p>
          </div>
        }

        @if (done(); as file) {
          <app-notice
            tone="good"
            role="status"
            heading="The download has started"
            data-testid="export-done"
          >
            <span class="font-mono text-[0.8125rem] break-all">{{ file }}</span>
          </app-notice>
        } @else if (invalid(); as message) {
          <p
            id="export-invalid"
            class="text-destructive text-[0.8125rem] leading-[1.1875rem] font-medium"
            role="alert"
          >
            {{ message }}
          </p>
        } @else if (plan(); as p) {
          <p
            class="text-muted-foreground text-[0.8125rem] leading-[1.1875rem] text-pretty"
            data-testid="export-summary"
          >
            {{ p.summary }}{{ p.count === undefined ? '' : ': ' + counted(p.count) }}. One file in
            NDJSON: a line for each entry, in the order they happened, with the hashes that prove
            that none was changed. At most 1,000,000 entries.
          </p>
        }
        <app-error-alert [message]="error()" testId="export-error" />
      </form>
      <button
        panelFoot
        hlmBtn
        type="submit"
        form="audit-export-form"
        class="max-md:flex-1"
        data-testid="export-audit"
        [disabled]="busy() || !!invalid()"
      >
        @if (busy()) {
          <hlm-spinner aria-hidden="true" />
        } @else {
          <ng-icon name="lucideDownload" aria-hidden="true" />
        }
        Download
      </button>
    </app-panel>
  `,
})
export class AuditExport {
  private readonly api = inject(Api);
  private readonly current = inject(CurrentCompany);

  readonly open = input.required<boolean>();
  readonly closed = output<void>();
  /** An export was handed over, which the log now records. */
  readonly exported = output<void>();

  protected readonly byOptions: readonly { value: ExportFrom; label: string }[] = [
    { value: 'all', label: 'Every entry' },
    { value: 'week', label: 'The last 7 days' },
    { value: 'month', label: 'The last 30 days' },
    { value: 'year', label: 'The last year' },
    { value: 'time', label: 'From one time to another' },
    { value: 'seq', label: 'From one number to another' },
  ];
  protected readonly numbered = [
    { id: 'export-from-seq', key: 'fromSeq', label: 'First entry', empty: 'The first' },
    { id: 'export-to-seq', key: 'toSeq', label: 'Last entry', empty: 'The latest' },
  ] as const;
  protected readonly ends = [
    { key: 'from', label: 'Starts', pick: 'Pick the first day' },
    { key: 'to', label: 'Ends before', pick: 'Pick the last day' },
  ] as const;
  protected readonly today = dayKey(new Date());
  protected readonly zone = utcOffset();

  protected readonly form = signal<ExportForm>({
    by: 'month',
    fromSeq: '',
    toSeq: '',
    fromDay: '',
    fromTime: '',
    toDay: '',
    toTime: '',
  });

  /** The log's latest entry, read when the panel opens: the end of an open range. */
  private readonly latest = resource({
    params: () => (this.open() ? this.current.id() : undefined),
    loader: ({ params: companyId }) =>
      this.api.invoke(listCompanyAuditEvents, { companyId, limit: 1 }),
  });
  protected readonly head = computed(() =>
    this.latest.hasValue() ? (this.latest.value()?.items[0]?.seq ?? null) : null,
  );

  private readonly built = computed(() => exportPlan(this.form(), this.head()));
  protected readonly plan = computed(() => {
    const built = this.built();
    return 'error' in built ? null : built;
  });
  protected readonly invalid = computed(() => {
    const built = this.built();
    return 'error' in built ? built.error : null;
  });
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  /** The file handed over, once the download started. */
  protected readonly done = signal<string | null>(null);
  /** Which end's calendar is open. */
  protected readonly calendar = signal<'from' | 'to' | null>(null);

  constructor() {
    // Opened again, it asks anew: what the last download said is gone.
    effect(() => {
      if (!this.open()) return;
      this.error.set(null);
      this.done.set(null);
      this.calendar.set(null);
    });
  }

  protected patch(change: Partial<ExportForm>): void {
    this.form.update((f) => ({ ...f, ...change }));
    this.error.set(null);
    this.done.set(null);
  }

  protected patchNumber(end: 'fromSeq' | 'toSeq', value: string): void {
    this.patch({ [end]: value });
  }

  protected dayText(end: 'from' | 'to'): string {
    return end === 'from' ? this.form().fromDay : this.form().toDay;
  }

  protected timeText(end: 'from' | 'to'): string {
    return end === 'from' ? this.form().fromTime : this.form().toTime;
  }

  protected patchDay(end: 'from' | 'to', value: string): void {
    this.patch(end === 'from' ? { fromDay: value } : { toDay: value });
  }

  protected patchTime(end: 'from' | 'to', value: string): void {
    this.patch(end === 'from' ? { fromTime: value } : { toTime: value });
  }

  protected pickedDay(end: 'from' | 'to'): string | null {
    return parseTypedDay(this.dayText(end));
  }

  protected toggleCalendar(end: 'from' | 'to'): void {
    this.calendar.set(this.calendar() === end ? null : end);
  }

  protected pickDay(end: 'from' | 'to', key: string): void {
    this.patchDay(end, typedDay(key));
    if (!this.timeText(end)) this.patchTime(end, '00:00');
    this.calendar.set(null);
    document.getElementById(`export-${end}-day`)?.focus();
  }

  protected counted(count: number): string {
    return entries(count);
  }

  protected async download(): Promise<void> {
    const companyId = this.current.id();
    const built = this.built();
    if (!companyId || 'error' in built || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const body = (await this.api.invoke(exportCompanyAuditEvents, {
        companyId,
        ...built.query,
      })) as unknown as Blob;
      const file = `audit-${companyId}.ndjson`;
      saveFile(body, file);
      this.done.set(file);
      this.exported.emit();
    } catch (failure) {
      const error = await readBlobError(failure);
      this.error.set(
        problemMessage(error, {
          'status:403': 'Only owners and admins export the audit log.',
          VALIDATION_FAILED: 'This range cannot be exported: check its ends.',
        }),
      );
    } finally {
      this.busy.set(false);
    }
  }
}
