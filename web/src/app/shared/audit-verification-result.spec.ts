import { TestBed } from '@angular/core/testing';
import { words } from '../testing/words';
import {
  anchorSentence,
  AuditVerificationResult,
  type AuditVerificationOutcome,
} from './audit-verification-result';

describe('the checkpoint a verification was compared with (ADR-0111)', () => {
  it('reads as a sentence an admin may note elsewhere', () => {
    expect(
      anchorSentence({
        number: 1234,
        issuedAt: '2026-11-07T10:00:00.123456Z',
        keyId: 'k2026',
        seq: 88123,
        hash: 'a'.repeat(64),
      }),
    ).toBe(
      'Anchored outside the database at entry 88,123: checkpoint 1,234 of 2026-11-07 10:00 UTC, key k2026.',
    );
  });
});

describe('AuditVerificationResult', () => {
  it.each<[AuditVerificationOutcome, string]>([
    [
      { result: { valid: true, checkedEvents: 1216 } },
      'Nothing was altered 1,216 entries checked. Every hash matches: none was changed or removed.',
    ],
    [
      { result: { valid: false, checkedEvents: 1, firstInvalidSeq: 42 } },
      'The log was altered The hash of entry 42 does not match: that entry, or one before it, was changed or removed outside Tinfirm. 1 entry checked.',
    ],
    [{ error: 'The server is busy.' }, 'The check did not run The server is busy.'],
  ])('says what %o means', async (outcome, text) => {
    const fixture = TestBed.createComponent(AuditVerificationResult);
    fixture.componentRef.setInput('outcome', outcome);
    await fixture.whenStable();
    expect(words(fixture.nativeElement)).toBe(text);
  });
});
