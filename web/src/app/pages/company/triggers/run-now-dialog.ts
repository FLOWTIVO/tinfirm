import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  model,
  output,
  resource,
  signal,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideSearch } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { listTriggerSubjects, runTrigger } from '../../../api/generated/functions';
import type { Trigger, TriggerFiring } from '../../../api/generated/models';
import { problemMessage, toProblem } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { ErrorAlert } from '../../../shared/error-alert';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { Option } from '../../../shared/place/fields';
import { PANEL } from '../../../shared/place/panel';
import { Time } from '../../../shared/time';

/** How long the search waits after a keystroke. */
const SEARCH_DEBOUNCE_MS = 300;

/**
 * The words of a refused run now (the package 4 contract, §5.6): the trigger paused (with why),
 * an issue its account cannot read, or one outside its scope or conditions (with the clauses the
 * server names).
 */
export function runNowRefusal(error: unknown): string {
  const problem = toProblem(error);
  const detail = problem.detail?.trim();
  switch (problem.code) {
    case 'TRIGGER_PAUSED':
      return detail
        ? `The trigger is paused, so it did not run: ${detail.replace(/\.$/, '')}.`
        : 'The trigger is paused, so it did not run. Resume it first.';
    case 'SUBJECT_NOT_VISIBLE':
      return 'The trigger’s account cannot read this issue, or it does not exist. Check the key, or the account’s access.';
    case 'TRIGGER_CONDITIONS_FAIL':
      return detail
        ? `This issue does not meet the trigger’s rules: ${detail.replace(/\.$/, '')}.`
        : 'This issue does not meet the trigger’s scope or conditions.';
    default:
      return problemMessage(error);
  }
}

/**
 * Run now (plan §7's W5 row; the package 4 contract, §5.6): a tracker trigger on one subject,
 * searched in its scope with its source account (`listTriggerSubjects`) or typed as a key, read
 * and checked as its first event; a schedule once now. It emits the firing.
 */
@Component({
  selector: 'app-run-now-dialog',
  imports: [
    NgIcon,
    HlmButton,
    HlmInput,
    HlmSpinner,
    ErrorAlert,
    ListSkeleton,
    Option,
    Time,
    ...PANEL,
  ],
  providers: [provideIcons({ lucideSearch })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      testId="run-now-dialog"
      heading="Run now"
      [open]="open()"
      [width]="schedule() ? 'narrow' : 'normal'"
      (closed)="open.set(false)"
    >
      <form id="run-now-form" class="flex flex-col gap-3" novalidate (submit)="run($event)">
        @if (schedule()) {
          <p class="text-sm text-pretty">
            It fires once now, as if it were due, with version {{ trigger().acceptedVersion }}.
            @if (trigger().schedule?.nextRunAt; as next) {
              The next time stays <app-time mode="absolute" [value]="next" />.
            }
          </p>
        } @else {
          <div class="relative">
            <ng-icon
              name="lucideSearch"
              class="text-muted-foreground pointer-events-none absolute start-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              hlmInput
              id="run-now-key"
              class="rounded-full ps-9"
              autocomplete="off"
              spellcheck="false"
              aria-label="Issue"
              placeholder="Key or words of its title"
              [value]="query()"
              (input)="setQuery($any($event.target).value)"
            />
          </div>
          @if (subjects.isLoading() && !hits().length) {
            <app-list-skeleton [rows]="3" />
          } @else if (subjects.error()) {
            <p class="text-destructive text-sm" role="alert">{{ searchError() }}</p>
          } @else if (hits().length) {
            <div
              class="flex flex-col gap-0.5"
              role="radiogroup"
              aria-label="Issues found"
              data-testid="run-now-subjects"
            >
              @for (s of hits(); track s.key) {
                <app-option
                  group="run-now-subject"
                  [attr.data-subject]="s.key"
                  [heading]="s.title || s.key"
                  [note]="s.title ? s.key + (s.status ? ' · ' + s.status : '') : (s.status ?? '')"
                  [value]="s.key"
                  [checked]="picked() === s.key"
                  (picked)="pick(s.key)"
                />
              }
            </div>
          } @else if (debounced()) {
            <p class="text-muted-foreground text-sm text-pretty">
              Nothing found in its scope. You can still run it on a key you type.
            </p>
          }
          <p class="text-muted-foreground text-xs text-pretty">
            It runs once on this issue, with its own accounts. The issue must be in its scope and
            meet its conditions.
          </p>
        }
        <app-error-alert [message]="error()" testId="run-now-error" />
      </form>
      <button
        panelFoot
        hlmBtn
        variant="outline"
        type="button"
        class="max-md:flex-1"
        [disabled]="busy()"
        (click)="open.set(false)"
      >
        Cancel
      </button>
      <button
        panelFoot
        hlmBtn
        type="submit"
        form="run-now-form"
        class="max-md:flex-1"
        data-testid="confirm-run-now"
        [disabled]="busy() || (!schedule() && !subjectKey())"
      >
        @if (busy()) {
          <hlm-spinner aria-hidden="true" />
        }
        <span class="truncate">{{
          schedule() || !subjectKey() ? 'Run now' : 'Run on ' + subjectKey()
        }}</span>
      </button>
    </app-panel>
  `,
})
export class RunNowDialog {
  private readonly api = inject(Api);
  private readonly current = inject(CurrentCompany);

  readonly open = model(false);
  readonly trigger = input.required<Trigger>();
  readonly fired = output<TriggerFiring>();

  protected readonly schedule = computed(() => this.trigger().source === 'SCHEDULE');
  protected readonly query = signal('');
  protected readonly debounced = signal('');
  protected readonly picked = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  private timer: ReturnType<typeof setTimeout> | undefined;

  protected readonly subjects = resource({
    params: () => {
      const companyId = this.current.id();
      if (!companyId || !this.open() || this.schedule()) return undefined;
      return { companyId, triggerId: this.trigger().id, query: this.debounced() || undefined };
    },
    loader: ({ params }) => this.api.invoke(listTriggerSubjects, params),
  });
  protected readonly hits = computed(() =>
    this.subjects.hasValue() ? (this.subjects.value()?.items ?? []) : [],
  );
  protected readonly searchError = computed(() => problemMessage(this.subjects.error()));

  /** The subject to run on: the one picked, or the key typed. */
  protected readonly subjectKey = computed(() => this.picked() ?? (this.query().trim() || null));

  constructor() {
    effect(() => {
      if (!this.open()) {
        clearTimeout(this.timer);
        this.query.set('');
        this.debounced.set('');
        this.picked.set(null);
        this.error.set(null);
      }
    });
  }

  protected setQuery(value: string): void {
    this.query.set(value);
    this.picked.set(null);
    this.error.set(null);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.debounced.set(value.trim()), SEARCH_DEBOUNCE_MS);
  }

  protected pick(key: string): void {
    this.picked.set(key);
    this.error.set(null);
  }

  protected async run(event: Event): Promise<void> {
    event.preventDefault();
    const companyId = this.current.id();
    if (!companyId || this.busy()) return;
    const subjectKey = this.schedule() ? null : this.subjectKey();
    if (!this.schedule() && !subjectKey) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const firing = await this.api.invoke(runTrigger, {
        companyId,
        triggerId: this.trigger().id,
        body: subjectKey ? { subjectKey } : {},
      });
      this.fired.emit(firing);
      this.open.set(false);
    } catch (error) {
      this.error.set(runNowRefusal(error));
    } finally {
      this.busy.set(false);
    }
  }
}
