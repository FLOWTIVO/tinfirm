import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { Trigger } from '../../../api/generated/models';
import { aTrigger } from '../../../testing/fixtures';
import { problem, provideTestHttp, settle } from '../../../testing/test-helpers';
import { proposalRecord, TriggerShadowCard } from './trigger-shadow-card';

const RIGHTS = aTrigger().rights;
const TRIGGER = `/api/companies/c1/triggers/${aTrigger().id}`;

describe('proposalRecord', () => {
  it.each([
    [null, 'It has recorded no proposal yet.'],
    [{ total: 0, marked: 0, matched: 0 }, 'It has recorded no proposal yet.'],
    [{ total: 1, marked: 0, matched: 0 }, 'It recorded 1 proposal; none is marked yet.'],
    [{ total: 15, marked: 15, matched: 12 }, 'Its proposals matched 12 of 15 times.'],
    [
      { total: 18, marked: 15, matched: 12 },
      'Its proposals matched 12 of 15 times. 3 proposals are not marked yet.',
    ],
    [
      { total: 2, marked: 1, matched: 1 },
      'Its proposals matched 1 of 1 time. 1 proposal is not marked yet.',
    ],
  ])('%j reads "%s"', (counts, text) => {
    expect(proposalRecord(counts)).toBe(text);
  });
});

describe('TriggerShadowCard', () => {
  let fixture: ComponentFixture<TriggerShadowCard>;
  let el: HTMLElement;
  let http: HttpTestingController;
  let changed: Trigger[];

  async function open(trigger: Trigger): Promise<void> {
    TestBed.configureTestingModule({
      imports: [TriggerShadowCard],
      providers: [...provideTestHttp()],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(TriggerShadowCard);
    fixture.componentRef.setInput('companyId', 'c1');
    fixture.componentRef.setInput('trigger', trigger);
    changed = [];
    fixture.componentInstance.changed.subscribe((t) => changed.push(t));
    el = fixture.nativeElement;
    await settle();
  }

  afterEach(() => http.verify());

  const $ = <E extends HTMLElement = HTMLElement>(testId: string) =>
    el.querySelector<E>(`[data-testid=${testId}]`);
  const text = (node: Element | null) => node?.textContent?.replace(/\s+/g, ' ').trim();

  it('shows nothing for a trigger that was never in shadow mode and that the reader cannot switch', async () => {
    await open(aTrigger({ rights: { ...RIGHTS, entersShadow: false, leavesShadow: false } }));
    expect($('trigger-shadow-card')).toBeNull();
  });

  it('lets whoever edits the trigger put it in shadow mode', async () => {
    await open(aTrigger({ rights: { ...RIGHTS, entersShadow: true, leavesShadow: false } }));
    expect(text($('trigger-shadow-text'))).toContain('works on live events without acting');

    $<HTMLButtonElement>('enter-shadow')!.click();
    await settle();
    const request = http.expectOne(`${TRIGGER}/shadow`);
    expect(request.request.method).toBe('POST');
    const entered = aTrigger({ shadow: true });
    request.flush(entered);
    await settle();
    expect(changed).toEqual([entered]);
  });

  it('shows the record and asks the author twice before leaving shadow mode', async () => {
    await open(
      aTrigger({
        shadow: true,
        proposals: { total: 18, marked: 15, matched: 12 },
        rights: { ...RIGHTS, entersShadow: true, leavesShadow: true },
      }),
    );
    expect(text($('trigger-shadow-record'))).toBe(
      'Its proposals matched 12 of 15 times. 3 proposals are not marked yet.',
    );
    // The number shrinks with retention, and says so beside itself.
    expect(text($('trigger-shadow-record-note'))).toContain('its proposals leave the count');
    expect($('enter-shadow')).toBeNull();

    $<HTMLButtonElement>('leave-shadow')!.click();
    await settle();
    http.expectNone(`${TRIGGER}/shadow/leave`);
    expect(text($('leave-shadow-confirm'))).toContain('write for real');

    $<HTMLButtonElement>('leave-shadow-confirmed')!.click();
    await settle();
    const left = aTrigger({ shadow: false });
    http.expectOne(`${TRIGGER}/shadow/leave`).flush(left);
    await settle();
    expect(changed).toEqual([left]);
  });

  it('tells an admin that only the author leaves shadow mode', async () => {
    await open(
      aTrigger({
        shadow: true,
        authorName: 'Alice Novak',
        rights: { ...RIGHTS, entersShadow: true, leavesShadow: false },
      }),
    );
    expect($('leave-shadow')).toBeNull();
    expect(text($('shadow-author-only'))).toContain('Only Alice Novak takes it out of shadow mode');
  });

  it('says why a switch was refused', async () => {
    await open(
      aTrigger({ shadow: true, rights: { ...RIGHTS, entersShadow: true, leavesShadow: true } }),
    );
    $<HTMLButtonElement>('leave-shadow')!.click();
    await settle();
    $<HTMLButtonElement>('leave-shadow-confirmed')!.click();
    await settle();
    http
      .expectOne(`${TRIGGER}/shadow/leave`)
      .flush(problem(403, 'TRIGGER_NOT_EDITABLE'), { status: 403, statusText: 'Forbidden' });
    await settle();
    expect(el.querySelector('[role=alert]')?.textContent).toBeTruthy();
    expect(changed).toEqual([]);
  });
});
