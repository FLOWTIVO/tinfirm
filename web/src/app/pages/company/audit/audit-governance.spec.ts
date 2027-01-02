import { HttpHeaders } from '@angular/common/http';
import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { AuditCheck, Role } from '../../../api/generated/models';
import { anAuditCheck } from '../../../testing/fixtures';
import {
  fakeCurrentCompany,
  fakeNotify,
  provideTestHttp,
  settle,
  submitForm,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { acknowledgeable, AuditChecks, checkPhrase } from './audit-checks';
import { AuditExport, type ExportForm, exportPlan } from './audit-export';

const EVENTS = '/api/companies/c1/audit-events';

describe('the audit export’s plan', () => {
  const base: ExportForm = {
    by: 'seq',
    fromSeq: '',
    toSeq: '',
    fromDay: '',
    fromTime: '',
    toDay: '',
    toTime: '',
  };

  it.each<[string, Partial<ExportForm>, number | null, ReturnType<typeof exportPlan>]>([
    [
      'the whole log',
      { by: 'all', fromSeq: '10' },
      1216,
      {
        query: { fromSeq: undefined, toSeq: undefined },
        summary: 'Entry 1 to the latest, 1216',
        count: 1216,
      },
    ],
    [
      'the last week',
      { by: 'week' },
      null,
      {
        query: { from: new Date(2026, 9, 8).toISOString() },
        summary: 'Every entry since 8 Oct 2026',
      },
    ],
    [
      'the last month',
      { by: 'month' },
      null,
      {
        query: { from: new Date(2026, 8, 15).toISOString() },
        summary: 'Every entry since 15 Sep 2026',
      },
    ],
    [
      'the whole log, its end not known yet',
      {},
      null,
      { query: { fromSeq: undefined, toSeq: undefined }, summary: 'Entry 1 to the latest' },
    ],
    [
      'a range of entries',
      { fromSeq: '10', toSeq: ' 20 ' },
      1216,
      { query: { fromSeq: 10, toSeq: 20 }, summary: 'Entry 10 to 20', count: 11 },
    ],
    [
      'a range past the end',
      { fromSeq: '1200', toSeq: '5000' },
      1216,
      { query: { fromSeq: 1200, toSeq: 5000 }, summary: 'Entry 1200 to 5000', count: 17 },
    ],
    [
      'an inverted range',
      { fromSeq: '20', toSeq: '10' },
      1216,
      { error: 'The first entry must come before the last.' },
    ],
    ['entry zero', { fromSeq: '0' }, 1216, { error: 'Enter whole numbers from 1.' }],
    ['a fraction', { toSeq: '1.5' }, 1216, { error: 'Enter whole numbers from 1.' }],
    [
      'more than an export holds',
      { toSeq: '2000000' },
      3_000_000,
      { error: 'That is more than 1,000,000 entries: narrow the range.' },
    ],
    [
      'a range of times',
      { by: 'time', fromDay: '1 Oct 2026', toDay: '2 Oct 2026', toTime: '09:30' },
      null,
      {
        query: {
          from: new Date(2026, 9, 1).toISOString(),
          to: new Date(2026, 9, 2, 9, 30).toISOString(),
        },
        summary: 'Every entry from 1 Oct 2026, 00:00 until 2 Oct 2026, 09:30',
      },
    ],
    [
      'from a time until now',
      { by: 'time', fromDay: '2026-10-01', fromTime: '8:15' },
      null,
      {
        query: { from: new Date(2026, 9, 1, 8, 15).toISOString(), to: undefined },
        summary: 'Every entry from 2026-10-01, 8:15 until now',
      },
    ],
    [
      'a day that is none',
      { by: 'time', fromDay: 'yesterday' },
      null,
      { error: 'Enter a valid day and time, such as 8 Oct 2026 and 09:30.' },
    ],
    [
      'times that end before they start',
      { by: 'time', fromDay: '2 Oct 2026', toDay: '1 Oct 2026' },
      null,
      { error: 'The range must end after it starts.' },
    ],
  ])('plans %s', (_, change, head, plan) => {
    const now = new Date(2026, 9, 14, 14, 20);
    expect(exportPlan({ ...base, ...change }, head, now)).toEqual(plan);
  });
});

describe('the daily checks, in words', () => {
  it.each<[Partial<AuditCheck>, string]>([
    [{}, 'Passed: 40 new entries since the check before.'],
    [{ eventsChecked: 0 }, 'Passed: nothing new since the check before.'],
    [
      { ok: false, failure: 'SHORTER' },
      'Failed: the log is shorter than at the check before. Its newest entries were removed.',
    ],
    [
      { ok: false, failure: 'HEAD_CHANGED' },
      'Failed: the last entry of the check before has another hash now. It was changed.',
    ],
    [
      { ok: false, failure: 'BROKEN', firstInvalidSeq: 121 },
      'Failed: entry 121 does not follow from the one before. It, or one before it, was changed.',
    ],
    [
      { ok: false, failure: 'ANCHOR_MISMATCH', firstInvalidSeq: 88, anchorCheckpoint: 12 },
      'Failed: entry 88 is gone or has another hash than checkpoint 12 outside the database names. The log was rewritten or cut, and recomputed.',
    ],
  ])('says %o', (change, text) => {
    expect(checkPhrase(anAuditCheck(change))).toBe(text);
  });

  it.each<[string, AuditCheck[], string | null]>([
    ['no check', [], null],
    ['a pass', [anAuditCheck()], null],
    ['a failure', [anAuditCheck({ id: 'f', ok: false, failure: 'SHORTER' })], 'f'],
    [
      'an acknowledged failure',
      [anAuditCheck({ ok: false, failure: 'SHORTER', acknowledgedAt: '2026-10-12T00:00:00Z' })],
      null,
    ],
    ['an older failure', [anAuditCheck(), anAuditCheck({ ok: false, failure: 'BROKEN' })], null],
  ])('acknowledges only the latest failure: %s', (_, checks, id) => {
    expect(acknowledgeable(checks)?.id ?? null).toBe(id);
  });
});

describe('AuditChecks', () => {
  let fixture: ComponentFixture<AuditChecks>;
  let http: HttpTestingController;

  async function open(role: Role, checks: AuditCheck[]) {
    TestBed.configureTestingModule({
      imports: [AuditChecks],
      providers: [...provideTestHttp(), fakeCurrentCompany(role).provider, fakeNotify().provider],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AuditChecks);
    await settle();
    http.expectOne((r) => r.url === `${EVENTS}/checks`).flush({ items: checks });
    await settle();
    await fixture.whenStable();
  }

  const overlay = () => document.querySelector('.cdk-overlay-container') as HTMLElement;
  // The panel stands outside the line.
  const q = (testId: string) => document.querySelector<HTMLElement>(`[data-testid=${testId}]`);
  const openPanel = async () => {
    q('open-audit-checks')!.click();
    await settle();
    await fixture.whenStable();
  };
  /** Presses what checks every entry, and answers. */
  const verify = async (button: string, answer: object) => {
    q(button)!.click();
    await settle();
    http.expectOne((r) => r.url === `${EVENTS}/verification`).flush(answer);
    await settle();
    await fixture.whenStable();
  };

  afterEach(() => {
    http.verify();
    overlay()?.replaceChildren();
  });

  it('says on one line that nothing was altered, and when that was checked', async () => {
    await open('ADMIN', [anAuditCheck({ headSeq: 1204 })]);
    expect(words(q('open-audit-checks'))).toMatch(
      /^Nothing was altered\. Checked (today|yesterday|on \d+ \w+( \d{4})?) at \d\d:\d\d$/,
    );
    expect(q('acknowledge-check')).toBeNull();
    expect(q('head-hash')).toBeNull();
  });

  it('opens the past checks, and the last hash to note elsewhere', async () => {
    await open('ADMIN', [
      anAuditCheck({ headSeq: 1204 }),
      anAuditCheck({ id: 'check-0', eventsChecked: 0 }),
    ]);
    await openPanel();
    expect(words(q('past-checks'))).toContain('Passed: 40 new entries since the check before.');
    expect(words(q('past-checks'))).toContain('Passed: nothing new since the check before.');
    expect(q('head-hash')?.textContent).toBe('c'.repeat(64));
    expect(words(q('audit-checks-panel'))).toContain('Hash of entry 1,204, the last one checked');
  });

  it('says when no check ran yet', async () => {
    await open('ADMIN', []);
    expect(words(q('open-audit-checks'))).toBe(
      'Not checked yet. The first check runs within a day',
    );
  });

  it('checks every entry now, and says so on the line', async () => {
    await open('ADMIN', [anAuditCheck()]);
    await verify('verify-chain', { valid: true, checkedEvents: 1216 });
    expect(words(q('open-audit-checks'))).toBe(
      'Nothing was altered. Checked just now: 1,216 entries',
    );
    await openPanel();
    expect(words(q('verification'))).toMatch(
      /^Nothing was altered 1,216 entries, checked at \d\d:\d\d:\d\d\. Every hash matches/,
    );
  });

  it('opens what it found when something was altered', async () => {
    await open('ADMIN', [anAuditCheck()]);
    await verify('verify-chain', { valid: false, checkedEvents: 1216, firstInvalidSeq: 12 });
    expect(words(q('open-audit-checks'))).toContain('The log was altered.');
    expect(words(q('verification'))).toContain('The hash of entry 12 does not match');
  });

  it('says what a failed check found, whatever a full check says', async () => {
    await open('ADMIN', [anAuditCheck({ ok: false, failure: 'BROKEN', firstInvalidSeq: 1187 })]);
    const failed =
      /^The check failed .+ at \d\d:\d\d: entry 1187 does not follow from the one before\. It, or one before it, was changed\.$/;
    expect(words(q('open-audit-checks'))).toMatch(failed);
    await verify('verify-chain', { valid: true, checkedEvents: 1216 });
    expect(words(q('open-audit-checks'))).toMatch(failed);
    expect(words(q('verification'))).toContain('Nothing was altered 1,216 entries');
  });

  it('keeps a failed check on the line when a full check does not run', async () => {
    await open('ADMIN', [anAuditCheck({ ok: false, failure: 'SHORTER' })]);
    const failed = /^The check failed .+: the log is shorter than at the check before\./;
    expect(words(q('open-audit-checks'))).toMatch(failed);
    q('verify-chain')!.click();
    await settle();
    http
      .expectOne((r) => r.url === `${EVENTS}/verification`)
      .flush(null, { status: 503, statusText: 'Service Unavailable' });
    await settle();
    await fixture.whenStable();
    expect(words(q('open-audit-checks'))).toMatch(failed);
    expect(words(q('verification'))).toContain('The check did not run');
  });

  it('lets only the Owner accept a failure, with a note', async () => {
    await open('ADMIN', [anAuditCheck({ id: 'f', ok: false, failure: 'SHORTER' })]);
    expect(q('acknowledge-check')).toBeNull();
    await openPanel();
    expect(words(q('audit-checks-panel'))).toContain('Only the Owner accepts a failed check.');
    TestBed.resetTestingModule();

    await open('OWNER', [anAuditCheck({ id: 'f', ok: false, failure: 'SHORTER' })]);
    q('acknowledge-check')!.click();
    await settle();
    await fixture.whenStable();
    typeInto(overlay().querySelector('textarea'), 'Restored from a backup');
    await settle();
    overlay().querySelector<HTMLElement>('[data-testid=ack-dialog-confirm]')!.click();
    await settle();
    const accepted = anAuditCheck({
      id: 'f',
      ok: false,
      failure: 'SHORTER',
      acknowledgedAt: '2026-10-12T10:00:00Z',
      acknowledgedBy: 'Olga',
      acknowledgedNote: 'Restored from a backup',
    });
    const req = http.expectOne({ method: 'POST', url: `${EVENTS}/checks/f/acknowledge` });
    expect(req.request.body).toEqual({ note: 'Restored from a backup' });
    req.flush(accepted);
    await settle();
    http.expectOne((r) => r.url === `${EVENTS}/checks`).flush({ items: [accepted] });
    await settle();
    await fixture.whenStable();
    expect(words(q('open-audit-checks'))).toMatch(
      /^A failed check was accepted\. Accepted .+ by Olga: “Restored from a backup”\.$/,
    );
    expect(q('acknowledge-check')).toBeNull();
  });
});

describe('AuditExport', () => {
  let fixture: ComponentFixture<AuditExport>;
  let http: HttpTestingController;

  const overlay = () => document.querySelector('.cdk-overlay-container') as HTMLElement;
  const dialog = () => overlay().querySelector<HTMLElement>('[data-testid=audit-export]');
  const inDialog = (testId: string) =>
    dialog()?.querySelector<HTMLElement>(`[data-testid=${testId}]`) ?? null;

  /** Opens the panel; the log's latest entry answers 1216. */
  async function openPanel(): Promise<void> {
    fixture.componentRef.setInput('open', true);
    await settle();
    const head = http.expectOne((r) => r.url === EVENTS);
    expect(head.request.params.get('limit')).toBe('1');
    head.flush({ items: [{ seq: 1216 }] });
    await settle();
    await fixture.whenStable();
  }
  const choose = async (by: string) => {
    const select = dialog()!.querySelector<HTMLSelectElement>('#export-by')!;
    select.value = by;
    select.dispatchEvent(new Event('change'));
    await settle();
  };
  const download = async () => {
    submitForm(dialog()!.querySelector('form'));
    await settle();
  };

  beforeEach(async () => {
    TestBed.configureTestingModule({
      imports: [AuditExport],
      providers: [...provideTestHttp(), fakeCurrentCompany('ADMIN').provider],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AuditExport);
    fixture.componentRef.setInput('open', false);
    await settle();
  });
  afterEach(() => {
    http.verify();
    overlay()?.replaceChildren();
  });

  it('downloads a range of the chain as NDJSON, and says the log holds it', async () => {
    const exported = vi.fn();
    fixture.componentInstance.exported.subscribe(exported);
    const created = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    await openPanel();
    expect(words(inDialog('export-summary'))).toMatch(/^Every entry since \d+ \w{3} \d{4}\. /);
    await choose('all');
    expect(words(inDialog('export-summary'))).toContain(
      'Entry 1 to the latest, 1216: 1,216 entries. One file in NDJSON',
    );
    await choose('seq');
    typeInto(dialog()!.querySelector('#export-from-seq'), '1150');
    await settle();
    expect(words(inDialog('export-summary'))).toContain(
      'Entry 1150 to the latest, 1216: 67 entries.',
    );
    await download();
    const req = http.expectOne((r) => r.url === `${EVENTS}/export`);
    expect(req.request.params.get('fromSeq')).toBe('1150');
    expect(req.request.params.has('toSeq')).toBe(false);
    expect(req.request.headers.get('Accept')).toBe('application/x-ndjson');
    req.flush(new Blob(['{"kind":"export"}\n']));
    await settle();
    expect(created).toHaveBeenCalled();
    expect(click).toHaveBeenCalled();
    expect(words(inDialog('export-done'))).toContain('The download has started audit-c1.ndjson');
    expect(exported).toHaveBeenCalled();
    created.mockRestore();
    click.mockRestore();
  });

  it('checks what is typed before it asks', async () => {
    await openPanel();
    await choose('seq');
    typeInto(dialog()!.querySelector('#export-from-seq'), '30');
    typeInto(dialog()!.querySelector('#export-to-seq'), '20');
    await settle();
    expect(words(dialog()!.querySelector('#export-invalid'))).toBe(
      'The first entry must come before the last.',
    );
    expect((inDialog('export-audit') as HTMLButtonElement).disabled).toBe(true);
  });

  it('exports by time, a day picked on the calendar', async () => {
    await openPanel();
    await choose('time');
    dialog()!.querySelector<HTMLElement>('[aria-label="Pick the first day"]')!.click();
    await settle();
    const days = dialog()!.querySelectorAll<HTMLButtonElement>('[data-day]');
    days[0].click();
    await settle();
    const first = days[0].getAttribute('data-day')!;
    const [y, m, d] = first.split('-').map(Number);
    expect(dialog()!.querySelector<HTMLInputElement>('#export-from-day')!.value).toMatch(
      new RegExp(`^${d} \\w{3} ${y}$`),
    );
    expect(dialog()!.querySelector<HTMLInputElement>('#export-from-time')!.value).toBe('00:00');
    await download();
    const req = http.expectOne((r) => r.url === `${EVENTS}/export`);
    expect(req.request.params.get('from')).toBe(new Date(y, m - 1, d).toISOString());
    expect(req.request.params.has('to')).toBe(false);
    req.flush(new Blob(['']));
    await settle();
  });

  it('reads the problem out of a refused download: AUDIT_EXPORT_TOO_LARGE', async () => {
    await openPanel();
    await download();
    http
      .expectOne((r) => r.url === `${EVENTS}/export`)
      .flush(
        new Blob([
          JSON.stringify({ status: 400, code: 'AUDIT_EXPORT_TOO_LARGE', title: 'Too large' }),
        ]),
        {
          status: 400,
          statusText: 'Bad Request',
          headers: new HttpHeaders({ 'content-type': 'application/problem+json' }),
        },
      );
    await settle(6);
    await fixture.whenStable();
    expect(words(inDialog('export-error'))).toContain('An export holds at most 1,000,000 events.');
  });
});
