import { TestBed } from '@angular/core/testing';
import type { Trigger } from '../../../api/generated/models';
import { aTrigger } from '../../../testing/fixtures';
import { words } from '../../../testing/words';
import { proposalRecord, TriggerShadowRecord } from './trigger-shadow-record';

const RIGHTS = aTrigger().rights;

describe('proposalRecord', () => {
  it.each([
    [null, 'It has recorded no proposal yet.'],
    [{ total: 0, marked: 0, matched: 0 }, 'It has recorded no proposal yet.'],
    [{ total: 1, marked: 0, matched: 0 }, 'It recorded 1 proposal; none is marked yet.'],
    [{ total: 15, marked: 15, matched: 12 }, ''],
    [{ total: 18, marked: 15, matched: 12 }, '3 proposals are not marked yet.'],
    [{ total: 2, marked: 1, matched: 1 }, '1 proposal is not marked yet.'],
  ])('%j reads "%s"', (counts, text) => {
    expect(proposalRecord(counts)).toBe(text);
  });
});

describe('TriggerShadowRecord', () => {
  async function open(trigger: Trigger) {
    const fixture = TestBed.createComponent(TriggerShadowRecord);
    fixture.componentRef.setInput('trigger', trigger);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    return (testId: string) => words(el.querySelector(`[data-testid=${testId}]`));
  }

  it('shows the record, what shadow mode means and that retention shrinks the count', async () => {
    const text = await open(
      aTrigger({
        shadow: true,
        proposals: { total: 18, marked: 15, matched: 12 },
        rights: { ...RIGHTS, leavesShadow: true },
      }),
    );
    expect(text('trigger-shadow-matched')).toBe('12 of 15 proposals were what people then did');
    expect(text('trigger-shadow-record')).toBe('3 proposals are not marked yet.');
    expect(text('trigger-shadow-text')).toContain('works on live events and writes nothing');
    expect(text('trigger-shadow-record-note')).toContain('its proposals leave the count');
    expect(text('shadow-author-only')).toBeUndefined();
  });

  it('tells an admin that only the author leaves shadow mode', async () => {
    const text = await open(
      aTrigger({
        shadow: true,
        authorName: 'Alice Novak',
        rights: { ...RIGHTS, leavesShadow: false },
      }),
    );
    expect(text('shadow-author-only')).toBe('Only Alice Novak takes it out of shadow mode.');
  });

  it('keeps the record of a trigger that left shadow mode', async () => {
    const text = await open(
      aTrigger({ shadow: false, proposals: { total: 2, marked: 2, matched: 2 } }),
    );
    expect(text('trigger-shadow-text')).toContain('This is its record from shadow mode');
  });
});
