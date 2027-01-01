import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideShieldCheck } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../api/generated/api';
import { verifyInstanceAuditChain } from '../../api/generated/functions';
import { problemMessage } from '../../api/problem';
import { LicenceState } from '../../core/licence';
import { AuditLog, type AuditScope } from '../../shared/audit-log';
import {
  type AuditVerificationOutcome,
  AuditVerificationResult,
} from '../../shared/audit-verification-result';
import { EditionBadge } from '../../shared/edition-badge';
import { INSTANCE } from './instance-page';

/**
 * Instance › Audit log: what happened outside any company, such as sign-ins, users, the vault and
 * the licence, newest first, with the check that nothing in it was altered (Pro, ADR-0077).
 */
@Component({
  selector: 'app-instance-audit',
  imports: [
    AuditLog,
    AuditVerificationResult,
    EditionBadge,
    HlmButton,
    HlmSpinner,
    INSTANCE,
    NgIcon,
  ],
  providers: [provideIcons({ lucideShieldCheck })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-instance-page heading="Audit log" note="What happened outside any company">
      @if (tools()) {
        <button
          instanceActions
          hlmBtn
          variant="outline"
          type="button"
          class="max-md:size-11 max-md:border-transparent max-md:bg-transparent max-md:p-0 max-md:text-xl"
          data-testid="verify-chain"
          [disabled]="checking()"
          (click)="check()"
        >
          @if (checking()) {
            <hlm-spinner aria-hidden="true" />
          } @else {
            <ng-icon name="lucideShieldCheck" aria-hidden="true" />
          }
          <span class="max-md:sr-only">Check the log</span>
        </button>
      } @else {
        <p
          class="text-muted-foreground flex items-center gap-2 text-[0.8125rem] leading-[1.1875rem] text-pretty max-md:border-b max-md:px-4 max-md:py-3"
          data-testid="audit-community"
        >
          <app-edition-badge feature="AUDIT_TOOLS" />
          <span class="min-w-0 flex-1"
            >Everything is still recorded. The check that nothing was altered needs a Pro
            licence.</span
          >
        </p>
      }
      <div class="max-md:not-empty:px-4 max-md:not-empty:py-3 md:empty:-mb-4" aria-live="polite">
        @if (outcome(); as found) {
          <app-audit-verification-result [outcome]="found" />
        }
      </div>
      <app-audit-log class="max-md:-mt-px" [scope]="scope" />
    </app-instance-page>
  `,
})
export class InstanceAudit {
  private readonly api = inject(Api);
  private readonly licence = inject(LicenceState);

  protected readonly scope: AuditScope = { kind: 'instance' };
  protected readonly tools = computed(() => this.licence.has('AUDIT_TOOLS'));
  protected readonly checking = signal(false);
  protected readonly outcome = signal<AuditVerificationOutcome | null>(null);

  protected async check(): Promise<void> {
    if (this.checking()) return;
    this.checking.set(true);
    try {
      const result = await this.api.invoke(verifyInstanceAuditChain);
      this.outcome.set({ result, at: new Date().toISOString() });
    } catch (error) {
      this.outcome.set({
        error: problemMessage(error, {
          'status:403': 'Only instance admins check the audit log of the instance.',
        }),
      });
    } finally {
      this.checking.set(false);
    }
  }
}
