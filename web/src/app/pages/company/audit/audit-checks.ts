import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  resource,
  signal,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideChevronRight,
  lucideCircleCheck,
  lucideCircleX,
  lucideClock,
  lucideShieldAlert,
  lucideShieldCheck,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSkeleton } from '@spartan-ng/helm/skeleton';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import {
  acknowledgeCompanyAuditCheck,
  listCompanyAuditChecks,
  verifyCompanyAuditChain,
} from '../../../api/generated/functions';
import type { AuditCheck } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { CurrentCompany } from '../../../core/current-company';
import { Notify } from '../../../core/notify';
import { dayHeading, dayPhrase, shortClockTime } from '../../../shared/audit-event-view';
import {
  AuditVerificationResult,
  type AuditVerificationOutcome,
  entries,
} from '../../../shared/audit-verification-result';
import { CopyField } from '../../../shared/place/field';
import { PANEL } from '../../../shared/place/panel';
import { ReasonDialog } from '../../../shared/reason-dialog';
import { formatRelative } from '../../../shared/time';

const numbers = new Intl.NumberFormat('en-GB');

/** What a failed check found, as the rest of a sentence (the package 6 contract, §5.8). */
export function failurePhrase(check: AuditCheck): string {
  switch (check.failure) {
    case 'SHORTER':
      return 'the log is shorter than at the check before. Its newest entries were removed.';
    case 'HEAD_CHANGED':
      return 'the last entry of the check before has another hash now. It was changed.';
    case 'BROKEN':
      return check.firstInvalidSeq
        ? `entry ${check.firstInvalidSeq} does not follow from the one before. It, or one before it, was changed.`
        : 'an entry since the check before does not follow from the one before it.';
    case 'ANCHOR_MISMATCH': {
      // ADR-0111: the log recomputes, but not to what a signed checkpoint outside the database names.
      const checkpoint =
        check.anchorCheckpoint != null ? `checkpoint ${check.anchorCheckpoint}` : 'the checkpoint';
      return check.firstInvalidSeq
        ? `entry ${check.firstInvalidSeq} is gone or has another hash than ${checkpoint} outside the database names. The log was rewritten or cut, and recomputed.`
        : `the log disagrees with ${checkpoint} outside the database. It was rewritten or cut.`;
    }
    default:
      return 'the log does not verify.';
  }
}

/** A daily check's outcome, in words (the package 6 contract, §5.8; CONVENTIONS §15.11). */
export function checkPhrase(check: AuditCheck): string {
  if (!check.ok) return `Failed: ${failurePhrase(check)}`;
  return check.eventsChecked === 0
    ? 'Passed: nothing new since the check before.'
    : `Passed: ${check.eventsChecked === 1 ? '1 new entry' : `${numbers.format(check.eventsChecked)} new entries`} since the check before.`;
}

/** Only the log's latest check, if it failed and is not acknowledged yet, can be acknowledged. */
export function acknowledgeable(checks: readonly AuditCheck[]): AuditCheck | null {
  const latest = checks[0];
  return latest && !latest.ok && !latest.acknowledgedAt ? latest : null;
}

/**
 * Whether anything in the log was altered, on one line: what the latest daily check found, and
 * "Check now", which checks every entry again. The line opens a panel: what is checked, the last
 * five checks, and the hash of the last entry checked, to note elsewhere. A daily check looks at the
 * entries since the check before, and so catches what a full check cannot, the newest entries
 * removed. A failure stays in the owners' and admins' inbox until a check passes or an Owner accepts
 * it, with a note kept on the check.
 */
@Component({
  selector: 'app-audit-checks',
  imports: [
    AuditVerificationResult,
    CopyField,
    HlmButton,
    HlmSkeleton,
    HlmSpinner,
    NgIcon,
    PANEL,
    ReasonDialog,
  ],
  providers: [
    provideIcons({
      lucideChevronRight,
      lucideCircleCheck,
      lucideCircleX,
      lucideClock,
      lucideShieldAlert,
      lucideShieldCheck,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div
      class="flex min-h-12 items-center gap-2.5 px-4 py-2 text-[0.8125rem] leading-[1.1875rem] max-md:border-b md:rounded-[14px] md:border"
      data-testid="audit-checks"
      [class]="line().failed ? 'bg-destructive/10' : 'bg-card'"
      [attr.aria-busy]="verifying() || null"
    >
      @if (!checks.hasValue() && !checks.error()) {
        <hlm-skeleton class="size-4.5 shrink-0 rounded-full" />
        <hlm-skeleton class="h-3.5 w-64 max-w-[60%]" />
        <span class="sr-only" role="status">Loading the daily checks…</span>
      } @else {
        <ng-icon
          class="shrink-0 text-lg"
          aria-hidden="true"
          [class]="line().ink"
          [name]="line().icon"
        />
        <button
          type="button"
          class="focus-visible:ring-ring/50 -my-2 min-h-11 min-w-0 flex-1 rounded-md py-2 text-start outline-none focus-visible:ring-3"
          aria-haspopup="dialog"
          aria-live="polite"
          data-testid="open-audit-checks"
          (click)="opened.set(true)"
        >
          <strong class="font-semibold" [class.text-destructive]="line().failed">{{
            line().lead
          }}</strong>
          <span [class]="line().failed ? 'text-destructive' : 'text-muted-foreground'">
            {{ line().text }}</span><ng-icon
            name="lucideChevronRight"
            class="text-muted-foreground ms-0.5 align-[-0.2em]"
            aria-hidden="true"
          />
        </button>
        @if (pending() && canAcknowledge()) {
          <button
            hlmBtn
            variant="link"
            size="sm"
            type="button"
            class="-my-2 h-11! shrink-0 px-0!"
            data-testid="acknowledge-check"
            (click)="openAck()"
          >
            Accept it
          </button>
        } @else {
          <button
            hlmBtn
            variant="link"
            size="sm"
            type="button"
            class="-my-2 h-11! shrink-0 px-0!"
            data-testid="verify-chain"
            [disabled]="verifying()"
            (click)="verify()"
          >
            @if (verifying()) {
              <hlm-spinner aria-hidden="true" />
            }
            {{ verifying() ? 'Checking' : 'Check now' }}
          </button>
        }
      }
    </div>

    <app-panel
      heading="Was anything altered?"
      testId="audit-checks-panel"
      [open]="opened()"
      (closed)="opened.set(false)"
    >
      <div class="flex flex-col gap-4.5 text-sm leading-[1.3125rem]">
        <p class="text-pretty">
          Each entry holds a hash of the entry before it, so one that is changed or removed breaks
          all that follow. Tinfirm checks the new ones once a day.
        </p>
        <app-audit-verification-result class="block empty:hidden" [outcome]="verification()" />
        @if (pending()) {
          @if (!canAcknowledge()) {
            <p class="text-pretty">
              Only the Owner accepts a failed check. Until the Owner does, or a check passes, it
              stays in the inbox of the owners and admins.
            </p>
          }
        }
        @if (items().length) {
          <section class="flex flex-col gap-2" aria-labelledby="audit-past-title">
            <h3
              id="audit-past-title"
              class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] font-semibold"
            >
              The last checks
            </h3>
            <ul class="flex flex-col gap-2" data-testid="past-checks">
              @for (check of items(); track check.id) {
                <li class="flex items-start gap-2.5" [attr.data-ok]="check.ok">
                  <ng-icon
                    class="mt-0.5 shrink-0 text-base"
                    aria-hidden="true"
                    [name]="check.ok ? 'lucideCircleCheck' : 'lucideCircleX'"
                    [class]="check.ok ? 'text-success' : 'text-destructive'"
                  />
                  <span class="min-w-0">
                    {{ dayOf(check) }} at {{ clock(check) }}
                    <span
                      class="block text-[0.8125rem] leading-[1.125rem]"
                      [class]="check.ok ? 'text-muted-foreground' : 'text-destructive'"
                      >{{ phrase(check) }}</span
                    >
                    @if (check.acknowledgedAt) {
                      <span
                        class="text-muted-foreground block text-[0.8125rem] leading-[1.125rem]"
                        >{{ acknowledgedText(check) }}</span
                      >
                    }
                  </span>
                </li>
              }
            </ul>
          </section>
        }
        @if (latest(); as check) {
          <app-copy-field
            wrap
            testId="head-hash"
            [label]="'Hash of entry ' + count(check.headSeq) + ', the last one checked'"
            [value]="check.headHash"
            hint="Note it down somewhere else: it proves later that nothing up to this entry changed."
          />
        }
      </div>
      <button
        panelFoot
        hlmBtn
        variant="outline"
        type="button"
        class="max-md:flex-1"
        data-testid="verify-every-entry"
        [disabled]="verifying()"
        (click)="verify()"
      >
        @if (verifying()) {
          <hlm-spinner aria-hidden="true" />
        }
        Check every entry now
      </button>
    </app-panel>

    <app-reason-dialog
      testId="ack-dialog"
      heading="Accept the failed check?"
      description="The next check starts from the last entry this one found, so the failure is no longer reported. Say why it is accepted."
      label="Note"
      note="Kept on the check; the audit log records only that it was accepted."
      confirmLabel="Accept it"
      [maxLength]="1000"
      [destructive]="false"
      [open]="ackOpen()"
      [busy]="ackBusy()"
      [error]="ackError()"
      (confirm)="acknowledge($event)"
      (closed)="ackOpen.set(false)"
    />
  `,
})
export class AuditChecks {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly current = inject(CurrentCompany);

  protected readonly phrase = checkPhrase;
  /** `MANAGE_RETENTION`: the Owner's. */
  protected readonly canAcknowledge = computed(() => this.current.access().role === 'OWNER');
  protected readonly opened = signal(false);

  protected readonly checks = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) =>
      this.api.invoke(listCompanyAuditChecks, { companyId, limit: 5 }),
  });
  protected readonly items = computed(() =>
    this.checks.hasValue() ? (this.checks.value()?.items ?? []) : [],
  );
  protected readonly latest = computed<AuditCheck | null>(() => this.items()[0] ?? null);
  protected readonly pending = computed(() => acknowledgeable(this.items()));

  /** The line: what was found last, by a daily check or by "Check now". */
  protected readonly line = computed(() => {
    const good = { failed: false, icon: 'lucideShieldCheck', ink: 'text-success' };
    const bad = { failed: true, icon: 'lucideShieldAlert', ink: 'text-destructive' };
    const unknown = { failed: false, icon: 'lucideClock', ink: 'text-muted-foreground' };
    const now = this.verification();
    const check = this.latest();
    // A full check says nothing of entries that were removed from the end, and one that did not run
    // says nothing at all: a failure stays until a daily check passes or the Owner accepts it.
    const failure = this.pending();
    if (failure) {
      return {
        ...bad,
        lead: `The check failed ${dayPhrase(new Date(failure.checkedAt))} at ${this.clock(failure)}:`,
        text: failurePhrase(failure),
      };
    }
    if (now?.error) return { ...bad, lead: 'The check did not run.', text: now.error };
    if (now?.result && !now.result.valid) {
      return { ...bad, lead: 'The log was altered.', text: 'See what does not match' };
    }
    if (check?.acknowledgedAt) {
      return {
        ...unknown,
        lead: 'A failed check was accepted.',
        text: this.acknowledgedText(check),
      };
    }
    if (now?.result) {
      return {
        ...good,
        lead: 'Nothing was altered.',
        text: `Checked just now: ${entries(now.result.checkedEvents)}`,
      };
    }
    if (check) {
      return {
        ...good,
        lead: 'Nothing was altered.',
        text: `Checked ${dayPhrase(new Date(check.checkedAt))} at ${this.clock(check)}`,
      };
    }
    return this.checks.error()
      ? {
          ...unknown,
          lead: 'The daily checks did not load.',
          text: problemMessage(this.checks.error()),
        }
      : { ...unknown, lead: 'Not checked yet.', text: 'The first check runs within a day' };
  });

  protected dayOf(check: AuditCheck): string {
    return dayHeading(new Date(check.checkedAt)).label;
  }

  protected clock(check: AuditCheck): string {
    return shortClockTime(check.checkedAt);
  }

  /** "Accepted 2 hours ago by Olga: “Restored from a backup”." */
  protected acknowledgedText(check: AuditCheck): string {
    if (!check.acknowledgedAt) return '';
    const by = check.acknowledgedBy ? ` by ${check.acknowledgedBy}` : '';
    const note = check.acknowledgedNote ? `: “${check.acknowledgedNote}”` : '';
    return `Accepted ${formatRelative(new Date(check.acknowledgedAt))}${by}${note}.`;
  }

  protected count(n: number): string {
    return numbers.format(n);
  }

  // --- Check now ------------------------------------------------------------------------------------

  protected readonly verifying = signal(false);
  private readonly verificationState = signal<
    (AuditVerificationOutcome & { readonly companyId: string }) | null
  >(null);
  /** Only the result for the company on screen. */
  protected readonly verification = computed(() => {
    const state = this.verificationState();
    return state && state.companyId === this.current.id() ? state : null;
  });

  protected async verify(): Promise<void> {
    const companyId = this.current.id();
    if (!companyId || this.verifying()) return;
    this.verifying.set(true);
    try {
      const result = await this.api.invoke(verifyCompanyAuditChain, { companyId });
      this.verificationState.set({ companyId, result, at: new Date().toISOString() });
    } catch (error) {
      this.verificationState.set({
        companyId,
        error: problemMessage(error, {
          'status:403': 'Only owners and admins can check the audit log.',
        }),
      });
    } finally {
      this.verifying.set(false);
    }
    // The panel says what does not match, and what came of it while the line keeps to a failure.
    const found = this.verification();
    if (found && (this.pending() || found.result?.valid === false)) this.opened.set(true);
  }

  // --- Accepting a failure ----------------------------------------------------------------------------

  protected readonly ackOpen = signal(false);
  protected readonly ackBusy = signal(false);
  protected readonly ackError = signal<string | null>(null);

  protected openAck(): void {
    this.ackError.set(null);
    this.ackOpen.set(true);
  }

  protected async acknowledge(note: string): Promise<void> {
    const companyId = this.current.id();
    const check = this.pending();
    if (!companyId || !check || this.ackBusy()) return;
    this.ackBusy.set(true);
    try {
      await this.api.invoke(acknowledgeCompanyAuditCheck, {
        companyId,
        checkId: check.id,
        body: { note },
      });
      this.ackOpen.set(false);
      this.notify.success(
        'The failed check is accepted',
        'The next one starts from where it ended.',
      );
      this.checks.reload();
    } catch (error) {
      this.ackError.set(
        problemMessage(error, { 'status:403': 'Only the Owner accepts a failed check.' }),
      );
    } finally {
      this.ackBusy.set(false);
    }
  }
}
