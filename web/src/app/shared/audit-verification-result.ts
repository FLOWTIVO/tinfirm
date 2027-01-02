import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { AuditCheckpointHead, AuditVerification } from '../api/generated/models';
import { clockTime } from './audit-event-view';
import { Notice } from './place/notice';

export interface AuditVerificationOutcome {
  readonly result?: AuditVerification;
  readonly error?: string;
  /** When it ran, for "checked at 14:20:05". */
  readonly at?: string;
}

const numbers = new Intl.NumberFormat('en-GB');

/** "1,216 entries". */
export function entries(count: number): string {
  return count === 1 ? '1 entry' : `${numbers.format(count)} entries`;
}

/**
 * The checkpoint outside the database that the log was compared with (ADR-0111), as a
 * sentence an admin may note elsewhere: "Anchored outside the database at entry 88123:
 * checkpoint 1234 of 2026-11-07 10:00 UTC, key k2026."
 */
export function anchorSentence(checkpoint: AuditCheckpointHead): string {
  const at = checkpoint.issuedAt.slice(0, 16).replace('T', ' ');
  return `Anchored outside the database at entry ${numbers.format(checkpoint.seq)}: checkpoint ${numbers.format(checkpoint.number)} of ${at} UTC, key ${checkpoint.keyId}.`;
}

/** What a check of a whole audit log found, the company's or the instance's, as a notice. */
@Component({
  selector: 'app-audit-verification-result',
  imports: [Notice],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (view(); as v) {
      <app-notice data-testid="verification" [tone]="v.tone" [heading]="v.heading">
        {{ v.text }}
        @if (v.anchor) {
          <span class="text-muted-foreground block" data-testid="verification-anchor">{{
            v.anchor
          }}</span>
        }
      </app-notice>
    }
  `,
})
export class AuditVerificationResult {
  readonly outcome = input<AuditVerificationOutcome | null>(null);

  protected readonly view = computed(() => {
    const outcome = this.outcome();
    if (!outcome) return null;
    const { result, error, at } = outcome;
    if (!result) {
      return {
        tone: 'fail',
        heading: 'The check did not run',
        text: error ?? '',
        anchor: '',
      } as const;
    }
    const anchor = result.checkpoint ? anchorSentence(result.checkpoint) : '';
    const checked = entries(result.checkedEvents);
    if (result.valid) {
      return {
        tone: 'good',
        heading: 'Nothing was altered',
        text: `${checked}${at ? `, checked at ${clockTime(at)}` : ' checked'}. Every hash matches: none was changed or removed.`,
        anchor,
      } as const;
    }
    const where =
      result.firstInvalidSeq != null
        ? `The hash of entry ${result.firstInvalidSeq} does not match: that entry, or one before it, was changed or removed outside Tinfirm.`
        : 'The hashes do not match what is stored.';
    return {
      tone: 'fail',
      heading: 'The log was altered',
      text: `${where} ${checked} checked.`,
      anchor,
    } as const;
  });
}
